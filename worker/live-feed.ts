/**
 * Planes sent from David's computer by the ShiftDeck Feeder extension, which
 * reads them off the adsb.lol map he has open (no adsb.lol API quota used).
 *
 * POST /api/planes/feed
 *   header X-Feed-Key: the extension's key
 *   body: gzip of JSON { aircraft: RawAircraft[] }
 *
 * Only the newest upload is kept: one row that each upload replaces. While it
 * is under 45 seconds old, the map and flight tracking use it instead of the
 * public networks. Once it is 2 minutes old it is deleted, so nothing old sits
 * in the database. When the computer comes back online, its next upload makes
 * the feed live again on its own.
 */
import { CalendarDatabase, json } from "./calendar-service";
import { Plane, planesFromUpload } from "./planes-data";

export const FEED_FRESH_MS = 45_000;
const FEED_KEEP_MS = 120_000;
const READ_CACHE_MS = 5_000;
const MAX_BODY_BYTES = 4_000_000;
/** SHA-256 of the extension's key; the key itself lives only in the extension. */
const FEED_KEY_SHA256 = "4332563c2feb91bf7ba59a5ce01a0b261d8e8ee24a4246e5482a75f87dd92bf6";

export type FeedEnvironment = { FEED_KEY?: string };
export type FeedSnapshot = { receivedAt: number; planes: Plane[] };

let tableReady = false;
let cached: { checkedAt: number; snapshot: FeedSnapshot | null } | null = null;
/** When the last upload arrived (as far as this isolate knows), for status. */
let lastSeenAt: number | null = null;

async function ensureTable(db: CalendarDatabase) {
  if (tableReady) return;
  await db.prepare(
    "CREATE TABLE IF NOT EXISTS live_feed (id INTEGER PRIMARY KEY CHECK (id = 1), received_at INTEGER NOT NULL, data BLOB NOT NULL)",
  ).run();
  tableReady = true;
}

async function gzip(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: ArrayBuffer) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function keyAllowed(key: string | null, env: FeedEnvironment) {
  if (!key) return false;
  if (env.FEED_KEY && key === env.FEED_KEY) return true;
  return (await sha256Hex(key)) === FEED_KEY_SHA256;
}

/** The computer's latest planes, or null when it hasn't sent any for 45 s. */
export async function readFeed(db: CalendarDatabase, now: number): Promise<FeedSnapshot | null> {
  const fresh = (snapshot: FeedSnapshot | null) =>
    snapshot && now - snapshot.receivedAt < FEED_FRESH_MS ? snapshot : null;
  if (cached && now - cached.checkedAt < READ_CACHE_MS) return fresh(cached.snapshot);

  await ensureTable(db);
  const row = await db.prepare("SELECT received_at, data FROM live_feed WHERE id = 1")
    .first<{ received_at: number; data: ArrayBuffer | number[] }>();
  let snapshot: FeedSnapshot | null = null;
  if (row && now - row.received_at >= FEED_KEEP_MS) {
    await deleteOldFeed(db, now);
  } else if (row) {
    lastSeenAt = Math.max(lastSeenAt ?? 0, row.received_at);
    if (cached?.snapshot?.receivedAt === row.received_at) {
      snapshot = cached.snapshot;
    } else {
      const planes = JSON.parse(await gunzip(new Uint8Array(row.data).buffer)) as Plane[];
      snapshot = { receivedAt: row.received_at, planes };
    }
  }
  cached = { checkedAt: now, snapshot };
  return fresh(snapshot);
}

/** Seconds since the computer's last upload, or null if none recently. */
export function feedAgeSeconds(now: number) {
  return lastSeenAt === null ? null : Math.round((now - lastSeenAt) / 1000);
}

/** Removes the computer's planes once they're too old to matter. */
export async function deleteOldFeed(db: CalendarDatabase, now: number) {
  await ensureTable(db);
  await db.prepare("DELETE FROM live_feed WHERE received_at <= ?").bind(now - FEED_KEEP_MS).run();
}

export async function handleFeedUpload(request: Request, db: CalendarDatabase, env: FeedEnvironment) {
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  if (!(await keyAllowed(request.headers.get("X-Feed-Key"), env))) {
    return json(request, { error: "Wrong feed key" }, 401);
  }
  const body = await request.arrayBuffer();
  if (!body.byteLength || body.byteLength > MAX_BODY_BYTES) return json(request, { error: "Bad upload size" }, 413);

  let planes: Plane[];
  try {
    planes = planesFromUpload(JSON.parse(await gunzip(body)));
  } catch {
    return json(request, { error: "Unreadable upload" }, 400);
  }

  const now = Date.now();
  await ensureTable(db);
  await db.prepare(`INSERT INTO live_feed (id, received_at, data) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET received_at = excluded.received_at, data = excluded.data`)
    .bind(now, await gzip(JSON.stringify(planes))).run();
  cached = { checkedAt: now, snapshot: { receivedAt: now, planes } };
  lastSeenAt = now;
  return json(request, { ok: true, planes: planes.length }, 200, { "Cache-Control": "no-store" });
}
