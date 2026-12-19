// D1 access: check-ins, calls, daily counters and spent challenges.

import { type Flag, type ItemKey, isItemKey, type Summary } from "./care";
import { isLang, type Lang } from "./lang";

export interface Checkin {
  id: string;
  kind: "demo" | "family";
  phoneEnc: string;
  phoneKey: string;
  phoneHint: string;
  country: string;
  parentName: string;
  familyName: string;
  level: "simple" | "everyday";
  checklist: ItemKey[];
  enjoys: string[];
  notes: string | null;
  opener: string | null;
  memory: string[];
  callTime: string | null;
  tz: string | null;
  active: boolean;
  lastScheduledDay: string | null;
  createdAt: number;
  expiresAt: number | null;
  /** The family member June can ring on a red flag (sealed), or null. */
  familyPhoneEnc: string | null;
  lang: Lang;
}

interface CheckinRow {
  id: string;
  kind: string;
  phone_enc: string;
  phone_key: string;
  phone_hint: string;
  country: string;
  parent_name: string;
  family_name: string;
  level: string;
  checklist: string;
  enjoys: string;
  notes: string | null;
  opener: string | null;
  memory: string;
  call_time: string | null;
  tz: string | null;
  active: number;
  last_scheduled_day: string | null;
  created_at: number;
  expires_at: number | null;
  family_phone_enc: string | null;
  lang: string | null;
}

