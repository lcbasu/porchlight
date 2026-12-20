// CheckinSession: one Durable Object per phone call. It speaks the Conversation Relay
// WebSocket protocol (https://www.twilio.com/docs/voice/conversationrelay/websocket-messages):
// Twilio sends setup / prompt / interrupt / dtmf / error; we stream back text tokens and finally
// an end message. Uses the WebSocket Hibernation API; the state lives in the object's storage.
// Everything the family needs is written to D1 as the call goes (live progress, red flags at
// once, a partial summary every few turns), so a dropped call never loses the check-in.

import { DurableObject } from "cloudflare:workers";
import {
  type Flag,
  type FlagKind,
  fallbackSummary,
  type ItemKey,
  medsStreak,
  mergeFlags,
  normalizeSummary,
  redFlags,
  type Summary,
  safetyLine,
  touchedItems,
} from "./care";
import { bridgeReady, placeBridge, toProfile } from "./dial";
import { type Env, num } from "./env";
import { bridgeLines, consent, LANG_META } from "./lang";
import { complete, type Hedged, hedge, type Msg, neurons, streamChat } from "./llm";
import { greeting, linesFor, type Profile, pick, systemPrompt, wrapUpDirective } from "./persona";
import {
  addNeurons,
  countPriorCalls,
  earlierSummaries,
  getCall,
  getCheckin,
  neuronsToday,
  remember,
  setActive,
  setCallSid,
  setCallStatus,
  writeLive,
  writeSummary,
} from "./store";
import { classify, echoOverlap, isBackchannel, parseJsonObject, SpokenFilter, speechMs, tidy } from "./text";

type Phase = "talk" | "ending" | "ended";

interface CallState {
  callId: string;
  checkinId: string | null;
  direction: "out" | "in";
  profile: Profile | null;
  history: Msg[];
  turns: number;
  gibberish: number;
  silence: number;
  phase: Phase;
  startedAt: number;
  model: string;
  neurons: number;
  finalized: boolean;
  lastDigitAt: number;
  alarm: "silence" | "end" | "hard" | null;
  /** When the pending alarm is due (for lateness logs). */
  alarmAt: number;
  /** Hard stop for the whole call (epoch ms): bounds Twilio spend even if Twilio's TimeLimit is missing. */
  hardEndAt: number;
  ttft: number[];
  /** Estimated time June's last reply finishes playing (TTS lags token streaming). */
  speakingUntil: number;
  lastReply: string;
  lastReplyComplete: boolean;
  /** The last barge-in: lets a false interrupt (echo, "uh-huh") resume instead of derailing. */
  lastInterrupt: { at: number; full: string; heard: string } | null;
  covered: ItemKey[];
  flags: Flag[];
  /** Emergency kinds June has already spoken the safety line for (said once per kind). */
  alerted: FlagKind[];
  /** Emergency kinds the next model reply must stay with. */
  pendingFlags: string[];
  optOut: boolean;
  /** Family bridge: offered on a red flag, asked once more if unclear, then dialing / declined / failed. */
  bridge: "none" | "offered" | "asked" | "dialing" | "declined" | "failed";
  bridgeId: string | null;
  /** The emergency the bridge is for (family-facing words). */
  bridgeReason: string;
  /** Public origin, for Twilio callbacks on the family leg. */
  origin: string;
  parentLines: string[];
  extractedAtTurn: number;
  finalWritten: boolean;
  stats: { prompts: number; echoes: number; resumes: number; backchannel: number; gibberish: number; flags: number };
}

type Incoming =
  | { type: "setup"; callSid?: string; from?: string }
  | { type: "prompt"; voicePrompt?: string; last?: boolean }
  | { type: "interrupt"; utteranceUntilInterrupt?: string; durationUntilInterruptMs?: number }
  | { type: "dtmf"; digit?: string }
  | { type: "error"; description?: string };

const HISTORY_WINDOW = 14;
const MAX_TURNS = 16;

