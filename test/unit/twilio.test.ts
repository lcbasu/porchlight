import { describe, expect, it } from "vitest";
import { neurons } from "../../src/llm";
import {
  createCall,
  relayTwiml,
  sayTwiml,
  signWsToken,
  twilioSignature,
  validTwilioRequest,
  verifyWsToken,
} from "../../src/twilio";

describe("Twilio request signature", () => {
  // Worked example from https://www.twilio.com/docs/usage/security#validating-requests
  const token = "12345";
  const url = "https://example.com/myapp.php?foo=1&bar=2";
  const params = {
    CallSid: "CA1234567890ABCDE",
    Caller: "+14158675310",
    Digits: "1234",
    From: "+14158675310",
    To: "+18005551212",
  };
  it("matches Twilio's documented example", async () => {
    expect(await twilioSignature(token, url, params)).toBe("L/OH5YylLD5NRKLltdqwSvS0BnU=");
  });
  it("rejects a tampered request or a missing header", async () => {
    expect(await validTwilioRequest(token, url, params, "L/OH5YylLD5NRKLltdqwSvS0BnU=")).toBe(true);
    expect(await validTwilioRequest(token, url, { ...params, Digits: "9" }, "L/OH5YylLD5NRKLltdqwSvS0BnU=")).toBe(
      false,
    );
    expect(await validTwilioRequest(token, url, params, null)).toBe(false);
  });
});

describe("WebSocket token", () => {
  it("round-trips, carries direction, and expires", async () => {
    const t = await signWsToken("s3cret", { c: "call1", k: "chk", d: "out", e: 2000 });
    expect(await verifyWsToken("s3cret", t, 1000)).toEqual({ c: "call1", k: "chk", d: "out", e: 2000 });
    expect(await verifyWsToken("s3cret", t, 3000)).toBeNull();
    expect(await verifyWsToken("other", t, 1000)).toBeNull();
  });
});

describe("TwiML", () => {
  const xml = relayTwiml({
    wsUrl: "wss://x/ws?t=a&b",
    greeting: `Hello Margaret, it's June`,
    ttsProvider: "ElevenLabs",
    voice: "XrExE9yKIg1WjnnlVkGX-0.9_0.7_0.8",
    language: "en-US",
    hints: "June",
  });
  it("connects Conversation Relay with barge-in and echo filtering on", () => {
    expect(xml).toMatch(/<Connect><ConversationRelay /);
    expect(xml).toMatch(/url="wss:\/\/x\/ws\?t=a&amp;b"/);
    expect(xml).toMatch(/interruptible="any"/);
    expect(xml).toMatch(/echoPromptFiltering="true"/);
    expect(xml).toMatch(/welcomeGreeting="Hello Margaret, it&apos;s June"/);
    expect(xml).toMatch(/voice="XrExE9yKIg1WjnnlVkGX-0.9_0.7_0.8"/);
  });
  it("says and hangs up when capped", () => {
    expect(sayTwiml("busy & full")).toMatch(/<Say[^>]*>busy &amp; full<\/Say><Hangup\/>/);
  });
});

describe("createCall (mocked Twilio REST)", () => {
  const creds = { accountSid: "ACx", authToken: "tok", apiBase: "https://api.example" };
  const params = {
    to: "+14155550123",
    from: "+18145511006",
    twiml: "<Response/>",
    statusCallback: "https://w/twilio/status?c=1",
    timeLimit: 240,
    timeout: 25,
  };
  it("posts the documented fields with basic auth", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const fetcher = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return Response.json({ sid: "CA123", status: "queued" }, { status: 201 });
    }) as unknown as typeof fetch;
    const r = await createCall(creds, params, fetcher);
    expect(r).toEqual({ ok: true, sid: "CA123", status: "queued" });
    const s = seen as unknown as { url: string; init: RequestInit };
    expect(s.url).toBe("https://api.example/2010-04-01/Accounts/ACx/Calls.json");
    expect((s.init.headers as Record<string, string>).authorization).toBe(`Basic ${btoa("ACx:tok")}`);
    const body = s.init.body as URLSearchParams;
    expect(body.get("TimeLimit")).toBe("240");
    expect(body.get("Timeout")).toBe("25");
    expect(body.get("Twiml")).toBe("<Response/>");
    expect(body.getAll("StatusCallbackEvent")).toEqual(["initiated", "ringing", "answered", "completed"]);
  });
  it("reports Twilio errors and refuses oversize TwiML", async () => {
    const fetcher = (async () =>
      Response.json({ code: 21215, message: "Geo permission" }, { status: 400 })) as unknown as typeof fetch;
    expect(await createCall(creds, params, fetcher)).toMatchObject({ ok: false, code: 21215 });
    expect(await createCall(creds, { ...params, twiml: "x".repeat(4001) }, fetcher)).toMatchObject({ ok: false });
  });
});

describe("neuron accounting", () => {
  it("uses the published per-model rates", () => {
    expect(neurons("@cf/meta/llama-3.1-8b-instruct-fp8-fast", { input: 1_000_000, output: 0 })).toBe(4119);
  });
});

describe("film recording", () => {
  it("adds <Start><Recording> ahead of <Connect> only when asked", async () => {
    const { relayTwiml } = await import("../../src/twilio");
    const base = {
      wsUrl: "wss://x/ws",
      greeting: "Hi",
      ttsProvider: "ElevenLabs",
      voice: "v",
      language: "en-US",
      hints: "",
    };
    expect(relayTwiml(base)).not.toMatch(/<Recording/);
    const rec = relayTwiml({ ...base, recordingCallback: "https://x/twilio/recording" });
    expect(rec).toMatch(
      /<Response><Start><Recording name="film" channels="dual" track="both" trim="do-not-trim" recordingStatusCallback="https:\/\/x\/twilio\/recording"/,
    );
    expect(rec.indexOf("</Start>")).toBeLessThan(rec.indexOf("<Connect"));
  });
  it("matches film numbers on digits only", async () => {
    const { isFilmNumber } = await import("../../src/twilio");
    expect(isFilmNumber("+91 98765 43210, +14155559898", "+919876543210")).toBe(true);
    expect(isFilmNumber("+14155559898", "+14155559899")).toBe(false);
    expect(isFilmNumber(undefined, "+14155559898")).toBe(false);
    expect(isFilmNumber("+1415", "")).toBe(false);
  });
});
