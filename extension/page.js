// Runs inside the adsb.lol page. Every 15 seconds it reads the Allegiant
// planes the map already has loaded (tar1090 keeps them in g.planes), wherever
// they are, and hands them to bridge.js. It never asks adsb.lol for anything.
(() => {
  const SEND_EVERY_MS = 15_000;
  /** Only Allegiant planes are sent; the map's other planes come from the networks. */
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
    for (const plane of all) {
      const position = plane && plane.position;
      if (!Array.isArray(position) || position.length < 2) continue;
      const lon = num(position[0]);
      const lat = num(position[1]);
      if (lat === undefined || lon === undefined) continue;
      const seenPos = num(plane.seen_pos) ?? 0;
      if (seenPos > 60) continue;
      const callsign = typeof plane.flight === "string" ? plane.flight.trim() : "";
      if (!ALLEGIANT.test(callsign)) continue;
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
    const fingerprint = all.slice(0, 50).map((plane) => `${plane && plane.icao}${plane && plane.position}`).join();
    const now = Date.now();
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint;
      unchangedSince = now;
    }
    return {
      ready: true,
      aircraft,
      allegiant: aircraft.length,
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
