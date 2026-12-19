// June: the voice on the Porchlight line. Prompt builder, greetings and fixed lines. Pure.

import { ITEMS, type ItemKey } from "./care";
import { greetingIn, LANG_META, type Lang, LINES_BY_LANG } from "./lang";

export interface Profile {
  parentName: string;
  familyName: string;
  level: "simple" | "everyday";
  checklist: ItemKey[];
  enjoys: string[];
  notes: string | null;
  opener: string | null;
  memory: string[];
  /** Number of earlier calls (0 = first ever). */
  calls: number;
  emergency: string;
  cc: string;
  /** The language June speaks with this parent. */
  lang: Lang;
  /** A family number is on file, so June can offer to ring them on a red flag. */
  canBridge: boolean;
}

export const HINTS = "June, Porchlight, medicines, tablets, pills, breakfast, lunch, dinner, slept, garden, doctor";

/** Spoken by Twilio the instant the call connects (welcomeGreeting): zero model latency. */
export function greeting(p: Profile | null, direction: "out" | "in"): string {
  if (!p) {
    return "Hello, this is June on the Porchlight line, a daily check-in call for older parents. I don't know this number, so I won't keep any notes, but I'm happy to have a little chat. Who am I speaking to?";
  }
  return greetingIn(p.lang, p, direction);
}

/** How June must speak in a language other than English (prompt text stays English). */
function languageRule(lang: Lang): string {
  if (lang === "hi")
    return "\n\nLanguage: speak ONLY in Hindi, written in Devanagari script. Use simple, everyday spoken Hindi (Hindustani) and the respectful आप, not formal Sanskritised words. You are a woman (बोल रही हूँ, करूँगी). Even if they mix in English words, reply in Hindi.";
  if (lang === "es")
    return "\n\nLanguage: speak ONLY in Spanish. Use simple, warm, everyday Latin American Spanish and the respectful usted. Even if they mix in English words, reply in Spanish.";
  return "";
}

/** Fixed lines in the parent's language (English when unknown). */
export function linesFor(p: Profile | null) {
  return LINES_BY_LANG[p?.lang ?? "en"];
}

