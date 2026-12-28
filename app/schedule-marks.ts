/**
 * Tells whether a schedule someone sends is one you already have, or a changed
 * one. Two people's photos of the same page never match, so it goes by what
 * was read: who works when. A time that couldn't be read in one of them
 * isn't a change; a different time is. (No imports: the server uses it too.)
 */

/** "date|worker" → that day ("20:30-01:00", or "off"). Scrambled with the team key before the server sees it. */
export type Marks = Record<string, string>;
export type WeekMarks = {
  /** First day of the week it covers. */
  from: string;
  hash: string;
  marks: Marks;
  /** Your own days: any difference there counts, even one you're missing. */
  mine?: string[];
};
/** What a device has for a week, and versions it replaced. */
export type HaveWeek = WeekMarks & { old?: Marks[] };
export type SentWeek = WeekMarks & { label: string; updated?: boolean };
export type Verdict = "new" | "have" | "updated";

type MarkShift = { date: string; worker: string; start: string; end: string; status: string; seenOff?: boolean };

/**
 * A day off counts only when an "X" or PTO was really read: a box that
 * couldn't be read is saved as off too (in `person`'s row it's what they go by).
 */
export function marksOf(shifts: MarkShift[], nameOf: (worker: string) => string, person = "") {
  const days = new Map<string, string[]>();
  const mine = person ? nameOf(person) : "";
  for (const shift of shifts) {
    const name = nameOf(shift.worker);
    if (!name || (shift.status === "off" && !shift.seenOff && name !== mine)) continue;
    const key = `${shift.date}|${name}`;
    days.set(key, [...(days.get(key) ?? []), ...(shift.status === "working" ? [`${shift.start}-${shift.end}`] : [])]);
  }
  return Object.fromEntries([...days].map(([key, times]) => [key, [...new Set(times)].sort().join() || "off"])) as Marks;
}

function sameMarks(have: Marks, sent: Marks, mine: string[] = []) {
  const shared = Object.keys(sent).filter((key) => key in have);
  // Too little in common to say it's the same one.
  if (!shared.length || shared.length * 2 < Math.min(Object.keys(have).length, Object.keys(sent).length)) return false;
  if (shared.some((key) => have[key] !== sent[key])) return false;
  return !mine.some((key) => key in sent && !(key in have));
}

/** What a sent week is to someone with these copies (one per device). */
export function weekVerdict(have: HaveWeek[], sent: WeekMarks): Verdict {
  if (have.some((copy) => copy.hash === sent.hash)) return "have";
  // Something without shifts (a charter PDF) can only match by its file.
  const copies = have.filter((copy) => copy.from === sent.from && Object.keys(copy.marks).length);
  if (!copies.length || !Object.keys(sent.marks).length) return "new";
  const known = copies.some((copy) => sameMarks(copy.marks, sent.marks, copy.mine) ||
    (copy.old ?? []).some((marks) => sameMarks(marks, sent.marks)));
  return known ? "have" : "updated";
}

/** What to call a post for one person, or null when there's nothing in it they don't have. */
export function newsFor(have: HaveWeek[], sent: SentWeek[], extras: string[]) {
  const news = sent.map((week) => ({ week, verdict: weekVerdict(have, week) })).filter(({ verdict }) => verdict !== "have");
  const updated = news.some(({ week, verdict }) => verdict === "updated" || week.updated);
  const schedules = news.length === 1
    ? `the ${updated ? "updated " : ""}${news[0].week.label} schedule`
    : `${news.length} schedules${updated ? " (updated)" : ""}`;
  const parts = [...(news.length ? [schedules] : []), ...extras];
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] ?? null;
}

/** A device's new list, keeping the versions it just replaced (so an old copy isn't taken for an update). */
export function rememberOld(before: HaveWeek[], now: WeekMarks[]): HaveWeek[] {
  return now.map((week) => {
    const last = before.find((copy) => copy.from === week.from);
    if (!last) return week;
    const replaced = last.hash !== week.hash && !sameMarks(last.marks, week.marks, week.mine);
    const old = [...(replaced ? [last.marks] : []), ...(last.old ?? [])]
      .filter((marks) => !sameMarks(marks, week.marks, week.mine)).slice(0, 3);
    return old.length ? { ...week, old } : week;
  });
}

const KEY = /^[\w|:.-]{1,80}$/;
/** Checks what a device sent. */
export function cleanWeeks(value: unknown): SentWeek[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 12).flatMap((week) => {
    if (!week || typeof week !== "object" || !/^\d{4}-\d\d-\d\d$/.test(week.from) || !KEY.test(week.hash)) return [];
    const marks = Object.fromEntries(Object.entries(week.marks ?? {}).slice(0, 700)
      .filter(([key, mark]) => KEY.test(key) && typeof mark === "string" && KEY.test(mark))) as Marks;
    const mine = Array.isArray(week.mine) ? week.mine.slice(0, 14).filter((key: unknown) => typeof key === "string" && KEY.test(key)) : [];
    return [{
      from: week.from, hash: week.hash, marks,
      label: typeof week.label === "string" ? week.label.replace(/[^\w –-]/g, "").slice(0, 30) : "",
      ...(mine.length ? { mine } : {}),
      ...(week.updated === true ? { updated: true } : {}),
    }];
  });
}

/** Scrambles names, days and times with the team key: the server can match them but not read them. */
export async function scramble<W extends WeekMarks>(week: W, teamKey: string): Promise<W> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(`schedule-marks|${teamKey}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const code = async (text: string, bytes: number) =>
    [...new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)), 0, bytes)]
      .map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const marks = await Promise.all(Object.entries(week.marks).map(async ([day, mark]) =>
    [await code(day, 6), await code(`${day}|${mark}`, 4)] as const));
  return {
    ...week,
    hash: await code(week.hash, 8),
    marks: Object.fromEntries(marks),
    ...(week.mine ? { mine: await Promise.all(week.mine.map((day) => code(day, 6))) } : {}),
  };
}
