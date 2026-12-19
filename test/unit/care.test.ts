import { describe, expect, it } from "vitest";
import {
  fallbackSummary,
  medsStreak,
  normalizeSummary,
  redFlags,
  type Summary,
  safetyLine,
  touchedItems,
} from "../../src/care";

const kinds = (t: string) => redFlags(t).map((f) => f.kind);

describe("red flags", () => {
  it("catches falls, chest pain, breathing, stroke signs, distress and confusion", () => {
    expect(kinds("i fell in the bathroom this morning")).toEqual(["fall"]);
    expect(kinds("I had a fall yesterday")).toEqual(["fall"]);
    expect(kinds("I can't get up off the floor")).toEqual(["fall"]);
    expect(kinds("my chest feels tight")).toEqual(["chest_pain"]);
    expect(kinds("I've got a pain in my chest")).toEqual(["chest_pain"]);
    expect(kinds("i'm short of breath today")).toEqual(["breathing"]);
    expect(kinds("I can't move my arm properly")).toEqual(["stroke"]);
    expect(kinds("sometimes I just want to die")).toEqual(["distress"]);
    expect(kinds("I'm so confused, what day is it")).toEqual(["confusion"]);
  });
  it("ignores denials and ordinary talk", () => {
    expect(kinds("no I didn't fall, I'm fine")).toEqual([]);
    expect(kinds("no chest pain at all")).toEqual([]);
    expect(kinds("I watched the leaves fall in the garden")).toEqual([]);
    expect(kinds("I had chicken soup for lunch")).toEqual([]);
  });
  it("marks emergencies, and the safety line names the local number without medical advice", () => {
    expect(redFlags("I fell")[0]?.emergency).toBe(true);
    expect(redFlags("what day is it")[0]?.emergency).toBe(false);
    const uk = safetyLine("fall", "Margaret", "Priya", "999", "44");
    expect(uk).toMatch(/call 999/);
    expect(uk).toMatch(/urgent for Priya/);
    expect(safetyLine("distress", "Ed", "Sam", "911", "1")).toMatch(/988/);
    expect(safetyLine("distress", "Ed", "Sam", "112", "91")).not.toMatch(/988/);
  });
});

describe("checklist coverage", () => {
  const all = ["meals", "medicines", "sleep", "mood", "plans"] as const;
  it("counts an item when the parent mentions it", () => {
    expect(touchedItems("I had porridge for breakfast", "", [...all])).toContain("meals");
    expect(touchedItems("took my tablets already", "", [...all])).toEqual(["medicines"]);
  });
  it("counts an answer to June's question", () => {
    expect(touchedItems("yes all done this morning", "Have you taken your medicines today?", [...all])).toContain(
      "medicines",
    );
    expect(touchedItems("yes", "Have you taken your medicines today?", [...all])).toEqual([]);
  });
});

describe("family summary", () => {
  it("drops memories and quotes the parent never said", () => {
    const s = normalizeSummary(
      {
        quotes: ["the roses are out", "I love my new cane"],
        followUps: ["slipped in the garden", "knee sore after the walk to the market", "still using the cane"],
      },
      ["meals"],
      { flags: [], covered: [], parentLines: ["I slipped in the garden yesterday", "the roses are out"] },
    );
    expect(s.followUps).toEqual(["slipped in the garden"]);
    expect(s.quotes).toEqual(["the roses are out"]);
  });
  it("coerces model JSON and keeps flags heard live", () => {
    const s = normalizeSummary(
      {
        headline: "Good chat",
        items: { meals: { status: "ok", note: "Soup" }, medicines: { status: "weird" } },
        mood: { label: "good" },
        quotes: ["The roses are out", 5],
        flags: [{ kind: "bogus" }, { kind: "missed_meds", detail: "Forgot pills", urgent: false }],
        message: "Tell Priya I love her",
      },
      ["meals", "medicines", "sleep"],
      { flags: [{ kind: "fall", detail: "Mentioned a fall", urgent: true }], covered: ["sleep"] },
    );
    expect(s.items.meals?.status).toBe("ok");
    expect(s.items.medicines?.status).toBe("not_discussed");
    expect(s.items.sleep?.status).toBe("ok"); // June heard it even though the model skipped it
    expect(s.flags.map((f) => f.kind)).toEqual(["fall", "missed_meds"]);
    expect(s.urgent).toBe(true);
    expect(s.quotes).toEqual(["The roses are out"]);
    expect(s.message).toBe("Tell Priya I love her");
  });
  it("falls back to what June heard when the model fails", () => {
    const s = fallbackSummary(["meals", "medicines"], { flags: [], covered: ["meals", "medicines"] }, [
      "I had soup for lunch",
      "I forgot my tablets again",
    ]);
    expect(s.items.meals?.status).toBe("ok");
    expect(s.items.medicines?.status).toBe("concern");
  });
  it("turns missed medicines three days running into a streak", () => {
    const missed = (): Summary =>
      normalizeSummary({ items: { medicines: { status: "concern", note: "Forgot evening tablets" } } }, ["medicines"], {
        flags: [],
        covered: [],
      });
    const fine = normalizeSummary({ items: { medicines: { status: "ok", note: "Took them" } } }, ["medicines"], {
      flags: [],
      covered: [],
    });
    expect(medsStreak(missed(), [missed(), missed(), fine])).toBe(3);
    expect(medsStreak(missed(), [fine, missed()])).toBe(1);
    expect(medsStreak(fine, [missed(), missed()])).toBe(0);
  });
});
