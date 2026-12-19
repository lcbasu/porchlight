# Porchlight

A warm daily check-in phone call for older parents who live alone. June, an automated voice, rings
at the time the family picks, has an unhurried three-minute chat that covers meals, medicines,
sleep, mood and plans, remembers earlier calls, and writes a short summary for the family on a
private web page. Red flags (a fall, chest pain, trouble breathing, confusion, missed medicines
three days running) are escalated kindly and at once. Parents can also ring June any time.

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
| D1 schema | `migrations/0001_init.sql` |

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
```

The end-to-end suite boots `wrangler dev` with a mock model and a mock Twilio REST API, and plays
whole calls (outbound demo, inbound, barge-in, echo, red flags, caps) through the simulator. It
then restarts the same data without `TWILIO_AUTH_TOKEN` and checks that an unsigned call from a
parent's number learns nothing about them.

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
