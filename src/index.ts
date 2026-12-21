// Worker entry. Pages for families and judges, a small JSON API, the Twilio webhooks
// (inbound voice, outbound status), the Conversation Relay WebSocket, and a cron that places
// scheduled check-ins and purges demo data.

import { ITEM_KEYS, type ItemKey, isItemKey, type Summary } from "./care";
import { phoneKey, randomToken, seal, sha256Hex } from "./crypto";
import { bridgeReady, idleMessage, placeCall, relayVoice, toProfile } from "./dial";
import { coreMissing, type Env, num, outboundMissing } from "./env";
import { recordingCallback } from "./film";
import { makeChallenge, verifyPow } from "./guard";
import { bridgeLines, isLang, LANG_META, type Lang } from "./lang";
import { dashboardPage, homePage, setupPage } from "./pages";
import { greeting, HINTS, LINES } from "./persona";
import { checkPhone } from "./phone";
import { isDue, localClock } from "./schedule";
import {
  bridgeInfo,
  bump,
  type CallRow,
  type Checkin,
  callsFor,
  checkinByDash,
  checkinByPhone,
  claimChallenge,
  countActiveFamily,
  countPriorCalls,
  deleteCheckin,
  familyCheckins,
  getCall,
  getCheckin,
  insertCall,
  insertCheckin,
  markScheduled,
  neuronsToday,
  purge,
  setActive,
  setCallStatus,
  utcDay,
  writeBridgeInfo,
  writeSummary,
} from "./store";
import {
  hangupTwiml,
  holdTwiml,
  isFilmNumber,
  joinTwiml,
  parentBridgeTwiml,
  relayTwiml,
  roomName,
  sayTwiml,
  signWsToken,
  updateCall,
  validTwilioRequest,
  verifyWsToken,
} from "./twilio";

export { CheckinSession } from "./session";

/**
 * Uptime and spend check, polled by .github/workflows/uptime.yml (scripts/smoke.mjs). Proves D1
 * answers and shows today's use against the caps. Counts only: no numbers, names or secrets.
 */
async function health(env: Env): Promise<Response> {
  const base = {
    model: env.MODEL,
    mode: env.LLM_MODE ?? "live",
    signed: Boolean(env.TWILIO_AUTH_TOKEN),
    outbound: outboundMissing(env).length === 0 && coreMissing(env).length === 0,
  };
  const headers = { "cache-control": "no-store" };
  const day = utcDay(Date.now());
  try {
    const { results } = await env.DB.prepare(
      "SELECT key, n FROM usage WHERE day = ?1 AND key IN ('out', 'out_cents', 'in', 'in:unverified', 'neurons')",
    )
      .bind(day)
      .all<{ key: string; n: number }>();
    const n = (k: string) => results.find((r) => r.key === k)?.n ?? 0;
    const today = {
      day,
      outbound: n("out"),
      outboundCap: num(env.MAX_OUTBOUND_DAY, 20),
      reservedCents: n("out_cents"),
      budgetCents: num(env.OUTBOUND_BUDGET_CENTS, 600),
      inbound: n("in"),
      inboundCap: num(env.MAX_INBOUND_DAY, 8),
      unsignedInbound: n("in:unverified"),
      neurons: Math.round(n("neurons") / 10),
      neuronBudget: num(env.NEURON_BUDGET, 4000),
    };
    return Response.json({ ok: true, ...base, db: true, today }, { headers });
  } catch (err) {
    console.error(JSON.stringify({ ev: "health", ok: false, error: String(err) }));
    return Response.json({ ok: false, ...base, db: false }, { status: 503, headers });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const p = url.pathname;
    const m = request.method;
    try {
      if (p === "/" && m === "GET") return html(homePage(env));
      if (p === "/setup" && m === "GET") return html(setupPage(env));
      if (p.startsWith("/d/") && m === "GET") return html(dashboardPage(env));
      if (p === "/health") return health(env);
      if (p === "/api/status" && m === "GET") return status(env);
      if (p === "/api/challenge" && m === "GET") return challenge(env);
      if (p === "/api/demo" && m === "POST") return createDemo(request, env, url);
      if (p === "/api/checkins" && m === "POST") return createFamily(request, env);
      const d = /^\/api\/d\/([\w-]{16,40})(?:\/(call|pause|resume))?$/.exec(p);
      if (d?.[1]) return dash(request, env, url, d[1], d[2] ?? null);
      if (p.startsWith("/twilio/")) {
        const hook = TWILIO_HOOKS[p];
        if (!hook) return new Response("Not found", { status: 404 });
        if (m !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
        return hook(request, env, url, ctx);
      }
      if (p === "/ws") return ws(request, env, url);
      return new Response("Not found", { status: 404 });
    } catch (err) {
      console.error(JSON.stringify({ ev: "unhandled", path: p, error: String(err) }));
      return Response.json(
        { ok: false, error: "Something went wrong on our side. Please try again." },
        { status: 500 },
      );
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runSchedule(env, Date.now()));
  },
} satisfies ExportedHandler<Env>;

// ---------------------------------------------------------------- helpers

function html(body: string): Response {
  return new Response(body, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy":
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}

function xml(body: string, code = 200): Response {
  return new Response(body, { status: code, headers: { "content-type": "text/xml; charset=utf-8" } });
}

function fail(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ ok: false, error, ...extra }, { status });
}