export function parseList(s: string | null | undefined): string[] {
  try {
    const v = JSON.parse(s ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function toCheckin(r: CheckinRow): Checkin {
  return {
    id: r.id,
    kind: r.kind === "family" ? "family" : "demo",
    phoneEnc: r.phone_enc,
    phoneKey: r.phone_key,
    phoneHint: r.phone_hint,
    country: r.country,
    parentName: r.parent_name,
    familyName: r.family_name,
    level: r.level === "simple" ? "simple" : "everyday",
    checklist: parseList(r.checklist).filter(isItemKey),
    enjoys: parseList(r.enjoys),
    notes: r.notes,
    opener: r.opener,
    memory: parseList(r.memory),
    callTime: r.call_time,
    tz: r.tz,
    active: r.active === 1,
    lastScheduledDay: r.last_scheduled_day,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    familyPhoneEnc: r.family_phone_enc ?? null,
    lang: isLang(r.lang) ? r.lang : "en",
  };
}

export async function insertCheckin(db: D1Database, c: Checkin, dashHash: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO checkins (id, kind, dash_hash, phone_enc, phone_key, phone_hint, country, parent_name, family_name,
         level, checklist, enjoys, notes, opener, memory, call_time, tz, active, created_at, expires_at,
         family_phone_enc, lang)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, 1, ?18, ?19, ?20, ?21)`,
    )
    .bind(
      c.id,
      c.kind,
      dashHash,
      c.phoneEnc,
      c.phoneKey,
      c.phoneHint,
      c.country,
      c.parentName,
      c.familyName,
      c.level,
      JSON.stringify(c.checklist),
      JSON.stringify(c.enjoys),
      c.notes,
      c.opener,
      JSON.stringify(c.memory),
      c.callTime,
      c.tz,
      c.createdAt,
      c.expiresAt,
      c.familyPhoneEnc,
      c.lang,
    )
    .run();
}

export async function getCheckin(db: D1Database, id: string): Promise<Checkin | null> {
  const r = await db.prepare("SELECT * FROM checkins WHERE id = ?").bind(id).first<CheckinRow>();
  return r ? toCheckin(r) : null;
}

export async function checkinByDash(db: D1Database, dashHash: string): Promise<Checkin | null> {
  const r = await db.prepare("SELECT * FROM checkins WHERE dash_hash = ?").bind(dashHash).first<CheckinRow>();
  return r ? toCheckin(r) : null;
}

/** Newest check-in for a phone number (an inbound parent, or a judge calling back). */
export async function checkinByPhone(db: D1Database, phoneKey: string): Promise<Checkin | null> {
  const r = await db
    .prepare("SELECT * FROM checkins WHERE phone_key = ? ORDER BY active DESC, created_at DESC LIMIT 1")
    .bind(phoneKey)
    .first<CheckinRow>();
  return r ? toCheckin(r) : null;
}

export async function setActive(db: D1Database, id: string, active: boolean): Promise<void> {
  await db
    .prepare("UPDATE checkins SET active = ? WHERE id = ?")
    .bind(active ? 1 : 0, id)
    .run();
}

export async function deleteCheckin(db: D1Database, id: string): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM calls WHERE checkin_id = ?").bind(id),
    db.prepare("DELETE FROM checkins WHERE id = ?").bind(id),
  ]);
}

const MAX_MEMORY = 6;

/** Newest first, de-duplicated case-insensitively, capped. */
export function mergeList(old: string[], fresh: string[], cap: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...fresh, ...old]) {
    const t = item.replace(/\s+/g, " ").trim().slice(0, 120);
    const k = t.toLowerCase();
    if (!t || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
    if (out.length >= cap) break;
  }
  return out;
}

/** Idempotent memory update: merging the same follow-ups twice changes nothing. */
export async function remember(
  db: D1Database,
  id: string,
  followUps: string[],
  opener: string | null,
): Promise<string[]> {
  const row = await db.prepare("SELECT memory FROM checkins WHERE id = ?").bind(id).first<{ memory: string }>();
  if (!row) return [];
  const next = mergeList(parseList(row.memory), followUps, MAX_MEMORY);
  await db
    .prepare("UPDATE checkins SET memory = ?, opener = COALESCE(?, opener) WHERE id = ?")
    .bind(JSON.stringify(next), opener, id)
    .run();
  return next;
}

export async function countActiveFamily(db: D1Database): Promise<number> {
  const r = await db
    .prepare("SELECT COUNT(*) AS n FROM checkins WHERE kind = 'family' AND active = 1")
    .first<{ n: number }>();
  return r?.n ?? 0;
}

export async function familyCheckins(db: D1Database): Promise<Checkin[]> {
  const r = await db
    .prepare("SELECT * FROM checkins WHERE kind = 'family' AND active = 1 AND call_time IS NOT NULL")
    .all<CheckinRow>();
  return (r.results ?? []).map(toCheckin);
}

export async function markScheduled(db: D1Database, id: string, day: string): Promise<boolean> {
  const r = await db
    .prepare(
      "UPDATE checkins SET last_scheduled_day = ?1 WHERE id = ?2 AND (last_scheduled_day IS NULL OR last_scheduled_day <> ?1)",
    )
    .bind(day, id)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

// ---------------------------------------------------------------- calls

export interface Live {
  covered: ItemKey[];
  flags: Flag[];
  turns: number;
}

export interface CallRow {
  id: string;
  checkin_id: string | null;
  direction: string;
  phone_key: string | null;
  call_sid: string | null;
  status: string;
  live: string | null;
  summary: string | null;
  urgent: number;
  sample: number;
  seconds: number | null;
  reserved_cents: number;
  created_at: number;
  ended_at: number | null;
}

export async function insertCall(
  db: D1Database,
  c: {
    id: string;
    checkinId: string | null;
    direction: "outbound" | "inbound" | "bridge";
    phoneKey: string | null;
    callSid?: string | null;
    status: string;
    reservedCents?: number;
    createdAt: number;
    sample?: boolean;
    summary?: Summary | null;
    endedAt?: number | null;
    seconds?: number | null;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO calls (id, checkin_id, direction, phone_key, call_sid, status, summary, urgent, sample, seconds,
         reserved_cents, created_at, ended_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
    )
    .bind(
      c.id,
      c.checkinId,
      c.direction,
      c.phoneKey,
      c.callSid ?? null,
      c.status,
      c.summary ? JSON.stringify(c.summary) : null,
      c.summary?.urgent ? 1 : 0,
      c.sample ? 1 : 0,
      c.seconds ?? null,
      c.reservedCents ?? 0,
      c.createdAt,
      c.endedAt ?? null,
    )
    .run();
}

export async function getCall(db: D1Database, id: string): Promise<CallRow | null> {
  return db.prepare("SELECT * FROM calls WHERE id = ?").bind(id).first<CallRow>();
}

export async function setCallSid(db: D1Database, id: string, sid: string): Promise<void> {
  await db.prepare("UPDATE calls SET call_sid = COALESCE(call_sid, ?) WHERE id = ?").bind(sid, id).run();
}

const FINAL = new Set(["completed", "no-answer", "busy", "failed", "canceled"]);

const ORDER = ["queued", "initiated", "ringing", "in-progress"];

/** Status moves forward only: a late "ringing" never overwrites "in-progress" or "completed". */
export async function setCallStatus(
  db: D1Database,
  id: string,
  status: string,
  now: number,
  seconds?: number | null,
): Promise<void> {
  if (!ORDER.includes(status) && !FINAL.has(status)) return;
  const cur = await db.prepare("SELECT status FROM calls WHERE id = ?").bind(id).first<{ status: string }>();
  if (!cur || FINAL.has(cur.status)) return;
  if (!FINAL.has(status) && ORDER.indexOf(status) <= ORDER.indexOf(cur.status)) return;
  await db
    .prepare(
      `UPDATE calls SET status = ?1,
         ended_at = CASE WHEN ?2 = 1 THEN COALESCE(ended_at, ?3) ELSE ended_at END,
         seconds = COALESCE(?4, seconds)
       WHERE id = ?5`,
    )
    .bind(status, FINAL.has(status) ? 1 : 0, now, seconds ?? null, id)
    .run();
}

export async function writeLive(db: D1Database, id: string, live: Live): Promise<void> {
  const urgent = live.flags.some((f) => f.urgent) ? 1 : 0;
  await db
    .prepare("UPDATE calls SET live = ?, urgent = MAX(urgent, ?) WHERE id = ?")
    .bind(JSON.stringify(live), urgent, id)
    .run();
}

export async function writeSummary(db: D1Database, id: string, s: Summary, seconds: number | null): Promise<void> {
  await db
    .prepare("UPDATE calls SET summary = ?, urgent = MAX(urgent, ?), seconds = COALESCE(seconds, ?) WHERE id = ?")
    .bind(JSON.stringify(s), s.urgent ? 1 : 0, seconds, id)
    .run();
}

export async function callsFor(db: D1Database, checkinId: string, limit = 20): Promise<CallRow[]> {
  const r = await db
    .prepare("SELECT * FROM calls WHERE checkin_id = ? ORDER BY created_at DESC LIMIT ?")
    .bind(checkinId, limit)
    .all<CallRow>();
  return r.results ?? [];
}

/** Earlier finished summaries for a check-in, newest first (for the medicines streak). */
export async function earlierSummaries(
  db: D1Database,
  checkinId: string,
  beforeId: string,
): Promise<(Summary | null)[]> {
  const r = await db
    .prepare(
      "SELECT summary FROM calls WHERE checkin_id = ? AND id <> ? AND status = 'completed' ORDER BY created_at DESC LIMIT 6",
    )
    .bind(checkinId, beforeId)
    .all<{ summary: string | null }>();
  return (r.results ?? []).map((x) => {
    try {
      return x.summary ? (JSON.parse(x.summary) as Summary) : null;
    } catch {
      return null;
    }
  });
}

export async function lastCallAt(db: D1Database, phoneKey: string): Promise<number | null> {
  const r = await db
    .prepare("SELECT MAX(created_at) AS t FROM calls WHERE phone_key = ? AND sample = 0 AND direction = 'outbound'")
    .bind(phoneKey)
    .first<{ t: number | null }>();
  return r?.t ?? null;
}

export async function countPriorCalls(db: D1Database, checkinId: string, exceptId: string): Promise<number> {
  const r = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM calls WHERE checkin_id = ? AND id <> ? AND (status = 'completed' OR sample = 1)",
    )
    .bind(checkinId, exceptId)
    .first<{ n: number }>();
  return r?.n ?? 0;
}

// ---------------------------------------------------------------- counters

export function utcDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Atomic counter: returns the value after adding `by`. */
export async function bump(db: D1Database, day: string, key: string, by: number): Promise<number> {
  const row = await db
    .prepare(
      "INSERT INTO usage (day, key, n) VALUES (?1, ?2, ?3) ON CONFLICT(day, key) DO UPDATE SET n = n + ?3 RETURNING n",
    )
    .bind(day, key, by)
    .first<{ n: number }>();
  return row?.n ?? by;
}

export async function readCounter(db: D1Database, day: string, key: string): Promise<number> {
  const row = await db.prepare("SELECT n FROM usage WHERE day = ? AND key = ?").bind(day, key).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function addNeurons(db: D1Database, now: number, amount: number): Promise<number> {
  return (await bump(db, utcDay(now), "neurons", Math.round(amount * 10))) / 10;
}

export async function neuronsToday(db: D1Database, now: number): Promise<number> {
  return (await readCounter(db, utcDay(now), "neurons")) / 10;
}

/** Single use: false if this challenge was already spent. */
export async function claimChallenge(db: D1Database, nonce: string, now: number): Promise<boolean> {
  const r = await db
    .prepare("INSERT INTO used_challenges (nonce, at) VALUES (?, ?) ON CONFLICT(nonce) DO NOTHING")
    .bind(nonce, now)
    .run();
  return (r.meta?.changes ?? 0) > 0;
}

/** Daily cleanup: demo check-ins (and their phone numbers) after 24 h, spent challenges after a day. */
export async function purge(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db
      .prepare(
        "DELETE FROM calls WHERE checkin_id IN (SELECT id FROM checkins WHERE expires_at IS NOT NULL AND expires_at < ?)",
      )
      .bind(now),
    db.prepare("DELETE FROM checkins WHERE expires_at IS NOT NULL AND expires_at < ?").bind(now),
    db.prepare("DELETE FROM calls WHERE checkin_id IS NULL AND created_at < ?").bind(now - 86_400_000),
    db.prepare("DELETE FROM used_challenges WHERE at < ?").bind(now - 86_400_000),
    db.prepare("DELETE FROM usage WHERE day < ?").bind(utcDay(now - 30 * 86_400_000)),
  ]);
}

/** A family-bridge leg (calls row with direction 'bridge'): who it belongs to and whether they joined. */
export interface BridgeInfo {
  parent: string;
  checkin: string;
  joined: boolean;
}

export async function writeBridgeInfo(db: D1Database, id: string, b: BridgeInfo): Promise<void> {
  await db.prepare("UPDATE calls SET live = ? WHERE id = ?").bind(JSON.stringify(b), id).run();
}

export function bridgeInfo(row: CallRow): BridgeInfo | null {
  if (row.direction !== "bridge" || !row.live) return null;
  try {
    const b = JSON.parse(row.live) as Partial<BridgeInfo>;
    return typeof b.parent === "string" && typeof b.checkin === "string"
      ? { parent: b.parent, checkin: b.checkin, joined: b.joined === true }
      : null;
  } catch {
    return null;
  }
}
