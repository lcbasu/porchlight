#!/usr/bin/env node
// End-to-end: boots `wrangler dev --env test` (mock model, local D1, real Durable Objects) and a
// mock Twilio REST API on :8799. A judge's "Call me now" goes all the way through: the Worker
// asks "Twilio" to dial, the mock posts signed status callbacks and answers with the
// Conversation Relay simulator, a person plays the parent, and the family summary appears.
//   npm run test:e2e
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { answer, dial, sign } from "../../sim/relay.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const port = 8788;
const base = `http://localhost:${port}`;
const AUTH = "test-only-auth-token";
const FROM = "+18145511006";
let server = null;
let mock = null;

const run = Math.floor(Math.random() * 90 + 10);
// 555-01xx numbers are reserved for fiction; the 415 area code passes the allow-list.
const num = (n) => `+1415555${String(run).padStart(2, "0")}${String(n).padStart(2, "0")}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- mock Twilio REST

const expected = new Map();
const created = [];
/** Live-call updates (POST /Calls/{sid}.json): the family-bridge rescue. */
const updated = [];
function expectCall(to) {
  return new Promise((resolve) => expected.set(to, resolve));
}

function startMockTwilio() {
  mock = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => {
      body += d;
    });
    req.on("end", () => {
      const m = /^\/2010-04-01\/Accounts\/([^/]+)\/Calls(?:\/([^/]+))?\.json$/.exec(req.url ?? "");
      const auth = req.headers.authorization ?? "";
      if (!m || req.method !== "POST" || auth !== `Basic ${Buffer.from(`${m[1]}:${AUTH}`).toString("base64")}`) {
        res.writeHead(401, { "content-type": "application/json" });
        return res.end(JSON.stringify({ code: 20003, message: "Authenticate" }));
      }
      const form = new URLSearchParams(body);
      if (m[2]) {
        updated.push({ sid: m[2], ...Object.fromEntries(form) });
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ sid: m[2], status: "in-progress" }));
      }
      const params = Object.fromEntries(form);
      params.StatusCallbackEvent = form.getAll("StatusCallbackEvent");
      const sid = `CA${crypto.randomUUID().replace(/-/g, "")}`;
      created.push(params);
      res.writeHead(201, { "content-type": "application/json" });
      res.end(JSON.stringify({ sid, status: "queued", to: params.To, from: params.From }));
      const resolve = expected.get(params.To);
      expected.delete(params.To);
      if (resolve) resolve(twilioCall(params, sid));
    });
  });
  return new Promise((r) => mock.listen(8799, "127.0.0.1", r));
}

/** What Twilio does with a created call: callbacks, then (if answered) the relay session. */
function twilioCall(params, sid) {
  return {
    params,
    sid,
    async status(CallStatus, extra = {}) {
      const p = { AccountSid: "ACtest", CallSid: sid, CallStatus, From: params.From, To: params.To, ...extra };
      const res = await fetch(params.StatusCallback, {
        method: "POST",
        body: new URLSearchParams(p),
        headers: { "X-Twilio-Signature": sign(AUTH, params.StatusCallback, p) },
      });
      return res.status;
    },
    async answer() {
      await this.status("ringing");
      await this.status("in-progress");
      return answer(params.Twiml, { callSid: sid, from: params.From, to: params.To });
    },
  };
}

// ---------------------------------------------------------------- helpers

async function boot(extra = [], { fresh = true } = {}) {
  const persist = path.join(root, ".wrangler", "e2e");
  if (fresh) rmSync(persist, { recursive: true, force: true });
  const wr = path.join(root, "node_modules", ".bin", "wrangler");
  const env = { ...process.env, WRANGLER_HIDE_BANNER: "true", WRANGLER_SEND_METRICS: "false", CI: "1" };
  execFileSync(wr, ["d1", "migrations", "apply", "DB", "--local", "--env", "test", "--persist-to", persist], {
    cwd: root,
    env,
    stdio: "ignore",
  });
  server = spawn(
    wr,
    [
      "dev",
      "--env",
      "test",
      "--port",
      String(port),
      "--persist-to",
      persist,
      "--show-interactive-dev-session=false",
      ...extra,
    ],
    { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  server.stdout.on("data", (d) => {
    log += d;
  });
  server.stderr.on("data", (d) => {
    log += d;
  });
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${base}/health`);
      if (r.ok) return;
    } catch {}
    await sleep(500);
  }
  throw new Error(`wrangler dev did not start:\n${log}`);
}

async function getJson(p, init) {
  const r = await fetch(`${base}${p}`, init);
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}

function leading(buf) {
  let n = 0;
  for (const b of buf) {
    if (b === 0) {
      n += 8;
      continue;
    }
    return n + Math.clz32(b) - 24;
  }
  return n;
}

async function pow() {
  const { challenge } = await getJson("/api/challenge");
  const bits = Number(challenge.split(".")[2]);
  let i = 0;
  while (leading(createHash("sha256").update(`${challenge}:${i}`).digest()) < bits) i++;
  await sleep(80); // POW_MIN_MS=50 in the test env
  return { challenge, solution: String(i) };
}