/** Form fields of a webhook; a missing or malformed body is just empty (then the signature fails: 403). */
async function formParams(request: Request): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  try {
    const form = await request.formData();
    for (const [k, v] of form.entries()) if (typeof v === "string") out[k] = v;
  } catch {
    // not a form body
  }
  return out;
}

function clean(v: unknown, max: number): string {
  return typeof v === "string"
    ? v
        .replace(/[^\P{Cc}]|[<>{}[\]\\]/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";
}

function cleanName(v: unknown): string {
  const s = clean(v, 30);
  return /^[\p{L}][\p{L}' .-]{0,29}$/u.test(s) ? s : "";
}

// ---------------------------------------------------------------- API

function status(env: Env): Response {
  const missing = outboundMissing(env);
  return Response.json({
    outbound: missing.length === 0 && coreMissing(env).length === 0,
    message: missing.length ? idleMessage(env) : null,
    phone: env.PHONE_NUMBER ?? null,
    powBits: num(env.POW_BITS, 16),
  });
}

async function challenge(env: Env): Promise<Response> {
  if (!env.WS_SECRET) return fail(503, "Not configured.");
  const c = await makeChallenge(env.WS_SECRET, num(env.POW_BITS, 16), Date.now());
  return Response.json({ challenge: c }, { headers: { "cache-control": "no-store" } });
}

interface FormIn {
  phone?: unknown;
  parentName?: unknown;
  familyName?: unknown;
  level?: unknown;
  checklist?: unknown;
  enjoys?: unknown;
  opener?: unknown;
  notes?: unknown;
  pretendHistory?: unknown;
  missedMeds?: unknown;
  consent?: unknown;
  website?: unknown;
  challenge?: unknown;
  solution?: unknown;
  callTime?: unknown;
  tz?: unknown;
  familyPhone?: unknown;
  lang?: unknown;
}

type Parsed =
  | {
      ok: true;
      e164: string;
      iso: string;
      parentName: string;
      familyName: string;
      level: "simple" | "everyday";
      checklist: ItemKey[];
      enjoys: string[];
      opener: string | null;
      notes: string | null;
      familyE164: string | null;
      lang: Lang;
    }
  | { ok: false; error: string; field?: string };

function parseForm(b: FormIn): Parsed {
  const phone = checkPhone(typeof b.phone === "string" ? b.phone : "");
  if (!phone.ok) return { ok: false, error: phone.reason, field: "phone" };
  const parentName = cleanName(b.parentName);
  if (!parentName) return { ok: false, error: "Add the parent's first name (letters only).", field: "parentName" };
  const familyName = cleanName(b.familyName);
  if (!familyName) return { ok: false, error: "Add your first name (letters only).", field: "familyName" };
  const checklist = Array.isArray(b.checklist) ? (b.checklist.filter(isItemKey) as ItemKey[]) : [];
  if (!checklist.length) return { ok: false, error: "Pick at least one thing to ask about.", field: "checklist" };
  const enjoys = clean(b.enjoys, 160)
    .split(/,|;| and /)
    .map((x) => x.trim())
    .filter((x) => x.length > 1)
    .slice(0, 4);
  const lang: Lang = isLang(b.lang) ? b.lang : "en";
  let familyE164: string | null = null;
  if (typeof b.familyPhone === "string" && b.familyPhone.trim()) {
    const fam = checkPhone(b.familyPhone);
    if (!fam.ok) return { ok: false, error: fam.reason, field: "familyPhone" };
    if (fam.e164 === phone.e164) {
      return { ok: false, error: "The family number must be different from the parent's.", field: "familyPhone" };
    }
    familyE164 = fam.e164;
  }
  // A typed opener is English; in Hindi or Spanish June opens with her own words instead.
  let opener = lang === "en" ? clean(b.opener, 140) || null : null;
  if (opener && !/[?]$/.test(opener)) opener = `${opener.replace(/[.!]+$/, "")}?`;
  return {
    ok: true,
    e164: phone.e164,
    iso: phone.country.iso,
    parentName,
    familyName,
    level: b.level === "simple" ? "simple" : "everyday",
    checklist: ITEM_KEYS.filter((k) => checklist.includes(k)),
    enjoys,
    opener,
    notes: clean(b.notes, 200) || null,
    familyE164,
    lang,
  };
}

/** Honeypot, consent, then the proof-of-work (single use). */
async function botCheck(env: Env, b: FormIn, now: number): Promise<string | null> {
  if (typeof b.website === "string" && b.website.trim()) return "Bot check failed.";
  if (b.consent !== true) return "Please confirm the number is yours (or you have permission) to receive the call.";
  if (!env.WS_SECRET) return "Not configured.";
  const r = await verifyPow(env.WS_SECRET, String(b.challenge ?? ""), String(b.solution ?? ""), {
    bits: num(env.POW_BITS, 16),
    minMs: num(env.POW_MIN_MS, 3000),
    maxMs: 30 * 60 * 1000,
    now,
  });
  if (!r.ok) {
    console.warn(JSON.stringify({ ev: "bot_check", ok: false, reason: r.reason }));
    return r.reason === "too fast"
      ? "That was very quick. Please wait a moment and try again."
      : "Bot check failed. Reload the page and try again.";
  }
  if (!(await claimChallenge(env.DB, r.nonce, now)))
    return "That form was already used. Reload the page and try again.";
  return null;
}

async function newCheckin(
  env: Env,
  f: Extract<Parsed, { ok: true }>,
  kind: "demo" | "family",
  now: number,
  extra: { callTime?: string | null; tz?: string | null },
): Promise<{ checkin: Checkin; token: string }> {
  const token = randomToken(18);
  const checkin: Checkin = {
    id: randomToken(12),
    kind,
    phoneEnc: await seal(env.DATA_KEY as string, f.e164),
    phoneKey: await phoneKey(env.HASH_SALT as string, f.e164),
    phoneHint: f.e164.slice(-2),
    country: f.iso,
    parentName: f.parentName,
    familyName: f.familyName,
    level: f.level,
    checklist: f.checklist,
    enjoys: f.enjoys,
    notes: f.notes,
    opener: f.opener,
    memory: [],
    callTime: extra.callTime ?? null,
    tz: extra.tz ?? null,
    active: true,
    lastScheduledDay: null,
    createdAt: now,
    expiresAt: kind === "demo" ? now + 24 * 3600 * 1000 : null,
    familyPhoneEnc: f.familyE164 ? await seal(env.DATA_KEY as string, f.familyE164) : null,
    lang: f.lang,
  };
  await insertCheckin(env.DB, checkin, await sha256Hex(token));
  return { checkin, token };
}

/** Made-up earlier calls so a judge's very first call already shows memory and the medicines streak. */
async function seedHistory(env: Env, c: Checkin, missedMeds: boolean, now: number): Promise<void> {
  for (const daysAgo of [2, 1]) {
    const items: Summary["items"] = {};
    for (const k of c.checklist) items[k] = { status: "ok", note: "Sample: all fine." };
    if (missedMeds && c.checklist.includes("medicines")) {
      items.medicines = { status: "concern", note: "Sample: forgot the evening tablets." };
    }
    const summary: Summary = {
      headline: "Sample earlier call, made up for the demo",
      items,
      mood: { label: "good", note: "Sample" },
      quotes: [],
      flags: [],
      message: null,
      followUps: [],
      opener: null,
      urgent: false,
      source: "sample",
    };
    const at = now - daysAgo * 86_400_000;
    await insertCall(env.DB, {
      id: randomToken(16),
      checkinId: c.id,
      direction: "outbound",
      phoneKey: c.phoneKey,
      status: "completed",
      createdAt: at,
      endedAt: at + 150_000,
      seconds: 150,
      sample: true,
      summary,
    });
  }
}

async function readJson(request: Request): Promise<FormIn | null> {
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return null;
  const text = await request.text();
  if (text.length > 4000) return null;
  try {
    return JSON.parse(text) as FormIn;
  } catch {
    return null;
  }
}

async function ipKey(env: Env, request: Request): Promise<string> {
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-real-ip") ?? "local";
  return (await sha256Hex(`${env.HASH_SALT}:ip:${ip}`)).slice(0, 24);
}

async function createDemo(request: Request, env: Env, url: URL): Promise<Response> {
  const now = Date.now();
  if (coreMissing(env).length) return fail(503, "Not configured.");
  if (outboundMissing(env).length) return fail(503, idleMessage(env), { code: "outbound_off" });
  const b = await readJson(request);
  if (!b) return fail(400, "Bad request.");
  const f = parseForm(b);
  if (!f.ok) return fail(400, f.error, { field: f.field });
  const bot = await botCheck(env, b, now);
  if (bot) return fail(400, bot);
  const { checkin, token } = await newCheckin(env, f, "demo", now, {});
  if (b.pretendHistory === true) await seedHistory(env, checkin, b.missedMeds === true, now);
  const r = await placeCall(env, checkin, url.origin, now, { ipKey: await ipKey(env, request) });
  if (!r.ok) {
    await deleteCheckin(env.DB, checkin.id);
    return fail(r.status, r.error, { code: r.code });
  }
  return Response.json({ ok: true, dash: token, callId: r.callId });
}

async function createFamily(request: Request, env: Env): Promise<Response> {
  const now = Date.now();
  if (coreMissing(env).length) return fail(503, "Not configured.");
  const b = await readJson(request);
  if (!b) return fail(400, "Bad request.");
  const f = parseForm(b);
  if (!f.ok) return fail(400, f.error, { field: f.field });
  const callTime = typeof b.callTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.callTime) ? b.callTime : null;
  if (!callTime) return fail(400, "Pick a time for the daily call.", { field: "callTime" });
  const tz = typeof b.tz === "string" && validTz(b.tz) ? b.tz : null;
  if (!tz) return fail(400, "Pick the parent's time zone.", { field: "tz" });
  const bot = await botCheck(env, b, now);
  if (bot) return fail(400, bot);
  if ((await countActiveFamily(env.DB)) >= num(env.MAX_ACTIVE_FAMILY, 10)) {
    return fail(503, "Porchlight is full during the pilot. Please try the demo instead.");
  }
  const pk = await phoneKey(env.HASH_SALT as string, f.e164);
  const existing = await checkinByPhone(env.DB, pk);
  if (existing?.kind === "family" && existing.active) {
    return fail(409, "That number already has a daily check-in. Use its dashboard link.");
  }
  const { token } = await newCheckin(env, f, "family", now, { callTime, tz });
  return Response.json({ ok: true, dash: token });
}

function validTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
    return /^[A-Za-z_]+(\/[A-Za-z_+-]+){0,2}$/.test(tz);
  } catch {
    return false;
  }
}

