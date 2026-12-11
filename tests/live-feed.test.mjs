import assert from "node:assert/strict";
import test from "node:test";
import { planesFromUpload } from "../worker/planes-data.ts";

test("turns the computer's upload into map planes and skips junk", () => {
  const planes = planesFromUpload({
    aircraft: [
      { hex: "a1b2c3", flight: "AAY854 ", r: "N288NV", t: "A320", lat: 40.7, lon: -75.3, alt_baro: 4200, gs: 182, track: 240, seen_pos: 1 },
      { hex: "d4e5f6", lat: 40.65, lon: -75.44, alt_baro: "ground", gs: 0 },
      { hex: "nopos", flight: "UAL1" },
      null,
      "junk",
      { hex: "old", lat: 40, lon: -75, seen_pos: 300 },
    ],
  });
  assert.deepEqual(planes.map((plane) => plane.hex), ["a1b2c3", "d4e5f6"]);
  assert.equal(planes[0].callsign, "AAY854");
  assert.equal(planes[1].ground, true);
});

test("refuses an upload without an aircraft list", () => {
  assert.throws(() => planesFromUpload({}));
  assert.throws(() => planesFromUpload(null));
});
