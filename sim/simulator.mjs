#!/usr/bin/env node
// Talk to June without a phone, over the same Conversation Relay protocol Twilio uses.
// Rings the inbound line (POST /twilio/voice), so it works against `wrangler dev`, or against a
// deployed Worker before TWILIO_AUTH_TOKEN is set (after that, unsigned webhooks get 403).
//
//   node sim/simulator.mjs                                   # interactive, http://localhost:8787
//   node sim/simulator.mjs --from +14155550142               # a number with a check-in: June knows them
//   node sim/simulator.mjs --script "Hello|I had soup for lunch|Bye"
//   node sim/simulator.mjs --base https://porchlight.example.workers.dev --token <auth token>
//
// While interactive: /int N (barge in after N words of the next reply), /dtmf D, /wait, /quit.
import { createInterface } from "node:readline/promises";
import { dial } from "./relay.mjs";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split(/\s*--/)
    .filter(Boolean)
    .map((a) => {
      const i = a.indexOf(" ");
      return i < 0 ? [a, true] : [a.slice(0, i), a.slice(i + 1).trim()];
    }),
);
const base = args.base ?? "http://localhost:8787";
const from = args.from ?? "+14155550100";

const call = await dial(base, { from, authToken: args.token });
if (call.rejected) {
  console.log(call.status ? `HTTP ${call.status}` : `Twilio would say and hang up: ${call.say}`);
  process.exit(0);
}
console.log(`\nJune (welcome greeting): ${call.greeting}\n`);
const ttfts = [];

async function turn(line) {
  process.stdout.write("June: ");
  call.say(line);
  const r = await call.reply(20000, (t) => process.stdout.write(t));
  process.stdout.write(`\n   [first token ${r.ttftMs?.toFixed(0) ?? "-"} ms]\n\n`);
  if (r.ttftMs) ttfts.push(r.ttftMs);
  return r;
}

if (args.script) {
  for (const line of String(args.script).split("|")) {
    console.log(`You: ${line}`);
    const r = await turn(line);
    if (r.ended || call.ended) break;
  }
  if (!call.ended) await call.waitEnd(20000).catch(() => {});
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  while (!call.ended && !call.closed) {
    const line = (await rl.question("You: ")).trim();
    if (line === "/quit") break;
    if (line.startsWith("/dtmf")) {
      call.press(line.split(" ")[1] ?? "0");
      process.stdout.write("June: ");
      await call.reply(20000, (t) => process.stdout.write(t));
      process.stdout.write("\n\n");
      continue;
    }
    if (line === "/wait") {
      const r = await call.reply(60000);
      console.log(`June (after silence): ${r.text}\n`);
      continue;
    }
    if (line.startsWith("/int")) {
      const n = Number(line.split(" ")[1] ?? 3);
      const next = (await rl.question("You (to trigger the reply): ")).trim();
      call.say(next);
      const heard = await call.bargeIn(n);
      call.drain();
      console.log(`June (cut off): ${heard}...\n`);
      continue;
    }
    if (line) await turn(line);
  }
  rl.close();
}
call.hangup();
if (call.ended) console.log(`[call ended by June: ${call.ended.handoffData}]`);
if (ttfts.length) {
  const s = [...ttfts].sort((a, b) => a - b);
  console.log(
    `[first-token latency over ${s.length} turns: median ${s[Math.floor(s.length / 2)].toFixed(0)} ms, max ${s[s.length - 1].toFixed(0)} ms]`,
  );
}
process.exit(0);