export class CheckinSession extends DurableObject<Env> {
  private s: CallState | null = null;
  /** The reply being generated right now (never persisted: a sleeping object generates nothing). */
  private active: { id: number; cancel: () => void } | null = null;
  private seq = 0;
  /** Background D1 writes; finalize waits for them so nothing is lost on hang-up. */
  private bg: Promise<void> = Promise.resolve();
  private setupDone: Promise<void> | null = null;

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    this.ctx.acceptWebSocket(server);
    const now = Date.now();
    this.s = {
      callId: request.headers.get("x-call-id") ?? "unknown",
      checkinId: request.headers.get("x-checkin") || null,
      direction: request.headers.get("x-direction") === "in" ? "in" : "out",
      profile: null,
      history: [],
      turns: 0,
      gibberish: 0,
      silence: 0,
      phase: "talk",
      startedAt: now,
      model: this.env.MODEL,
      neurons: 0,
      finalized: false,
      lastDigitAt: 0,
      alarm: null,
      alarmAt: 0,
      hardEndAt: now + num(this.env.HARD_MAX_CALL_SECONDS, 240) * 1000 - 12000,
      ttft: [],
      speakingUntil: 0,
      lastReply: "",
      lastReplyComplete: false,
      lastInterrupt: null,
      covered: [],
      flags: [],
      alerted: [],
      pendingFlags: [],
      optOut: false,
      bridge: "none",
      bridgeId: null,
      bridgeReason: "",
      origin: /^https?:\/\/[\w.:-]+$/.test(request.headers.get("x-origin") ?? "")
        ? (request.headers.get("x-origin") as string)
        : (this.env.PUBLIC_BASE ?? ""),
      parentLines: [],
      extractedAtTurn: 0,
      finalWritten: false,
      stats: { prompts: 0, echoes: 0, resumes: 0, backchannel: 0, gibberish: 0, flags: 0 },
    };
    await this.save();
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------------------------------------------------------------- state

  private async state(): Promise<CallState> {
    if (!this.s) this.s = (await this.ctx.storage.get<CallState>("s")) ?? null;
    if (!this.s) throw new Error("no call state");
    return this.s;
  }

  private async save(): Promise<void> {
    if (this.s) await this.ctx.storage.put("s", this.s);
  }

