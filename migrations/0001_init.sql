-- A check-in: who to call, when, and what to ask about. The phone number is stored only
-- AES-GCM encrypted (phone_enc) plus an HMAC (phone_key) for lookups and caps.
CREATE TABLE IF NOT EXISTS checkins (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                 -- 'demo' (judge test, purged after 24 h) | 'family'
  dash_hash TEXT NOT NULL UNIQUE,     -- SHA-256 of the private dashboard token
  phone_enc TEXT NOT NULL,
  phone_key TEXT NOT NULL,
  phone_hint TEXT NOT NULL,           -- last two digits, for the dashboard
  country TEXT NOT NULL,              -- ISO code from src/phone.ts
  parent_name TEXT NOT NULL,
  family_name TEXT NOT NULL,
  level TEXT NOT NULL,                -- 'simple' | 'everyday'
  checklist TEXT NOT NULL,            -- JSON list of item keys
  enjoys TEXT NOT NULL,               -- JSON list of topics the parent enjoys
  notes TEXT,
  opener TEXT,                        -- follow-up question June opens the next call with
  memory TEXT NOT NULL DEFAULT '[]',  -- JSON list of short things to remember
  call_time TEXT,                     -- 'HH:MM' local (family only)
  tz TEXT,                            -- IANA time zone (family only)
  active INTEGER NOT NULL DEFAULT 1,
  last_scheduled_day TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS checkins_phone ON checkins (phone_key);

-- One row per call. live = progress written during the call; summary = the family summary.
CREATE TABLE IF NOT EXISTS calls (
  id TEXT PRIMARY KEY,
  checkin_id TEXT,
  direction TEXT NOT NULL,            -- 'outbound' | 'inbound'
  phone_key TEXT,
  call_sid TEXT,
  status TEXT NOT NULL,               -- queued ringing in-progress completed no-answer busy failed canceled
  live TEXT,
  summary TEXT,
  urgent INTEGER NOT NULL DEFAULT 0,
  sample INTEGER NOT NULL DEFAULT 0,  -- 1 = a made-up earlier call seeded by the demo form
  seconds INTEGER,
  reserved_cents INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS calls_checkin ON calls (checkin_id, created_at);
CREATE INDEX IF NOT EXISTS calls_phone ON calls (phone_key, created_at);
CREATE INDEX IF NOT EXISTS calls_sid ON calls (call_sid);

-- Daily counters for caps: out, out_cents, in, num:<key>, ip:<hash>, neurons (tenths).
CREATE TABLE IF NOT EXISTS usage (
  day TEXT NOT NULL,
  key TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, key)
);

-- Proof-of-work challenges already spent (single use).
CREATE TABLE IF NOT EXISTS used_challenges (
  nonce TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
