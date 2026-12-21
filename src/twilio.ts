// Twilio plumbing: request signature validation, the call-scoped WebSocket token, TwiML, and
// the REST call that places an outbound call.

import { b64, b64url, fromB64url, hmac, safeEqual } from "./crypto";

/**
 * Twilio's X-Twilio-Signature: base64(HMAC-SHA1(authToken, url + sorted(key+value)...)).
 * https://www.twilio.com/docs/usage/security#validating-requests
 */
export async function twilioSignature(authToken: string, url: string, params: Record<string, string>): Promise<string> {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return b64(await hmac("SHA-1", authToken, data));
}

export async function validTwilioRequest(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | null,
): Promise<boolean> {
  if (!signature) return false;
  return safeEqual(await twilioSignature(authToken, url, params), signature);
}

export interface WsClaims {
  /** Our call id: names the Durable Object for this call. */
  c: string;
  /** Check-in id, or null for an unknown inbound caller (no memory, no notes). */
  k: string | null;
  /** Direction. */
  d: "out" | "in";
  /** Expiry, epoch seconds. */
  e: number;
}

/** Short-lived token baked into the TwiML so only calls we started or answered can open /ws. */
export async function signWsToken(secret: string, claims: WsClaims): Promise<string> {
  const body = b64url(JSON.stringify(claims));
  return `${body}.${b64url(await hmac("SHA-256", secret, body))}`;
}

export async function verifyWsToken(secret: string, token: string, nowSec: number): Promise<WsClaims | null> {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  if (!safeEqual(b64url(await hmac("SHA-256", secret, body)), sig)) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(body))) as WsClaims;
    if (typeof claims.c !== "string" || typeof claims.e !== "number" || claims.e < nowSec) return null;
    if (claims.d !== "out" && claims.d !== "in") return null;
    return claims;
  } catch {
    return null;
  }
}

export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface RelayOptions {
  wsUrl: string;
  greeting: string;
  ttsProvider: string;
  voice: string;
  language: string;
  hints: string;
  /**
   * <Connect action>: Twilio requests this URL when the relay session ends, with the
   * HandoffData from our "end" message. Set only when June may hand the call to a family bridge.
   */
  action?: string;
  /**
   * Record this call (dual channel) and POST the result here. Only ever set for the author's
   * own numbers (FILM_NUMBERS), for the demo film.
   */
  recordingCallback?: string;
}

/**
 * <Connect><ConversationRelay>. Attributes per
 * https://www.twilio.com/docs/voice/twiml/connect/conversationrelay
 */
export function relayTwiml(o: RelayOptions): string {
  const attrs: Record<string, string> = {
    url: o.wsUrl,
    welcomeGreeting: o.greeting,
    welcomeGreetingInterruptible: "any",
    language: o.language,
    ttsProvider: o.ttsProvider,
    voice: o.voice,
    transcriptionProvider: "Deepgram",
    speechModel: "nova-3-general",
    interruptible: "any",
    interruptSensitivity: "medium",
    ignoreBackchannel: "true",
    // Drop transcript words that match June's own speech (speakerphones, hearing-aid loops).
    echoPromptFiltering: "true",
    dtmfDetection: "true",
    hints: o.hints,
  };
  const a = Object.entries(attrs)
    .filter(([, v]) => v !== "")
    .map(([k, v]) => `${k}="${xmlEscape(v)}"`)
    .join(" ");
  const action = o.action ? ` action="${xmlEscape(o.action)}" method="POST"` : "";
  const record = o.recordingCallback ? recordingTwiml(o.recordingCallback) : "";
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${record}<Connect${action}><ConversationRelay ${a}/></Connect></Response>`;
}

/**
 * <Start><Recording>: records the whole call in the background (it carries on into a family
 * bridge conference), both directions on separate channels, untrimmed.
 * https://www.twilio.com/docs/voice/twiml/recording
 */
export function recordingTwiml(callback: string): string {
  return `<Start><Recording name="film" channels="dual" track="both" trim="do-not-trim" recordingStatusCallback="${xmlEscape(callback)}" recordingStatusCallbackMethod="POST" recordingStatusCallbackEvent="completed"/></Start>`;
}

/** Is this one of the author's own film numbers? Compares digits only; never stored. */
export function isFilmNumber(list: string | undefined, phone: string | undefined): boolean {
  const digits = (v: string) => v.replace(/\D/g, "");
  const me = digits(phone ?? "");
  if (!list || me.length < 8) return false;
  return list.split(",").some((n) => digits(n) === me);
}

// ---------------------------------------------------------------- family bridge TwiML

const XML = '<?xml version="1.0" encoding="UTF-8"?>';

function say(text: string, voice: string, language?: string): string {
  const lang = language ? ` language="${language}"` : "";
  return `<Say voice="${voice}"${lang}>${xmlEscape(text)}</Say>`;
}

/** Conference room for one parent call. */
export function roomName(parentCallId: string): string {
  return `porchlight-${parentCallId}`;
}

/**
 * The parent's leg after June hands over: a short line, then a conference that ends when the
 * parent leaves. While the family phone rings, waitUrl says "still ringing" instead of music.
 */
export function parentBridgeTwiml(o: {
  line: string;
  voice: string;
  language?: string;
  room: string;
  holdUrl: string;
  timeLimit: number;
}): string {
  return `${XML}<Response>${say(o.line, o.voice, o.language)}<Dial timeLimit="${o.timeLimit}"><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="true" waitUrl="${xmlEscape(o.holdUrl)}" waitMethod="POST">${xmlEscape(o.room)}</Conference></Dial><Hangup/></Response>`;
}

/** waitUrl TwiML: what the parent hears, on a loop, until the family member joins. */
export function holdTwiml(line: string, voice: string, language?: string): string {
  return `${XML}<Response>${say(line, voice, language)}<Pause length="6"/></Response>`;
}

/**
 * The family member's leg: June explains, and they press 1 to join. A keypress means a person
 * answered (not voicemail) without paying for answering-machine detection.
 */
export function familyBridgeTwiml(o: { intro: string; noAnswer: string; joinUrl: string }): string {
  const v = "Polly.Joanna-Neural";
  const gather = `<Gather numDigits="1" timeout="7" action="${xmlEscape(o.joinUrl)}" method="POST">${say(o.intro, v)}</Gather>`;
  return `${XML}<Response>${gather}${gather}${say(o.noAnswer, v)}<Hangup/></Response>`;
}

/** The family member pressed 1: into the parent's conference. */
export function joinTwiml(room: string, timeLimit: number): string {
  return `${XML}<Response>${say("Connecting you now.", "Polly.Joanna-Neural")}<Dial timeLimit="${timeLimit}"><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="true">${xmlEscape(room)}</Conference></Dial><Hangup/></Response>`;
}

export function hangupTwiml(text?: string, voice = "Polly.Joanna-Neural", language?: string): string {
  return `${XML}<Response>${text ? say(text, voice, language) : ""}<Hangup/></Response>`;
}

/**
 * Redirect a live call to new TwiML (used when the family can't be reached, so the parent
 * isn't left waiting). https://www.twilio.com/docs/voice/api/call-resource#update-a-call-resource
 */
export async function updateCall(
  creds: TwilioCreds,
  sid: string,
  twiml: string,
  fetcher: typeof fetch = fetch,
): Promise<{ ok: boolean; httpStatus: number }> {
  const url = `${creds.apiBase.replace(/\/$/, "")}/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Calls/${encodeURIComponent(sid)}.json`;
  try {
    const res = await fetcher(url, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${creds.accountSid}:${creds.authToken}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ Twiml: twiml }),
    });
    return { ok: res.ok, httpStatus: res.status };
  } catch {
    return { ok: false, httpStatus: 0 };
  }
}

/** Short spoken message and hang up: used when a cap is hit, so no relay session (or LLM) starts. */
export function sayTwiml(text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna-Neural">${xmlEscape(text)}</Say><Hangup/></Response>`;
}

