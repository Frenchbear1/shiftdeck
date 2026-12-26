/**
 * Refreshes FlightAware by itself 6 hours and 1 hour before the crew's shifts,
 * for the earliest start in each group (see auto-refresh-data.ts). Only people
 * on Shiftdeck count. Uses the same shared limits as a tapped refresh.
 */
import type { CalendarDatabase } from "./calendar-service";
import { CrewShifts, dueRefreshes } from "./auto-refresh-data";
import { autoRefreshFlights, type FlightStatusEnvironment } from "./flight-status";
import { readCrewShifts } from "./people";

const DAY = 86_400_000;

/** Upcoming starts: what devices sent, or the shifts synced for reminders on days nobody sent. */
async function crewStarts(db: CalendarDatabase, now: number) {
  const { people, shifts }: { people: string[]; shifts: CrewShifts } = await readCrewShifts(db);
  const reminders = (await db.prepare(`SELECT DISTINCT d.person_id, e.date, e.start_at FROM notification_events e
      JOIN notification_profiles p ON p.id = e.profile_id AND p.revoked_at IS NULL
      JOIN app_devices d ON d.profile_id = e.profile_id
      WHERE e.status = 'confirmed' AND e.date >= ?1 AND e.date <= ?2`)
    .bind(new Date(now - 2 * DAY).toISOString().slice(0, 10), new Date(now + 2 * DAY).toISOString().slice(0, 10))
    .all<{ person_id: string; date: string; start_at: string }>()).results ?? [];
  return [
    ...people.flatMap((person) => Object.values(shifts[person] ?? {}).flatMap((day) => day.starts)),
    ...reminders.filter((row) => people.includes(row.person_id) && !shifts[row.person_id]?.[row.date]).map((row) => row.start_at),
  ].map((start) => Date.parse(start)).filter((start) => start > now - DAY && start < now + DAY);
}

/** Every 5 minutes. A refresh that fails is tried again until it's 20 minutes late. */
export async function runAutoRefresh(db: CalendarDatabase, env: FlightStatusEnvironment, now: number) {
  if (!env.AEROAPI_KEY) return;
  const due = dueRefreshes(await crewStarts(db, now), now);
  if (!due.length) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS auto_refreshes (key TEXT PRIMARY KEY, at INTEGER NOT NULL)").run();
  const done = (await db.prepare(`SELECT key FROM auto_refreshes WHERE key IN (${due.map((_, index) => `?${index + 1}`).join(",")})`)
    .bind(...due).all<{ key: string }>()).results ?? [];
  const left = due.filter((key) => !done.some((row) => row.key === key));
  if (!left.length || !await autoRefreshFlights(db, env, now)) return;
  await db.batch([
    ...left.map((key) => db.prepare("INSERT OR IGNORE INTO auto_refreshes (key, at) VALUES (?1, ?2)").bind(key, now)),
    db.prepare("DELETE FROM auto_refreshes WHERE at < ?1").bind(now - 3 * DAY),
  ]);
}
