#!/usr/bin/env node
// The family page in the film shows the recorded call's real summary: read it from D1 by the
// recording's CallSid and write build/summary.js. Light (one query); runs on the laptop.
//   node tools/summary.mjs <recording-stem-or-CallSid>
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const film = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const sid = /CA[0-9a-f]{32}/i.exec(process.argv[2] ?? "")?.[0];
if (!sid) throw new Error("give a recording name or CallSid");
const wr = path.join(film, "..", "node_modules", ".bin", "wrangler");
const out = execFileSync(
  wr,
  ["d1", "execute", "DB", "--remote", "--json", "--command", `SELECT summary FROM calls WHERE call_sid = '${sid}'`],
  { cwd: path.join(film, ".."), encoding: "utf8" },
);
const row = JSON.parse(out)[0]?.results?.[0];
if (!row?.summary) throw new Error(`no summary for ${sid}`);
mkdirSync(path.join(film, "build"), { recursive: true });
writeFileSync(path.join(film, "build", "summary.js"), `window.SUMMARY=${row.summary};\n`);
console.log("build/summary.js:", JSON.parse(row.summary).headline);
