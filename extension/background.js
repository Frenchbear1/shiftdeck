// Uploads each batch of planes to ShiftDeck. Every batch is a fresh, complete
// snapshot, so a failed upload isn't retried: the next one, 15 seconds later,
// replaces it. That also means it picks back up on its own after the
// computer loses signal.
const DEFAULT_URL = "https://shiftdeck-calendar.frenchbear1.workers.dev/api/planes/feed";
const UPLOAD_TIMEOUT_MS = 10_000;

const settings = () => chrome.storage.local.get({ key: "", url: DEFAULT_URL, paused: false });
const saveStatus = (status) => chrome.storage.local.set({ status: { ...status, at: Date.now() } });

const badge = (text, color) => {
  chrome.action.setBadgeText({ text });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
};

async function gzip(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

let uploading = false;

async function upload(batch) {
  const { key, url, paused } = await settings();
  const counts = { planes: batch.aircraft?.length ?? 0, allegiant: batch.allegiant ?? 0, loaded: batch.loaded ?? 0, frozenSeconds: batch.frozenSeconds ?? 0 };
  await chrome.storage.local.set({ lastBatchAt: Date.now() });
  if (paused) {
    badge("", null);
    return saveStatus({ state: "paused", ...counts });
  }
  if (!key) {
    badge("KEY", "#b45309");
    return saveStatus({ state: "nokey", ...counts });
  }
  if (!batch.ready) {
    badge("…", "#6b7280");
    return saveStatus({ state: "waiting", ...counts });
  }
  if (uploading) return;
  uploading = true;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "X-Feed-Key": key, "Content-Type": "application/octet-stream" },
      body: await gzip(JSON.stringify({ aircraft: batch.aircraft })),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
    if (response.status === 401) {
      badge("KEY", "#b91c1c");
      return saveStatus({ state: "badkey", ...counts });
    }
    if (!response.ok) throw new Error(`ShiftDeck answered ${response.status}`);
    badge(counts.frozenSeconds > 60 ? "!" : "ON", counts.frozenSeconds > 60 ? "#b45309" : "#15803d");
    await chrome.storage.local.set({ lastUploadAt: Date.now() });
    return saveStatus({ state: "ok", ...counts });
  } catch (error) {
    badge("OFF", "#b91c1c");
    return saveStatus({ state: "error", error: navigator.onLine ? String(error.message || error) : "No internet", ...counts });
  } finally {
    uploading = false;
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "planes") void upload(message.batch);
});
