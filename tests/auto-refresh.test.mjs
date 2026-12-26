import assert from "node:assert/strict";
import test from "node:test";
import { dueRefreshes, groupStarts, mergeCrewShifts } from "../worker/auto-refresh-data.ts";

const at = (time) => Date.parse(`2026-12-26T${time}:00-05:00`);

test("groups starts within 2 hours under the earliest", () => {
  assert.deepEqual(groupStarts([at("20:30"), at("16:00"), at("15:30"), at("17:30"), at("21:00")]), [at("15:30"), at("20:30")]);
  assert.deepEqual(groupStarts([]), []);
});

test("refreshes 6 hours and 1 hour before the earliest in each group, and only then", () => {
  const starts = [at("21:00"), at("20:30")];
  const key = new Date(at("20:30")).toISOString();
  assert.deepEqual(dueRefreshes(starts, at("14:25")), []);
  assert.deepEqual(dueRefreshes(starts, at("14:30")), [`${key}-6h`]);
  assert.deepEqual(dueRefreshes(starts, at("14:50")), []);
  assert.deepEqual(dueRefreshes(starts, at("19:35")), [`${key}-1h`]);
  assert.deepEqual(dueRefreshes(starts, at("20:00")), []);
});

test("your own device's word on your shifts wins; strangers, old days and junk are dropped", () => {
  const people = ["me", "pat"];
  let saved = mergeCrewShifts({ gone: { "2026-12-26": { own: true, starts: [] } } }, {
    me: { "2026-12-26": ["2026-12-27T01:30:00Z"], "2026-12-20": ["2026-12-21T01:30:00Z"] },
    pat: { "2026-12-26": ["2026-12-26T21:00:00Z", "junk"] },
    stranger: { "2026-12-26": ["2026-12-26T10:00:00Z"] },
  }, "me", people, "2026-12-25");
  assert.deepEqual(Object.keys(saved), people);
  assert.deepEqual(Object.keys(saved.me), ["2026-12-26"]);
  assert.deepEqual(saved.pat["2026-12-26"], { own: false, starts: ["2026-12-26T21:00:00.000Z"] });
  saved = mergeCrewShifts(saved, { pat: { "2026-12-26": [] }, me: { "2026-12-26": [] } }, "pat", people, "2026-12-25");
  assert.deepEqual(saved.pat["2026-12-26"], { own: true, starts: [] });
  assert.deepEqual(saved.me["2026-12-26"].starts, ["2026-12-27T01:30:00.000Z"]);
  assert.deepEqual(mergeCrewShifts(saved, undefined, "me", people, "2026-12-25"), saved);
});
