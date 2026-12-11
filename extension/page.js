// Runs inside the adsb.lol page. Every 15 seconds it reads the planes the map
// already has loaded (tar1090 keeps them in g.planes) and hands them to
// bridge.js. It never asks adsb.lol for anything itself.
(() => {
  const SEND_EVERY_MS = 15_000;
  const ABE = { lat: 40.652363, lon: -75.440406 };
  /** Every plane this close to ABE is sent, for the map. */
  const NEAR_NM = 250;
  /** Allegiant planes are sent wherever they are (Denver, Florida, ...). */
  const ALLEGIANT = /^AAY\d/;

  // The map stops updating when its tab is hidden. Tell it it's always shown.
  try {
    Object.defineProperty(Document.prototype, "hidden", { configurable: true, get: () => false });
    Object.defineProperty(Document.prototype, "visibilityState", { configurable: true, get: () => "visible" });
    Object.defineProperty(Document.prototype, "webkitHidden", { configurable: true, get: () => false });
    window.addEventListener("visibilitychange", (event) => event.stopImmediatePropagation(), true);
  } catch {
    // Not fatal: the popup warns if the map stops changing.
  }

  const distanceNm = (lat1, lon1, lat2, lon2) => {
    const rad = Math.PI / 180;
    const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
    return 3440.065 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
  };
  const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

  const mapState = () => {
    try {
      // tar1090 declares `g` at the top level of its scripts.
      return typeof g !== "undefined" ? g : window.g;
    } catch {
      return window.g;
    }
  };

  let lastFingerprint = "";
  let unchangedSince = Date.now();

  const collect = () => {
    const state = mapState();
    const all = state ? state.planesOrdered || Object.values(state.planes || {}) : null;
    if (!Array.isArray(all)) return { ready: false };
    const aircraft = [];
    let allegiant = 0;
    for (const plane of all) {
      const position = plane && plane.position;
      if (!Array.isArray(position) || position.length < 2) continue;
      const lon = num(position[0]);
      const lat = num(position[1]);
      if (lat === undefined || lon === undefined) continue;
      const seenPos = num(plane.seen_pos) ?? 0;
      if (seenPos > 60) continue;
      const callsign = typeof plane.flight === "string" ? plane.flight.trim() : "";
      const isAllegiant = ALLEGIANT.test(callsign);
      if (!isAllegiant && distanceNm(ABE.lat, ABE.lon, lat, lon) > NEAR_NM) continue;
      if (isAllegiant) allegiant += 1;
      const altitude = plane.altitude === "ground" || plane.alt_baro === "ground" ? "ground" : num(plane.alt_baro) ?? num(plane.altitude);
      aircraft.push({
        hex: plane.icao,
        flight: callsign || undefined,
        r: plane.registration || undefined,
        t: plane.icaoType || undefined,
        lat: Math.round(lat * 1e5) / 1e5,
        lon: Math.round(lon * 1e5) / 1e5,
        alt_baro: altitude,
        gs: num(plane.gs),
        track: num(plane.track) ?? num(plane.rotation),
        baro_rate: num(plane.baro_rate),
        seen_pos: Math.round(seenPos),
      });
    }
    // If no plane moved since last time, the map has stopped updating.
    const fingerprint = aircraft.slice(0, 50).map((plane) => `${plane.hex}${plane.lat}${plane.lon}`).join();
    const now = Date.now();
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint;
      unchangedSince = now;
    }
    return {
      ready: true,
      aircraft,
      allegiant,
      loaded: all.length,
      frozenSeconds: Math.round((now - unchangedSince) / 1000),
    };
  };

  const send = () => {
    let result;
    try {
      result = collect();
    } catch (error) {
      result = { ready: false, error: String(error) };
    }
    window.postMessage({ source: "shiftdeck-feeder", ...result }, window.location.origin);
  };

  // First send once the map has had time to load, then every 15 seconds.
  setTimeout(send, 8_000);
  setInterval(send, SEND_EVERY_MS);
  // Back online after losing signal: send right away instead of waiting.
  window.addEventListener("online", () => setTimeout(send, 3_000));
})();