const form = (phone, extra = {}) => ({
  phone,
  parentName: "Margaret",
  familyName: "Priya",
  checklist: ["meals", "medicines", "sleep", "mood", "plans"],
  enjoys: "her roses, the cricket",
  level: "everyday",
  pretendHistory: false,
  consent: true,
  website: "",
  ...extra,
});

async function demo(phone, extra = {}) {
  const p = await pow();
  return getJson("/api/demo", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...form(phone, extra), ...p }),
  });
}

/** Judge clicks "Call me now" and picks up. */
async function demoCall(phone, extra = {}) {
  const pending = expectCall(phone);
  const r = await demo(phone, extra);
  assert.equal(r.ok, true, JSON.stringify(r));
  const tw = await pending;
  const call = await tw.answer();
  return { r, tw, call };
}

/** A webhook exactly as Twilio would send it (signed). */
async function twilioPost(url, params) {
  const res = await fetch(url, {
    method: "POST",
    body: new URLSearchParams(params),
    headers: { "X-Twilio-Signature": sign(AUTH, url, params) },
  });
  return { status: res.status, text: await res.text() };
}

async function dash(token) {
  return getJson(`/api/d/${token}`);
}

async function until(fn, ms = 15000, every = 200) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(every);
  }
  throw new Error("condition not met in time");
}

const finalSummary = (token, callId) =>
  until(async () => {
    const d = await dash(token);
    const c = d.calls?.find((x) => x.id === callId);
    return c?.summary && !c.summary.partial ? c : null;
  });

