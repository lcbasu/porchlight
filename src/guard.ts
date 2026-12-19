// A free, private bot check for the "Call me now" button: a signed proof-of-work challenge.
// The page fetches a challenge when it loads, the browser finds a counter whose SHA-256 has
// POW_BITS leading zero bits (about a second of work), and the server checks the signature, the
// age (a person takes a few seconds to fill the form), the work, and that it was never used.
// A hidden honeypot field catches naive form-fillers. No third-party captcha, no cookies.

import { b64url, hmac, randomToken, safeEqual } from "./crypto";

export interface Challenge {
  nonce: string;
  iat: number;
  bits: number;
  sig: string;
}

export async function makeChallenge(secret: string, bits: number, now: number): Promise<string> {
  const nonce = randomToken(12);
  const body = `${nonce}.${now}.${bits}`;
  return `${body}.${b64url(await hmac("SHA-256", `pow:${secret}`, body))}`;
}

export function parseChallenge(c: string): Challenge | null {
  const [nonce, iat, bits, sig] = c.split(".");
  if (!nonce || !iat || !bits || !sig) return null;
  const n = Number(iat);
  const b = Number(bits);
  if (!Number.isInteger(n) || !Number.isInteger(b)) return null;
  return { nonce, iat: n, bits: b, sig };
}

export function leadingZeroBits(bytes: Uint8Array): number {
  let n = 0;
  for (const byte of bytes) {
    if (byte === 0) {
      n += 8;
      continue;
    }
    return n + Math.clz32(byte) - 24;
  }
  return n;
}

export async function workBits(challenge: string, solution: string): Promise<number> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${challenge}:${solution}`));
  return leadingZeroBits(new Uint8Array(d));
}

export type PowResult = { ok: true; nonce: string } | { ok: false; reason: string };

/** Everything except single use, which needs the database (see claimChallenge in store.ts). */
export async function verifyPow(
  secret: string,
  challenge: string,
  solution: string,
  opts: { bits: number; minMs: number; maxMs: number; now: number },
): Promise<PowResult> {
  const c = parseChallenge(challenge);
  if (!c) return { ok: false, reason: "bad challenge" };
  const body = `${c.nonce}.${c.iat}.${c.bits}`;
  if (!safeEqual(b64url(await hmac("SHA-256", `pow:${secret}`, body)), c.sig)) return { ok: false, reason: "forged" };
  if (c.bits < opts.bits) return { ok: false, reason: "too easy" };
  const age = opts.now - c.iat;
  if (age < opts.minMs) return { ok: false, reason: "too fast" };
  if (age > opts.maxMs) return { ok: false, reason: "expired" };
  if (!/^\d{1,12}$/.test(solution)) return { ok: false, reason: "bad solution" };
  if ((await workBits(challenge, solution)) < c.bits) return { ok: false, reason: "no work" };
  return { ok: true, nonce: c.nonce };
}

/** Test and CLI helper: brute-force a solution (the browser does the same in pages.ts). */
export async function solvePow(challenge: string): Promise<string> {
  const c = parseChallenge(challenge);
  if (!c) throw new Error("bad challenge");
  for (let i = 0; ; i++) if ((await workBits(challenge, String(i))) >= c.bits) return String(i);
}