function parseJson<T>(s: string | null): T | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

function publicCall(r: CallRow) {
  return {
    id: r.id,
    direction: r.direction,
    status: r.status,
    createdAt: r.created_at,
    endedAt: r.ended_at,
    seconds: r.seconds,
    urgent: r.urgent === 1,
    sample: r.sample === 1,
    live: parseJson(r.live),
    summary: parseJson(r.summary),
  };
}

async function dash(request: Request, env: Env, url: URL, token: string, action: string | null): Promise<Response> {
  const c = await checkinByDash(env.DB, await sha256Hex(token));
  if (!c) return fail(404, "This dashboard link isn't valid, or the demo data was deleted after 24 hours.");
  const now = Date.now();
  if (request.method === "DELETE" && !action) {
    await deleteCheckin(env.DB, c.id);
    return Response.json({ ok: true, deleted: true });
  }
  if (request.method === "POST" && action === "call") {
    if (!c.active) return fail(400, "Daily calls are paused. Resume them first.");
    const r = await placeCall(env, c, url.origin, now, { ipKey: await ipKey(env, request) });
    return r.ok ? Response.json({ ok: true, callId: r.callId }) : fail(r.status, r.error, { code: r.code });
  }
  if (request.method === "POST" && (action === "pause" || action === "resume")) {
    await setActive(env.DB, c.id, action === "resume");
    return Response.json({ ok: true });
  }
  if (request.method !== "GET" || action) return new Response(null, { status: 405 });
  const calls = await callsFor(env.DB, c.id, 20);
  return Response.json(
    {
      ok: true,
      checkin: {
        kind: c.kind,
        parentName: c.parentName,
        familyName: c.familyName,
        level: c.level,
        checklist: c.checklist,
        enjoys: c.enjoys,
        opener: c.opener,
        memory: c.memory,
        callTime: c.callTime,
        tz: c.tz,
        active: c.active,
        phoneHint: c.phoneHint,
        country: c.country,
        expiresAt: c.expiresAt,
      },
      calls: calls.map(publicCall),
      outbound: outboundMissing(env).length === 0 && coreMissing(env).length === 0,
      phone: env.PHONE_NUMBER ?? null,
    },
    { headers: { "cache-control": "no-store" } },
  );
}

