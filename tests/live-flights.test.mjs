import assert from "node:assert/strict";
import test from "node:test";
import { mergeLiveFlights, toLiveFlight } from "../worker/live-flight-data.ts";
import { addAbeBoardFlights, matchLiveFlight } from "../app/live-flights.ts";
import { mergeAbeBoard, parseAbeAlerts, parseAbeBoard, trackBoardChanges } from "../worker/abe-flight-board.ts";

// Times below are written for the home airport (Allentown).
process.env.TZ = "America/New_York";

const aeroArrival = {
  fa_flight_id: "AAY178-1",
  ident: "AAY178",
  ident_iata: "G4178",
  origin: { code: "KPIE", code_iata: "PIE", code_icao: "KPIE" },
  destination: { code: "KABE", code_iata: "ABE", code_icao: "KABE" },
  scheduled_in: "2026-07-29T23:27:00Z",
  estimated_in: "2026-07-30T00:12:00Z",
  status: "En Route / Delayed",
  cancelled: false,
  gate_destination: "4",
  gate_origin: "B12",
  aircraft_type: "A320",
  registration: "N270NV",
  arrival_delay: 2700,
  actual_off: "2026-07-29T22:05:00Z",
  progress_percent: 62,
};

test("turns AeroAPI flights into gate times", () => {
  const live = toLiveFlight(aeroArrival, "arrival");
  assert.equal(live.ident, "G4178");
  assert.deepEqual(live.other, ["PIE", "KPIE"]);
  assert.equal(live.estimated, "2026-07-30T00:12:00Z");
  // Gate at ABE, not at the origin.
  assert.equal(live.gate, "4");
  assert.equal(live.delayMinutes, 45);
  assert.equal(live.aircraft, "A320");
  assert.equal(live.tookOffAt, "2026-07-29T22:05:00Z");
});

test("keeps flights that left the scheduled list as landed", () => {
  const seen = toLiveFlight(aeroArrival, "arrival");
  const now = Date.parse("2026-07-30T00:20:00Z");
  const [kept] = mergeLiveFlights([seen], [], now);
  assert.equal(kept.done, true);
  assert.equal(kept.status, "Arrived");
  // A flight still hours away that dropped off is not marked done.
  const later = { ...seen, id: "x", estimated: "2026-07-30T05:00:00Z" };
  assert.equal(mergeLiveFlights([later], [], now)[0].done, undefined);
});

test("matches a schedule row to its live flight by airport and time", () => {
  const live = {
    updatedAt: "2026-07-29T23:00:00Z",
    flights: [toLiveFlight(aeroArrival, "arrival")],
  };
  const flight = {
    id: "f1",
    date: "2026-07-29",
    period: "Evening",
    kind: "arrival",
    raw: "",
    origin: "PIE",
    inboundAirport: "PIE",
    arrival: "19:27",
    start: "19:27",
  };
  const match = matchLiveFlight(flight, "19:27", live);
  assert.equal(match?.time, "20:12");
  assert.equal(match?.delay, 45);
  assert.equal(match?.label, "En Route");
  const other = { ...flight, inboundAirport: "SFB", origin: "SFB" };
  assert.equal(matchLiveFlight(other, "19:27", live), null);
});

const abeRow = (number, time, city, status, displayedStatus = status, airline = "Allegiant Air") => `
  <li class="${airline} flight clearfix">
    <span class="airline flight-item" data-value="${airline}"></span>
    <span class="number flight-item" data-value="${number}"></span>
    <span class="gate flight-item" data-value="11"></span>
    <span class="time flight-item" data-value="${time}"></span>
    <span class="dl status flight-item" data-value="${status}"><span class="label">Status</span> ${displayedStatus}</span>
    <span class="city last flight-item" data-value="${city}"></span>
  </li>`;

test("reads ABE arrivals and departures across midnight in Eastern time", () => {
  const flights = parseAbeBoard({
    code: "ok",
    arrivals: abeRow("177", "11:33 PM", "Myrtle Beach", "12:15-am", "12:15 AM") +
      abeRow("178", "1:20 AM", "St. Petersburg", "cancelled", "Cancelled"),
    departures: abeRow("5553", "12:19 AM", "Charlotte", "departed", "Departed", "American") +
      abeRow("176", "8:30 AM", "Punta Gorda", "on-time", "On Time"),
  }, Date.parse("2026-11-14T06:05:00Z"));
  assert.deepEqual(flights.map((flight) => flight.id), [
    "abe-arrival-G4177-2026-11-13", "abe-arrival-G4178-2026-11-14", "abe-departure-G4176-2026-11-14",
  ]);
  assert.equal(flights[0].estimated, "2026-11-14T05:15:00.000Z");
  assert.equal(flights[0].delayMinutes, 42);
  assert.equal(flights[0].gate, "11");
  assert.equal(flights[1].cancelled, true);
  assert.equal(flights[1].done, false);
  assert.equal(flights[2].scheduled, "2026-11-14T13:30:00.000Z");
});

