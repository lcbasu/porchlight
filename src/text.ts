// Text helpers for a spoken conversation. Pure functions, unit-tested.

export type Intent = "gibberish" | "goodbye" | "optout" | "talk";

const GOODBYE =
  /\b(good ?bye|bye( bye)?|see you|see ya|gotta go|got to go|have to go|need to go|talk (to you )?later|hang(ing)? up|good ?night)\b/i;
const OPT_OUT =
  /\b(stop (calling|ringing|phoning)( me)?|(don'?t|do not) (call|ring|phone) (me )?(again|any ?more)|unsubscribe|no more (calls|check-?ins))\b/i;

/** Classify a final transcript. Speech-to-text gives us words, so "gibberish" means nothing usable. */
/** The same intents in Spanish and Hindi (no \b: it is ASCII-only in JS regexes). */
const GOODBYE_INTL =
  /adi[oó]s|hasta luego|hasta mañana|nos vemos|chao|chau|अलविदा|फिर मिलेंगे|बाद में बात|फ़ोन रखती|फोन रखती|फ़ोन रखता|फोन रखता|बाय/iu;
const OPT_OUT_INTL =
  /no (?:me )?(?:vuelva a llamar|llame m[aá]s|llames m[aá]s)|deje de llamar(?:me)?|deja de llamar(?:me)?|ya no me llame|फ़ोन मत कर|फोन मत कर|कॉल मत कर|दोबारा फ़ोन मत|दोबारा फोन मत|अब फ़ोन मत|अब फोन मत/iu;

export function classify(utterance: string): Intent {
  const text = utterance.trim();
  if (isGibberish(text)) return "gibberish";
  if (OPT_OUT.test(text) || OPT_OUT_INTL.test(text)) return "optout";
  if ((GOODBYE.test(text) || GOODBYE_INTL.test(text)) && wordCount(text) <= 12) return "goodbye";
  return "talk";
}

export function isGibberish(text: string): boolean {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (letters.length < 2) return true;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length === 0) return true;
  // One noise token repeated, e.g. "uh uh uh" or "hmm".
  const filler = new Set(["uh", "um", "hmm", "hm", "mm", "er", "ah", "eh", "uhh", "umm", "mhm"]);
  if (words.every((w) => filler.has(w))) return true;
  return false;
}

export function wordCount(text: string): number {
  return (text.match(/\S+/g) ?? []).length;
}

/** Rough speaking time for TTS at June's unhurried pace (~2.4 words a second, speed 0.9). */
export function speechMs(text: string): number {
  return Math.round((wordCount(text) / 2.4) * 1000) + 600;
}

/**
 * Removes what must never be spoken: markdown, emoji, and stage directions such as
 * *chuckles* or (laughs). Stateful so it works across streamed token boundaries.
 */
export class SpokenFilter {
  private depth = 0;
  private closer: string[] = [];

  push(token: string): string {
    let out = "";
    for (const ch of token) {
      if (this.depth > 0) {
        if (ch === this.closer[this.closer.length - 1]) {
          this.closer.pop();
          this.depth--;
        } else if (ch === "*" || ch === "(" || ch === "[") {
          this.closer.push(ch === "(" ? ")" : ch === "[" ? "]" : "*");
          this.depth++;
        }
        continue;
      }
      if (ch === "*" || ch === "(" || ch === "[") {
        this.closer.push(ch === "(" ? ")" : ch === "[" ? "]" : "*");
        this.depth++;
        continue;
      }
      if (ch === "#" || ch === "_" || ch === "`" || ch === "~") continue;
      if (/\p{Extended_Pictographic}/u.test(ch)) continue;
      out += ch;
    }
    return out;
  }
}

/** Collapse whitespace so history and memory stay tidy. */
export function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const BACKCHANNEL = new Set([
  "yeah",
  "yes",
  "yep",
  "ok",
  "okay",
  "mm",
  "mhm",
  "mm-hmm",
  "uh-huh",
  "right",
  "sure",
  "oh",
  "wow",
  "aha",
  "ah",
  "hmm",
  "huh",
  "cool",
  "nice",
  "alright",
  "i",
  "see",
  "got",
  "it",
  "uh",
  "huh",
  "true",
  "really",
]);

/** A turn made only of listening noises ("yeah", "uh huh", "okay right"). */
export function isBackchannel(text: string): boolean {
  const words = text.toLowerCase().match(/[\p{L}-]+/gu) ?? [];
  return words.length > 0 && words.length <= 3 && words.every((w) => BACKCHANNEL.has(w));
}

/**
 * Share of the caller's words that sit inside a run of three or more words June just said, in
 * the same order. A speakerphone can feed June's own voice back into the microphone; that
 * transcript is not a turn. Contiguous runs (not loose word overlap) keep a real reply such as
 * "hello June, how are you?" after "...How are you today?" from being mistaken for echo.
 */
export function echoOverlap(utterance: string, agentSaid: string): number {
  const words = utterance.toLowerCase().match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
  if (words.length < 4) return 0;
  const said = agentSaid.toLowerCase().match(/\p{L}+(?:'\p{L}+)?/gu) ?? [];
  const grams = new Set<string>();
  for (let i = 0; i + 2 < said.length; i++) grams.add(`${said[i]} ${said[i + 1]} ${said[i + 2]}`);
  const covered = new Array<boolean>(words.length).fill(false);
  for (let i = 0; i + 2 < words.length; i++) {
    if (grams.has(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)) covered[i] = covered[i + 1] = covered[i + 2] = true;
  }
  return covered.filter(Boolean).length / words.length;
}

/** Strip a model's JSON answer out of surrounding prose or code fences. */
export function parseJsonObject(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const v = JSON.parse(text.slice(start, end + 1));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