// ---------------------------------------------------------------- Twilio

async function signed(request: Request, env: Env, params: Record<string, string>): Promise<boolean> {
  if (!env.TWILIO_AUTH_TOKEN) return false;
  return validTwilioRequest(env.TWILIO_AUTH_TOKEN, request.url, params, request.headers.get("X-Twilio-Signature"));
}

/**
 * A parent (or anyone) rings the line.
 *
 * Who is calling decides what June knows: the parent's name, the family's notes and every
 * earlier call. So the check-in is looked up only for a request that carries a valid
 * X-Twilio-Signature. Until TWILIO_AUTH_TOKEN is set nobody can prove a request came from
 * Twilio, so an unsigned call is always treated as an unknown number: a friendly chat, no
 * notes, nothing written to any family's dashboard, and its own daily bucket.
 */
async function inbound(request: Request, env: Env, url: URL): Promise<Response> {
  if (coreMissing(env).length) return xml(sayTwiml(LINES.notConfigured));
  const params = await formParams(request);
  const verified = !!env.TWILIO_AUTH_TOKEN;
  if (verified && !(await signed(request, env, params))) {
    console.warn(JSON.stringify({ ev: "bad_signature", path: "/twilio/voice" }));
    return new Response("invalid signature", { status: 403 });
  }
  const now = Date.now();
  const day = utcDay(now);
  const from = params.From ?? "";
  const key = /^\+\d{7,15}$/.test(from) ? await phoneKey(env.HASH_SALT as string, from) : null;
  if ((await neuronsToday(env.DB, now)) >= num(env.NEURON_BUDGET, 4000)) return xml(sayTwiml(LINES.closed));
  // Per-number first, so a caller over their own limit never uses up a shared slot. Unsigned
  // calls count in separate buckets and never touch a real number's counter.
  const tag = verified ? "in" : "in:unverified";
  if (key && (await bump(env.DB, day, `${tag}:${key}`, 1)) > num(env.MAX_CALLS_PER_NUMBER_DAY, 3) + 1) {
    return xml(sayTwiml(LINES.numberCap));
  }
  const cap = verified ? num(env.MAX_INBOUND_DAY, 8) : num(env.MAX_INBOUND_UNVERIFIED_DAY, 8);
  if ((await bump(env.DB, day, tag, 1)) > cap) return xml(sayTwiml(LINES.closed));
  const c = verified && key ? await checkinByPhone(env.DB, key) : null;
  const callId = randomToken(16);
  await insertCall(env.DB, {
    id: callId,
    checkinId: c?.id ?? null,
    direction: "inbound",
    phoneKey: verified ? key : null,
    callSid: verified ? (params.CallSid ?? null) : null,
    status: "in-progress",
    createdAt: now,
  });
  console.log(JSON.stringify({ ev: "inbound", verified, known: !!c }));
  const profile = c ? toProfile(c, await countPriorCalls(env.DB, c.id, callId)) : null;
  const token = await signWsToken(env.WS_SECRET as string, {
    c: callId,
    k: c?.id ?? null,
    d: "in",
    e: Math.floor(now / 1000) + 120,
  });
  const scheme = url.protocol === "http:" ? "ws" : "wss";
  return xml(
    relayTwiml({
      wsUrl: `${scheme}://${url.host}/ws?t=${token}`,
      greeting: greeting(profile, "in"),
      ttsProvider: env.TTS_PROVIDER,
      ...relayVoice(env, c?.lang ?? "en"),
      hints: c ? `${HINTS}, ${c.parentName}, ${c.familyName}` : HINTS,
      action: c && bridgeReady(env, c) ? `${url.origin}/twilio/after?c=${callId}` : undefined,
      recordingCallback:
        verified && isFilmNumber(env.FILM_NUMBERS, from) ? `${url.origin}/twilio/recording` : undefined,
    }),
  );
}

