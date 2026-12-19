// Phone number checks for outbound calls: E.164 shape, an allow-list of countries, and only
// ordinary mobile or geographic ranges in each (premium-rate, shared-cost, personal and
// Caribbean NANP ranges are refused, the usual toll-fraud routes). Default deny.

export interface Country {
  cc: string;
  iso: string;
  name: string;
  /** Local emergency number, said aloud on a red flag. */
  emergency: string;
  /** Conservative carrier cost estimate in US cents per minute (Twilio's own rate is usually lower). */
  centsPerMin: number;
  /** National significant number (digits after the country code) that may be called. */
  allow: RegExp;
  /** Plain words for the error message. */
  ranges: string;
}

// NANP area codes outside the US and Canada (Caribbean and Pacific), premium, toll-free and
// personal/non-geographic codes. +1 numbers in these are refused.
const NANP_BLOCKED = new Set(
  (
    "242 246 264 268 284 340 345 441 473 649 658 664 670 671 684 721 758 767 784 809 829 849 868 869 876 " +
    "900 976 800 822 833 844 855 866 877 888 880 881 882 883 884 885 886 887 889 " +
    "500 521 522 523 524 525 526 527 528 529 532 533 535 538 542 543 544 545 546 547 549 550 552 553 554 556 " +
    "566 569 577 578 588 589 700 710 456 600 622 555"
  ).split(" "),
);

export const COUNTRIES: Country[] = [
  {
    cc: "1",
    iso: "US/CA",
    name: "United States or Canada",
    emergency: "911",
    centsPerMin: 1.4,
    allow: /^[2-9]\d{2}[2-9]\d{6}$/,
    ranges: "US and Canadian numbers",
  },
  {
    cc: "44",
    iso: "GB",
    name: "United Kingdom",
    emergency: "999",
    centsPerMin: 5,
    // 07 mobiles (not 070 personal or 076 pagers), 01/02 geographic, 03 national-rate.
    allow: /^(7[1-57-9]\d{8}|[123]\d{8,9})$/,
    ranges: "UK mobiles (07) and landlines (01, 02, 03)",
  },
  {
    cc: "91",
    iso: "IN",
    name: "India",
    emergency: "112",
    centsPerMin: 5,
    allow: /^[2-9]\d{9}$/,
    ranges: "Indian mobiles and landlines",
  },
  // EU and nearby: mobiles only.
  eu("49", "DE", "Germany", /^1[5-7]\d{8,9}$/),
  eu("33", "FR", "France", /^[67]\d{8}$/),
  eu("34", "ES", "Spain", /^[67]\d{8}$/),
  eu("39", "IT", "Italy", /^3\d{8,9}$/),
  eu("31", "NL", "the Netherlands", /^6[1-58]\d{7}$/),
  eu("32", "BE", "Belgium", /^4[5-9]\d{7}$/),
  eu("353", "IE", "Ireland", /^8[35-9]\d{7}$/),
  eu("351", "PT", "Portugal", /^9[1236]\d{7}$/),
  eu("43", "AT", "Austria", /^6[5-9]\d{7,10}$/),
  eu("46", "SE", "Sweden", /^7[02369]\d{7}$/),
  eu("45", "DK", "Denmark", /^[2-5]\d{7}$/),
  eu("358", "FI", "Finland", /^(4\d{7,9}|50\d{6,8})$/),
  eu("48", "PL", "Poland", /^(45|5[0137]|6[069]|7[2389]|88)\d{7}$/),
  eu("30", "GR", "Greece", /^69\d{8}$/),
  eu("420", "CZ", "Czechia", /^[67]\d{8}$/),
  eu("352", "LU", "Luxembourg", /^6[269]1\d{6}$/),
  eu("41", "CH", "Switzerland", /^7[5-9]\d{7}$/),
  eu("47", "NO", "Norway", /^[49]\d{7}$/),
];

function eu(cc: string, iso: string, name: string, allow: RegExp): Country {
  return { cc, iso, name, emergency: "112", centsPerMin: 15, allow, ranges: `mobile numbers in ${name}` };
}

export type PhoneCheck = { ok: true; e164: string; country: Country; national: string } | { ok: false; reason: string };

/** "+1 (831) 777-2747", "0044 7700 900123" → "+18317772747", "+447700900123". */
export function normalizePhone(raw: string): string {
  let s = raw.trim().replace(/[\s().\- ]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  return s;
}

export function checkPhone(raw: string): PhoneCheck {
  const e164 = normalizePhone(raw);
  if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
    return { ok: false, reason: "Enter the number in international format, starting with + and the country code." };
  }
  const digits = e164.slice(1);
  const country = COUNTRIES.find((c) => digits.startsWith(c.cc));
  if (!country) {
    return {
      ok: false,
      reason: "Sorry, the demo calls only the US, Canada, the UK, India and most of Europe for now.",
    };
  }
  const national = digits.slice(country.cc.length);
  if (!country.allow.test(national)) {
    return { ok: false, reason: `That number isn't in a range we call. The demo calls ${country.ranges}.` };
  }
  if (country.cc === "1" && NANP_BLOCKED.has(national.slice(0, 3))) {
    return { ok: false, reason: "That area code isn't one we call. The demo calls US and Canadian numbers." };
  }
  return { ok: true, e164, country, national };
}

/** Country of an already-validated number (inbound callers too); null if not on the list. */
export function countryOf(e164: string): Country | null {
  const digits = e164.replace(/^\+/, "");
  return COUNTRIES.find((c) => digits.startsWith(c.cc)) ?? null;
}

/** "+18317772747" → "+1 831 777 2747". Other countries: "+44 7700 900123"-ish grouping. */
export function formatPhone(e164: string): string {
  const d = e164.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) return `+1 ${d.slice(1, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  const c = countryOf(e164);
  if (!c) return e164;
  const rest = d.slice(c.cc.length);
  return `+${c.cc} ${rest.slice(0, 4)} ${rest.slice(4)}`.trim();
}

/** Worst-case cost of one outbound call, in cents: carrier minutes plus Conversation Relay minutes. */
export function reserveCents(country: Country, maxSeconds: number, relayCentsPerMin = 7): number {
  return Math.ceil((country.centsPerMin + relayCentsPerMin) * Math.ceil(maxSeconds / 60));
}
