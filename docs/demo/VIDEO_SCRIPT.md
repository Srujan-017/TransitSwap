# TransitSwap demo video: what it says, with times

**The video:** `docs/demo/video/TransitSwap_Demo_Video.mp4`, 7:37 minutes, full HD, with a voice-over and captions. It is not in Git because of its size, so copy it to a USB drive.

Everything inside the app window is the real app, recorded on a laptop. The moving cards between those parts are drawn.

## How to use it

- **As the demonstration:** play it full screen, then answer questions on the live site. It has a chapter list (in VLC: *Playback → Chapter*), so you can jump to a part.
- **As a backup:** if the internet and the laptop copy both fail, see [exam-day.md](exam-day.md).
- **Listen to it once in the exam room** and set the volume before the judges arrive. The captions carry it if the sound fails.
- **The voice is computer-generated.** It was made on the laptop with Kokoro, a free, openly licensed voice (Apache 2.0). If anyone asks, say so. If your department wants a student's voice, mute the video and read the script below: each line starts at the time shown.

## The 13 parts

| # | Starts | Part | On the screen | What it shows the judges |
|---|---|---|---|---|
| 1 | 0:00 | Welcome | Title, the four ways to travel, college, team and guide. | Who made it and what it is. |
| 2 | 0:29 | The problem | One fastest route tried by four travellers, then 100 dots for 522 simulated trips. | The problem is real, and it was measured. |
| 3 | 1:03 | Our idea | Five routes: two are removed, three are ranked, and one gets a Plan B. | The whole idea in one picture: remove, rank, prepare. |
| 4 | 1:25 | Ask for a trip in one sentence | The real app: a sentence is typed, the app shows what it understood, and the form fills. | Works without an account. Nothing is filled in until the rider agrees. |
| 5 | 1:48 | The best route, and why | The answer for Silk Board to Majestic with a senior: time, fare, steps and reasons. | A clear answer, with a reason for every choice. |
| 6 | 2:20 | Rules for each traveller | Hoodi to MG Road for a standard rider, then for a wheelchair user. The removed routes, and all ten profiles. | The rules change the route, and the app says why. |
| 7 | 2:55 | A Plan B before you leave | Bus 360-K: what to do if it does not come, and if heavy rain starts. Then the study of 202 failures. | The strongest feature, with evidence. |
| 8 | 3:38 | Heavy rain | Heavy rain is chosen: walks become autos, and the metro moves above the bus. | The city's own flood list changes the order. |
| 9 | 3:59 | Live navigation | A trip from the college: turn-by-turn steps, a late bus, a one-tap switch, and the family link on a phone. | The help continues during the journey. |
| 10 | 4:38 | Accessibility map | The accessibility map of 221 areas, the fares, and the lifts that matter most. | The city can use it too. |
| 11 | 5:15 | More features | Kannada, group travel, crowding, rider reports, saved trips, TransitDNA and the phone layout. | How much more the app does. |
| 12 | 6:00 | How it is built and tested | Data sources, the six planning steps, the technology and the test results. | It is properly engineered and tested. |
| 13 | 6:55 | What we found | The results, the limits, what comes next, and thank you. | Honest results, and a plan. |

## The full script

### 1. Welcome (0:00)

| Time | Words |
|---|---|
| 0:00 | Hello, and welcome to TransitSwap: inclusive multimodal journey planning. |
| 0:06 | It plans one trip across metro, bus, auto and walking, for every kind of traveller. |
| 0:12 | This is our final-year project, from the Department of Information Science and Engineering at Don Bosco Institute of Technology. |
| 0:21 | The team is Srujan V, Shreyas M, B Anand and A L Abhishek, guided by Professor Swati B Patil. |

### 2. The problem (0:29)

| Time | Words |
|---|---|
| 0:30 | Let us start with the problem. |
| 0:32 | We usually take the fastest route. But the fastest route does not work for everyone. |
| 0:38 | A wheelchair user may meet stairs. A grandmother may face a long walk. And a parent with a stroller may face a packed bus. |
| 0:46 | We tested 522 simulated trips. For a wheelchair user, the fastest route could not be used in 37 percent of them. |
| 0:57 | And if a bus does not come, or a lift stops working, people often find out too late. |

### 3. Our idea (1:03)

