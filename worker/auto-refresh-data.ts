/** When the server refreshes FlightAware by itself, from the crew's shift starts (pure, for tests). */

/** personId → date → that day's shift starts (empty: off), and whether their own device said so. */
export type CrewShifts = Record<string, Record<string, { own: boolean; starts: string[] }>>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** People starting within this long of the earliest count as one group. */
const GROUP = 2 * HOUR;
const LEADS = [6, 1];
/** How late a refresh may still run (the check is every 5 minutes). */
const GRACE = 20 * MINUTE;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The first start of each group, earliest first. */
export function groupStarts(starts: number[]) {
  const firsts: number[] = [];
  for (const start of [...starts].sort((a, b) => a - b)) {
    if (!firsts.length || start - firsts[firsts.length - 1] > GROUP) firsts.push(start);
  }
  return firsts;
}

/** Refreshes to do right now: 6 hours and 1 hour before each group's first start. */
export function dueRefreshes(starts: number[], now: number) {
  return groupStarts(starts).flatMap((first) => LEADS
    .filter((hours) => {
      const at = first - hours * HOUR;
      return now >= at && now < at + GRACE;
    })
    .map((hours) => `${new Date(first).toISOString()}-${hours}h`));
}

/**
 * Adds what a device knows about the crew's shifts. What someone's own device
 * says about their day wins over what a coworker's schedule says.
 */
export function mergeCrewShifts(saved: CrewShifts, sent: unknown, sender: string, people: string[], today: string): CrewShifts {
  const merged: CrewShifts = {};
  const incoming = (sent && typeof sent === "object" ? sent : {}) as Record<string, unknown>;
  for (const person of people) {
    const days = Object.fromEntries(Object.entries(saved[person] ?? {}).filter(([date]) => date >= today));
    const news = incoming[person];
    const own = person === sender;
    for (const [date, value] of Object.entries(news && typeof news === "object" ? news : {}).slice(0, 40)) {
      if (!DATE.test(date) || date < today || !Array.isArray(value) || (days[date]?.own && !own)) continue;
      const starts = value.slice(0, 4).map((start) => Date.parse(String(start))).filter(Number.isFinite);
      days[date] = { own, starts: starts.sort((a, b) => a - b).map((start) => new Date(start).toISOString()) };
    }
    if (Object.keys(days).length) {
      merged[person] = Object.fromEntries(Object.entries(days).sort(([a], [b]) => a.localeCompare(b)));
    }
  }
  return merged;
}
