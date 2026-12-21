import type { CheckinSession } from "./session";

export interface Env {
  AI?: Ai;
  DB: D1Database;
  CALLS: DurableObjectNamespace<CheckinSession>;
  /** Film recordings (only for FILM_NUMBERS), kept 30 days, pulled by scripts/film-pull.mjs. */
  FILM?: KVNamespace;

  /** "mock" swaps Workers AI for a deterministic local model (tests, CI). */
  LLM_MODE?: string;
  MOCK_TOKEN_MS?: string;
  MOCK_SLOW_MODEL?: string;
  /** Start the fallback model in parallel if the primary has not produced a token by then. */
  HEDGE_MS?: string;
  /** Say a short filler ("Mm.") if no token has arrived by then. */
  FILLER_MS?: string;
  MODEL: string;
  FALLBACK_MODEL: string;
  /** Model for the family summary at the end of a call. */
  SUMMARY_MODEL?: string;

  TTS_PROVIDER: string;
  VOICE: string;
  LANGUAGE: string;

  /** The line's number as shown on the pages (display only; outbound uses TWILIO_FROM_NUMBER). */
  PHONE_NUMBER?: string;
  /** Public origin, used for Twilio callbacks from scheduled (cron) calls. */
  PUBLIC_BASE?: string;
  /** Twilio REST base. Tests point it at a local mock. */
  TWILIO_API_BASE?: string;

  // Caps. Every outbound call reserves its worst-case cost before it is placed.
  MAX_OUTBOUND_DAY: string;
  OUTBOUND_BUDGET_CENTS: string;
  MAX_INBOUND_DAY: string;
  /** Unsigned inbound calls a day (only while TWILIO_AUTH_TOKEN is unset; never personalised). */
  MAX_INBOUND_UNVERIFIED_DAY?: string;
  MAX_CALLS_PER_NUMBER_DAY: string;
  COOLDOWN_SECONDS: string;
  MAX_DEMO_PER_IP_DAY: string;
  MAX_ACTIVE_FAMILY: string;
  /** Daily estimated neurons after which new calls are turned away. */
  NEURON_BUDGET: string;
  /** Daily estimated neurons after which new calls use the cheaper fallback model. */
  NEURON_SOFT_BUDGET: string;

  SILENCE_MS: string;
  /** Start wrapping up after this many seconds. */
  WRAP_SECONDS: string;
  /** Absolute call length. Outbound calls also get Twilio's TimeLimit at this value. */
  HARD_MAX_CALL_SECONDS: string;
  RING_SECONDS: string;

  /** Proof-of-work bot check: leading zero bits, and the least time a person takes to fill the form. */
  POW_BITS: string;
  POW_MIN_MS: string;

  /** "1" adds parent transcripts (first 200 chars) to logs. Off by default for privacy. */
  DEBUG_TRANSCRIPTS?: string;

  // Secrets (wrangler secret put / .dev.vars)
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  /**
   * Comma-separated E.164 numbers whose calls are recorded (dual channel) for the demo film:
   * the author's own phones only. Unset means nothing is ever recorded.
   */
  FILM_NUMBERS?: string;
  TWILIO_FROM_NUMBER?: string;
  HASH_SALT?: string;
  WS_SECRET?: string;
  DATA_KEY?: string;
}

export function num(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Outbound needs all three Twilio secrets. Until then the demo says so plainly. */
export function outboundMissing(env: Env): string[] {
  const missing: string[] = [];
  if (!env.TWILIO_ACCOUNT_SID) missing.push("TWILIO_ACCOUNT_SID");
  if (!env.TWILIO_AUTH_TOKEN) missing.push("TWILIO_AUTH_TOKEN");
  if (!env.TWILIO_FROM_NUMBER) missing.push("TWILIO_FROM_NUMBER");
  return missing;
}

export function coreMissing(env: Env): string[] {
  const missing: string[] = [];
  if (!env.WS_SECRET) missing.push("WS_SECRET");
  if (!env.HASH_SALT) missing.push("HASH_SALT");
  if (!env.DATA_KEY) missing.push("DATA_KEY");
  return missing;
}
