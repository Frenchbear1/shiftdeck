// Passes the planes from the page (page.js) to the extension (background.js).
window.addEventListener("message", (event) => {
  if (event.source !== window || event.data?.source !== "shiftdeck-feeder") return;
  const batch = { ...event.data };
  delete batch.source;
  try {
    chrome.runtime.sendMessage({ type: "planes", batch });
  } catch {
    // The extension was reloaded; this tab needs a refresh.
  }
});
