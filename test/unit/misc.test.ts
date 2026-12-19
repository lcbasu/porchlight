import { describe, expect, it } from "vitest";
import { seal, unseal } from "../../src/crypto";
import { greeting, type Profile, systemPrompt } from "../../src/persona";
import { isDue, localClock } from "../../src/schedule";
import { classify, echoOverlap, isBackchannel } from "../../src/text";

const profile: Profile = {
  parentName: "Margaret",
  familyName: "Priya",
  level: "simple",
  checklist: ["meals", "medicines"],
  enjoys: ["roses"],
  notes: null,
  opener: "Did your knee feel better after the walk?",
  memory: ["knee sore after the walk"],
  calls: 0,
  emergency: "911",
  cc: "1",
  lang: "en",
  canBridge: false,
};

describe("greetings", () => {
  it("introduces June honestly on the first call", () => {
    expect(greeting(profile, "out")).toMatch(/^Hello Margaret! This is June, the daily check-in call Priya set up/);
    expect(greeting(profile, "out")).toMatch(/automated voice/);
  });
  it("opens with yesterday's follow-up on later calls", () => {
    expect(greeting({ ...profile, calls: 2 }, "out")).toBe(
      "Hello Margaret, it's June again, for our little chat. Did your knee feel better after the walk?",
    );
  });
  it("answers inbound callers, known or not", () => {
    expect(greeting(profile, "in")).toMatch(/pass a message on to Priya/);
    expect(greeting(null, "in")).toMatch(/won't keep any notes/);
  });
  it("steers the next item, and stays with a red flag", () => {
    const p = systemPrompt(profile, {
      remaining: ["medicines"],
      turn: 1,
      elapsedSec: 30,
      flagged: [],
      direction: "out",
    });
    expect(p).toMatch(/gently ask about whether they have taken their medicines/);
    expect(p).toMatch(/Never give medical advice/);
    const f = systemPrompt(profile, {
      remaining: ["medicines"],
      turn: 2,
      elapsedSec: 40,
      flagged: ["mentioned a fall"],
      direction: "out",
    });
    expect(f).toMatch(/call 911/);
    expect(f).not.toMatch(/gently ask about/);
  });
});

describe("conversation helpers", () => {
  it("spots opt-outs and goodbyes", () => {
    expect(classify("please stop calling me")).toBe("optout");
    expect(classify("don't ring me any more")).toBe("optout");
    expect(classify("okay bye June")).toBe("goodbye");
    expect(classify("I had toast")).toBe("talk");
  });
  it("spots echo and backchannel", () => {
    expect(echoOverlap("have you taken your medicines", "Have you taken your medicines today?")).toBe(1);
    // A real reply that reuses the greeting's words is not echo.
    expect(
      echoOverlap("hello june how are you", "Hello Margaret! This is June. I'm here for a chat. How are you today?"),
    ).toBeLessThan(0.7);
    expect(echoOverlap("yes I am", "yes I am fine")).toBe(0);
    expect(isBackchannel("mm hmm")).toBe(true);
  });
});

describe("phone numbers at rest", () => {
  it("seals and unseals with AES-GCM; the wrong key fails", async () => {
    const s = await seal("k1", "+14155550123");
    expect(s).not.toContain("4155550123");
    expect(await unseal("k1", s)).toBe("+14155550123");
    expect(await unseal("k2", s)).toBeNull();
  });
});

describe("schedule", () => {
  it("computes local time in the parent's zone and a 20-minute window", () => {
    const t = Date.UTC(2027, 0, 10, 14, 5); // 14:05 UTC
    expect(localClock(t, "America/New_York")).toEqual({ day: "2027-01-10", minutes: 9 * 60 + 5 });
    expect(localClock(t, "Asia/Kolkata")).toEqual({ day: "2027-01-10", minutes: 19 * 60 + 35 });
    expect(isDue("09:00", { minutes: 9 * 60 + 5 })).toBe(true);
    expect(isDue("09:00", { minutes: 9 * 60 + 25 })).toBe(false);
    expect(isDue("23:55", { minutes: 5 })).toBe(true);
  });
});
