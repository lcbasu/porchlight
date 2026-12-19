// The check-in itself: the checklist, real-time red flags, and the family summary.
// Pure functions, unit-tested. Nothing here gives medical advice.

export const ITEMS = {
  meals: {
    label: "Meals",
    ask: "what they have eaten today",
    words:
      /\b(eat|eats|ate|eaten|eating|breakfast|lunch|dinner|supper|food|meal|meals|cook|cooked|cooking|hungry|appetite|soup|toast|sandwich|porridge|rice|curry)\b/i,
  },
  medicines: {
    label: "Medicines",
    ask: "whether they have taken their medicines today",
    words:
      /\b(medicine|medicines|medication|medications|meds|pill|pills|tablet|tablets|prescription|insulin|inhaler|dose|doses)\b/i,
  },
  sleep: {
    label: "Sleep",
    ask: "how they slept last night",
    words: /\b(sleep|slept|sleeping|night|nap|napped|bed|tired|rested|awake|woke|insomnia)\b/i,
  },
  mood: {
    label: "Mood",
    ask: "how they are feeling in themselves today",
    words:
      /\b(feel|feeling|felt|mood|happy|sad|lonely|down|cheerful|worried|anxious|fine|okay|ok|alright|great|good|well|low|bored|grumpy|content|lovely)\b/i,
  },
  plans: {
    label: "Plans",
    ask: "what they have planned for today or tomorrow",
    words:
      /\b(plan|plans|planning|today|tomorrow|later|weekend|visit|visiting|appointment|church|temple|market|shop|shopping|walk|garden|friend|club|going)\b/i,
  },
} as const;

export type ItemKey = keyof typeof ITEMS;
export const ITEM_KEYS = Object.keys(ITEMS) as ItemKey[];

export function isItemKey(k: unknown): k is ItemKey {
  return typeof k === "string" && k in ITEMS;
}

/**
 * Items the parent has now talked about: they used the item's words, or June just asked about
 * it and they answered with something real.
 */
export function touchedItems(utterance: string, lastAsked: string, checklist: ItemKey[]): ItemKey[] {
  const words = (utterance.match(/\p{L}+/gu) ?? []).length;
  return checklist.filter((k) => ITEMS[k].words.test(utterance) || (words >= 2 && ITEMS[k].words.test(lastAsked)));
}

export type FlagKind =
  | "fall"
  | "chest_pain"
  | "breathing"
  | "stroke"
  | "confusion"
  | "distress"
  | "missed_meds"
  | "no_answer"
  | "other";

export interface Flag {
  kind: FlagKind;
  detail: string;
  urgent: boolean;
}

