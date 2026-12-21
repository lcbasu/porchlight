// Placing an outbound check-in call: every cap is checked and the worst-case cost reserved
// before Twilio is asked to dial. Shared by the judge demo, the dashboard's "Call now" and cron.

import { randomToken, unseal } from "./crypto";
import { type Env, num, outboundMissing } from "./env";
import { LANG_META, type Lang } from "./lang";
import { greeting, HINTS, type Profile } from "./persona";
import { COUNTRIES, checkPhone, reserveCents } from "./phone";
import {
  bump,
  type Checkin,
  countPriorCalls,
  insertCall,
  lastCallAt,
  neuronsToday,
  setCallSid,
  setCallStatus,
  utcDay,
  writeBridgeInfo,
} from "./store";
import { createCall, explainTwilioError, familyBridgeTwiml, isFilmNumber, relayTwiml, signWsToken } from "./twilio";

export function toProfile(c: Checkin, priorCalls: number): Profile {
  const country = COUNTRIES.find((x) => x.iso === c.country);
  return {
    parentName: c.parentName,
    familyName: c.familyName,
    level: c.level,
    checklist: c.checklist,
    enjoys: c.enjoys,
    notes: c.notes,
    opener: c.opener,
    memory: c.memory,
    calls: priorCalls,
    emergency: country?.emergency ?? "112",
    cc: country?.cc ?? "",
    lang: c.lang,
    canBridge: !!c.familyPhoneEnc,
  };
}

/** Conversation Relay language and voice for the parent's language. */
export function relayVoice(env: Env, lang: Lang): { language: string; voice: string } {
  const m = LANG_META[lang];
  return { language: m.code ?? env.LANGUAGE, voice: m.voice ?? env.VOICE };
}

/** The family bridge is possible only with a family number on file and every Twilio secret set. */
export function bridgeReady(env: Env, c: Checkin): boolean {
  return !!c.familyPhoneEnc && outboundMissing(env).length === 0 && !!env.DATA_KEY;
}

export type DialResult = { ok: true; callId: string } | { ok: false; status: number; error: string; code?: string };

export function idleMessage(env: Env): string {
  const line = env.PHONE_NUMBER ? ` You can still ring June on ${env.PHONE_NUMBER}.` : "";
  return `Outbound calls are switched off until the line's Twilio keys are set.${line}`;
}

