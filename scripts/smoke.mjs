#!/usr/bin/env node
// Production smoke and spend check. Places no call, starts no model, needs no secret.
//   node scripts/smoke.mjs                      # the live Worker
//   node scripts/smoke.mjs --base http://localhost:8788
// Exit 1 when the line is down or a cap is (nearly) used up, so the scheduled GitHub Actions
// run (.github/workflows/uptime.yml) fails and GitHub emails the repo owner.
import http from "node:http";
import https from "node:https";

const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const base = (arg("--base") ?? process.env.SMOKE_BASE ?? "https://porchlight.lokesh-4ec.workers.dev").replace(
  /\/$/,
  "",
);
const PHONE = "+1 814 551 1006";

const failures = [];
const warnings = [];
async function check(name, fn) {
  try {
    const info = await fn();
    console.log(`ok    ${name}${info ? ` (${info})` : ""}`);
  } catch (err) {
    failures.push(name);
    console.log(`FAIL  ${name}: ${err.message ?? err}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}
const get = (p, init) => fetch(`${base}${p}`, { redirect: "manual", signal: AbortSignal.timeout(15000), ...init });

/** Status code of a WebSocket upgrade with a made-up token (fetch can't send Upgrade). */
function forgedUpgrade() {
  const u = new URL(`${base}/ws?t=forged.token`);
  const lib = u.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const req = lib.get(u, {
      timeout: 15000,
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      },
    });
    req.on("response", (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("upgrade", (_res, socket) => {
      socket.destroy();
      resolve(101);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve(0));
  });
}

const pct = (a, b) => Math.round((100 * a) / b);
function cap(label, used, max, failAt = 1) {
  if (used >= failAt * max) failures.push(`${label} at ${pct(used, max)}% (${used}/${max})`);
  else if (pct(used, max) >= 70) warnings.push(`${label} at ${pct(used, max)}%`);
}

await check("health: Worker up, D1 answers, signatures and outbound on", async () => {
  const r = await get("/health");
  expect(r.status === 200, `status ${r.status}`);
  const h = await r.json();
  expect(h.ok === true && h.db === true, JSON.stringify(h));
  expect(h.signed === true, "TWILIO_AUTH_TOKEN is not set: inbound calls lose their notes");
  expect(h.outbound === true, "outbound is off: the judge demo can't call");
  expect(h.mode === "live", `mode ${h.mode}`);
  const t = h.today;
  cap("demo/outbound calls", t.outbound, t.outboundCap);
  cap("outbound cost reservation", t.reservedCents, t.budgetCents, 0.9);
  cap("inbound calls", t.inbound, t.inboundCap);
  cap("Workers AI neurons", t.neurons, t.neuronBudget, 0.9);
  return `${t.day}: out ${t.outbound}/${t.outboundCap}, reserved ${t.reservedCents}/${t.budgetCents}¢, in ${t.inbound}/${t.inboundCap}, unsigned ${t.unsignedInbound}, neurons ${t.neurons}/${t.neuronBudget}`;
});

await check("/api/status: the demo can call out", async () => {
  const s = await (await get("/api/status")).json();
  expect(s.outbound === true, JSON.stringify(s));
});

await check("demo page and setup page load, with the number", async () => {
  const home = await get("/");
  expect(home.status === 200, `/ ${home.status}`);
  const text = await home.text();
  expect(text.includes(PHONE), `no ${PHONE} on the page`);
  expect(text.includes("Call me now"), "no Call me now button");
  const setup = await get("/setup");
  expect(setup.status === 200, `/setup ${setup.status}`);
});

await check("Twilio webhooks refuse GET (405)", async () => {
  for (const p of ["/twilio/voice", "/twilio/status?c=x"]) {
    const r = await get(p);
    expect(r.status === 405, `${p} ${r.status}`);
  }
});

await check("Twilio webhooks refuse unsigned and forged POSTs (403)", async () => {
  const body = () =>
    new URLSearchParams({ CallSid: `CA${"0".repeat(32)}`, From: "+15555550100", CallStatus: "completed" });
  for (const p of ["/twilio/voice", "/twilio/status?c=x"]) {
    const unsigned = await get(p, { method: "POST", body: body() });
    expect(unsigned.status === 403, `${p} unsigned ${unsigned.status}`);
    const forged = await get(p, {
      method: "POST",
      body: body(),
      headers: { "X-Twilio-Signature": "bm90LWEtcmVhbC1zaWduYXR1cmU=" },
    });
    expect(forged.status === 403, `${p} forged ${forged.status}`);
  }
});

await check("/ws refuses a forged token (401)", async () => {
  const code = await forgedUpgrade();
  expect(code === 401, `status ${code}`);
});

await check("/twilio/recording refuses GET (405) and an unsigned POST (403)", async () => {
  const g = await get("/twilio/recording");
  expect(g.status === 405, `GET status ${g.status}`);
  const p = await get("/twilio/recording", {
    method: "POST",
    body: new URLSearchParams({ RecordingStatus: "completed" }),
  });
  expect(p.status === 403, `POST status ${p.status}`);
});

for (const w of warnings) console.log(`WARN  ${w}`);
if (failures.length) {
  console.log(`\n${failures.length} problem(s) on ${base}:\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log(`\nAll checks passed on ${base}.`);