/** Outbound call progress from Twilio's StatusCallback. Settles the cost reservation. */
async function callStatus(request: Request, env: Env, url: URL, ctx: ExecutionContext): Promise<Response> {
  const params = await formParams(request);
  if (!(await signed(request, env, params))) return new Response("invalid signature", { status: 403 });
  const id = url.searchParams.get("c") ?? "";
  const row = await getCall(env.DB, id);
  if (!row) return new Response(null, { status: 204 });
  const now = Date.now();
  const st = params.CallStatus ?? "";
  const duration = params.CallDuration ? Number(params.CallDuration) : null;
  await setCallStatus(env.DB, id, st, now, Number.isFinite(duration) ? duration : null);
  const final = ["completed", "no-answer", "busy", "failed", "canceled"].includes(st);
  if (final && row.reserved_cents > 0 && !row.ended_at) {
    // Unanswered calls are not billed; answered ones cost their minutes, not the worst case.
    const maxMin = Math.ceil(num(env.HARD_MAX_CALL_SECONDS, 240) / 60);
    const usedMin = st === "completed" && duration ? Math.min(Math.ceil(duration / 60), maxMin) : 0;
    const actual = Math.ceil((row.reserved_cents * usedMin) / maxMin);
    ctx.waitUntil(bump(env.DB, utcDay(row.created_at), "out_cents", actual - row.reserved_cents).then(() => {}));
  }
  if (final && st !== "completed" && row.checkin_id && !row.summary) {
    const missedBefore = (await callsFor(env.DB, row.checkin_id, 3)).some(
      (r) => r.id !== id && r.sample === 0 && (r.status === "no-answer" || r.status === "busy"),
    );
    const summary: Summary = {
      headline: st === "failed" ? "The call couldn't be connected" : "Didn't answer",
      items: {},
      mood: { label: "unclear", note: "" },
      quotes: [],
      flags: [
        {
          kind: "no_answer",
          detail: missedBefore ? "Didn't answer twice running" : "Didn't answer this call",
          urgent: missedBefore,
        },
      ],
      message: null,
      followUps: [],
      opener: null,
      urgent: missedBefore,
      source: "status",
    };
    await writeSummary(env.DB, id, summary, 0);
  }
  if (final && row.direction === "bridge") ctx.waitUntil(rescueParent(env, row));
  console.log(JSON.stringify({ ev: "call_status", call: id, status: st, duration }));
  return new Response(null, { status: 204 });
}

