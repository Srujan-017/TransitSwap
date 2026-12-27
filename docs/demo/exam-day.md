# Exam day: three ways to show TransitSwap

If one fails, move to the next. Nothing in the demonstration needs a sign-in.

| | Use it when | Needs |
|---|---|---|
| 1. The live site | everything works | internet |
| 2. The laptop copy | the internet or the free server is slow or down | this project folder |
| 3. The video | the laptop copy will not start, or you want to open with it | a video player and a speaker |

## The day before

- [ ] On the laptop you will take, run `npm run demo:local -- --check`. It must end with **"5 of 5 demo trips are ready."**
      (The first run on a new laptop needs internet once: `npm install` here and in `backend`, and the temporary database's program.)
- [ ] Turn the Wi-Fi off, run `npm run demo:local`, open <http://localhost:5173> and plan the demo trips once. The map background is grey without internet; the route lines, times and fares are all there.
- [ ] Copy the narrated video, `docs/demo/video/TransitSwap_Demo_Video.mp4`, to the desktop and to a USB drive, and play it once with the sound on. [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md) has every word with its time, and answers to the questions it may bring up.
- [ ] If a screen has changed since, record a fresh silent run of the app too: `npm run demo:record`. It is saved as `docs/demo/video/TransitSwap_Demo.webm` (it opens in Chrome or Edge).
- [ ] Charge the laptop and pack the charger. Test your phone's hotspot.

## 30 minutes before

- [ ] Start the laptop copy with `npm run demo:local`, wait for **"Ready"**, and leave its window open. It uses its own temporary database, so nothing you do there reaches the live site.
- [ ] Open two browser tabs: the live site, and <http://localhost:5173>.

## 5 minutes before

- [ ] Open <https://transitswap-backend.onrender.com/api/health> and wait for `"database":"connected"`. The free server sleeps, and waking takes about half a minute.
- [ ] On the live site, plan **Silk Board → Majestic** once.
- [ ] Set the zoom to 100% and close other tabs.

## If something fails in front of the examiner

| What you see | Do this |
|---|---|
| The live site is still loading after 15 seconds | Say "the free server is waking up, here is the same app on my laptop", and change tab. |
| The map background is grey | Say "the background map comes from the internet; the route itself is ours", and carry on. |
| A port is already in use | An earlier copy is still open. Close its window and start again. |
| Place search finds nothing without internet | Use a demo trip, or type a metro station, bus stop or area: those are in the app. |
| The laptop copy will not start | Play the video. |
