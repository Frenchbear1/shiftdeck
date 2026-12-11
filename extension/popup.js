const DEFAULT_URL = "https://shiftdeck-calendar.frenchbear1.workers.dev/api/planes/feed";
// Centered so the map shows ABE, Denver and South Florida together.
const MAP_URL = "https://adsb.lol/?lat=35.5&lon=-89&zoom=5&hideSidebar";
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
  $("planes").textContent = status ? `${status.planes} of ${status.loaded} loaded` : "—";
  $("allegiant").textContent = status ? String(status.allegiant) : "—";
  $("pause").textContent = data.paused ? "Resume" : "Pause";
  if (document.activeElement !== $("key")) $("key").value = data.key;
  if (document.activeElement !== $("url")) $("url").value = data.url;
  if (!data.key) $("setup").open = true;
}

$("open").addEventListener("click", () => chrome.tabs.create({ url: MAP_URL }));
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