const results = [];
async function test(name, fn) {
  const t0 = performance.now();
  try {
    const info = await fn();
    results.push({ name, ok: true });
    console.log(`  ok   ${name}${info ? ` (${info})` : ""} ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  } catch (err) {
    results.push({ name, ok: false });
    console.log(`  FAIL ${name}\n       ${err.stack ?? err}`);
  }
}

const health = () => getJson("/health");

/** Same local data, restarted with different vars (`--var KEY:VALUE`). */
async function restart(vars = {}) {
  server.kill("SIGTERM");
  await new Promise((r) => server.once("exit", r));
  await boot(
    Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]),
    { fresh: false },
  );
}

const ttfts = [];
const track = (r) => {
  if (r.ttftMs != null) ttfts.push(r.ttftMs);
  return r;
};

// ---------------------------------------------------------------- tests

async function main() {
  await startMockTwilio();
  if (!process.env.E2E_BASE) await boot();
  console.log(`e2e against ${base}, mock Twilio on :8799`);

  await test("pages and status", async () => {
    const home = await (await fetch(`${base}/`)).text();
    assert.match(home, /Call me now/);
    assert.match(home, /\+1 814 551 1006/);
    assert.match(await (await fetch(`${base}/setup`)).text(), /Start daily check-ins/);
    const s = await getJson("/api/status");
    assert.equal(s.outbound, true);
  });

  await test("demo form refuses bad input and bots", async () => {
    assert.match((await demo("+1 900 555 0100")).error, /isn't one we call/);
    assert.match((await demo("+234 803 123 4567")).error, /only the US, Canada, the UK, India/);
    assert.match((await demo(num(1), { consent: false })).error, /confirm the number/);
    assert.match((await demo(num(1), { website: "http://spam" })).error, /Bot check/);
    const noWork = await getJson("/api/demo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...form(num(1)), challenge: "x.1.6.y", solution: "1" }),
    });
    assert.match(noWork.error, /Bot check/);
    // A spent challenge can't be replayed.
    const p = await pow();
    const once = { method: "POST", headers: { "content-type": "application/json" } };
    const pending = expectCall(num(2));
    const a = await getJson("/api/demo", { ...once, body: JSON.stringify({ ...form(num(2)), ...p }) });
    assert.equal(a.ok, true);
    const tw = await pending;
    await tw.status("no-answer");
    const b = await getJson("/api/demo", { ...once, body: JSON.stringify({ ...form(num(3)), ...p }) });
    assert.match(b.error, /already used/);
  });

  await test("Call me now: Twilio is asked to dial with Conversation Relay TwiML and hard limits", async () => {
    const pending = expectCall(num(4));
    const r = await demo(num(4), { pretendHistory: true, opener: "Did your knee feel better after the walk" });
    assert.equal(r.ok, true);
    const tw = await pending;
    const p = tw.params;
    assert.equal(p.From, FROM);
    assert.equal(p.To, num(4));
    assert.equal(p.TimeLimit, "36"); // HARD_MAX_CALL_SECONDS in the test env (240 in production)
    assert.equal(p.Timeout, "25");
    assert.deepEqual(p.StatusCallbackEvent, ["initiated", "ringing", "answered", "completed"]);
    assert.match(p.StatusCallback, /\/twilio\/status\?c=/);
    assert.match(p.Twiml, /<Connect><ConversationRelay /);
    assert.match(p.Twiml, /echoPromptFiltering="true"/);
    assert.match(
      p.Twiml,
      /welcomeGreeting="Hello Margaret, it&apos;s June again, for our little chat\. Did your knee feel better after the walk\?"/,
    );
    assert.ok(p.Twiml.length < 4000);
    await tw.status("no-answer");
    const c = await finalSummary(r.dash, r.callId);
    assert.equal(c.status, "no-answer");
    assert.equal(c.summary.headline, "Didn't answer");
  });

  let memo = null;
  await test("a whole check-in: live checklist ticks, then the family summary", async () => {
    const { r, tw, call } = await demoCall(num(5));
    assert.match(call.greeting, /^Hello Margaret! This is June, the daily check-in call Priya set up/);
    const a = track(await call.ask("oh hello dear, i'm fine, i had porridge for breakfast"));
    assert.match(a.text, /Margaret/);
    const live = await until(async () => {
      const c = (await dash(r.dash)).calls.find((x) => x.id === r.callId);
      return c?.status === "in-progress" && c.live?.covered.includes("meals") ? c : null;
    });
    assert.ok(live.live.covered.includes("mood"));
    track(await call.ask("yes i took my tablets this morning"));
    track(await call.ask("i slept quite well thank you"));
    track(await call.ask("i'm going to the garden today to see my roses"));
    const bye = track(await call.ask("okay bye now"));
    assert.match(bye.text, /Goodbye/);
    await call.waitEnd();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "61" });
    const c = await finalSummary(r.dash, r.callId);
    assert.equal(c.status, "completed");
    for (const k of ["meals", "medicines", "sleep", "plans"]) assert.equal(c.summary.items[k].status, "ok", k);
    assert.equal(c.summary.urgent, false);
    assert.ok(c.summary.quotes.length >= 1);
    memo = r;
    return `${c.summary.headline}`;
  });

  await test("next call remembers: June opens with yesterday's follow-up", async () => {
    await sleep(2100); // COOLDOWN_SECONDS=2 in the test env
    const pending = expectCall(num(5));
    const again = await getJson(`/api/d/${memo.dash}/call`, { method: "POST" });
    assert.equal(again.ok, true, JSON.stringify(again));
    const tw = await pending;
    assert.match(tw.params.Twiml, /it&apos;s June again, for our little chat\. How is the garden coming along\?/);
    const call = await tw.answer();
    const r = track(await call.ask("the garden is lovely thank you"));
    assert.match(r.text, /remember/);
    call.hangup();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "20" });
    const d = await dash(memo.dash);
    assert.deepEqual(d.checkin.memory, ["the garden and her roses"]);
  });

  await test("red flag: a fall gets the 911 safety line at once and an urgent mark mid-call", async () => {
    const { r, tw, call } = await demoCall(num(6));
    const s = await call.ask("well i fell in the kitchen this morning");
    assert.match(s.text, /call 911 straight away/);
    assert.match(s.text, /urgent for Priya/);
    assert.doesNotMatch(s.text, /ring Priya/, "no family number, so no bridge offer");
    assert.ok(s.ttftMs < 400, `safety line must be instant, got ${s.ttftMs}`);
    const live = await until(async () => {
      const c = (await dash(r.dash)).calls.find((x) => x.id === r.callId);
      return c?.urgent && c.status === "in-progress" ? c : null;
    });
    assert.equal(live.live.flags[0].kind, "fall");
    const next = await call.ask("i'm alright now, just a bruise");
    assert.ok(next.text.length > 10);
    call.hangup();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "30" });
    const c = await finalSummary(r.dash, r.callId);
    assert.equal(c.summary.urgent, true);
    assert.ok(c.summary.flags.some((f) => f.kind === "fall" && f.urgent));
    return `${s.ttftMs.toFixed(0)} ms to the safety line`;
  });

  await test("family bridge: a fall, June offers to ring Priya, the parent says yes, Priya presses 1 and joins", async () => {
    const family = num(21);
    const { r, tw, call } = await demoCall(num(20), { familyPhone: family });
    const action = /<Connect action="([^"]+)"/.exec(tw.params.Twiml)?.[1]?.replace(/&amp;/g, "&");
    assert.equal(action, `${base}/twilio/after?c=${r.callId}`);
    const offer = await call.ask("oh dear, i fell in the hallway this morning");
    assert.match(offer.text, /call 911 straight away/);
    assert.match(offer.text, /Would you like me to ring Priya right now and put them on the line with us\?$/);
    assert.ok(offer.ttftMs < 400, `offer must be instant, got ${offer.ttftMs}`);
    const ringing = expectCall(family);
    const yes = await call.ask("yes please");
    assert.match(yes.text, /I'm ringing Priya now/);
    const fam = await ringing;
    assert.equal(fam.params.From, FROM);
    assert.match(fam.params.Twiml, /<Gather numDigits="1"/);
    assert.match(fam.params.Twiml, /calling about Margaret\. On their check-in call just now they mentioned a fall/);
    assert.match(fam.params.StatusCallback, /\/twilio\/status\?c=/);
    const joinUrl = /action="([^"]+\/twilio\/bridge\?b=[^"]+)"/.exec(fam.params.Twiml)?.[1]?.replace(/&amp;/g, "&");
    assert.ok(joinUrl);
    const end = await call.waitEnd(20000);
    const handoff = JSON.parse(end.handoffData);
    assert.equal(handoff.reason, "bridge");
    // Twilio asks the <Connect action> what comes next: the parent waits in the conference.
    const after = await twilioPost(action, { CallSid: tw.sid, HandoffData: end.handoffData, SessionStatus: "ended" });
    assert.equal(after.status, 200);
    assert.match(after.text, /Connecting you to Priya now/);
    const room = `porchlight-${r.callId}`;
    assert.match(after.text, new RegExp(`endConferenceOnExit="true"[^>]*>${room}</Conference>`));
    assert.match(after.text, /waitUrl="[^"]+\/twilio\/hold\?l=en"/);
    const holdUrl = `${base}/twilio/hold?l=en`;
    assert.match((await twilioPost(holdUrl, { CallSid: tw.sid })).text, /Still ringing your family/);
    // Priya picks up and presses 1.
    await fam.status("in-progress");
    const join = await twilioPost(joinUrl, { CallSid: fam.sid, Digits: "1" });
    assert.match(join.text, new RegExp(`<Conference[^>]*>${room}</Conference>`));
    await fam.status("completed", { CallDuration: "45" });
    await sleep(300);
    assert.ok(!updated.some((u) => u.sid === tw.sid), "a joined bridge needs no rescue");
    await call.waitClosed();
    const c = await finalSummary(r.dash, r.callId);
    assert.ok(c.summary.flags.some((f) => /June rang them/.test(f.detail)));
    assert.equal(c.summary.urgent, true);
  });

  await test("family bridge: Priya doesn't pick up, so the parent hears a kind message instead of waiting", async () => {
    const family = num(23);
    const { r, tw, call } = await demoCall(num(22), { familyPhone: family });
    await call.ask("i've fallen and i can't get up");
    const ringing = expectCall(family);
    await call.ask("yes");
    const fam = await ringing;
    const end = await call.waitEnd(20000);
    await twilioPost(`${base}/twilio/after?c=${r.callId}`, { CallSid: tw.sid, HandoffData: end.handoffData });
    await fam.status("no-answer");
    const rescue = await until(async () => updated.find((u) => u.sid === tw.sid), 5000);
    assert.match(rescue.Twiml, /I couldn&apos;t reach Priya just now\. It&apos;s marked urgent/);
    assert.match(rescue.Twiml, /<Hangup\/>/);
  });

  await test("family bridge webhooks: unsigned refused; a normal end just hangs up", async () => {
    const unsigned = await fetch(`${base}/twilio/after?c=x`, { method: "POST", body: new URLSearchParams({}) });
    assert.equal(unsigned.status, 403);
    for (const hook of ["after", "bridge", "hold", "status", "voice"]) {
      const empty = await fetch(`${base}/twilio/${hook}`, { method: "POST" });
      assert.equal(empty.status, 403, `${hook} with no body must be 403, not 500`);
    }
    const normal = await twilioPost(`${base}/twilio/after?c=x`, { HandoffData: '{"reason":"goodbye"}' });
    assert.match(normal.text, /<Response><Hangup\/><\/Response>/);
    const forgedJoin = await fetch(`${base}/twilio/bridge?b=x`, {
      method: "POST",
      body: new URLSearchParams({ Digits: "1" }),
    });
    assert.equal(forgedJoin.status, 403);
  });

  await test("Spanish: June speaks Spanish, and a fall gets the Spanish safety line at once", async () => {
    const { tw, call } = await demoCall(num(24), { lang: "es", opener: "ignored in Spanish" });
    assert.match(tw.params.Twiml, /language="es-US"/);
    assert.match(tw.params.Twiml, /voice="uDhfdG2VwEjWZ4JYzggn"/);
    assert.match(call.greeting, /^¡Hola, Margaret! Soy June, la llamada diaria que Priya preparó para usted/);
    const s = await call.ask("ay, me caí en la cocina esta mañana");
    assert.match(s.text, /Si se lastimó, o está pasando ahora mismo, cuelgue y llame al 911 enseguida/);
    assert.match(s.text, /¿Está a salvo en este momento\?$/);
    assert.ok(s.ttftMs < 400);
    call.hangup();
    return `${s.ttftMs.toFixed(0)} ms`;
  });

  await test("Hindi: Devanagari greeting, Hindi voice, and the Hindi safety line with India's numbers", async () => {
    const pending = expectCall("+919812345678");
    const r = await demo("+91 98123 45678", { lang: "hi" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const tw = await pending;
    assert.match(tw.params.Twiml, /language="hi-IN"/);
    const call = await tw.answer();
    assert.match(call.greeting, /^नमस्ते Margaret जी! मैं जून हूँ/);
    const s = await call.ask("मैं आज सुबह बाथरूम में गिर गई");
    assert.match(s.text, /तुरंत 112 पर कॉल कीजिए/);
    call.hangup();
  });

  await test("missed medicines three days running becomes an urgent flag", async () => {
    const { r, tw, call } = await demoCall(num(7), { pretendHistory: true, missedMeds: true, opener: "" });
    await call.ask("i forgot my tablets again last night");
    call.hangup();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "15" });
    const c = await finalSummary(r.dash, r.callId);
    const f = c.summary.flags.find((x) => x.kind === "missed_meds");
    assert.ok(f, JSON.stringify(c.summary.flags));
    assert.equal(f.urgent, true);
    assert.match(f.detail, /3 days running/);
    const d = await dash(r.dash);
    assert.equal(d.calls.filter((x) => x.sample).length, 2);
  });

  await test("barge-in keeps only what the parent heard", async () => {
    const { call } = await demoCall(num(8));
    call.say("tell me something nice june");
    const heard = await call.bargeIn(3);
    await sleep(300);
    call.drain();
    const r = track(await call.ask("sorry, what did you say?"));
    assert.ok(r.text.includes(heard), `expected "${heard}" in "${r.text}"`);
    assert.ok(!r.text.includes("quite a morning"), "history must not keep unspoken words");
    call.hangup();
    return `heard "${heard}"`;
  });

  await test("speakerphone echo after a barge-in: June finishes her sentence", async () => {
    const { call } = await demoCall(num(9));
    // Reuses the greeting's words ("...How are you today?") but is a real reply, not echo.
    const first = await call.ask("hello june how are you", 5000);
    assert.match(first.text, /Thank you for telling me that/);
    const full = first.text;
    const heard = full.split(" ").slice(0, 5).join(" ");
    call.send({ type: "interrupt", utteranceUntilInterrupt: heard, durationUntilInterruptMs: 1500 });
    call.say(full.split(" ").slice(2, 9).join(" "));
    const r = await call.reply();
    assert.equal(r.text, full.slice(heard.length).trim());
    call.hangup();
  });

  await test("'mm-hm' while June is talking is not a turn; noise gets an instant reply", async () => {
    const { call } = await demoCall(num(10));
    await call.ask("hello there");
    call.say("mm hmm");
    await assert.rejects(
      call.next((m) => m.type === "text", 1200),
      /timed out/,
    );
    const n = await call.ask("...");
    assert.match(n.text, /crackly|caught part|playing up/);
    assert.ok(n.ttftMs < 400);
    call.hangup();
  });

  await test("'stop calling me' ends the call and pauses the check-in", async () => {
    const { r, call } = await demoCall(num(11));
    const s = await call.ask("please stop calling me");
    assert.match(s.text, /won't ring you again/);
    await call.waitEnd();
    await call.waitClosed();
    const d = await until(async () => {
      const x = await dash(r.dash);
      return x.checkin.active === false ? x : null;
    });
    assert.equal(d.checkin.active, false);
    const again = await getJson(`/api/d/${r.dash}/call`, { method: "POST" });
    assert.match(again.error, /paused/);
  });

  await test("silence: two gentle nudges, then a kind goodbye", async () => {
    const { r, tw, call } = await demoCall(num(12));
    assert.match((await call.reply(30000)).text, /Take your time/);
    assert.match((await call.reply(30000)).text, /still there/);
    assert.match((await call.reply(30000)).text, /lost each other/);
    await call.waitEnd(20000);
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "40" });
    const c = await finalSummary(r.dash, r.callId);
    assert.match(c.summary.headline, /no conversation/i);
  });

  await test("inbound: the parent rings, leaves a message, and the family sees it", async () => {
    const phone = num(5); // Margaret's number from the whole check-in above
    const call = await dial(base, { from: phone, authToken: AUTH });
    assert.match(call.greeting, /^Hello Margaret, it's June\. .*pass a message on to Priya/);
    await call.ask("yes please tell priya that i love her and the roses are out");
    call.hangup();
    await call.waitClosed();
    const msg = await until(async () => {
      const d = await dash(memo.dash);
      const c = d.calls.find((x) => x.direction === "inbound" && x.summary && !x.summary.partial);
      return c ? c.summary.message : null;
    });
    assert.match(msg, /tell priya that i love her/i);
  });

  await test("inbound from an unknown number: a chat, no notes; unsigned webhooks are refused", async () => {
    const call = await dial(base, { from: num(90), authToken: AUTH });
    assert.match(call.greeting, /won't keep any notes/);
    const r = track(await call.ask("hello there, my name is ruth"));
    assert.ok(r.text.length > 5);
    call.hangup();
    const unsigned = await dial(base, { from: num(91) });
    assert.equal(unsigned.status, 403);
    const forged = await fetch(`${base}/twilio/status?c=x`, {
      method: "POST",
      body: new URLSearchParams({ CallStatus: "completed" }),
      headers: { "X-Twilio-Signature": "bad" },
    });
    assert.equal(forged.status, 403);
  });

  await test("/ws rejects a forged token", async () => {
    const status = await new Promise((resolve) => {
      const req = http.get(`${base}/ws?t=abc.def`, {
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Version": "13",
          "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
        },
      });
      req.on("response", (res) => resolve(res.statusCode));
      req.on("upgrade", () => resolve(101));
      req.on("error", () => resolve(0));
    });
    assert.equal(status, 401);
  });

  await test("per-number cooldown and daily cap", async () => {
    const phone = num(13);
    let pending = expectCall(phone);
    assert.equal((await demo(phone)).ok, true);
    await (await pending).status("no-answer");
    const soon = await demo(phone);
    assert.equal(soon.status, 429);
    assert.match(soon.error, /a moment ago/);
    for (let i = 0; i < 2; i++) {
      await sleep(2100);
      pending = expectCall(phone);
      assert.equal((await demo(phone)).ok, true);
      await (await pending).status("no-answer");
    }
    await sleep(2100);
    const capped = await demo(phone);
    assert.equal(capped.status, 429);
    assert.match(capped.error, /today's calls already/);
  });

  await test("hard limit: June says goodbye and the call ends inside Twilio's TimeLimit (36 s in the test env)", async () => {
    const { call } = await demoCall(num(14));
    const t0 = performance.now();
    let last = "";
    while (!call.ended && performance.now() - t0 < 45000) {
      call.say("...");
      const r = await call.reply(10000);
      last = r.text;
      if (/let you get on with your day/.test(last) || r.ended) break;
      await sleep(2500);
    }
    assert.match(last, /let you get on with your day/);
    const end = call.ended ?? (await call.waitEnd(20000));
    assert.equal(end.type, "end");
    const secs = (performance.now() - t0) / 1000;
    assert.ok(secs >= 18 && secs < 36, `ended after ${secs.toFixed(1)} s`);
    return `${secs.toFixed(1)} s`;
  });

  await test("family setup: daily check-in with a private dashboard; one per number", async () => {
    const body = async (phone) => ({
      ...form(phone),
      callTime: "09:30",
      tz: "Europe/London",
      notes: "Evening tablets at 8pm",
      ...(await pow()),
    });
    const post = async (phone) =>
      getJson("/api/checkins", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(await body(phone)),
      });
    const a = await post("+447700900123");
    assert.equal(a.ok, true, JSON.stringify(a));
    const d = await dash(a.dash);
    assert.equal(d.checkin.callTime, "09:30");
    assert.equal(d.checkin.kind, "family");
    assert.equal(d.checkin.phoneHint, "23");
    const dup = await post("+447700900123");
    assert.equal(dup.status, 409);
    const del = await getJson(`/api/d/${a.dash}`, { method: "DELETE" });
    assert.equal(del.deleted, true);
    assert.equal((await dash(a.dash)).status, 404);
  });

  await test("Twilio webhooks are POST only", async () => {
    for (const p of ["/twilio/voice?From=%2B14155550100", "/twilio/status?c=x"]) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 405, p);
      assert.equal(r.headers.get("allow"), "POST");
    }
  });

  await test("film recording: only calls to and from the film number are recorded", async () => {
    const FILM = "+14155559898";
    const pending = expectCall(FILM);
    const r = await demo(FILM);
    assert.equal(r.ok, true, JSON.stringify(r));
    const tw = await pending;
    assert.match(tw.params.Twiml, /^<\?xml[^>]*><Response><Start><Recording name="film" channels="dual" track="both"/);
    assert.match(tw.params.Twiml, /recordingStatusCallback="http:\/\/localhost:8788\/twilio\/recording"/);
    assert.ok(tw.params.Twiml.length < 4000);
    await tw.status("no-answer");
    const inFilm = await dial(base, { from: FILM, authToken: AUTH });
    assert.match(inFilm.twiml, /<Start><Recording name="film"/);
    inFilm.hangup();
    const other = await dial(base, { from: num(92), authToken: AUTH });
    assert.doesNotMatch(other.twiml, /<Recording/);
    other.hangup();
    const url = `${base}/twilio/recording`;
    const p = {
      AccountSid: `AC${"1".repeat(32)}`,
      CallSid: `CA${"2".repeat(32)}`,
      RecordingSid: `RE${"3".repeat(32)}`,
      RecordingStatus: "completed",
      RecordingDuration: "42",
    };
    assert.equal((await fetch(url)).status, 405);
    assert.equal((await fetch(url, { method: "POST", body: new URLSearchParams(p) })).status, 403, "unsigned");
    assert.equal((await twilioPost(url, p)).status, 204, "signed, other account: ignored");
  });

  // ------------------------------------------------------------ Workers AI failures
  // The mock model fails on cue: "outage:mock" is the 70B stand-in, "outage:mock-8b" the 8B
  // fallback, "outage:all" every model, summaries included (src/llm.ts mockOutage; mock only).

  await test("Workers AI: the 70B model errors, so the 8B model answers at once (no hedge wait)", async () => {
    const { tw, call } = await demoCall(num(20));
    const r = track(await call.ask("outage:mock i had porridge for breakfast"));
    assert.match(r.text, /Thank you for telling me that/);
    assert.doesNotMatch(r.text, /lost my train of thought|^Mm\./);
    assert.ok(r.ttftMs < 1000, `failover should not wait for the 1.5 s hedge or the 1.1 s filler: ${r.ttftMs} ms`);
    const r2 = await call.ask("outage:mock-8b and i slept well");
    assert.match(r2.text, /Thank you for telling me that/, "only the 8B is down: the 70B answers as usual");
    call.hangup();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "15" });
    return `${r.ttftMs.toFixed(0)} ms to the 8B's first token`;
  });

  await test("Workers AI fully down: a kind line, red flags still instant, the family still gets a summary", async () => {
    const { r, tw, call } = await demoCall(num(21));
    const a = await call.ask("i had toast for breakfast outage:all");
    assert.match(a.text, /lost my train of thought/);
    assert.ok(a.ttftMs < 1500, `no long dead air: ${a.ttftMs} ms`);
    // Red flags never touch the model.
    const f = await call.ask("i fell in the bathroom last night outage:all");
    assert.match(f.text, /call 911 straight away/);
    assert.ok(f.ttftMs < 400, `safety line must stay instant: ${f.ttftMs} ms`);
    const b = await call.ask("i took my tablets this morning");
    assert.match(b.text, /Thank you for telling me that/, "the next turn uses the model again");
    call.hangup();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "40" });
    // The summary model fails too ("outage:all" is in this call's transcript): the rules-based
    // summary still reaches the family, with the fall flagged urgent.
    const c = await finalSummary(r.dash, r.callId);
    assert.equal(c.summary.source, "fallback");
    assert.equal(c.summary.urgent, true);
    assert.ok(c.summary.flags.some((x) => x.kind === "fall"));
    return c.summary.headline;
  });

  // ------------------------------------------------------------ concurrency and hang-ups

  await test("five check-in calls at once: one Durable Object each, no crossed lines, five summaries", async () => {
    const parents = ["Agnes", "Bernard", "Clara", "Dorothy", "Edwin"];
    const all = await Promise.all(parents.map((parentName, i) => demoCall(num(30 + i), { parentName })));
    all.forEach(({ call }, i) => {
      assert.match(call.greeting, new RegExp(`^Hello ${parents[i]}!`));
    });
    const replies = await Promise.all(all.map(({ call }) => call.ask("i had soup for lunch and i feel fine")));
    replies.forEach((rep, i) => {
      assert.match(rep.text, new RegExp(`\\b${parents[i]}\\b`));
      for (const other of parents.filter((_, j) => j !== i)) {
        assert.doesNotMatch(rep.text, new RegExp(`\\b${other}\\b`), `${parents[i]} heard ${other}`);
      }
    });
    for (const { call } of all) call.hangup();
    await Promise.all(all.map(({ call }) => call.waitClosed()));
    await Promise.all(all.map(({ tw }) => tw.status("completed", { CallDuration: "20" })));
    const sums = await Promise.all(all.map(({ r }) => finalSummary(r.dash, r.callId)));
    for (const c of sums) assert.equal(c.summary.items.meals.status, "ok");
    return `${parents.length} parallel calls`;
  });

  await test("hang-up in the middle of June's reply: the family still gets a summary", async () => {
    const { r, tw, call } = await demoCall(num(36));
    call.say("i had porridge and then i went for a walk to the shops");
    await call.next((m) => m.type === "text" && m.token.trim());
    call.hangup(); // mid-stream
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "12" });
    const c = await finalSummary(r.dash, r.callId);
    assert.equal(c.status, "completed");
    assert.equal(c.summary.items.meals.status, "ok");
  });

  await test("hang-up during the greeting, before a word: marked as no conversation, the line still works", async () => {
    const { r, tw, call } = await demoCall(num(37));
    call.hangup();
    await call.waitClosed();
    await tw.status("completed", { CallDuration: "3" });
    const c = await finalSummary(r.dash, r.callId);
    assert.match(c.summary.headline, /no conversation/i);
    assert.equal((await health()).ok, true);
    const inbound = await dial(base, { from: num(37), authToken: AUTH });
    assert.ok(!inbound.rejected);
    inbound.hangup();
  });

  await test("/health proves D1 answers and shows today's use against the caps", async () => {
    const h = await health();
    assert.equal(h.ok, true);
    assert.equal(h.db, true);
    assert.equal(h.signed, true);
    assert.equal(h.outbound, true);
    assert.ok(h.today.outbound >= 20, JSON.stringify(h.today));
    assert.equal(h.today.outboundCap, 40);
    assert.ok(h.today.inbound >= 2, JSON.stringify(h.today));
    return `out ${h.today.outbound}/${h.today.outboundCap}, ${h.today.reservedCents}/${h.today.budgetCents}¢, in ${h.today.inbound}/${h.today.inboundCap}, neurons ${h.today.neurons}/${h.today.neuronBudget}`;
  });

  // ------------------------------------------------------------ before the auth token is set
  // Same data (Margaret's check-in and calls), restarted the way production runs today:
  // no TWILIO_AUTH_TOKEN, so no request can prove it came from Twilio.
  if (!process.env.E2E_BASE) {
    server.kill("SIGTERM");
    await new Promise((r) => server.once("exit", r));
    await boot(["--var", "TWILIO_AUTH_TOKEN:"], { fresh: false });

    await test("no auth token: an unsigned call from a parent's number gets no personal data", async () => {
      const before = (await dash(memo.dash)).calls.length;
      const call = await dial(base, { from: num(5) }); // Margaret's number, unsigned
      assert.match(call.greeting, /won't keep any notes/);
      assert.doesNotMatch(call.twiml, /Margaret|Priya|roses/); // the generic hints do list "garden"
      const r = await call.ask("hello june it's margaret, what did i tell you yesterday");
      assert.doesNotMatch(r.text, /garden|roses|Priya/);
      call.hangup();
      await call.waitClosed();
      await sleep(800);
      const after = await dash(memo.dash);
      assert.equal(after.calls.length, before, "nothing may land on the family's dashboard");
    });

    await test("no auth token: outbound is off, status callbacks refused, unsigned calls have their own cap", async () => {
      const s = await getJson("/api/status");
      assert.equal(s.outbound, false);
      const forged = await fetch(`${base}/twilio/status?c=x`, {
        method: "POST",
        body: new URLSearchParams({ CallStatus: "completed" }),
      });
      assert.equal(forged.status, 403);
      // MAX_INBOUND_UNVERIFIED_DAY=3 in the test env; the call above was the first.
      for (const n of [92, 93]) {
        const c = await dial(base, { from: num(n) });
        assert.ok(!c.rejected, `call from ${n} should be admitted`);
        c.hangup();
      }
      const fourth = await dial(base, { from: num(94) });
      assert.equal(fourth.rejected, true);
      assert.match(fourth.say, /very busy today/);
    });

    // ---------------------------------------------------------- shared caps (token back on)
    let t = (
      await (async () => {
        await restart();
        return health();
      })()
    ).today;
    await restart({ MAX_OUTBOUND_DAY: t.outbound + 1, MAX_INBOUND_DAY: t.inbound + 2, NEURON_SOFT_BUDGET: 1 });

    await test("past the soft neuron budget, calls run on the 8B model", async () => {
      const call = await dial(base, { from: num(80), authToken: AUTH });
      assert.ok(!call.rejected);
      // Only the 8B is down. If the call were still on the 70B this would answer normally.
      const r = await call.ask("outage:mock-8b hello june");
      assert.match(r.text, /lost my train of thought/);
      call.hangup();
    });

    await test("inbound daily cap: the next caller hears a short kind <Say>, no relay session", async () => {
      const ok = await dial(base, { from: num(81), authToken: AUTH });
      assert.ok(!ok.rejected);
      ok.hangup();
      const late = await dial(base, { from: num(82), authToken: AUTH });
      assert.equal(late.rejected, true);
      assert.match(late.say, /very busy today/);
    });

    await test("outbound daily cap: the demo says so plainly and Twilio is not asked to dial", async () => {
      const pending = expectCall(num(83));
      assert.equal((await demo(num(83))).ok, true);
      await (await pending).status("no-answer");
      const before = created.length;
      const capped = await demo(num(84));
      assert.equal(capped.status, 503);
      assert.match(capped.error, /demo calls are used up/);
      assert.equal(created.length, before);
    });

    t = (await health()).today;
    await restart({ OUTBOUND_BUDGET_CENTS: t.reservedCents + 1 });

    await test("outbound cost reservation: a call that would pass today's budget is refused, nothing held", async () => {
      // Each call reserves its worst-case cost up front (src/phone.ts reserveCents); 1¢ of room is not enough.
      const before = created.length;
      const over = await demo(num(86));
      assert.equal(over.status, 503);
      assert.match(over.error, /call budget is used up/);
      assert.equal(created.length, before, "Twilio is not asked to dial");
      assert.equal((await health()).today.reservedCents, t.reservedCents, "the refused reservation is released");
    });

    await restart({ NEURON_BUDGET: 1 });

    await test("neuron budget spent: demo and inbound both close before any model call", async () => {
      assert.ok((await health()).today.neurons >= 1);
      const d = await demo(num(87));
      assert.equal(d.status, 503);
      assert.match(d.error, /resting/);
      const inbound = await dial(base, { from: num(88), authToken: AUTH });
      assert.equal(inbound.rejected, true);
      assert.match(inbound.say, /very busy today/);
    });
  }

  const failed = results.filter((r) => !r.ok);
  const s = [...ttfts].sort((a, b) => a - b);
  console.log(
    `\n${results.length - failed.length}/${results.length} passed. First token (mock model, local): median ${s[Math.floor(s.length / 2)]?.toFixed(0)} ms over ${s.length} turns. Twilio calls created: ${created.length}.`,
  );
  return failed.length;
}

let code = 1;
try {
  code = (await main()) ? 1 : 0;
} catch (err) {
  console.error(err);
} finally {
  server?.kill("SIGTERM");
  mock?.close();
}
process.exit(code);