/** Base URL for callbacks: the request's own origin, or PUBLIC_BASE for cron. */
export async function placeCall(
  env: Env,
  c: Checkin,
  base: string,
  now: number,
  opts: { ipKey?: string } = {},
): Promise<DialResult> {
  const missing = outboundMissing(env);
  if (missing.length || !env.WS_SECRET || !env.DATA_KEY || !env.HASH_SALT) {
    return { ok: false, status: 503, error: idleMessage(env), code: "outbound_off" };
  }
  const phone = await unseal(env.DATA_KEY, c.phoneEnc);
  const check = phone ? checkPhone(phone) : null;
  if (!phone || !check?.ok) return { ok: false, status: 400, error: "That number can't be called." };
  if (check.e164 === env.TWILIO_FROM_NUMBER?.replace(/[^\d+]/g, "")) {
    return { ok: false, status: 400, error: "That's the Porchlight line itself. Enter your own number." };
  }
  if ((await neuronsToday(env.DB, now)) >= num(env.NEURON_BUDGET, 4000)) {
    return { ok: false, status: 503, error: "June has talked a lot today and is resting. Please try again tomorrow." };
  }
  const key = c.phoneKey;
  const cooldown = num(env.COOLDOWN_SECONDS, 600) * 1000;
  const last = await lastCallAt(env.DB, key);
  if (last && now - last < cooldown) {
    const mins = Math.ceil((cooldown - (now - last)) / 60000);
    return {
      ok: false,
      status: 429,
      error: `We called this number a moment ago. Please wait ${mins} minute${mins === 1 ? "" : "s"}.`,
    };
  }

  const day = utcDay(now);
  const refunds: [string, number][] = [];
  const refund = async () => {
    for (const [k, by] of refunds) await bump(env.DB, day, k, -by);
  };
  const take = async (k: string, by: number, max: number): Promise<boolean> => {
    const n = await bump(env.DB, day, k, by);
    refunds.push([k, by]);
    return n <= max;
  };
  if (!(await take(`num:${key}`, 1, num(env.MAX_CALLS_PER_NUMBER_DAY, 3)))) {
    await refund();
    return { ok: false, status: 429, error: "This number has had today's calls already. Please try again tomorrow." };
  }
  if (opts.ipKey && !(await take(`ip:${opts.ipKey}`, 1, num(env.MAX_DEMO_PER_IP_DAY, 4)))) {
    await refund();
    return { ok: false, status: 429, error: "You've tried a few calls today. Please try again tomorrow." };
  }
  if (!(await take("out", 1, num(env.MAX_OUTBOUND_DAY, 20)))) {
    await refund();
    return {
      ok: false,
      status: 503,
      error: `Today's ${num(env.MAX_OUTBOUND_DAY, 20)} demo calls are used up (it keeps the costs small). Please try again after midnight UTC.`,
    };
  }
  const hardSec = num(env.HARD_MAX_CALL_SECONDS, 240);
  const cents = reserveCents(check.country, hardSec);
  if (!(await take("out_cents", cents, num(env.OUTBOUND_BUDGET_CENTS, 600)))) {
    await refund();
    return { ok: false, status: 503, error: "Today's call budget is used up. Please try again after midnight UTC." };
  }

  const callId = randomToken(16);
  await insertCall(env.DB, {
    id: callId,
    checkinId: c.id,
    direction: "outbound",
    phoneKey: key,
    status: "queued",
    reservedCents: cents,
    createdAt: now,
  });
  const ringSec = num(env.RING_SECONDS, 25);
  const token = await signWsToken(env.WS_SECRET, {
    c: callId,
    k: c.id,
    d: "out",
    e: Math.floor(now / 1000) + ringSec + 90,
  });
  const origin = base.replace(/\/$/, "");
  const wsBase = origin.replace(/^http/, "ws");
  const profile = toProfile(c, await countPriorCalls(env.DB, c.id, callId));
  const twiml = relayTwiml({
    wsUrl: `${wsBase}/ws?t=${token}`,
    greeting: greeting(profile, "out"),
    ttsProvider: env.TTS_PROVIDER,
    ...relayVoice(env, c.lang),
    hints: `${HINTS}, ${c.parentName}, ${c.familyName}`,
    action: bridgeReady(env, c) ? `${origin}/twilio/after?c=${callId}` : undefined,
    // Film recording: only a call to one of the author's own numbers.
    recordingCallback: isFilmNumber(env.FILM_NUMBERS, check.e164) ? `${origin}/twilio/recording` : undefined,
  });
  const res = await createCall(
    {
      accountSid: env.TWILIO_ACCOUNT_SID as string,
      authToken: env.TWILIO_AUTH_TOKEN as string,
      apiBase: env.TWILIO_API_BASE || "https://api.twilio.com",
    },
    {
      to: check.e164,
      from: (env.TWILIO_FROM_NUMBER as string).replace(/[^\d+]/g, ""),
      twiml,
      statusCallback: `${origin}/twilio/status?c=${callId}`,
      timeLimit: hardSec,
      timeout: ringSec,
    },
  );
  if (!res.ok) {
    console.error(
      JSON.stringify({
        ev: "twilio_create_failed",
        call: callId,
        http: res.httpStatus,
        code: res.code,
        msg: res.message,
      }),
    );
    await setCallStatus(env.DB, callId, "failed", now);
    await refund();
    return { ok: false, status: 502, error: explainTwilioError(res.code) };
  }
  await setCallSid(env.DB, callId, res.sid);
  console.log(
    JSON.stringify({ ev: "dial", call: callId, sid: res.sid, country: check.country.iso, cents, kind: c.kind }),
  );
  return { ok: true, callId };
}