  private send(msg: Record<string, unknown>): void {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // socket already closing
      }
    }
  }

  private async schedule(kind: "silence" | "end", inMs: number): Promise<void> {
    const s = await this.state();
    const at = Date.now() + inMs;
    if (at < s.hardEndAt || Date.now() >= s.hardEndAt) {
      s.alarm = kind;
      s.alarmAt = at;
      await this.ctx.storage.setAlarm(at);
    } else {
      s.alarm = "hard";
      s.alarmAt = s.hardEndAt;
      await this.ctx.storage.setAlarm(s.hardEndAt);
    }
  }

  private async clearAlarm(): Promise<void> {
    const s = await this.state();
    s.alarm = "hard";
    s.alarmAt = s.hardEndAt;
    await this.ctx.storage.setAlarm(s.hardEndAt);
  }

  /** Queue a D1 write. Never blocks the conversation; finalize waits for the queue. */
  private queue(what: string, fn: () => Promise<unknown>): void {
    this.bg = this.bg.then(async () => {
      try {
        await fn();
      } catch (err) {
        console.error(JSON.stringify({ ev: "d1_write", ok: false, what, error: String(err) }));
      }
    });
  }

  private writeLiveNow(s: CallState): void {
    if (!s.checkinId) return;
    const live = { covered: [...s.covered], flags: s.flags.map((f) => ({ ...f })), turns: s.turns };
    this.queue("live", () => writeLive(this.env.DB, s.callId, live));
  }

  // ---------------------------------------------------------------- protocol

  async webSocketMessage(_ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let msg: Incoming;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)) as Incoming;
    } catch {
      return;
    }
    try {
      if (msg.type !== "setup" && this.setupDone) await this.setupDone.catch(() => {});
      switch (msg.type) {
        case "setup":
          this.setupDone = this.onSetup(msg.callSid ?? null);
          return await this.setupDone;
        case "prompt":
          if (msg.last === false) return;
          return await this.onPrompt(msg.voicePrompt ?? "");
        case "interrupt":
          return await this.onInterrupt(msg.utteranceUntilInterrupt ?? "");
        case "dtmf":
          return await this.onDigit(msg.digit ?? "");
        case "error":
          console.warn(JSON.stringify({ ev: "relay_error", description: msg.description }));
          return;
      }
    } catch (err) {
      console.error(JSON.stringify({ ev: "message_error", type: msg.type, error: String(err) }));
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    await this.finalize();
    try {
      ws.close(code === 1005 ? 1000 : code, "bye");
    } catch {
      // already closed
    }
  }

  async webSocketError(): Promise<void> {
    await this.finalize();
  }

  private async onSetup(callSid: string | null): Promise<void> {
    const s = await this.state();
    if (s.checkinId) {
      const c = await getCheckin(this.env.DB, s.checkinId);
      if (c) {
        s.profile = toProfile(c, await countPriorCalls(this.env.DB, c.id, s.callId));
        s.profile.canBridge = bridgeReady(this.env, c) && !!s.origin;
      }
    }
    const spent = await neuronsToday(this.env.DB, Date.now());
    if (spent >= num(this.env.NEURON_SOFT_BUDGET, 2500)) s.model = this.env.FALLBACK_MODEL;
    if (callSid) this.queue("sid", () => setCallSid(this.env.DB, s.callId, callSid));
    this.queue("status", () => setCallStatus(this.env.DB, s.callId, "in-progress", Date.now()));
    // Twilio already spoke the greeting from TwiML; seed it so the model knows.
    const hello = greeting(s.profile, s.direction);
    s.history = [{ role: "assistant", content: hello }];
    s.lastReply = hello;
    s.lastReplyComplete = true;
    s.speakingUntil = Date.now() + speechMs(hello);
    this.writeLiveNow(s);
    await this.schedule("silence", speechMs(hello) + num(this.env.SILENCE_MS, 9000));
    await this.save();
  }

  private async onPrompt(utterance: string): Promise<void> {
    const s = await this.state();
    if (s.phase !== "talk") return;
    const now = Date.now();
    s.stats.prompts++;
    const intent = classify(utterance);
    const agentSpeaking = now < s.speakingUntil;
    const overlap = echoOverlap(utterance, s.lastReply);
    const echo = overlap >= 0.7;
    const backchannel = isBackchannel(utterance);
    const recent = s.lastInterrupt && now - s.lastInterrupt.at < 5000 ? s.lastInterrupt : null;
    // A short "yes" to "shall I ring Priya?" is an answer, never a backchannel to skip.
    const bridgeAnswer = s.bridge === "offered" || s.bridge === "asked" ? (echo ? null : consent(utterance)) : null;
    console.log(
      JSON.stringify({
        ev: "prompt",
        call: s.callId,
        turn: s.turns,
        words: utterance.trim().split(/\s+/).filter(Boolean).length,
        intent,
        agentSpeaking,
        overlap: Math.round(overlap * 100) / 100,
        backchannel,
        ...(this.env.DEBUG_TRANSCRIPTS === "1" ? { text: utterance.slice(0, 200) } : {}),
      }),
    );

    // A false barge-in (June's own voice through a speakerphone, an "mm-hm", line noise) cut June
    // off. Finish her sentence instead of answering it.
    if (recent && !bridgeAnswer && (echo || backchannel || intent === "gibberish")) {
      const rest = recent.full.slice(recent.heard.length).trim();
      if (rest && recent.full.startsWith(recent.heard)) {
        this.cancelActive();
        s.stats.resumes++;
        s.lastInterrupt = null;
        const last = [...s.history].reverse().find((m) => m.role === "assistant");
        if (last) last.content = recent.full;
        await this.clearAlarm();
        this.send({ type: "text", token: rest, last: true });
        s.speakingUntil = now + speechMs(rest);
        s.lastReply = recent.full;
        await this.schedule("silence", speechMs(rest) + num(this.env.SILENCE_MS, 9000));
        return this.save();
      }
    }
    if (echo) {
      s.stats.echoes++;
      return this.save();
    }
    if (backchannel && agentSpeaking && !bridgeAnswer) {
      s.stats.backchannel++;
      return this.save();
    }

    this.cancelActive();
    await this.clearAlarm();
    s.silence = 0;
    if (intent === "gibberish") {
      s.gibberish++;
      s.stats.gibberish++;
      return this.speak(pick(linesFor(s.profile).crackle, s.gibberish - 1));
    }
    const text = tidy(utterance).slice(0, 400);
    s.parentLines.push(text);
    s.history.push({ role: "user", content: text });
    s.turns++;

    if (intent === "optout" && s.profile && s.checkinId) {
      s.optOut = true;
      s.flags = mergeFlags(s.flags, [{ kind: "other", detail: "Asked June to stop calling", urgent: false }]);
      const id = s.checkinId;
      this.queue("optout", () => setActive(this.env.DB, id, false));
      this.writeLiveNow(s);
      return this.speak(linesFor(s.profile).optOut, true);
    }

    // Red flags are caught as they are said and written at once, before any model call.
    const flags = redFlags(text);
    if (flags.length) {
      s.stats.flags += flags.length;
      s.flags = mergeFlags(s.flags, flags);
      this.writeLiveNow(s);
      console.log(JSON.stringify({ ev: "red_flag", call: s.callId, kinds: flags.map((f) => f.kind) }));
    }

    // June offered to ring the family: the parent's yes dials them and patches them in.
    if (s.profile && (s.bridge === "offered" || s.bridge === "asked")) {
      const answer = consent(text);
      if (answer === "yes") return this.startBridge(s, s.profile);
      if (answer === null && s.bridge === "offered") {
        s.bridge = "asked";
        return this.speak(bridgeLines(s.profile.lang, s.profile.familyName, s.profile.emergency).askAgain);
      }
      s.bridge = "declined";
    }

    if (flags.length) {
      const fresh = flags.filter((f) => f.emergency && !s.alerted.includes(f.kind));
      if (fresh.length && s.profile) {
        const first = fresh[0] as Flag;
        s.alerted.push(...fresh.map((f) => f.kind));
        s.pendingFlags = fresh.map((f) => f.detail.toLowerCase());
        const offer = s.profile.canBridge && s.bridge === "none";
        if (offer) {
          s.bridge = "offered";
          s.bridgeReason = familyReason(first.kind);
        }
        return this.speak(
          safetyLine(
            first.kind,
            s.profile.parentName,
            s.profile.familyName,
            s.profile.emergency,
            s.profile.cc,
            s.profile.lang,
            offer,
          ),
        );
      }
      if (fresh.length) {
        s.alerted.push(...fresh.map((f) => f.kind));
        return this.speak(
          "That sounds serious. If you're hurt or it's happening now, please hang up and call your local emergency number straight away.",
        );
      }
    }

    if (s.profile) {
      const before = s.covered.length;
      const touched = touchedItems(text, s.lastReply, s.profile.checklist);
      for (const k of touched) if (!s.covered.includes(k)) s.covered.push(k);
      if (s.covered.length !== before || s.turns === 1) this.writeLiveNow(s);
      if (s.turns - s.extractedAtTurn >= 3) {
        s.extractedAtTurn = s.turns;
        this.midCallSummary(s);
      }
    }

    const elapsed = (now - s.startedAt) / 1000;
    const wrapAt = num(this.env.WRAP_SECONDS, 180);
    const remaining = s.profile ? s.profile.checklist.filter((k) => !s.covered.includes(k)) : [];
    const wrap =
      intent === "goodbye" ||
      s.turns >= MAX_TURNS ||
      (elapsed >= wrapAt && (remaining.length === 0 || elapsed >= wrapAt + 30));
    return this.respond(wrap);
  }

  private async onInterrupt(heard: string): Promise<void> {
    const s = await this.state();
    const wasStreaming = !!this.active;
    this.cancelActive();
    const now = Date.now();
    s.speakingUntil = now;
    // Keep only what the parent actually heard, so June never "remembers" saying the rest.
    for (let i = s.history.length - 1; i >= 0; i--) {
      const m = s.history[i];
      if (m?.role !== "assistant") continue;
      const kept = tidy(heard);
      s.lastInterrupt =
        s.lastReplyComplete && !wasStreaming && kept ? { at: now, full: tidy(m.content), heard: kept } : null;
      console.log(
        JSON.stringify({
          ev: "interrupt",
          call: s.callId,
          heardWords: kept ? kept.split(" ").length : 0,
          wasStreaming,
        }),
      );
      if (kept) m.content = `${kept}...`;
      else s.history.splice(i, 1);
      break;
    }
    if (s.phase === "ending") await this.schedule("end", 1200);
    else await this.clearAlarm();
    await this.save();
  }

  /** Keypad: 0 or # asks June to repeat herself (handy for hard-of-hearing parents). */
  private async onDigit(digit: string): Promise<void> {
    const s = await this.state();
    const now = Date.now();
    if (s.phase !== "talk" || !/^[0-9*#]$/.test(digit) || now - s.lastDigitAt < 1500) return;
    s.lastDigitAt = now;
    this.cancelActive();
    await this.clearAlarm();
    const again = s.lastReply || "Hello, it's June.";
    return this.speak(`${linesFor(s.profile).again} ${again}`);
  }

  async alarm(): Promise<void> {
    const s = await this.state();
    const kind = s.alarm;
    s.alarm = null;
    console.log(JSON.stringify({ ev: "alarm", call: s.callId, kind, lateMs: Date.now() - s.alarmAt }));
    if (kind === "end") return this.hangUp("goodbye");
    if (kind === "hard") {
      this.cancelActive();
      if (s.phase === "talk") return this.speak(linesFor(s.profile).timeUp, true);
      return this.hangUp("time-limit");
    }
    if (kind !== "silence" || s.phase !== "talk" || this.active) return this.save();
    s.silence++;
    if (s.silence >= 3) return this.speak(linesFor(s.profile).lostLine, true);
    return this.speak(pick(linesFor(s.profile).nudge, s.silence - 1));
  }

  // ---------------------------------------------------------------- speaking

  private cancelActive(): void {
    if (this.active) {
      this.active.cancel();
      this.active = null;
    }
  }

  private async speak(text: string, thenEnd = false): Promise<void> {
    const s = await this.state();
    this.send({ type: "text", token: text, last: true });
    s.history.push({ role: "assistant", content: text });
    s.lastReply = text;
    s.lastReplyComplete = true;
    s.speakingUntil = Date.now() + speechMs(text);
    if (thenEnd) {
      s.phase = "ending";
      await this.schedule("end", speechMs(text) + 400);
    } else {
      await this.schedule("silence", speechMs(text) + num(this.env.SILENCE_MS, 9000));
    }
    await this.save();
  }

  private async respond(wrap: boolean): Promise<void> {
    const s = await this.state();
    if (wrap) s.phase = "ending";
    const remaining = s.profile ? s.profile.checklist.filter((k) => !s.covered.includes(k)) : [];
    const messages: Msg[] = [
      {
        role: "system",
        content: systemPrompt(s.profile, {
          remaining,
          turn: s.turns,
          elapsedSec: (Date.now() - s.startedAt) / 1000,
          flagged: s.pendingFlags,
          direction: s.direction,
        }),
      },
      ...s.history.slice(-HISTORY_WINDOW),
    ];
    if (wrap) messages.push({ role: "system", content: wrapUpDirective(s.profile, s.direction) });
    s.pendingFlags = [];

    const id = ++this.seq;
    const opts = { maxTokens: wrap ? 100 : 80, temperature: 0.7 };
    const fallbackModel = this.env.FALLBACK_MODEL;
    const stream: Hedged = hedge(
      () => streamChat(this.env, s.model, messages, opts),
      () => streamChat(this.env, fallbackModel, messages, opts),
      s.model === fallbackModel ? 60_000 : num(this.env.HEDGE_MS, 1500),
    );
    this.active = { id, cancel: () => stream.cancel() };
    const reply: Msg = { role: "assistant", content: "" };
    s.history.push(reply);
    s.lastReplyComplete = false;

    const t0 = Date.now();
    const filter = new SpokenFilter();
    let text = "";
    let failed = false;
    const filler = setTimeout(
      () => {
        if (this.active?.id !== id || text) return;
        text = pick(linesFor(s.profile).fillers, s.turns);
        reply.content = text;
        s.ttft.push(Date.now() - t0);
        this.send({ type: "text", token: text, last: false });
      },
      num(this.env.FILLER_MS, 1100),
    );
    let modelFirst = 0;
    try {
      for await (const token of stream.tokens) {
        if (this.active?.id !== id) break;
        const clean = filter.push(token);
        if (!clean) continue;
        if (!text.trim() && !clean.trim()) continue;
        if (!modelFirst) {
          modelFirst = Date.now() - t0;
          clearTimeout(filler);
          console.log(JSON.stringify({ ev: "ttft", ms: modelFirst, model: stream.winner(), call: s.callId }));
          if (!text) s.ttft.push(modelFirst);
        }
        text += clean;
        reply.content = text;
        this.send({ type: "text", token: clean, last: false });
      }
    } catch (err) {
      failed = true;
      console.error(JSON.stringify({ ev: "llm_error", error: String(err), call: s.callId }));
    }
    clearTimeout(filler);
    const u = stream.usages();
    const spent = neurons(s.model, u.primary) + (u.fallback ? neurons(fallbackModel, u.fallback) : 0);
    s.neurons += spent;

    if (this.active?.id !== id) return this.save();
    this.active = null;

    const isFiller = linesFor(s.profile).fillers.includes(text);
    if (failed || !text.trim() || isFiller) {
      const fallback = wrap ? linesFor(s.profile).timeUp : linesFor(s.profile).modelDown;
      this.send({ type: "text", token: (text ? " " : "") + fallback, last: true });
      text = `${text} ${fallback}`;
    } else {
      this.send({ type: "text", token: "", last: true });
    }
    reply.content = tidy(text);
    s.lastReply = reply.content;
    s.lastReplyComplete = true;
    s.speakingUntil = Date.now() + speechMs(text);

    if (s.phase === "ending") await this.schedule("end", speechMs(text) + 500);
    else await this.schedule("silence", speechMs(text) + num(this.env.SILENCE_MS, 9000));
    await this.save();
  }

  /**
   * The parent said yes: ring the family member now (they hear why, and press 1 to join), then
   * June says she is connecting and ends the relay session. Twilio asks /twilio/after for what
   * comes next, and the parent waits in a conference the family member joins.
   */
  private async startBridge(s: CallState, p: Profile): Promise<void> {
    const lines = bridgeLines(p.lang, p.familyName, p.emergency);
    const c = s.checkinId ? await getCheckin(this.env.DB, s.checkinId) : null;
    const r = c
      ? await placeBridge(this.env, c, s.callId, s.origin, s.bridgeReason || "asked for you", Date.now())
      : ({ ok: false, error: "no check-in" } as const);
    console.log(JSON.stringify({ ev: "bridge", call: s.callId, ok: r.ok, error: r.ok ? null : r.error }));
    if (!r.ok) {
      s.bridge = "failed";
      s.flags = mergeFlags(s.flags, [
        { kind: "other", detail: `June couldn't reach ${p.familyName} to connect them`, urgent: true },
      ]);
      this.writeLiveNow(s);
      return this.speak(lines.failed);
    }
    s.bridge = "dialing";
    s.bridgeId = r.bridgeId;
    s.flags = mergeFlags(s.flags, [
      { kind: "other", detail: `Asked June to ring ${p.familyName}; June rang them to connect the call`, urgent: true },
    ]);
    this.writeLiveNow(s);
    return this.speak(lines.dialing, true);
  }

  private async hangUp(reason: string): Promise<void> {
    const s = await this.state();
    if (s.phase === "ended") return;
    s.phase = "ended";
    const bridging = s.bridge === "dialing" && s.bridgeId;
    this.send({
      type: "end",
      handoffData: JSON.stringify(
        bridging ? { reason: "bridge", bridge: s.bridgeId, turns: s.turns } : { reason, turns: s.turns },
      ),
    });
    await this.save();
    await this.finalize();
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, "call ended");
      } catch {
        // already closed
      }
    }
  }

  // ---------------------------------------------------------------- summary

  /** Every few turns a cheap model pass writes a partial summary, so a dropped call still reports. */
  private midCallSummary(s: CallState): void {
    if (!s.checkinId || !s.profile) return;
    const snap = { ...s, history: [...s.history], covered: [...s.covered], flags: [...s.flags] };
    this.queue("partial", async () => {
      const x = await this.summarize(snap, this.env.FALLBACK_MODEL, "mid-call");
      s.neurons += x.neurons;
      if (s.finalWritten || !x.summary) return;
      await writeSummary(this.env.DB, s.callId, { ...x.summary, partial: true }, null);
      if (s.checkinId && x.summary.followUps.length)
        await remember(this.env.DB, s.checkinId, x.summary.followUps, null);
    });
  }

  private async finalize(): Promise<void> {
    // A hang-up can arrive while setup is still reading D1 (an answer-and-drop). Let setup finish
    // first, or this call would be finalised without its profile and leave no summary.
    if (this.setupDone) await this.setupDone.catch(() => {});
    const s = await this.state().catch(() => null);
    if (!s || s.finalized) return;
    s.finalized = true;
    this.cancelActive();
    await this.ctx.storage.deleteAlarm();
    await this.save();
    for (let p = this.bg; ; p = this.bg) {
      await p;
      if (p === this.bg) break;
    }
    const now = Date.now();
    const seconds = Math.round((now - s.startedAt) / 1000);
    let summary: Summary | null = null;
    try {
      if (s.checkinId && s.profile) {
        if (s.turns > 0) {
          const spent = await neuronsToday(this.env.DB, now);
          const model =
            spent >= num(this.env.NEURON_SOFT_BUDGET, 2500)
              ? this.env.FALLBACK_MODEL
              : (this.env.SUMMARY_MODEL ?? this.env.MODEL);
          const x = await this.summarize(s, model, "final");
          s.neurons += x.neurons;
          summary = x.summary ?? fallbackSummary(s.profile.checklist, s, s.parentLines);
        } else {
          summary = fallbackSummary(s.profile.checklist, s, []);
          summary.headline = "Answered, but no conversation (maybe voicemail)";
        }
        const streak = medsStreak(summary, await earlierSummaries(this.env.DB, s.checkinId, s.callId));
        if (streak >= 3) {
          summary.flags = mergeFlags(
            [{ kind: "missed_meds", detail: `Medicines missed ${streak} days running`, urgent: true }],
            summary.flags,
          );
          summary.urgent = true;
        }
        s.finalWritten = true;
        await writeSummary(this.env.DB, s.callId, summary, seconds);
        await remember(this.env.DB, s.checkinId, summary.followUps, summary.opener);
      }
      if (s.direction === "in") await setCallStatus(this.env.DB, s.callId, "completed", now, seconds);
      else {
        const row = await getCall(this.env.DB, s.callId);
        if (row && row.seconds == null) await setCallStatus(this.env.DB, s.callId, "completed", now, seconds);
      }
    } catch (err) {
      console.error(JSON.stringify({ ev: "summary_write", ok: false, call: s.callId, error: String(err) }));
    }
    try {
      if (s.neurons > 0) await addNeurons(this.env.DB, now, s.neurons);
    } catch (err) {
      console.error(JSON.stringify({ ev: "neurons_write", ok: false, error: String(err) }));
    }
    console.log(
      JSON.stringify({
        ev: "call_end",
        call: s.callId,
        direction: s.direction,
        turns: s.turns,
        ...s.stats,
        covered: s.covered.length,
        of: s.profile?.checklist.length ?? 0,
        urgent: summary?.urgent ?? false,
        neurons: Math.round(s.neurons),
        ttft: s.ttft,
        seconds,
      }),
    );
    await this.ctx.storage.deleteAll();
    this.s = null;
  }

  private async summarize(
    s: CallState,
    model: string,
    phase: string,
  ): Promise<{ summary: Summary | null; neurons: number }> {
    const p = s.profile;
    if (!p) return { summary: null, neurons: 0 };
    const transcript = s.history
      .filter((m) => m.role !== "system")
      .map((m) => `${m.role === "user" ? "Parent" : "June"}: ${m.content}`)
      .join("\n")
      .slice(-7000);
    try {
      const { text, usage } = await complete(
        this.env,
        model,
        [
          {
            role: "system",
            content: `You write a short check-in summary for ${p.familyName} about a phone call between June (an automated check-in voice) and ${p.parentName}. Reply with JSON only, no prose.
Checklist items: ${p.checklist.join(", ")}
Keys:
"headline": one plain, kind sentence for the family, at most 20 words.
"items": an object with each checklist item as a key, each {"status": "ok" | "concern" | "not_discussed", "note": at most 15 words}.
"mood": {"label": "good" | "okay" | "low" | "unclear", "note": at most 12 words}.
"quotes": up to 2 short exact phrases ${p.parentName} said that the family would like to hear.
"flags": list of {"kind": "fall" | "chest_pain" | "breathing" | "stroke" | "confusion" | "distress" | "missed_meds" | "other", "detail": short, "urgent": true or false}; only real concerns; urgent if the family should act today.
"message": a message ${p.parentName} asked to pass on to the family, or null.
"followUps": up to 3 short notes about ${p.parentName}'s life worth remembering for next time, 3 to 8 words each, written as plain facts in ${p.parentName}'s own words, not questions. Only things ${p.parentName} actually said; [] if none. Leave out the checklist items themselves.
"opener": one warm, short question June can open the next call with, about something ${p.parentName} mentioned, or null.
Use only what ${p.parentName} actually said. Never invent anything. Never give medical advice.${
              p.lang === "en"
                ? ""
                : `\nThe call was in ${LANG_META[p.lang].name}. Write every value in English for the family (translate what ${p.parentName} said, quotes included), except "opener", which must be in ${LANG_META[p.lang].name}, because June will say it.`
            }`,
          },
          { role: "user", content: transcript },
        ],
        380,
      );
      const parsed = parseJsonObject(text);
      const summary = parsed
        ? normalizeSummary(parsed, p.checklist, { flags: s.flags, covered: s.covered, parentLines: s.parentLines })
        : null;
      if (summary) summary.source = "model";
      console.log(JSON.stringify({ ev: "summary", phase, call: s.callId, parsed: !!parsed, model }));
      return { summary, neurons: neurons(model, usage) };
    } catch (err) {
      console.error(JSON.stringify({ ev: "summary", phase, ok: false, call: s.callId, error: String(err) }));
      return { summary: null, neurons: 0 };
    }
  }
}

/** What the family hears on the bridge call: "On their check-in call just now they ...". */
function familyReason(kind: FlagKind): string {
  switch (kind) {
    case "fall":
      return "mentioned a fall";
    case "chest_pain":
      return "mentioned chest pain";
    case "breathing":
      return "mentioned trouble breathing";
    case "stroke":
      return "mentioned what could be stroke signs";
    case "distress":
      return "said they're having a really hard time and need you";
    default:
      return "said something worrying";
  }
}