const RED_FLAGS: { kind: FlagKind; re: RegExp; detail: string; emergency: boolean }[] = [
  {
    kind: "fall",
    re: /\b(i(?:'ve| have)? (?:fell|fallen|tripped|slipped)|had a (?:bad )?fall|took a (?:fall|tumble)|fell (?:down|over|out of)|(?:can'?t|cannot|couldn'?t) get up|on the floor)\b/i,
    detail: "Mentioned a fall",
    emergency: true,
  },
  {
    kind: "chest_pain",
    re: /\b(chest (?:pains?|hurts?|is (?:hurting|tight|sore)|feels? (?:tight|heavy))|pains? in my chest|tight(?:ness)? in my chest|heart attack)\b/i,
    detail: "Mentioned chest pain",
    emergency: true,
  },
  {
    kind: "breathing",
    re: /\b((?:can'?t|cannot|struggling to|hard to|trouble) (?:catch my breath|breathe|breathing)|short(?:ness)? of breath)\b/i,
    detail: "Mentioned trouble breathing",
    emergency: true,
  },
  {
    kind: "stroke",
    re: /\b(face (?:is )?(?:drooping|numb|lopsided)|(?:can'?t|cannot) (?:move|feel|lift) my (?:arm|leg|face|hand)|slurr(?:ed|ing)|numb (?:on|down) one side)\b/i,
    detail: "Mentioned possible stroke signs",
    emergency: true,
  },
  {
    kind: "distress",
    re: /\b(want to die|kill myself|end it all|no reason to live|better off dead|don'?t want to (?:live|be here) any ?more)\b/i,
    detail: "Said something that suggests they may harm themselves",
    emergency: true,
  },
  {
    kind: "confusion",
    re: /\b(i don'?t know where i am|where am i|what day is it|i'?m (?:so |very |really )?confused|(?:can'?t|cannot) remember (?:who|where) i)\b/i,
    detail: "Sounded confused",
    emergency: false,
  },
];

function negated(text: string, index: number): boolean {
  return /\b(no|not|never|n't|without|didn'?t|haven'?t|hasn'?t)\b[^.!?]{0,14}$/i.test(text.slice(0, index));
}

/** Red flags in one utterance, as they happen. Deterministic, so a model outage can't hide one. */
export function redFlags(utterance: string): (Flag & { emergency: boolean })[] {
  const out: (Flag & { emergency: boolean })[] = [];
  for (const f of RED_FLAGS) {
    const m = f.re.exec(utterance);
    if (!m || negated(utterance, m.index)) continue;
    out.push({ kind: f.kind, detail: f.detail, urgent: true, emergency: f.emergency });
  }
  return out;
}

/** The line June says at once on an emergency flag. Fixed text: no model, no medical advice. */
export function safetyLine(kind: FlagKind, name: string, family: string, emergency: string, cc: string): string {
  if (kind === "distress") {
    const crisis = cc === "1" ? ` or 988, the crisis line` : "";
    return `${name}, I'm really glad you told me, and you matter a great deal. If you feel you might act on it, please call ${emergency}${crisis} right now. I'm letting ${family} know you need them today. Is someone near you?`;
  }
  return `${name}, I'm worried about that. If you're hurt, or it's happening right now, please hang up and call ${emergency} straight away. I'm marking this urgent for ${family} now. Are you safe at the moment?`;
}

export type ItemStatus = "ok" | "concern" | "not_discussed";
export type Mood = "good" | "okay" | "low" | "unclear";

export interface Summary {
  headline: string;
  items: Partial<Record<ItemKey, { status: ItemStatus; note: string }>>;
  mood: { label: Mood; note: string };
  quotes: string[];
  flags: Flag[];
  /** A message the parent asked June to pass on. */
  message: string | null;
  /** Short things to remember for next time. */
  followUps: string[];
  /** One warm question to open the next call with. */
  opener: string | null;
  urgent: boolean;
  /** True while the call is still going (written every few turns). */
  partial?: boolean;
  /** "model" or "fallback" (the model failed; built from what June heard). */
  source?: string;
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function strList(v: unknown, n: number, max: number): string[] {
  return Array.isArray(v)
    ? v
        .map((x) => str(x, max))
        .filter((x) => x.length > 1)
        .slice(0, n)
    : [];
}

const FLAG_KINDS = new Set<string>(RED_FLAGS.map((f) => f.kind).concat(["missed_meds", "no_answer", "other"]));

/** Merge flags by kind; the first detail wins, urgent if any says so. */
export function mergeFlags(...lists: Flag[][]): Flag[] {
  const byKind = new Map<FlagKind, Flag>();
  for (const f of lists.flat()) {
    const had = byKind.get(f.kind);
    if (had) had.urgent = had.urgent || f.urgent;
    else byKind.set(f.kind, { kind: f.kind, detail: f.detail, urgent: f.urgent });
  }
  return [...byKind.values()];
}

/**
 * Coerce the model's JSON into a Summary. Anything missing or odd becomes "not discussed"; flags
 * June caught in real time are always kept, and items June heard but the model skipped stay visible.
 */
export function normalizeSummary(
  raw: Record<string, unknown> | null,
  checklist: ItemKey[],
  heard: { flags: Flag[]; covered: ItemKey[]; parentLines?: string[] },
): Summary {
  const j = raw ?? {};
  const itemsIn = (j.items && typeof j.items === "object" ? j.items : {}) as Record<string, unknown>;
  const items: Summary["items"] = {};
  for (const k of checklist) {
    const v = (itemsIn[k] ?? {}) as Record<string, unknown>;
    let status: ItemStatus =
      v.status === "ok" || v.status === "concern" || v.status === "not_discussed" ? v.status : "not_discussed";
    let note = str(v.note, 160);
    if (status === "not_discussed" && heard.covered.includes(k)) {
      status = "ok";
      note = note || "Talked about it; nothing worrying was said.";
    }
    items[k] = { status, note };
  }
  const moodIn = (j.mood && typeof j.mood === "object" ? j.mood : {}) as Record<string, unknown>;
  const label: Mood =
    moodIn.label === "good" || moodIn.label === "okay" || moodIn.label === "low" ? moodIn.label : "unclear";
  const modelFlags: Flag[] = Array.isArray(j.flags)
    ? j.flags
        .map((f) => f as Record<string, unknown>)
        .filter((f) => typeof f.kind === "string" && FLAG_KINDS.has(f.kind))
        .map((f) => ({ kind: f.kind as FlagKind, detail: str(f.detail, 160) || "Flagged", urgent: f.urgent === true }))
    : [];
  const flags = mergeFlags(heard.flags, modelFlags);
  const message = str(j.message, 300) || null;
  return {
    headline: str(j.headline, 160) || "Check-in call",
    items,
    mood: { label, note: str(moodIn.note, 160) },
    quotes: heard.parentLines
      ? strList(j.quotes, 4, 160)
          .filter((q) => grounded(q, heard.parentLines ?? [], 0.7))
          .slice(0, 2)
      : strList(j.quotes, 2, 160),
    flags,
    message,
    followUps: heard.parentLines
      ? strList(j.followUps, 3, 120).filter((f) => grounded(f, heard.parentLines ?? [], 0.5))
      : strList(j.followUps, 3, 120),
    opener: str(j.opener, 160) || null,
    urgent: flags.some((f) => f.urgent),
  };
}

const STOP = new Set(
  "about after again also back been from have just like more much over really some still that them then they this very what when will with would your their there these those today".split(
    " ",
  ),
);

function contentWords(t: string): string[] {
  return (t.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !STOP.has(w));
}

/**
 * True if enough of the note's content words (matched on their first five letters) were said by
 * the parent. Keeps the model from "remembering" things nobody said.
 */
export function grounded(note: string, parentLines: string[], share: number): boolean {
  const words = contentWords(note);
  if (!words.length) return false;
  const heard = new Set(contentWords(parentLines.join(" ")).map((w) => w.slice(0, 5)));
  return words.filter((w) => heard.has(w.slice(0, 5))).length / words.length >= share;
}

const CONCERN =
  /\b(didn'?t|did not|haven'?t|have not|hasn'?t|forgot|forget|skipped|missed|ran out|no appetite|not hungry|couldn'?t|can'?t|cannot|bad|terrible|awful|pain|painful|hurt|hurts|sore|lonely|sad|down|worried|scared|dizzy|exhausted|barely)\b/i;

/** When the model fails: a plain summary from what June heard, so the family still sees the call. */
export function fallbackSummary(
  checklist: ItemKey[],
  heard: { flags: Flag[]; covered: ItemKey[] },
  parentLines: string[],
): Summary {
  const items: Summary["items"] = {};
  for (const k of checklist) {
    const lines = parentLines.filter((l) => ITEMS[k].words.test(l));
    if (!heard.covered.includes(k)) items[k] = { status: "not_discussed", note: "" };
    else if (lines.some((l) => CONCERN.test(l))) items[k] = { status: "concern", note: lines[0]?.slice(0, 160) ?? "" };
    else items[k] = { status: "ok", note: lines[0]?.slice(0, 160) ?? "Talked about it." };
  }
  return {
    headline: parentLines.length ? "Had a chat (short summary: the AI summary was unavailable)" : "No conversation",
    items,
    mood: { label: "unclear", note: "" },
    quotes: parentLines.filter((l) => l.split(" ").length >= 4).slice(0, 2),
    flags: heard.flags,
    message: null,
    followUps: [],
    opener: null,
    urgent: heard.flags.some((f) => f.urgent),
    source: "fallback",
  };
}

const MISSED = /\b(miss|missed|forgot|forget|skip|skipped|didn'?t|haven'?t|ran out|not taken)\b/i;

export function missedMeds(s: Summary | null | undefined): boolean {
  if (!s) return false;
  const m = s.items.medicines;
  return s.flags.some((f) => f.kind === "missed_meds") || (m?.status === "concern" && MISSED.test(m.note));
}

/**
 * Consecutive calls (today first, then earlier calls newest first) where medicines were missed.
 * Three in a row becomes an urgent flag for the family.
 */
export function medsStreak(today: Summary, earlier: (Summary | null)[]): number {
  if (!missedMeds(today)) return 0;
  let n = 1;
  for (const s of earlier) {
    if (!missedMeds(s)) break;
    n++;
  }
  return n;
}
