// Small Web Crypto helpers: HMAC, SHA-256, AES-GCM for stored phone numbers, random tokens.

const enc = new TextEncoder();

export async function hmac(alg: "SHA-1" | "SHA-256", key: string, data: string): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: alg }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", k, enc.encode(data));
}

export function b64(buf: ArrayBuffer | Uint8Array): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
}

export function b64url(buf: ArrayBuffer | Uint8Array | string): string {
  const s = b64(typeof buf === "string" ? enc.encode(buf) : buf);
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
}

export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sha256Hex(data: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(data)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** URL-safe random token with `bytes` of entropy. */
export function randomToken(bytes = 18): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Pseudonymous phone key: HMAC-SHA256(salt, E.164). Used for lookups and caps. */
export async function phoneKey(salt: string, e164: string): Promise<string> {
  return b64url(await hmac("SHA-256", salt, e164.replace(/[^\d+]/g, "")));
}

async function aesKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode(`porchlight-data:${secret}`));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

/** AES-GCM with a random IV: "<iv>.<ciphertext>" in base64url. Phone numbers are stored only like this. */
export async function seal(secret: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(plain));
  return `${b64url(iv)}.${b64url(ct)}`;
}

export async function unseal(secret: string, sealed: string): Promise<string | null> {
  const [iv, ct] = sealed.split(".");
  if (!iv || !ct) return null;
  try {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromB64url(iv) },
      await aesKey(secret),
      fromB64url(ct),
    );
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}
