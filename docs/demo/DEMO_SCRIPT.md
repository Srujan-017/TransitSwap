# TransitSwap: Demo Script (about 10 minutes)

Live site: <https://transit-swap.vercel.app>. Planning needs no sign-in. For step 9, press **Fill in the demo account** on the sign-in page (`demo@transitswap.app` / `Demo@1234`).

If the internet or the server fails, change to the laptop copy or the video: see [exam-day.md](exam-day.md).

There is also a narrated video of the whole project, about 7 and a half minutes. Play it first and then answer questions on the live site, or keep it as the backup: see [VIDEO_SCRIPT.md](VIDEO_SCRIPT.md).

## Before you start (5 minutes earlier)

1. **Wake the backend.** The free host sleeps when idle, and the first request can take about 30 s. Open <https://transitswap-backend.onrender.com/api/health> and wait for `"database":"connected"`.
2. Open the site signed out, at 100% zoom. A laptop in full screen is ideal.
3. Plan **Silk Board → Majestic** once, so everything after it is quick.

## Say this first (30 seconds)

> "Map apps find the fastest route. For a wheelchair user or a grandmother, that route may have no lift, and nobody tells you what to do when the bus doesn't come. TransitSwap removes the routes you can't use, then works out a Plan B before you leave. Buses, stations, fares, train crowding and flood-prone places are **real public data**. Bus-stop accessibility and bus crowding are **made up until our survey is done**, and the app labels them. The studies are **simulated trips**, not real riders."

## Flow

| # | Do | What to point out |
|---|---|---|
| 1 | Open **Plan Trip**. In **Say or type your trip**, type *Take me to Majestic with my grandmother*. Read "I understood", then press **Fill the form**. | Works in English and Kannada, spoken or typed. Fixed rules in the browser, no outside AI service. Nothing is filled in until you agree. |
| 2 | Press the demo trip **Silk Board → Majestic**, then **Find Routes**. | A clear first answer, with the reasons one tap away. Real bus number, timetable, metro fare and train crowding. |
| 3 | On the first card, open the Plan B panel (**If something goes wrong**). Then do the same on the 360-K bus card. | **The main idea.** Each route is tested before you leave: the bus doesn't come, heavy rain starts, a lift you need is broken. Each has a time to act and what to do. |
| 4 | Tap **Swap** on the bus route, then **My bus didn't come**. | It plans again without that bus and says what changed in minutes and rupees. |
| 5 | Open **Demo options → Heavy rain** and search again. | The metro is first. The bus is lower down, with its flood warning and 10 minutes added (our assumption). The flood-prone places are BBMP's own list. |
| 6 | Open **Travelling together**, add **Senior** and **Baby in a stroller**, search again. Open the group's rules. | One route that suits everyone. Each rule says who it is for, and the fare is for the whole group. |
| 7 | Press **Start Journey**, then **Simulate journey** at 10×. Press **Share**. | Step-by-step guidance with voice. The family link needs no account to follow, keeps only the latest position, and ends by itself. |
| 8 | Open the **Accessibility map** (**For judges** menu). Tap an area, then Majestic's lift. | All 221 localities. The middle fare to Majestic is Rs 325 for a wheelchair user and Rs 60 for others (cab fares are estimates). 123 areas need Majestic's lift. |
| 9 | **For judges → Research** (sign in with the demo account). | With Plan B, a wheelchair user on public transport gets through 184 of 202 simulated problems instead of 67. Say the honest parts too: 36.8% of fastest routes are unusable for a wheelchair user, but only 15.9% on real data alone; and the learned model **equals** the rules (91.7%), it does not beat them. |
| 10 | If there is time: **For judges → Demo Lab**. | Ten experiments on the real planner: one trip for ten profiles, a broken lift, TransitDNA learning a simulated rider. |

If a judge asks about the app's own accessibility: press **Tab** once on any page, and the first stop is "Skip to main content". A scan of **123 screens** at phone, tablet and laptop widths found **0 problems**. It has not been tested with a screen reader or on many real phones.

## Close (30 seconds)

> "First remove what the rider can't use, then rank the rest, then prepare for what can go wrong. What is still missing: surveyed bus stops, logged rides and a study with real riders. The forms for all three are already in the app."

## If something goes wrong

| Problem | What to do |
|---|---|
| The first request is slow | The backend was asleep. Wait, or change to the laptop copy. |
| Place search is slow | Metro stations, bus stops and 221 areas are found without internet. Use one of those, or a demo trip. |
| The demo trip buttons are missing | They show only while no start or destination is chosen. Reload Plan Trip. |
| The microphone does nothing | The room is noisy or the browser has no speech recognition. Type the sentence instead. |
| "Weather unavailable" | The weather service did not answer. The app never invents weather; choose a demo condition instead. |
| A line says **estimated** | The free road router did not answer for that leg, so distance and time are worked out from the straight line. Search again after a minute. |
| Plan B "could not be checked" | The route itself is fine. Search again. |
| A place outside Bengaluru | The data covers Bengaluru Urban only. Say so. |