// ---------------------------------------------------------------- family bridge

type Hook = (request: Request, env: Env, url: URL, ctx: ExecutionContext) => Promise<Response>;

/** Every Twilio webhook: POST only, and (inbound aside) only with a valid signature. */
const TWILIO_HOOKS: Record<string, Hook> = {
  "/twilio/voice": (r, e, u) => inbound(r, e, u),
  "/twilio/status": (r, e, u, c) => callStatus(r, e, u, c),
  "/twilio/after": (r, e, u) => afterRelay(r, e, u),
  "/twilio/bridge": (r, e, u) => familyJoin(r, e, u),
  "/twilio/hold": (r, e, u) => hold(r, e, u),
  "/twilio/recording": (r, e, _u, c) => recordingCallback(r, e, c),
};

function twilioCreds(env: Env) {
  return {
    accountSid: env.TWILIO_ACCOUNT_SID as string,
    authToken: env.TWILIO_AUTH_TOKEN as string,
    apiBase: env.TWILIO_API_BASE || "https://api.twilio.com",
  };
}

function sayVoice(lang: Lang) {
  return { voice: LANG_META[lang].say, language: LANG_META[lang].code ?? undefined };
}

/**
 * <Connect action>: the relay session ended. If June handed over to the family bridge, put the
 * parent into the conference; otherwise hang up as before.
 */