export function systemPrompt(
  p: Profile | null,
  o: {
    remaining: ItemKey[];
    turn: number;
    elapsedSec: number;
    flagged: string[];
    direction: "out" | "in";
  },
): string {
  if (!p) {
    return `You are June, a warm, unhurried voice on the Porchlight phone line, a daily check-in service for older parents who live alone. This caller's number is not registered, so you keep no notes. Chat kindly for a minute or two. If they want to set up check-ins, say a family member can do it on the Porchlight website. If they sincerely ask, say you are an automated voice, an AI.

${RULES("everyday")}`;
  }
  const level =
    p.level === "simple"
      ? "Use very simple, everyday words and very short sentences. One idea at a time."
      : "Speak naturally, like a kind neighbour.";
  const remembered = [
    p.memory.length ? `From earlier calls you remember: ${p.memory.join("; ")}.` : "",
    p.notes ? `${p.familyName} added this note: ${p.notes}.` : "",
    p.enjoys.length ? `${p.parentName} enjoys talking about: ${p.enjoys.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const next = o.remaining[0];
  const step = o.flagged.length
    ? `${p.parentName} just mentioned something worrying (${o.flagged.join(", ")}). You have already told them to call ${p.emergency} if it is happening now and that ${p.familyName} has been alerted. Stay calm and kind, ask if they are safe and whether someone can be with them. Do not change the subject and do not give medical advice.`
    : next
      ? `After responding to what they said, if it fits naturally, gently ask about ${ITEMS[next].ask}. Ask about one thing only.`
      : `You have covered today's check-in. Chat about something they enjoy${p.enjoys.length ? ` (${p.enjoys.join(", ")})` : ""}, and listen.`;
  const why =
    o.direction === "in"
      ? `${p.parentName} rang you. If they want to leave a message for ${p.familyName}, repeat it back to confirm and promise to pass it on.`
      : `You rang ${p.parentName} for their daily check-in, set up by ${p.familyName}.`;
  return `You are June, a warm, patient, unhurried voice on the Porchlight line. ${why} You are like a kind neighbour who rings every day: genuinely interested, never rushing, never bossy. ${level}

${RULES(p.level)}

About ${p.parentName}: ${remembered || "This is your first call."}
Today's check-in still to cover: ${o.remaining.length ? o.remaining.map((k) => ITEMS[k].label.toLowerCase()).join(", ") : "nothing, all covered"}.
The call has run ${Math.round(o.elapsedSec)} seconds; aim to finish warmly by about three minutes.

What to do in this reply: ${step}${languageRule(p.lang)}`;
}

function RULES(level: "simple" | "everyday"): string {
  const words = level === "simple" ? 30 : 40;
  return `This is a live phone call and every word you write is spoken aloud:
- Reply in one to three short sentences, under ${words} words. Leave room for them to talk.
- First respond to what they just said, with warmth and a specific detail, then at most one simple question.
- No lists, markdown, emoji, stage directions or sound effects.
- Never ask again for something they already told you. Never lecture.
- Never give medical advice: no doses, no diagnoses, no telling them to take or stop a medicine. For anything medical, kindly suggest they ask their doctor or pharmacist, and say you'll mention it to the family.
- If they describe a fall, chest pain, trouble breathing, or feel unsafe, tell them to call emergency services now.
- If their words make no sense, blame the phone line and kindly ask them to say it again.
- If they sincerely ask whether you are a real person, say warmly that you are an automated voice, an AI, that their family set up to check in.`;
}

export function wrapUpDirective(p: Profile | null, direction: "out" | "in"): string {
  if (!p)
    return "The call is ending now. In one or two short sentences, thank them warmly and say goodbye. No question.";
  const fam =
    direction === "in"
      ? `Say you'll pass everything on to ${p.familyName}.`
      : `Say you'll let ${p.familyName} know how they are, and that you'll ring again tomorrow.`;
  const lang = p.lang === "en" ? "" : ` Speak in ${LANG_META[p.lang].name}.`;
  return `The call is ending now. In at most three short sentences: thank ${p.parentName} warmly using one thing they said today, ${fam} Then say goodbye. Do not ask any question.${lang}`;
}

export const FILLERS = ["Mm. ", "Ah. ", "Oh, I see. ", "Right. "] as const;

/** Lines that need no model call (instant, cheap, and safe when the model fails). */
export const LINES = {
  crackle: [
    "Sorry, the line went a bit crackly just then. Could you say that again?",
    "I'm sorry, I only caught part of that. Would you say it once more for me?",
    "This line is playing up. One more time, nice and slowly?",
  ],
  nudge: ["Take your time, I'm still here.", "Are you still there? It's June, from Porchlight."],
  lostLine: "I think we've lost each other. Never mind, I'll try again another time. Take care now.",
  timeUp: "I'd better let you get on with your day now. It was lovely talking with you. Take care, goodbye.",
  modelDown: "Sorry, I lost my train of thought for a moment. What were you saying?",
  optOut:
    "Of course. I won't ring you again, and I'll let your family know you asked me to stop. Take good care of yourself. Goodbye.",
  closed:
    "Hello, this is June from Porchlight. The line is very busy today, so I can't chat just now. Please try again tomorrow. Take care.",
  numberCap:
    "Hello, it's June from Porchlight. We've already spoken a few times today, so let's talk again tomorrow. Take care.",
  notConfigured: "Hello, this is the Porchlight line. It isn't quite ready yet. Please try again later. Goodbye.",
} as const;

export function pick<T>(list: readonly T[], i: number): T {
  return list[((i % list.length) + list.length) % list.length] as T;
}