export type BridgeResult = { ok: true; bridgeId: string } | { ok: false; error: string };

/**
 * Ring the family member for a red flag. Same guards as any outbound call: every Twilio secret,
 * the daily call cap and a worst-case cost reservation. The family leg is its own calls row
 * (direction 'bridge', no checkin_id, so it never shows as a check-in) whose status callbacks
 * settle the reservation and rescue the parent if nobody joins.
 */
export async function placeBridge(
  env: Env,
  c: Checkin,
  parentCallId: string,
  origin: string,
  /** Family-facing words, e.g. "mentioned a fall" ("On their check-in call just now they ..."). */
  reason: string,
  now: number,
): Promise<BridgeResult> {
  if (!bridgeReady(env, c)) return { ok: false, error: "bridge off" };
  const phone = await unseal(env.DATA_KEY as string, c.familyPhoneEnc as string);
  const check = phone ? checkPhone(phone) : null;
  if (!phone || !check?.ok) return { ok: false, error: "family number can't be called" };
  const day = utcDay(now);
  const hardSec = num(env.HARD_MAX_CALL_SECONDS, 240);
  const cents = reserveCents(check.country, hardSec);
  if ((await bump(env.DB, day, "out", 1)) > num(env.MAX_OUTBOUND_DAY, 20)) {
    await bump(env.DB, day, "out", -1);
    return { ok: false, error: "daily call cap" };
  }
  if ((await bump(env.DB, day, "out_cents", cents)) > num(env.OUTBOUND_BUDGET_CENTS, 600)) {
    await bump(env.DB, day, "out_cents", -cents);
    await bump(env.DB, day, "out", -1);
    return { ok: false, error: "daily budget" };
  }
  const bridgeId = randomToken(16);
  await insertCall(env.DB, {
    id: bridgeId,
    checkinId: null,
    direction: "bridge",
    phoneKey: null,
    status: "queued",
    reservedCents: cents,
    createdAt: now,
  });
  await writeBridgeInfo(env.DB, bridgeId, { parent: parentCallId, checkin: c.id, joined: false });
  const base = origin.replace(/\/$/, "");
  const res = await createCall(
    {
      accountSid: env.TWILIO_ACCOUNT_SID as string,
      authToken: env.TWILIO_AUTH_TOKEN as string,
      apiBase: env.TWILIO_API_BASE || "https://api.twilio.com",
    },
    {
      to: check.e164,
      from: (env.TWILIO_FROM_NUMBER as string).replace(/[^\d+]/g, ""),
      twiml: familyBridgeTwiml({
        intro: `Hello ${c.familyName}, this is June from Porchlight, calling about ${c.parentName}. On their check-in call just now they ${reason}, and they asked me to put you through. Press 1 to talk to ${c.parentName} now.`,
        noAnswer: `I'll mark this urgent on your Porchlight page. Please call ${c.parentName} as soon as you can. Goodbye.`,
        joinUrl: `${base}/twilio/bridge?b=${bridgeId}`,
      }),
      statusCallback: `${base}/twilio/status?c=${bridgeId}`,
      timeLimit: hardSec,
      timeout: num(env.RING_SECONDS, 25),
    },
  );
  if (!res.ok) {
    console.error(
      JSON.stringify({ ev: "bridge_create_failed", bridge: bridgeId, http: res.httpStatus, code: res.code }),
    );
    await setCallStatus(env.DB, bridgeId, "failed", now);
    await bump(env.DB, day, "out_cents", -cents);
    await bump(env.DB, day, "out", -1);
    return { ok: false, error: explainTwilioError(res.code) };
  }
  await setCallSid(env.DB, bridgeId, res.sid);
  console.log(JSON.stringify({ ev: "bridge_dial", bridge: bridgeId, parent: parentCallId, sid: res.sid, cents }));
  return { ok: true, bridgeId };
}
