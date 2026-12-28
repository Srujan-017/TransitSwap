# TransitSwap — Viva Questions and Truthful Answers

Every answer below matches the code and the measured results in this repository. If you are unsure, say what is measured and what is not.

## The five hard questions

**1. "Is this machine learning?"**
Partly, and I can say exactly which part. The per-user ranker is a **pairwise logistic regression** (Bradley–Terry style) trained on the rider's own route choices, over 9 normalised features. It starts from the rules' weights, and what it learns is used only when it predicts that rider's own choices better than the rules do. Everything else (accessibility rules, crowd estimate, reliability score, arrival range, Monte Carlo, Plan B) is rule-based or statistical and labelled that way. There is no deep learning, and I do not claim any.

**2. "Why did your ranker ignore the Monte Carlo risk?"**
It used to (a fault the audit found in Phase 7). It no longer does: missed-connection risk and transfer count are now two of the 9 ranking features (`connectionRisk = 1 − risk/100`), and a regression test checks that a high-risk route is ranked lower, all else equal.

**3. "What does 'agreement with a baseline' mean?"**
The share of the 22 benchmark scenarios where TransitSwap's top route is the *same* route a simpler planner (fastest, cheapest, least walking, fewest transfers, random) would pick. For a standard rider in clear weather, on a Monday at 08:45, it is the fastest route in **82 %** of them (18 of 22). In the other four it takes 1 to 6 minutes longer and is more reliable. So for a rider without special needs TransitSwap behaves much like a fastest-route planner, which is expected. The big differences come from the accessibility rules, which is what the 522-trip study measures. The **ablation study** removes one of the nine ranking features at a time: travel time changes the first route most often (18 %), then fare and walking (14 % each), then reliability and accessibility (5 % each); the rest change none. The Research page shows the same saved run. If somebody holds an older copy with other numbers: that version compared routes by a score cut off at 100 and used the time of day it was run at. We found both faults and fixed them on 28 December.

**4. "Is the data real?"**
Most of it now. **Real:** 88 metro stations and their mapped lifts (OpenStreetMap), 250 BMTC routes and 217 stops with timetables and fares (a community copy of BMTC's own app data), metro fares, hourly metro ridership (BMRCL, released under RTI), the official auto meter fare, BBMP's list of 191 flood-prone places, and live weather. **Made up:** the accessibility of every bus stop, bus crowding, a few unmapped station details and the delay history. **Assumed:** walking paces, change buffers, cab fares, the 10-minute flood delay. The app labels each one, and the Credits page lists the sources. The paper used an earlier network with synthetic attributes and says so.

**5. "Where do the numbers in the README and paper come from?"**
From commands in this repository. The paper's results: in a copy of commit 3b3f971 (the earlier network, 41 stations), `cd backend && npx ts-node --transpile-only scripts/generate-accessibility-paper-data.ts` writes `docs/paper/ieee/data/accessibility-paper-data.json`. Today's figures come from `measure-current-planner.ts` (wheelchair study), `measure-fail-safe.ts` (Plan B), `build-access-map.ts` (the map), `measure-learning.ts` (TransitDNA), `measure-full-network.ts` (all BMTC routes) and `time-plans.ts` (speed), all in `backend/scripts`.

## Today's results (88 stations; simulated trips unless it says otherwise)

- On **36.8 %** of 522 trips the fastest bus or metro route is unusable for a wheelchair user (95 % CI 32.8–41 %). Counting **real data only it is 15.9 %**; the rest rests on station and stop details we made up. Say both numbers.
- TransitSwap found a usable route for **522 of 522**. On 270 of them it is a cab all the way, and in the middle case the trip takes 26.5 minutes longer.
- **Plan B**, on 200 sampled trips. Problems after which the rider still arrives within 15 minutes, on the fastest bus or metro route, without and with a Plan B: wheelchair user **67 → 184 of 202**, senior **145 → 175 of 175**, standard rider **268 → 282 of 283**. When autos and cabs are allowed it adds less: 200 → 224 of 241 for a wheelchair user.
- **Access map**, 221 areas to Majestic, middle values: wheelchair user 79 min and Rs 325, standard rider 58 min and Rs 60.
- **Learning:** 91.7 %, the same as the rules. The earlier model, which started from nothing, had 87.5 %.
- **Speed**, measured on the live site: the middle new plan took 1.9 s, down from 7.1 s.

## The paper's results (earlier network of 41 stations, 520 trips)

- A fastest-route planner gives a wheelchair user a route they cannot complete on **35.6 %** of trips (95 % CI 31.6–39.8 %); **19.2 %** of trips have no step-free route at all.
- Hard constraints remove both failures at a median detour of **5.7 min** for the **17.4 %** of feasible trips that need one.
- One lift outage at Majestic disconnects **66 of 420** wheelchair-feasible trips (15.7 %) and reroutes 56 more.
- The crowd rule matters only near the hours that have data: at 08:30 wheelchair "no feasible route" rises from 19.2 % to 41.5 %; at 14:30 it changes nothing.
- The learned model at that time: **87.5 %** vs **91.7 %** for the rule baseline (synthetic benchmark).

## Likely follow-up questions

**What can this do that Google Maps cannot?** Three things. It removes a route when it breaks *this* rider's rules, and says why. It plans for a whole group at once. And it tests the route before you leave and keeps a Plan B with a time to act. I have not measured Google Maps itself, only a planner that picks the fastest route.

**How does Fail-Safe Routes work?** For each route the server plays out up to six problems: the bus does not come, a lift this rider needs is out, heavy rain starts. It plans again from the place where the rider would find out, without the failed bus or station, and compares that with simply waiting. The route "holds up" if the rider still arrives within 15 minutes of the original time.

**How likely are those problems?** We do not know, and we do not claim to. Each one is counted equally. Real frequencies need BMTC and BMRCL records.

**Why is the wheelchair figure 36.8 % and also 15.9 %?** The first includes bus-stop and station details we made up. The second counts only trips blocked by real data, which here means walks that are too long. We publish both so nobody is misled, and the bus-stop survey will replace the made-up part.

**How accurate are your times?** Not yet known on real rides, and that is the honest answer until the ride log has data. The log compares planned and actual minutes and fares, and the Research page shows the average error from five rides.

**Is the family link safe?** The link holds a random 32-byte key, and only its hash is stored. Only the latest position is kept, the rider can stop it at any time, and it ends an hour after the expected arrival. Anyone who has the link can follow until then, so it should go only to family.

**What do you do with a spoken sentence?** The browser's own speech recognition turns it into text (some browsers use their maker's online service for that). Our fixed rules then read the text on the phone. The rider sees what was understood before anything is filled in.

