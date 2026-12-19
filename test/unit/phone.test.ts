import { describe, expect, it } from "vitest";
import { checkPhone, formatPhone, normalizePhone, reserveCents } from "../../src/phone";

const ok = (n: string) => checkPhone(n).ok;

describe("phone allow-list", () => {
  it("normalises spacing, punctuation and 00 prefixes", () => {
    expect(normalizePhone("+1 (415) 555-0123")).toBe("+14155550123");
    expect(normalizePhone("0044 7700 900123")).toBe("+447700900123");
  });
  it("needs E.164", () => {
    expect(ok("4155550123")).toBe(false);
    expect(ok("+0123")).toBe(false);
    expect(ok("+1415555012345678")).toBe(false);
  });
  it("calls ordinary US, Canadian, UK, Indian and EU mobile numbers", () => {
    expect(ok("+1 415 555 0123")).toBe(true);
    expect(ok("+1 416 555 0199")).toBe(true); // Toronto
    expect(ok("+44 7700 900123")).toBe(true);
    expect(ok("+44 20 7946 0958")).toBe(true);
    expect(ok("+91 98765 43210")).toBe(true);
    expect(ok("+49 151 23456789")).toBe(true);
    expect(ok("+33 6 12 34 56 78")).toBe(true);
    expect(ok("+353 85 123 4567")).toBe(true);
  });
  it("refuses premium-rate, toll-free, personal and Caribbean NANP ranges", () => {
    expect(ok("+1 900 555 0123")).toBe(false);
    expect(ok("+1 976 555 0123")).toBe(false);
    expect(ok("+1 800 555 0123")).toBe(false);
    expect(ok("+1 876 555 0123")).toBe(false); // Jamaica
    expect(ok("+1 809 555 0123")).toBe(false); // Dominican Republic
    expect(ok("+1 500 555 0123")).toBe(false);
    expect(ok("+44 909 879 0000")).toBe(false); // UK premium
    expect(ok("+44 871 000 0000")).toBe(false); // UK shared cost
    expect(ok("+44 70 1234 5678")).toBe(false); // UK personal numbers
    expect(ok("+91 1900 123 456")).toBe(false); // India premium
    expect(ok("+49 900 1234567")).toBe(false); // German premium
    expect(ok("+33 8 99 12 34 56")).toBe(false); // French premium
    expect(ok("+39 899 123456")).toBe(false); // Italian premium
  });
  it("refuses countries outside the list", () => {
    const r = checkPhone("+234 803 123 4567");
    expect(r.ok).toBe(false);
    expect(ok("+7 912 345 6789")).toBe(false);
  });
  it("knows the emergency number and formats for display", () => {
    const us = checkPhone("+14155550123");
    const uk = checkPhone("+447700900123");
    expect(us.ok && us.country.emergency).toBe("911");
    expect(uk.ok && uk.country.emergency).toBe("999");
    expect(formatPhone("+18145511006")).toBe("+1 814 551 1006");
  });
  it("reserves the worst case per call", () => {
    const us = checkPhone("+14155550123");
    if (!us.ok) throw new Error("expected ok");
    // (1.4 carrier + 7 Conversation Relay) cents x 4 minutes
    expect(reserveCents(us.country, 240)).toBe(34);
  });
});