export interface TwilioCreds {
  accountSid: string;
  authToken: string;
  apiBase: string;
}

export interface CreateCallParams {
  to: string;
  from: string;
  twiml: string;
  statusCallback: string;
  /** Twilio ends the call at this many seconds, whatever our Worker does. */
  timeLimit: number;
  /** Ring time before "no-answer". */
  timeout: number;
}

export type CreateCallResult =
  | { ok: true; sid: string; status: string }
  | { ok: false; httpStatus: number; code: number | null; message: string };

/**
 * POST /2010-04-01/Accounts/{AccountSid}/Calls.json with inline TwiML (max 4,000 characters).
 * https://www.twilio.com/docs/voice/api/call-resource#create-a-call-resource
 */
export async function createCall(
  creds: TwilioCreds,
  p: CreateCallParams,
  fetcher: typeof fetch = fetch,
): Promise<CreateCallResult> {
  if (p.twiml.length > 4000) return { ok: false, httpStatus: 0, code: null, message: "TwiML over 4000 characters" };
  const body = new URLSearchParams({
    To: p.to,
    From: p.from,
    Twiml: p.twiml,
    StatusCallback: p.statusCallback,
    StatusCallbackMethod: "POST",
    TimeLimit: String(p.timeLimit),
    Timeout: String(p.timeout),
  });
  for (const ev of ["initiated", "ringing", "answered", "completed"]) body.append("StatusCallbackEvent", ev);
  const url = `${creds.apiBase.replace(/\/$/, "")}/2010-04-01/Accounts/${encodeURIComponent(creds.accountSid)}/Calls.json`;
  let res: Response;
  try {
    res = await fetcher(url, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${creds.accountSid}:${creds.authToken}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    });
  } catch (err) {
    return { ok: false, httpStatus: 0, code: null, message: `network: ${String(err)}` };
  }
  const json = (await res.json().catch(() => ({}))) as {
    sid?: string;
    status?: string;
    code?: number;
    message?: string;
  };
  if (!res.ok || !json.sid) {
    return {
      ok: false,
      httpStatus: res.status,
      code: json.code ?? null,
      message: json.message ?? `HTTP ${res.status}`,
    };
  }
  return { ok: true, sid: json.sid, status: json.status ?? "queued" };
}

/** Plain words for Twilio REST errors a judge might hit. */
export function explainTwilioError(code: number | null): string {
  switch (code) {
    case 21215:
    case 21216:
    case 21408:
      return "Our phone account can't call that country yet. Try a US or Canadian number.";
    case 21211:
    case 21217:
    case 21614:
      return "Twilio says that number isn't valid. Check it and try again.";
    case 21219:
    case 21608:
      return "The line is still on a trial account and can only call verified numbers.";
    case 20003:
    case 20404:
      return "The call line isn't configured correctly yet. Please try again later.";
    default:
      return "We couldn't place the call just now. Please try again in a minute.";
  }
}