**Why hard constraints rather than a heavily weighted score?** A weight is a preference: a faster route can outscore an accessible one, and when no accessible route exists a ranker still returns its best — unusable — route. The experiment shows both failures (soft scoring still fails silently on 19.2 % of wheelchair trips).

**How did you choose the walking limits and the 15/20/35 stairs?** They are design assumptions, not clinically validated limits, and we say so. For a wheelchair user the app allows 150 m in one stretch and 300 m in all; each profile has its own limits. The paper used one earlier cap of 1,200 m. They should be set with disability organisations and ideally per rider.

**What happens when data is missing?** Unknown never blocks a route; it produces a warning ("open-world" policy). The cost is that a station with a wrongly missing record can be admitted; the opposite policy would discard most routes on incomplete data.

**What did the crowd-hours bug do, and how was it fixed?** Each station only has one or two readings. The old code reused a station's first reading at every hour, so MG Road looked HIGH at 9:36 pm and blocked wheelchair routes at night. Now a reading is used only within 2 hours of the travel time on the same day type; otherwise the crowd is "unavailable" and never blocks. Regression tests cover this.

**Why not RAPTOR?** The planner that answers today is a bounded multi-criteria graph search (6 legs, 3 transfers, Pareto filter), because it compares time, fare, walking and flooding together. We have since built a RAPTOR search over BMTC's whole timetable (9,936 stops, 69,642 trips, about 20 ms a search) and checked it against trying every option on small made-up networks. It is behind a switch (`BUS_NETWORK=full`) and off by default. On 243 trips across the city it raised those with a route by bus, metro and walking from 64 to 162, but it also dropped a quicker option from the list on 24 of them.

**What is the contribution, honestly?** The constraint-before-ranking design with typed, explainable exclusions; an open-world treatment of missing data; and a reproducible evaluation that measures how often simpler planners recommend infeasible routes. Not a better predictor than the rules, and not validated with real riders.

**What is not done?** No study with real riders and no surveyed bus stops yet (the forms are ready). No live bus or metro positions. The benchmark and the Plan B study are simulated. The accessibility audit is automated (axe-core), not a screen-reader study. A native speaker still has to review the Kannada.

**How is it secured?** JWT authentication (production refuses to start without a strong `JWT_SECRET`), `helmet`, rate limiting, request validation on every write endpoint, ownership checks on user data, admin accounts created only by a server-side script, never via the public API. The token is kept in `localStorage` — a documented trade-off.

**How is it tested?** 70 backend test files (unit tests, and API tests against a temporary MongoDB), **554 frontend tests**, and 12 end-to-end tests that drive the real app on a real backend. A recording of 27 trips for ten profiles, in clear weather and heavy rain, fails the tests if any answer changes by accident. GitHub Actions runs type checks, the build and the tests on every push. The interface was scanned with axe-core on **123 screens** at three widths, with 0 findings.

**Did you redesign the interface properly, or just restyle it?** In eleven planned phases (`UI_REDESIGN_PLAN.md`): a design system with tokens and shared components, then each screen in turn, with a rule that no feature or tested text could be lost (a contract file lists them) and an audit after every phase. It found real problems along the way, which are recorded: a dashboard that counted unrated journeys as rated, a place search with no keyboard support, missing skip links, an admin page that scrolled sideways because the top bar wrapped, and photographs that deployed as broken files (Git LFS pointers) until a test and a rule were added to prevent it.

**What did the redesign not check?** Real phones, Firefox and Safari, and screen readers (all listed in `docs/ui-redesign/UI_REDESIGN_VERIFICATION.md`). Dark mode was deliberately dropped.

**Why is the backend slow at first?** The free hosting tier sleeps when idle; the first request wakes it (about 30 s).

**What would you do next?** Finish the fieldwork: logged rides, 30 surveyed bus stops and a small user study. Then set the thresholds with disability organisations, ask BMRCL for live lift status, and turn on the full bus network once no quicker option is lost.