| Time | Words |
|---|---|
| 1:04 | Our idea has three simple steps. |
| 1:06 | First, remove. Any route that breaks this traveller's rules is taken out. |
| 1:11 | Second, rank. The routes that are left get a score, for time, fare, walking, crowding and more. |
| 1:17 | Third, prepare. Before you leave, a Plan B is ready, in case something goes wrong. |
| 1:23 | Now, let us see the real app. |

### 4. Ask for a trip in one sentence (1:25)

| Time | Words |
|---|---|
| 1:26 | You can ask for a trip in one normal sentence. |
| 1:29 | Type it, or say it aloud. No account is needed. |
| 1:33 | From Silk Board to Majestic at 9 am tomorrow, with my grandmother. |
| 1:38 | The app shows what it understood: the two places, the time, and one senior traveller. |
| 1:44 | One tap fills the form, and one more finds the routes. |

### 5. The best route, and why (1:48)

| Time | Words |
|---|---|
| 1:49 | And here is the best route for both of them. |
| 1:52 | An auto to the station, the Yellow and Green metro lines, and an auto at the end. |
| 1:58 | It takes one hour and two minutes, and costs ₹209 for two people. |
| 2:03 | There is no long walk, because the app knows she is a senior. |
| 2:07 | The steps show where to board, where to change, and when the next train comes. |
| 2:12 | And every choice comes with a reason. The stations have lifts, the crowd is medium at worst, and a seat is likely. |

### 6. Rules for each traveller (2:20)

| Time | Words |
|---|---|
| 2:21 | Every traveller has different rules. |
| 2:23 | From Hoodi to MG Road, a standard rider walks about 500 metres, and takes the Purple Line. |
| 2:30 | Now we choose Wheelchair, and search again. |
| 2:33 | The walks become rides in a wheelchair-accessible cab, and both metro stations have lifts. |
| 2:39 | Eleven other routes were removed, and each one says why. This one has a walk of 361 metres. The limit here is 150. |
| 2:50 | There are ten travel profiles, and one button compares them all on the same trip. |

### 7. A Plan B before you leave (2:55)

| Time | Words |
|---|---|
| 2:56 | This is our strongest feature: Fail-Safe Routes. |
| 3:00 | Before you leave, the app tests your route against real problems. |
| 3:04 | Here is bus 360-K to Majestic. If it has not come by 9:04, wait for the next one at 9:09, and arrive 7 minutes later. |
| 3:14 | If heavy rain starts, switch to the metro, and still arrive on time. |
| 3:19 | So this route holds up in two out of two problems. |
| 3:23 | Does a Plan B really help? We simulated 202 failures for wheelchair users. |
| 3:28 | Without a Plan B, only 67 still arrived within 15 minutes of the planned time. With it, 184 did. |

### 8. Heavy rain (3:38)

| Time | Words |
|---|---|
| 3:39 | Next, the Bengaluru monsoon. |
| 3:41 | We set the weather to heavy rain, and plan the same trip again. |
| 3:45 | Long walks become auto rides, and the app checks the city's own list of flooding places. |
| 3:51 | The bus goes through flooding spots, so it moves down the list. The metro route avoids two of them, and stays on top. |

### 9. Live navigation (3:59)

| Time | Words |
|---|---|
| 4:00 | Now, the journey itself. |
| 4:02 | This trip starts at our own college. Tap Start Journey, and you get directions at every turn, on screen and by voice. |
| 4:10 | This is a simulated ride, so you can watch it move. |
| 4:14 | Now suppose the bus is late. The app notices, and offers the Plan B it prepared before we left. |
| 4:20 | One tap, and we are on a new route: an auto, and then the Purple Line. |
| 4:25 | Family can follow along, too. We make a private link, and they open it on any phone. |
| 4:31 | They see where we are, and when we will arrive, but never our name. And the link ends by itself. |

### 10. Accessibility map (4:38)

| Time | Words |
|---|---|
| 4:39 | TransitSwap can also help the city. This is our accessibility map. |
| 4:44 | We planned a wheelchair trip to Majestic from 221 areas of Bengaluru. |
| 4:50 | A typical trip costs ₹325, against ₹60 for a rider who can use stairs. |
| 4:58 | From the blue areas, the metro works, with a cab or auto at the ends. From the orange areas, only a cab works, all the way. |
| 5:06 | It also shows which lifts matter most. If the lift at Majestic fails, 123 areas are affected. |

### 11. More features (5:15)

