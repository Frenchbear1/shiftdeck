# ShiftDeck Feeder

A browser extension that sends the planes on your open adsb.lol map to
ShiftDeck every 15 seconds. It reads what the map already loaded, so it
uses none of adsb.lol's API allowance.

- Every plane within 250 nm of ABE is sent (for the Live map), plus every
  Allegiant (AAY) flight anywhere on the map, out to Denver and South Florida.
- ShiftDeck keeps only the newest upload. If uploads stop for 45 seconds it
  falls back to the public networks and the ABE board, and deletes the old
  planes after 2 minutes. When your computer is back online, the next upload
  makes it live again on its own.

## Install (Vivaldi or Chrome)

1. Open `vivaldi://extensions` (or `chrome://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose this `extension` folder.
4. Click the extension's icon, open **Setup**, paste the feed key, click **Save**.
5. Click **Open adsb.lol (all ABE routes)** and leave that window open and on
   screen (it can be small or behind nothing important, but not minimized).