test("uses new ABE status with existing AeroAPI details and shows unmatched board flights", () => {
  const fetchedAt = Date.parse("2026-07-29T23:00:00Z");
  // The board moved it from gate 4 to 11 and cancelled it after the refresh.
  const board = parseAbeBoard({ code: "ok", arrivals: abeRow("178", "7:27 PM", "St Petersburg", "cancelled", "Cancelled"), departures: "" }, fetchedAt)
    .map((flight) => trackBoardChanges(flight, { ...flight, gate: "4", cancelled: false }, fetchedAt));
  const flights = mergeAbeBoard([toLiveFlight(aeroArrival, "arrival")], { fetchedAt, data: board }, fetchedAt - 60_000);
  assert.equal(flights.length, 1);
  assert.equal(flights[0].cancelled, true);
  assert.equal(flights[0].gate, "11");
  assert.equal(flights[0].registration, "N270NV");
  const live = { flights, airportBoardUpdatedAt: new Date(fetchedAt).toISOString() };
  const [flight] = addAbeBoardFlights([], "2026-07-29", live);
  assert.equal(flight.trackingId, "G4178");
  assert.equal(matchLiveFlight(flight, flight.start, live)?.label, "Cancelled");
  assert.equal(addAbeBoardFlights([flight], "2026-07-29", live).length, 1);
  assert.equal(addAbeBoardFlights([], "2026-07-30", live).length, 0);
});

test("after a FlightAware refresh, the board only adds later gate changes, cancellations and arrivals", () => {
  const refreshedAt = Date.parse("2026-07-29T23:00:00Z");
  const boardAt = refreshedAt + 5 * 60_000;
  const aero = [toLiveFlight(aeroArrival, "arrival")];
  // Same flight on the board with a different time and gate it has always shown.
  const board = parseAbeBoard({ code: "ok", arrivals: abeRow("178", "7:27 PM", "St Petersburg", "8-15-PM", "8:15 PM"), departures: "" }, boardAt)
    .map((flight) => ({ ...flight, gate: "11" }))
    .map((flight) => trackBoardChanges(flight, { ...flight }, boardAt));
  const [kept] = mergeAbeBoard(aero, { fetchedAt: boardAt, data: board }, refreshedAt);
  assert.equal(kept.gate, "4");
  assert.equal(kept.estimated, "2026-07-30T00:12:00Z");
  assert.equal(kept.status, "En Route / Delayed");
  assert.equal(kept.cancelled, false);

  // A gate change the board posts after the refresh does win.
  const moved = board.map((flight) => trackBoardChanges({ ...flight, gate: "12" }, flight, boardAt + 60_000));
  assert.equal(mergeAbeBoard(aero, { fetchedAt: boardAt + 60_000, data: moved }, refreshedAt)[0].gate, "12");

  // A board gate fills in when FlightAware has none.
  const noGate = [{ ...aero[0], gate: null }];
  assert.equal(mergeAbeBoard(noGate, { fetchedAt: boardAt, data: board }, refreshedAt)[0].gate, "11");

  // A cancellation from before the refresh doesn't override FlightAware.
  const oldCancel = board.map((flight) => ({ ...flight, cancelled: true, cancelledAt: refreshedAt - 60_000 }));
  assert.equal(mergeAbeBoard(aero, { fetchedAt: boardAt, data: oldCancel }, refreshedAt)[0].cancelled, false);
});

test("the board takes over once the FlightAware refresh is 3 hours old", () => {
  const refreshedAt = Date.parse("2026-07-29T20:00:00Z");
  const aero = [toLiveFlight(aeroArrival, "arrival")];
  const at = (minutes, flights = aero) => {
    const seenAt = refreshedAt + minutes * 60_000;
    const board = parseAbeBoard({ code: "ok", arrivals: abeRow("178", "7:27 PM", "St Petersburg", "8-15-PM", "8:15 PM"), departures: "" }, seenAt);
    return mergeAbeBoard(flights, { fetchedAt: seenAt, data: board }, refreshedAt)[0];
  };
  assert.equal(Date.parse(at(175).estimated), Date.parse("2026-07-30T00:12:00Z"));
  assert.equal(Date.parse(at(180).estimated), Date.parse("2026-07-30T00:15:00Z"));
  // Actual times FlightAware already has never go back to the board.
  const finished = [{ ...aero[0], done: true, status: "Arrived" }];
  assert.equal(at(300, finished).status, "Arrived");
  assert.equal(Date.parse(at(300, finished).estimated), Date.parse("2026-07-30T00:12:00Z"));
});