| Time | Words |
|---|---|
| 5:16 | There is more. Here is a quick look. |
| 5:18 | The app works in Kannada, and understands a trip written in Kannada too. |
| 5:23 | Groups can plan together. You, a grandparent and a baby in a stroller get one route that suits everyone. |
| 5:30 | It shows how crowded the metro is at each hour, using real ridership data. |
| 5:35 | Riders can report a packed bus or a broken lift, and new searches take that into account. |
| 5:41 | Signed-in riders can save routes, and look back at every journey. |
| 5:46 | TransitDNA, our machine learning model, learns what a rider prefers. This simulated rider always picks the cheapest, so cost now counts the most. |
| 5:57 | And all of this works on a phone, too. |

### 12. How it is built and tested (6:00)

| Time | Words |
|---|---|
| 6:01 | So, how does it work inside? |
| 6:03 | It uses real data: BMTC's bus timetable, 88 Namma Metro stations, roads from OpenStreetMap, live weather, and the city's list of flooding places. |
| 6:15 | A graph search builds the possible routes, and only the best trade-offs are kept. |
| 6:20 | Then the server checks the rules, adds weather and crowding, scores each route on nine factors, and prepares the Plan B. |
| 6:28 | The website is built with React, the server with Node.js, and the database is MongoDB. |
| 6:34 | Every change is tested: 554 screen tests, 70 server test files, and 12 full journeys in a real browser. |
| 6:44 | We also ran 1,680 searches, for seven kinds of traveller, in four kinds of weather. Not one broke a safety rule. |

### 13. What we found (6:55)

| Time | Words |
|---|---|
| 6:56 | So, what did we find? |
| 6:57 | For a wheelchair user, TransitSwap found a usable route for all 522 trips. About half needed a cab all the way. |
| 7:07 | And with a Plan B, nine out of ten failures still ended within 15 minutes of the planned time. |
| 7:13 | We are honest about the limits. Bus-stop accessibility and bus crowding are still simulated, and there is no live bus tracking yet. |
| 7:22 | Next, we want to survey real bus stops, and test the app with real riders. |
| 7:27 | TransitSwap. Not just the fastest route, but a route you can really use. |
| 7:32 | Thank you for watching. |

## Where every number comes from

| In the video | Exact figure | Source |
|---|---|---|
| 37 percent of fastest routes could not be used | 192 of 522 simulated trips, 36.8%. On real data alone it is 15.9%; the rest comes from accessibility details that are still made up. The screen says so. | `src/data/accessibilityStudy.json` |
| A usable route for all 522 trips, about half by cab | 522 answered, 270 of them by cab all the way | `src/data/accessibilityStudy.json` |
| 202 failures: 67 without a Plan B, 184 with it | Wheelchair trips by public transport: 67 heavy rain and 135 broken lifts, each counted equally. It is not how often they happen. | `src/data/failSafeStudy.json` |
| 221 areas, ₹325 against ₹60, 123 areas need Majestic's lift | Monday, 11 AM, to Majestic. Cab fares are estimates. | `src/data/accessMap.json` |
| 1,680 searches, no safety rule broken | 7 kinds of traveller × 12 trips × 5 times × 4 kinds of weather (clear, rain, heavy rain, heat). Checked again on 27 December 2026: 0 problems. | `backend/scripts/profile-matrix.ts`, run once for each weather |
| 554 screen tests, 70 server test files, 12 full journeys | Counted on 27 December 2026. The number grows when tests are added. | `npx vitest run`, `backend/src/__tests__`, `npm run test:e2e` |
| 88 metro stations, 250 bus routes | Namma Metro on four lines, and the BMTC routes the planner uses | `backend/src/data` |

## Questions the video may bring up

- **Is the ride in the video real?** No. It is the app's own simulated journey, and the screen and the voice both say so. Live navigation uses the phone's GPS on a real trip.
- **Is the voice one of you?** No, it is a computer-generated voice.
- **How was the video made?** Say it plainly: with the help of an AI assistant, which prepared the script, the drawings and the voice. The app in it is this project, running for real.
- **Is the bus tracked live?** No. Bus times come from the BMTC timetable data in the app. The limits part of the video says this.
- **Why do so many wheelchair trips need a cab all the way?** The wheelchair rules allow no buses, because bus stops are not surveyed yet, and only short walks. Where the metro does not help, the app offers an accessible cab from door to door instead of a route the rider cannot use.

More answers are in [VIVA_QA.md](VIVA_QA.md).
