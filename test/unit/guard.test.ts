import { describe, expect, it } from "vitest";
import { leadingZeroBits, makeChallenge, solvePow, verifyPow } from "../../src/guard";

const opts = (now: number) => ({ bits: 6, minMs: 1000, maxMs: 60_000, now });

describe("proof-of-work bot check", () => {
  it("counts leading zero bits", () => {
    expect(leadingZeroBits(new Uint8Array([0, 0x0f]))).toBe(12);
    expect(leadingZeroBits(new Uint8Array([0x80]))).toBe(0);
    expect(leadingZeroBits(new Uint8Array([0, 0]))).toBe(16);
  });
  it("accepts real work after the minimum fill time", async () => {
    const c = await makeChallenge("s", 6, 1_000);
    const sol = await solvePow(c);
    expect(await verifyPow("s", c, sol, opts(5_000))).toMatchObject({ ok: true });
  });
  it("rejects bots: too fast, expired, forged, easier, or no work", async () => {
    const c = await makeChallenge("s", 6, 1_000);
    const sol = await solvePow(c);
    expect(await verifyPow("s", c, sol, opts(1_200))).toEqual({ ok: false, reason: "too fast" });
    expect(await verifyPow("s", c, sol, opts(100_000))).toEqual({ ok: false, reason: "expired" });
    expect(await verifyPow("other", c, sol, opts(5_000))).toEqual({ ok: false, reason: "forged" });
    const easy = await makeChallenge("s", 2, 1_000);
    expect(await verifyPow("s", easy, await solvePow(easy), opts(5_000))).toEqual({ ok: false, reason: "too easy" });
    let bad = 0;
    while ((await verifyPow("s", c, String(bad), opts(5_000))).ok) bad++;
    expect((await verifyPow("s", c, String(bad), opts(5_000))).ok).toBe(false);
  });
});
