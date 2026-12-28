import assert from "node:assert/strict";
import test from "node:test";
import { cleanWeeks, marksOf, newsFor, rememberOld, scramble, weekVerdict } from "../app/schedule-marks.ts";

const nameOf = (name) => name.toLowerCase().replace(/[^a-z]/g, "");
const shift = (worker, day, hours) => ({
  worker, date: `2026-12-${day}`, status: hours ? "working" : "off", ...(hours ? {} : { seenOff: true }), start: hours?.split("-")[0] ?? "", end: hours?.split("-")[1] ?? "",
});
const base = [
  shift("David LaBarre", 27, "20:30-01:00"), shift("David LaBarre", 28), shift("David LaBarre", 29, "20:30-00:30"),
  shift("Pat Doe", 27, "04:00-08:00"), shift("Pat Doe", 28, "04:00-08:00"), shift("Pat Doe", 29),
];
const week = (shifts, hash, person) => ({
  from: "2026-12-27", hash, label: "Dec 27 – Jan 2", marks: marksOf(shifts, nameOf, person),
  ...(person ? { mine: [27, 28, 29].map((day) => `2026-12-${day}|davidlabarre`) } : {}),
});
const mine = (shifts, hash = "mine") => week(shifts, hash, "David LaBarre");
const change = (index, next) => base.map((item, at) => (at === index ? next : item));

test("another photo of the same schedule is one you have, even with a few times missed", () => {
  assert.equal(weekVerdict([mine(base)], week(base, "other")), "have");
  assert.equal(weekVerdict([mine(base)], week(base.slice(0, 5), "other")), "have");
  assert.equal(weekVerdict([mine(base.slice(0, 5))], week(base, "other")), "have");
  assert.equal(weekVerdict([mine(base)], { ...week([], "mine") }), "have");
});

test("a changed time, or a shift you're missing, is an update", () => {
  const changed = change(4, shift("Pat Doe", 28, "05:00-09:00"));
  assert.equal(weekVerdict([mine(base)], week(changed, "other")), "updated");
  assert.equal(weekVerdict([mine(base)], week(change(1, shift("David LaBarre", 28, "16:00-20:30")), "other")), "updated");
  assert.equal(weekVerdict([mine(base.slice(1))], week(base, "other")), "updated");
});

test("a box that couldn't be read isn't a change, except a shift of yours you're missing", () => {
  const blank = (item) => ({ ...item, status: "off", start: "", end: "", seenOff: undefined });
  const unread = change(4, blank(base[4]));
  assert.equal(weekVerdict([mine(base)], week(unread, "other")), "have");
  assert.equal(weekVerdict([mine(unread)], week(base, "other")), "have");
  assert.equal(weekVerdict([mine(change(0, blank(base[0])))], week(base, "other")), "updated");
});

test("a week you don't have is new; a file without shifts only matches itself", () => {
  assert.equal(weekVerdict([], week(base, "other")), "new");
  assert.equal(weekVerdict([{ ...mine(base), from: "2026-12-20" }], week(base, "other")), "new");
  assert.equal(weekVerdict([mine(base)], week([], "charter")), "new");
});

test("an old version sent after you have the update isn't news", () => {
  const next = change(4, shift("Pat Doe", 28, "05:00-09:00"));
  const [kept] = rememberOld([mine(base, "v1")], [mine(next, "v2")]);
  assert.equal(kept.old.length, 1);
  assert.equal(weekVerdict([kept], week(base, "theirs")), "have");
  assert.equal(weekVerdict([kept], week(change(4, shift("Pat Doe", 28)), "v3")), "updated");
  // Just another photo of it: nothing to remember.
  assert.equal(rememberOld([mine(base, "v1")], [mine(base, "retake")])[0].old, undefined);
  assert.equal(rememberOld([kept], [mine(next, "v2")])[0].old.length, 1);
});

test("says only what's news to that person", () => {
  const changed = week(change(4, shift("Pat Doe", 28, "05:00-09:00")), "other");
  assert.equal(newsFor([mine(base)], [week(base, "other")], []), null);
  assert.equal(newsFor([mine(base)], [week(base, "other")], ["the directory"]), "the directory");
  assert.equal(newsFor([mine(base)], [changed], []), "the updated Dec 27 – Jan 2 schedule");
  assert.equal(newsFor([], [changed], ["the directory", "coworker contacts"]), "the Dec 27 – Jan 2 schedule, the directory and coworker contacts");
  assert.equal(newsFor([], [{ ...changed, updated: true }], []), "the updated Dec 27 – Jan 2 schedule");
});

test("scrambled marks compare the same, survive the server's check, and show nothing readable", async () => {
  const have = await scramble(mine(base), "key");
  const text = JSON.stringify(have);
  assert.ok(!/david|pat|20:30/i.test(text));
  assert.equal(weekVerdict(cleanWeeks([have]), cleanWeeks([await scramble(week(base, "other"), "key")])[0]), "have");
  assert.equal(weekVerdict(cleanWeeks([have]), cleanWeeks([await scramble(week(change(0, shift("David LaBarre", 27, "20:30-02:00")), "other"), "key")])[0]), "updated");
  assert.deepEqual(cleanWeeks([{ from: "x" }, null, 4]), []);
});