test("reads plain-text airport alerts and keeps only HTTPS source links", () => {
  const header = '<header id="main"></header>';
  assert.deepEqual(parseAbeAlerts(`<section id="announcement"><section class="wrap">
    <p>Alert: Flights &amp; parking.</p>
    <p><a href="/media-center/">Advisory: Parking notice.</a></p>
    <p><a href="javascript:alert(1)">Another notice.</a></p>
    </section></section>${header}`), [
    { text: "Alert: Flights & parking.", url: undefined },
    { text: "Advisory: Parking notice.", url: "https://www.flyabe.com/media-center/" },
    { text: "Another notice.", url: undefined },
  ]);
  assert.deepEqual(parseAbeAlerts(header), []);
  assert.throws(() => parseAbeAlerts("<html>Try again later</html>"));
});

test("shows ABE flights before 5 AM under the prior workday with their actual flight date", () => {
  const fetchedAt = Date.parse("2026-11-15T06:05:00Z");
  const flights = parseAbeBoard({
    code: "ok",
    arrivals: abeRow("177", "1:20 AM", "Myrtle Beach", "on-time", "On Time") +
      abeRow("178", "5:00 AM", "St. Petersburg", "on-time", "On Time"),
    departures: "",
  }, fetchedAt);
  const live = { flights, airportBoardUpdatedAt: new Date(fetchedAt).toISOString() };

  const saturday = addAbeBoardFlights([], "2026-11-14", live);
  const sunday = addAbeBoardFlights([], "2026-11-15", live);
  assert.deepEqual(saturday.map((flight) => [flight.date, flight.start]), [["2026-11-15", "01:20"]]);
  assert.deepEqual(sunday.map((flight) => [flight.date, flight.start]), [["2026-11-15", "05:00"]]);
  assert.equal(matchLiveFlight(saturday[0], saturday[0].start, live)?.live.ident, "G4177");
  const imported = { ...saturday[0], source: "schedule" };
  assert.equal(addAbeBoardFlights([imported], "2026-11-14", live).length, 1);
});

test("our tracking beats an early \"Arrived\" on the airport board (G4 174, Nov 19)", () => {
  const board = {
    id: "abe-arrival-G4174-2026-11-19", airportBoardId: "abe-arrival-G4174-2026-11-19",
    ident: "G4174", kind: "arrival", other: ["SFB", "KSFB"],
    scheduled: "2026-11-20T03:08:00Z", estimated: "2026-11-20T03:18:00Z", estimatedOn: "2026-11-20T03:08:00Z",
    status: "Arrived", cancelled: false, done: true, gate: "12",
  };
  const flight = { id: "f", date: "2026-11-19", period: "Evening", kind: "arrival", raw: "", origin: "SFB", inboundAirport: "SFB", arrival: "22:08", start: "22:08", trackingId: "G4174" };
  const at = (patch) => matchLiveFlight(flight, "22:08", { updatedAt: "", airportBoardUpdatedAt: "x", flights: [{ ...board, ...patch }] });

  // Still in the air on our tracking: our time, not the board's 10:18.
  const flying = at({ liveEta: { landing: "2026-11-20T03:33:00Z", gate: "2026-11-20T03:40:00Z", distanceNm: 6, seenAt: "", method: "history" } });
  assert.equal(flying.time, "22:40");
  assert.equal(flying.label, "6 nm out");
  assert.equal(flying.live.done, false);

  // Down at 10:33 (seen by our tracking): never shown earlier than that.
  assert.equal(at({ landedAt: "2026-11-20T03:33:00Z" }).time, "22:33");
  assert.equal(at({ landedAt: "2026-11-20T03:33:00Z", atGateAt: "2026-11-20T03:41:00Z" }).time, "22:41");
  // Landing time setting: the touchdown.
  assert.equal(matchLiveFlight(flight, "22:08", { updatedAt: "", flights: [{ ...board, landedAt: "2026-11-20T03:33:00Z" }] }, "landing").time, "22:33");
  // The board alone (we never saw it): its time, as before.
  assert.equal(at({}).time, "22:18");
});
