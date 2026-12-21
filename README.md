# Porchlight

A warm daily check-in phone call for older parents who live alone. June, an automated voice, rings
at the time the family picks, has an unhurried three-minute chat that covers meals, medicines,
sleep, mood and plans, remembers earlier calls, and writes a short summary for the family on a
private web page. Red flags (a fall, chest pain, trouble breathing, confusion, missed medicines
three days running) are escalated kindly and at once, and June offers to ring the family right
then: with the parent's yes she phones them and patches them into the call. June speaks English,
Hindi or Spanish (the family's summary stays in English). Parents can also ring June any time.

Built for the Twilio Voice AI Hackathon, Track 1 (The Voice AI Agent), on Twilio Conversation Relay,
Cloudflare Workers, Durable Objects, D1 and Workers AI.

- Live demo: https://porchlight.lokesh-4ec.workers.dev (enter your number, click "Call me now")
- The line: +1 814 551 1006
- Submission pack: [docs/submission.html](docs/submission.html)

## How it works

| Piece | File |
| --- | --- |
| Pages, JSON API, Twilio webhooks, cron | `src/index.ts`, `src/pages.ts` |
| Outbound call with caps and cost reservation (Twilio REST, inline TwiML) | `src/dial.ts`, `src/twilio.ts` |
| One Durable Object per call (Conversation Relay WebSocket) | `src/session.ts` |
| Checklist, red flags, family summary | `src/care.ts` |
| June's prompts and fixed lines | `src/persona.ts` |
| Country allow-list, premium-rate blocking | `src/phone.ts` |
| Proof-of-work bot check | `src/guard.ts` |
| Family bridge (REST call to the family, `<Connect action>`, conference) | `src/dial.ts` `placeBridge`, `src/index.ts`, `src/twilio.ts` |
| English, Hindi and Spanish lines, safety lines and voices | `src/lang.ts` |
| D1 schema | `migrations/0001_init.sql` |

## Family bridge

1. A red flag (fall, chest pain, trouble breathing, stroke signs, distress) gets the fixed safety line at once. If the check-in has a family number and outbound is on, the line ends: "Would you like me to ring Priya right now and put them on the line with us?"
2. On a yes (in any of the three languages), June places a REST call to the family member and tells the parent she is connecting. The family member hears why and presses 1 to join, so voicemail never joins.
3. June ends the relay session with `handoffData: {"reason":"bridge"}`. Twilio asks the `<Connect action>` URL what comes next, and the parent waits in a `<Conference>` that ends when they leave, hearing "still ringing your family" instead of music.
4. If the family leg ends without joining, June redirects the parent's live call (REST update) to a kind message with the emergency number, so they are never left waiting.

It reserves worst-case cost and counts against the daily call cap like any outbound call. It is switched off, with no offer made, until all three Twilio secrets are set.

## Languages

A family picks English, Hindi or Spanish. Conversation Relay gets `language` `hi-IN` or `es-US` with Twilio's default ElevenLabs voice for that language and Deepgram `nova-3-general`. Greetings, fixed lines, safety lines and bridge lines are written by hand in each language, so an emergency never depends on the model. Red flags, goodbye and opt-out are detected in all three. The family summary is written in English.

## Film recording

Calls to or from the author's own numbers (the `FILM_NUMBERS` secret) are recorded by Twilio
(`<Start><Recording channels="dual">`, which carries on into a family-bridge conference), so the
demo film uses the real call audio. Twilio posts a signed callback to `/twilio/recording`; the
Worker downloads the WAV and keeps it in the `FILM` KV namespace for 30 days
(`scripts/film-pull.mjs` downloads them). No other call is ever recorded.

## Security

- `/twilio/voice` and `/twilio/status` accept POST only. With `TWILIO_AUTH_TOKEN` set, a request without a valid `X-Twilio-Signature` gets a 403 before anything is read.
- Until the token is set, an inbound call is always treated as an unknown number: no check-in lookup, no parent or family name, nothing written to a family's dashboard, and its own daily bucket (`MAX_INBOUND_UNVERIFIED_DAY`).
- The per-number cap is checked before the shared bucket.
- Dashboards are bearer links (18 random bytes, stored as a SHA-256). Phone numbers are sealed with `DATA_KEY`; lookups use `HMAC(HASH_SALT, number)`.

## Develop

```sh
npm ci
cp .dev.vars.example .dev.vars   # set WS_SECRET, HASH_SALT, DATA_KEY
npm run db:local && npm run dev
npm run sim                      # talk to June through the Conversation Relay simulator
npm run lint && npm test && npm run test:e2e
npm run smoke                    # checks the live Worker: no call, no model, no secret
```

The end-to-end suite boots `wrangler dev` with a mock model and a mock Twilio REST API, and plays
whole calls (outbound demo, inbound, barge-in, echo, red flags, caps) through the simulator. It
then restarts the same data without `TWILIO_AUTH_TOKEN` and checks that an unsigned call from a
parent's number learns nothing about them. It also covers a Workers AI outage (the 70B model down,
so the 8B answers at once; then every model down, so June says a kind line, red flags stay instant
and the family still gets a rules-based summary), five calls at once, hang-ups mid-reply and
mid-greeting, and every daily cap (inbound, outbound, cost reservation, soft and hard neuron
budgets) by restarting the same data with `--var`. The mock model fails on cue: a parent line
containing `outage:mock`, `outage:mock-8b` or `outage:all` makes that model throw before its first
token (`src/llm.ts`, mock mode only).

## Staying live

`.github/workflows/uptime.yml` runs `scripts/smoke.mjs` against the live Worker every 30 minutes
(free on a public repo). It checks `/health` (D1 answers, signatures and outbound on, today's calls,
cost reservation and neurons against the caps), the pages, `/api/status`, and that the Twilio
webhooks and `/ws` refuse GET, unsigned, forged and token-less requests. It places no call and uses
no Workers AI. A failed run (the line is down, or a cap is used up) makes GitHub email the repo
owner. GitHub turns scheduled workflows off after 60 days without commits.

## Deploy

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
npx wrangler secret put WS_SECRET    # and HASH_SALT, DATA_KEY: long random strings
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler secret put TWILIO_FROM_NUMBER   # +18145511006
```

Outbound calling stays off, with a clear message on the page, until the three Twilio secrets are
set. Point the number's Voice webhook (POST) at `https://<worker>/twilio/voice`.

## License

MIT