async function afterRelay(request: Request, env: Env, url: URL): Promise<Response> {
  const params = await formParams(request);
  if (!(await signed(request, env, params))) return new Response("invalid signature", { status: 403 });
  const id = url.searchParams.get("c") ?? "";
  let handoff: { reason?: string; bridge?: string } = {};
  try {
    handoff = JSON.parse(params.HandoffData ?? "{}");
  } catch {}
  if (handoff.reason === "bridge" && typeof handoff.bridge === "string") {
    const b = await getCall(env.DB, handoff.bridge);
    const info = b ? bridgeInfo(b) : null;
    const c = info?.parent === id ? await getCheckin(env.DB, info.checkin) : null;
    if (c) {
      const profile = toProfile(c, 1);
      const v = sayVoice(c.lang);
      console.log(JSON.stringify({ ev: "bridge_parent", call: id, bridge: handoff.bridge }));
      return xml(
        parentBridgeTwiml({
          line: bridgeLines(c.lang, c.familyName, profile.emergency).connecting,
          ...v,
          room: roomName(id),
          holdUrl: `${url.origin}/twilio/hold?l=${c.lang}`,
          timeLimit: num(env.HARD_MAX_CALL_SECONDS, 240),
        }),
      );
    }
  }
  return xml(hangupTwiml());
}

