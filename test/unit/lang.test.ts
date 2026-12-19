import { describe, expect, it } from "vitest";
import { redFlags, safetyLine, touchedItems } from "../../src/care";
import { bridgeReady, relayVoice } from "../../src/dial";
import type { Env } from "../../src/env";
import { consent, greetingIn, LANG_KEYS, LINES_BY_LANG } from "../../src/lang";
import type { Checkin } from "../../src/store";
import { classify } from "../../src/text";
import { familyBridgeTwiml, joinTwiml, parentBridgeTwiml, relayTwiml } from "../../src/twilio";

describe("consent to ring the family", () => {
  it.each([
    ["yes please", "yes"],
    ["okay, do it", "yes"],
    ["sí, por favor", "yes"],
    ["claro que sí", "yes"],
    ["हाँ, कर दीजिए", "yes"],
    ["जी हां", "yes"],
    ["no, don't bother her", "no"],
    ["no gracias", "no"],
    ["नहीं, रहने दो", "no"],
    ["अभी मत करो", "no"],
    ["i hit my head on the door", null],
    ["me duele la rodilla", null],
  ])("%s -> %s", (text, want) => {
    expect(consent(text)).toBe(want);
  });
});

describe("red flags in Hindi and Spanish", () => {
  const kinds = (t: string) => redFlags(t).map((f) => f.kind);
  it("catches falls, chest pain, breathing, distress", () => {
    expect(kinds("ay, me caí en la cocina")).toEqual(["fall"]);
    expect(kinds("me duele el pecho desde anoche")).toEqual(["chest_pain"]);
    expect(kinds("me falta el aire")).toEqual(["breathing"]);
    expect(kinds("a veces quiero morir")).toEqual(["distress"]);
    expect(kinds("मैं बाथरूम में गिर गई")).toEqual(["fall"]);
    expect(kinds("सीने में दर्द हो रहा है")).toEqual(["chest_pain"]);
    expect(kinds("साँस लेने में दिक्कत है")).toEqual(["breathing"]);
    expect(kinds("सांस नहीं आ रही")).toEqual(["breathing"]);
    expect(kinds("अब जीना नहीं चाहती")).toEqual(["distress"]);
  });
  it("respects a negation in the same clause, not one before a comma", () => {
    expect(kinds("no me caí, gracias")).toEqual([]);
    expect(kinds("No sé, me caí ayer")).toEqual(["fall"]);
    expect(kinds("no, I fell in the garden")).toEqual(["fall"]);
    expect(kinds("I didn't fall")).toEqual([]);
  });
  it("ticks the live checklist from Hindi and Spanish answers", () => {
    expect(touchedItems("desayuné pan y café", "", ["meals", "sleep"])).toEqual(["meals"]);
    expect(touchedItems("हाँ, दवा ले ली", "", ["medicines"])).toEqual(["medicines"]);
  });
});

describe("safety lines are fixed text in every language", () => {
  it("Spanish fall, with and without the bridge offer", () => {
    expect(safetyLine("fall", "Rosa", "Ana", "911", "1", "es")).toBe(
      "Rosa, eso me preocupa. Si se lastimó, o está pasando ahora mismo, cuelgue y llame al 911 enseguida. Lo marco como urgente para Ana ahora mismo. ¿Está a salvo en este momento?",
    );
    expect(safetyLine("fall", "Rosa", "Ana", "911", "1", "es", true)).toMatch(
      /¿Quiere que llame a Ana ahora mismo y le ponga en la línea con nosotros\?$/,
    );
  });
  it("Hindi distress names India's Tele-MANAS line; English names 988 in the US", () => {
    const hi = safetyLine("distress", "कमला", "रवि", "112", "91", "hi");
    expect(hi).toContain("112 पर कॉल कीजिए या 14416 पर, टेली-मानस हेल्पलाइन");
    expect(safetyLine("distress", "Margaret", "Priya", "911", "1")).toContain("988, the crisis line");
    expect(safetyLine("chest_pain", "Margaret", "Priya", "911", "1", "en", true)).toMatch(
      /Would you like me to ring Priya right now and put them on the line with us\?$/,
    );
  });
});

