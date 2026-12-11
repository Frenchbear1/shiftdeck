const DEFAULT_URL = "https://shiftdeck-calendar.frenchbear1.workers.dev/api/planes/feed";
// The whole US, so every Allegiant flight is on the map.
const MAP_URL = "https://adsb.lol/?lat=38&lon=-96&zoom=4&hideSidebar";
const $ = (id) => document.getElementById(id);

const ago = (time) => {
  if (!time) return "never";
  const seconds = Math.round((Date.now() - time) / 1000);
  return seconds < 90 ? `${seconds}s ago` : `${Math.round(seconds / 60)} min ago`;
};

async function render() {
  const data = await chrome.storage.local.get({ key: "", url: DEFAULT_URL, paused: false, status: null, lastUploadAt: 0, lastBatchAt: 0 });
  const status = data.status;
  const box = $("state");
  let text = "";
  let tone = "";
  if (data.paused) {
    text = "Paused. ShiftDeck uses the public networks and the ABE board.";
  } else if (!data.key) {
    text = "Add the feed key under Setup.";
    tone = "warn";
  } else if (!data.lastBatchAt || Date.now() - data.lastBatchAt > 40_000) {
    text = "No adsb.lol tab is sending. Open it with the button below and leave it open.";
    tone = "bad";
  } else if (status?.state === "badkey") {
    text = "ShiftDeck didn't accept the feed key.";
    tone = "bad";
  } else if (status?.state === "error") {
    text = `Can't reach ShiftDeck (${status.error}). It keeps trying every 15 seconds.`;
    tone = "bad";
  } else if (status?.state === "waiting") {
    text = "Waiting for the map to load…";
  } else if (status?.frozenSeconds > 60) {
    text = "The map stopped updating. Keep the adsb.lol window on screen (not minimized).";
    tone = "warn";
  } else if (status?.state === "ok") {
    text = "Sending live planes to ShiftDeck.";
    tone = "ok";
  }
  box.textContent = text;
  box.className = tone;
  $("last").textContent = ago(data.lastUploadAt);
  $("planes").textContent = status ? String(status.loaded) : "—";
  $("allegiant").textContent = status ? String(status.allegiant) : "—";
  $("pause").textContent = data.paused ? "Resume" : "Pause";
  if (document.activeElement !== $("key")) $("key").value = data.key;
  if (document.activeElement !== $("url")) $("url").value = data.url;
  if (!data.key) $("setup").open = true;
}

// Its own window, so it can stay on screen while you use the rest of the browser.
// If one is already open, that window comes to the front instead.
$("open").addEventListener("click", async () => {
  const [open] = await chrome.tabs.query({ url: "https://adsb.lol/*" });
  if (open) {
    await chrome.windows.update(open.windowId, { focused: true, state: "normal" });
    await chrome.tabs.update(open.id, { active: true });
  } else {
    await chrome.windows.create({ url: MAP_URL, type: "normal", width: 1100, height: 750, focused: true });
  }
  window.close();
});
$("pause").addEventListener("click", async () => {
  const { paused } = await chrome.storage.local.get({ paused: false });
  await chrome.storage.local.set({ paused: !paused });
  void render();
});
$("save").addEventListener("click", async () => {
  await chrome.storage.local.set({ key: $("key").value.trim(), url: $("url").value.trim() || DEFAULT_URL });
  void render();
});

void render();
setInterval(render, 1_000);