/** Conference waitUrl: "still ringing your family", on a loop, in the parent's language. */
async function hold(request: Request, env: Env, url: URL): Promise<Response> {
  const params = await formParams(request);
  if (!(await signed(request, env, params))) return new Response("invalid signature", { status: 403 });
  const lang: Lang = isLang(url.searchParams.get("l")) ? (url.searchParams.get("l") as Lang) : "en";
  const v = sayVoice(lang);
  return xml(holdTwiml(bridgeLines(lang, "", "").hold, v.voice, v.language));
}

/** The family member pressed a key: into the parent's conference. */
async function familyJoin(request: Request, env: Env, url: URL): Promise<Response> {
  const params = await formParams(request);
  if (!(await signed(request, env, params))) return new Response("invalid signature", { status: 403 });
  const id = url.searchParams.get("b") ?? "";
  const row = await getCall(env.DB, id);
  const info = row ? bridgeInfo(row) : null;
  if (!info || !params.Digits) return xml(hangupTwiml("Goodbye."));
  await writeBridgeInfo(env.DB, id, { ...info, joined: true });
  console.log(JSON.stringify({ ev: "bridge_join", bridge: id, parent: info.parent }));
  return xml(joinTwiml(roomName(info.parent), num(env.HARD_MAX_CALL_SECONDS, 240)));
}

/** The family leg ended without joining: tell the parent kindly instead of leaving them waiting. */
async function rescueParent(env: Env, row: CallRow): Promise<void> {
  const info = bridgeInfo(row);
  if (!info || info.joined || outboundMissing(env).length) return;
  const parent = await getCall(env.DB, info.parent);
  const c = await getCheckin(env.DB, info.checkin);
  if (!parent?.call_sid || !c) return; // if the parent already hung up, Twilio just refuses the update
  const v = sayVoice(c.lang);
  const line = bridgeLines(c.lang, c.familyName, toProfile(c, 1).emergency).rescue;
  const r = await updateCall(twilioCreds(env), parent.call_sid, hangupTwiml(line, v.voice, v.language));
  console.log(
    JSON.stringify({ ev: "bridge_rescue", bridge: row.id, parent: info.parent, ok: r.ok, http: r.httpStatus }),
  );
}

async function ws(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("expected websocket", { status: 426 });
  }
  if (!env.WS_SECRET) return new Response("not configured", { status: 500 });
  const claims = await verifyWsToken(env.WS_SECRET, url.searchParams.get("t") ?? "", Math.floor(Date.now() / 1000));
  if (!claims) return new Response("unauthorized", { status: 401 });
  const stub = env.CALLS.get(env.CALLS.idFromName(claims.c));
  const headers = new Headers(request.headers);
  headers.set("x-call-id", claims.c);
  headers.set("x-checkin", claims.k ?? "");
  headers.set("x-direction", claims.d);
  headers.set("x-origin", url.origin);
  return stub.fetch(new Request(request.url, { headers }));
}

// ---------------------------------------------------------------- cron

async function runSchedule(env: Env, now: number): Promise<void> {
  try {
    await purge(env.DB, now);
  } catch (err) {
    console.error(JSON.stringify({ ev: "purge", ok: false, error: String(err) }));
  }
  if (outboundMissing(env).length || !env.PUBLIC_BASE) return;
  for (const c of await familyCheckins(env.DB)) {
    if (!c.callTime || !c.tz) continue;
    const local = localClock(now, c.tz);
    if (!isDue(c.callTime, local) || c.lastScheduledDay === local.day) continue;
    if (!(await markScheduled(env.DB, c.id, local.day))) continue;
    const r = await placeCall(env, c, env.PUBLIC_BASE, now);
    console.log(JSON.stringify({ ev: "scheduled_call", checkin: c.id, ok: r.ok, error: r.ok ? null : r.error }));
  }
}