describe("June in each language", () => {
  it("every fixed line exists in every language", () => {
    for (const l of LANG_KEYS) {
      const L = LINES_BY_LANG[l];
      expect(L.crackle).toHaveLength(3);
      expect(L.nudge).toHaveLength(2);
      for (const v of [L.lostLine, L.timeUp, L.modelDown, L.optOut, L.again, ...L.fillers])
        expect(v.trim()).not.toBe("");
    }
  });
  it("greets in the parent's language", () => {
    const p = { parentName: "Rosa", familyName: "Ana", calls: 0, opener: null };
    expect(greetingIn("es", p, "out")).toMatch(/^¡Hola, Rosa! Soy June/);
    expect(greetingIn("hi", p, "in")).toMatch(/^नमस्ते Rosa जी, मैं जून बोल रही हूँ/);
  });
  it("understands goodbye and stop-calling in Spanish and Hindi", () => {
    expect(classify("bueno, adiós")).toBe("goodbye");
    expect(classify("por favor deje de llamarme")).toBe("optout");
    expect(classify("अच्छा, फिर मिलेंगे")).toBe("goodbye");
    expect(classify("मुझे फ़ोन मत करो")).toBe("optout");
  });
  it("picks Twilio's Hindi and Spanish voices, and keeps the English voice", () => {
    const env = { LANGUAGE: "en-US", VOICE: "XrExE9yKIg1WjnnlVkGX-0.9_0.7_0.8" } as Env;
    expect(relayVoice(env, "hi")).toEqual({ language: "hi-IN", voice: "IvLWq57RKibBrqZGpQrC" });
    expect(relayVoice(env, "es")).toEqual({ language: "es-US", voice: "uDhfdG2VwEjWZ4JYzggn" });
    expect(relayVoice(env, "en")).toEqual({ language: "en-US", voice: env.VOICE });
  });
});

describe("family bridge TwiML", () => {
  it("adds <Connect action> only when asked", () => {
    const base = {
      wsUrl: "wss://x/ws",
      greeting: "Hi",
      ttsProvider: "ElevenLabs",
      voice: "v",
      language: "en-US",
      hints: "",
    };
    expect(relayTwiml(base)).toContain("<Connect><ConversationRelay");
    expect(relayTwiml({ ...base, action: "https://x/twilio/after?c=1&z=2" })).toContain(
      '<Connect action="https://x/twilio/after?c=1&amp;z=2" method="POST"><ConversationRelay',
    );
  });
  it("parent waits in a conference that ends when they leave; family must press a key", () => {
    const p = parentBridgeTwiml({
      line: "Connecting you to Priya now.",
      voice: "Polly.Joanna-Neural",
      room: "porchlight-abc",
      holdUrl: "https://x/twilio/hold?l=en",
      timeLimit: 240,
    });
    expect(p).toContain(
      '<Dial timeLimit="240"><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="true"',
    );
    expect(p).toContain(">porchlight-abc</Conference>");
    const f = familyBridgeTwiml({ intro: "Press 1.", noAnswer: "Bye.", joinUrl: "https://x/twilio/bridge?b=1" });
    expect(f.match(/<Gather numDigits="1"/g)).toHaveLength(2);
    expect(f).toMatch(/<Say voice="Polly.Joanna-Neural">Bye.<\/Say><Hangup\/><\/Response>$/);
    expect(joinTwiml("porchlight-abc", 240)).toContain(">porchlight-abc</Conference>");
  });
});

describe("family bridge switch", () => {
  const secrets = {
    TWILIO_ACCOUNT_SID: "AC1",
    TWILIO_AUTH_TOKEN: "t",
    TWILIO_FROM_NUMBER: "+18145511006",
    DATA_KEY: "k",
  } as Env;
  const withFamily = { familyPhoneEnc: "sealed" } as Checkin;
  it("is on only with a family number and every Twilio secret", () => {
    expect(bridgeReady(secrets, withFamily)).toBe(true);
    expect(bridgeReady(secrets, { familyPhoneEnc: null } as Checkin)).toBe(false);
    for (const k of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"] as const) {
      expect(bridgeReady({ ...secrets, [k]: undefined }, withFamily)).toBe(false);
    }
  });
});
