# TransitSwap — AI-Powered Urban Mobility Intelligence Platform

> **"Travel Smarter, Safer, and More Reliably."**

TransitSwap is a full-stack, AI-assisted urban mobility web application built as a final-year engineering project. It helps commuters choose the **smartest, safest, most reliable, and most accessible** journey — not simply the shortest route — by evaluating multiple real-world factors simultaneously.

**Live demo:** frontend <https://transit-swap.vercel.app> · backend health <https://transitswap-backend.onrender.com/api/health> (the free backend host sleeps when idle; the first request can take ~30 s).
**Demo material:** step-by-step demo script, presentation slides and viva answers are in [`docs/demo/`](docs/demo/).
**Status:** CI (GitHub Actions) runs type-checking, the production build, 70 backend test files and 554 frontend tests on every push; 12 end-to-end tests (real backend, in-memory database) cover sign-up, planning, saving, feedback, a keyboard-only run, the one-tap demo trips and the newest features. 27 trips are recorded for ten profiles in clear weather and heavy rain, and a test fails if any of those answers changes by accident. The redesigned interface (see §21 and [`docs/ui-redesign/`](docs/ui-redesign/)) was scanned with axe-core against WCAG 2.1 A/AA on **123 screens** at phone, tablet and laptop widths with **0 findings**; Lighthouse on the live site gives accessibility 100 and SEO 100, and performance 96–99 on a phone. Metro, bus, fare and train-crowding data are **real public data**; bus-stop accessibility and bus crowding are **synthetic** (see §16 and §19).

---

## Table of Contents

1. [Project Vision](#1-project-vision)
2. [Architecture Overview](#2-architecture-overview)
3. [Intelligence Engine](#3-intelligence-engine)
4. [Feature List (Phases 1–20)](#4-feature-list-phases-1-20)
5. [Tech Stack](#5-tech-stack)
6. [Project Structure](#6-project-structure)
7. [Quick Start — Local Setup](#7-quick-start--local-setup)
8. [Environment Variables](#8-environment-variables)
9. [API Reference](#9-api-reference)
10. [Demo Mode](#10-demo-mode)
11. [TransitDNA — Preference Learning](#11-transitdna--preference-learning)
12. [Accessibility Engine](#12-accessibility-engine)
13. [Reliability & Monte Carlo Simulation](#13-reliability--monte-carlo-simulation)
14. [Explainable AI (XAI)](#14-explainable-ai-xai)
15. [Research Evaluation Benchmark](#15-research-evaluation-benchmark)
16. [Data Sources & Transparency](#16-data-sources--transparency)
17. [Security](#17-security)
18. [Baseline Evaluation Results](#18-baseline-evaluation-results)
19. [Limitations & Future Work](#19-limitations--future-work)
20. [Viva Defence Guide](#20-viva-defence-guide)
21. [Screenshots & Demo](#21-screenshots--demo)
22. [Contributing](#22-contributing)
23. [License](#23-license)
24. [Acknowledgements](#24-acknowledgements)
25. [Deployment](#25-deployment)
26. [Paper, Architecture Decisions & License](#26-paper-architecture-decisions--license)

---

## 1. Project Vision

Traditional navigation apps (Google Maps, Apple Maps) optimize for a **single dimension** — usually travel time. Real-world commuters, however, must balance:

- ⏱️ Travel time
- 💰 Cost
- 🚶 Walking distance
- ♿ Accessibility needs
- ☁️ Weather impact
- 👥 Crowd levels
- 🔄 Transfer risk

**TransitSwap** is an intelligent platform that evaluates **all of these factors simultaneously** and explains its recommendations in plain language. It is designed to be understandable, justifiable, and technically impressive for a final-year engineering viva.

---

## 2. Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                    React 19 Frontend                     │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌───────────┐  │
│  │ PlanTrip │ │Dashboard │ │ History  │ │  Profile  │  │
│  └────┬─────┘ └──────────┘ └──────────┘ └───────────┘  │
│       │  Axios REST calls                                │
└───────┼─────────────────────────────────────────────────┘
        │ HTTP / JSON
┌───────▼─────────────────────────────────────────────────┐
│              Express.js REST API  (Node.js)              │
│  ┌──────────────────────────────────────────────────┐   │
│  │          Transit Intelligence Engine             │   │
│  │  multimodalService → accessibilityService        │   │
│  │  → weatherService → crowdService                 │   │
│  │  → reliabilityService (Monte Carlo)              │   │
│  │  → transitDnaService (scoring + XAI)             │   │
│  └──────────────────────────────────────────────────┘   │
│  ┌──────────────────┐  ┌──────────────────────────────┐ │
│  │   Auth / JWT     │  │  Evaluation Service (Phase16) │ │
│  └──────────────────┘  └──────────────────────────────┘ │
└──────────────────────────┬──────────────────────────────┘
                           │ Mongoose
┌──────────────────────────▼──────────────────────────────┐
│                  MongoDB (Atlas or Local)                │
│   users · journeys · savedDestinations                  │
└─────────────────────────────────────────────────────────┘
```

**Key design principle:** If MongoDB or external APIs are unavailable, the platform **automatically degrades gracefully** to deterministic demo datasets. Every demo data source is clearly labelled `isDemoData: true` in API responses.

---

## 3. Intelligence Engine

The Transit Intelligence Engine runs the following pipeline on every route request:

| Step | Service | Output |
|------|---------|--------|
| 1. Candidate generation | `multimodalService` | A bounded graph search over metro, bus, auto and walking (6 legs, 3 changes) beside four fixed journey patterns, thinned by a Pareto filter on time, fare, walking, changes and flooding |
| 2. Accessibility filter | `accessibilityService` | Routes blocked if profile incompatible |
| 3. Weather enrichment | `weatherService` | Walking penalty %, rain warnings |
| 4. Crowd enrichment | `crowdService` | Station-level crowd levels (LOW/MED/HIGH) |
| 5. Reliability analysis | `reliabilityService` | Score 0–100, delay variance |
| 6. Confidence interval | `reliabilityService` | 90% CI arrival window (e.g. 8:57–9:03 AM) when enough historical observations exist; an honestly-labelled rule-of-thumb estimate otherwise |
| 7. Monte Carlo risk | `reliabilityService` | 1,000-trial empirical-resampling missed-connection % — also one of the nine ranking features |
| 8. Smart departure | `reliabilityService` | Optimal departure offset suggestion |
| 9. Last-mile options | `reliabilityService` | Walk / Auto / Bike final-leg choices |
| 10. TransitDNA scoring | `transitDnaService` / `mlPreferenceService` | Weighted-linear composite score 0–100 over 9 features; weights are either a profile preset or a per-user trained Pairwise Logistic Regression model |
| 11. Explainability | `transitDnaService` | Human-readable recommendation reasons, each checked against the actual candidate set before being shown |
| 12. Fail-Safe check | `failSafeService` | After the results are shown: each route tested for a missing bus, a broken lift and heavy rain, with a Plan B |

---

## 4. Feature List (Phases 1–20)

| Phase | Feature |
|-------|---------|
| 1 | Project scaffold — React 19 + Vite 8 + Tailwind CSS v4 |
| 2 | Express.js backend with TypeScript and Mongoose |
| 3 | Demo transit dataset (Bengaluru Namma Metro + BMTC bus network) |
| 4 | Geolocation & location search (Nominatim OSM geocoding) |
| 5 | Road routing via OSRM (Walk / Drive / Cycle) |
| 6 | Interactive Leaflet map with route polylines |
| 7 | Multimodal route engine (Metro + Bus + Auto + Walk) |
| 8 | Weather integration (OpenWeatherMap or fallback demo) |
| 9 | Crowd intelligence with station-level estimates |
| 10 | Accessibility engine (Wheelchair / Visual / Hearing profiles) |
| 11 | JWT authentication, user registration & login |
| 12 | Journey history save/delete and saved destinations |
| 13 | Full integration: all services wired end-to-end |
| 14 | Data validation (`express-validator`) + graceful API fallbacks |
| 15 | Arrival confidence intervals, Monte Carlo connection risk, smart departure, last-mile options |
| 16 | Research benchmark evaluation vs shortest-time and lowest-cost baselines |
| 17 | Profile management: mobility profile, preferences, TransitDNA reset |
| 18 | Explainable AI — "Why Recommended?" rationale cards |
| 19 | Journey feedback UI with star ratings + TransitDNA preference learning |
| 20 | Full QA, TypeScript 0-error build, README documentation |
| 21 | Hard accessibility constraints: 1,200 m walking/rolling cap (wheelchair, stroller, reduced mobility) and a HIGH-crowd rule (wheelchair, senior, pregnant, stroller, luggage), with a typed, human-readable reason for every excluded route. Today's walking limits are stricter and set per profile (see §12) |
| 22 | Graph-search candidate generation, 9-feature ranker (adds missed-connection risk and transfers), valid pairwise learning with a held-out evaluation |
| 23 | Voice-guided turn-by-turn navigation for a selected journey (Web Speech API), manual "Next step" always available |
| 24 | Bus route numbers, boarding times and direction; map layers, fullscreen, locate-me and click-for-address |
| 25 | Research page: ML status for the user's profile, route-ranking benchmark vs 5 baselines with ablation and latency, prediction-interval coverage |
| 26 | Admin console: station accessibility and lift status, crowd-report moderation, community accessibility reports |
| 27 | Accessibility audit of the app itself (axe-core, WCAG 2.1 A/AA) and a GitHub Actions CI pipeline |
| 28 | Complete interface redesign (11 phases): a design system (tokens, shared components, self-hosted fonts), 11 real credited photographs, map-first Plan Trip with a phone bottom sheet, Citymapper-style route cards, Google-Maps-style live navigation (side panel on a laptop), redesigned dashboard, history, saved routes, profile, research and admin console, skip links and keyboard-operable place search |
| 29 | Demonstration readiness: one-tap demo trips that need no place search, transit hubs and saved places that open Plan Trip pre-filled, the sleeping backend is woken when the site opens |
| 30 | Bengaluru Urban coverage: 221 real localities (OpenStreetMap) searchable offline, Purple Line to Challaghatta and Green Line to Silk Institute, every locality within 1.2 km of a stop/station (one honest gap) |
| 31 | Real data: BMTC buses from the community GTFS feed (real numbers such as 226-NA, stops, directions, timetables, fares), metro crowding from BMRCL hourly ridership (RTI), BMRCL fares, OpenStreetMap station positions/lifts; accessibility records synced to the live database at startup |
| 32 | Profiles that really differ: own walking pace, change buffers, lift / step-free / no-stairs station needs, seats, interchanges, MEDIUM-crowd rule, accessible cab / app cab; "How this profile was planned"; one trip compared across all ten profiles |
| 33 | Rider accessibility reports change routes (1 report = warning, 2 riders or an admin = avoided, 24 h expiry, "working again" clears); what-if outages for demonstrations |
| 34 | Weather and crowd made visible: "What the weather changed" (vs the same trip in clear weather), a 24-hour train-crowding curve per metro leg, "try another time" |
| 35 | Learning made visible: per-feature score breakdown, "why this route beat the next one", rank without your history, learning-history chart, personalisation inside accessibility profiles' safe set, and an in-memory learning lab with simulated riders |
| 36 | Demo Lab page (coverage, ten profiles side by side, weather and time what-ifs, a lift outage, TransitDNA learning a simulated rider) and "Explain this route" (the source of every fact on a route) |
| 37 | Plan without an account (saving, reports and history still need one; a separate rate limit for guest planning); the complete metro network — 88 stations on four lines, incl. KR Puram, Kundalahalli, BTM Layout and the Pink Line's first section, with Kannada names (OpenStreetMap); the official auto meter fare (Rs 36 for 2 km, Rs 18/km, half again at night); no implausible walking detours (a 4.2 km "walk" to a station 372 m away is replaced by a labelled estimate); demo trips planned at server start; a road router that is down is re-checked in the background, never by a rider's search |
| 38 | **Swap Now** (one-tap Plan B): when the plan breaks — the bus did not come, too crowded to board, rain, a broken lift, a flooded road, running late, a missed stop — TransitSwap plans again from where the rider is (or the trip's start), avoiding exactly that problem, and says what changed ("Planned without bus 360-K... 5 min shorter, Rs 33 more"). Works on the results and during live navigation; nothing is stored (`POST /api/routes/swap`) |
| 39 | **Travel Together**: one route for a whole group (you + a senior + a baby in a stroller, up to 6 people). The group's rules are the strictest of each member's (a lift at every station for the stroller, the senior's walking pace, no buses...), every rule says who it is for, the route must pass every member's own accessibility rules (tested), and fares are for the whole group: tickets each, an auto shared by 3, a cab by 4 (`groupPolicy.ts`) |
| 40 | **Monsoon mode**: BBMP's own list of 191 flood-vulnerable places (Storm Water Drain department, 2020-21, 58 severe) is checked in rain (a walk through a severe spot is dropped when another route avoids it; buses and autos through one lose 10 min, an assumption); riders' live flood reports (one rider = warning, two = avoided, 3 hours, "the water has gone") apply whatever the forecast; spots are drawn on the map (`floodHotspots.json`, `build-flood-hotspots.py`, `/api/flood/*`) |
| 41 | **Kannada + voice search**: an EN / ಕನ್ನಡ switch (remembered, sets `<html lang>`), every rider screen's own words in Kannada from one reviewable file (`src/i18n/kn.ts`, a test fails if a key is missing), Noto Sans Kannada self-hosted, and a microphone beside the place search (the browser's speech recognition, en-IN or kn-IN; hidden where unsupported). Text the server writes (weather line, reasons) stays English; official Kannada names of all 217 BMTC stops and 88 metro stations are in the data |
| 42 | **Fail-Safe Routes**: every route is tested before the rider leaves (the bus does not come, a lift this rider needs is out, heavy rain starts), each with a Plan B: when to act, what to do, how much later. Cards say "Holds up in 2 of 3 problems"; during navigation a banner and the voice offer the Plan B when the bus is five minutes late (`failSafeService.ts`, `POST /api/routes/fail-safe`) |
| 43 | **Accessibility map** (`/access-map`, open to everyone): how a wheelchair user reaches Majestic from each of the 221 localities, with time and fare beside a standard rider's, and which station's lift would hurt the most areas if it failed (`build-access-map.ts`) |
| 44 | **A trip in one sentence**, spoken or typed, in English or Kannada ("Take me to Majestic with my grandmother"): fixed rules in the browser, no AI service. Places are found by their sound, without the internet ("magestic", "kora mangala"); it asks when a name is only close, when two places are named, or for the part that is missing. Needs count too ("my leg is broken", "getting late", "don't want crowd"). Shows what it understood; one tap fills the form or finds the routes (`readTrip.ts`, `placeNames.ts`, `parseTripRequest.ts`) |
| 45 | **Family link**: share a trip while travelling; no account needed to follow it. Random 32-byte key, only its hash stored, only the latest position kept, ends an hour after the expected arrival (`/api/share`) |
| 46 | **Checked against reality**: a ride log (planned against real minutes and fares), a bus-stop survey with photos that an admin approves and routes then use, a user-study kit with a SUS scorer (`docs/user-study/`), and a Kannada review sheet (`docs/kannada-review/`). The Research page shows these results only when they exist |
| 47 | **Accuracy and speed**: bus and metro lines follow their real road and track; the dry route goes first in rain; TransitDNA starts from the rules and is used only when it predicts that rider better; road legs of common trips are saved in the project; the middle live plan took 1.9 s on 27 Dec 2026 (7.1 s before) |
| 48 | **A copy for exam day**: `npm run demo:local` runs everything on a laptop with a temporary database, and the five demo trips plan without internet; `npm run demo:record` records the demo (`docs/demo/exam-day.md`). The narrated video of the whole project has its script and times in `docs/demo/VIDEO_SCRIPT.md` |
| 49 | **All BMTC routes, behind a switch** (`BUS_NETWORK=full`, off by default): BMTC's whole timetable (9,936 stops, 5,063 routes, 69,642 trips) in one 1.8 MB file with a RAPTOR search over it (about 20 ms). On 243 sampled trips across the city, those with a route by bus, metro and walking go from 64 to 162; on 24 of them a quicker option drops off the list, which is why it is off (`build-bmtc-full.py`, `raptor.ts`, `measure-full-network.ts`) |

---

## 5. Tech Stack

### Frontend
| Technology | Version | Purpose |
|-----------|---------|---------|
| React | 19 | UI framework |
| Vite | 8 | Build tool & dev server |
| TypeScript | 5.7 | Type safety |
| Tailwind CSS | v4 | Utility-first styling |
| Leaflet | latest | Interactive maps |
| Lucide React | latest | Icon library |
| Axios | latest | HTTP client |

### Backend
| Technology | Version | Purpose |
|-----------|---------|---------|
| Node.js | 22 | Runtime |
| Express.js | 4 | REST API framework |
| TypeScript | 5 | Type safety |
| MongoDB | 7 | Database |
| Mongoose | 8 | ODM |
| express-validator | 7 | Request validation |
| bcryptjs | 2.4 | Password hashing |
| jsonwebtoken | 9 | Authentication tokens |

### Algorithms (custom implementations)
| Algorithm | Purpose |
|-----------|---------|
| Multi-criteria weighted-linear scoring (9 features) | Route ranking across time, cost, walking, reliability, accessibility, crowd, weather, missed-connection risk, transfers |
| Pairwise Logistic Regression (batch gradient descent) | Learns a per-user weight vector from recorded route choices, feeding the scoring above |
| Empirical-resampling Monte Carlo (1,000 trials) | Transfer connection failure risk estimation — resamples directly from stored historical delay observations, not a parametric distribution |
| Sample mean / standard deviation with hierarchical fallback | Data-driven 90%/95% arrival prediction intervals, refusing to report a confidence level without enough observations |
| Haversine distance | GPS-to-station nearest-match routing |

---

## 6. Project Structure

```
TransitSwap-main/
├── src/                          # React frontend
│   ├── components/
│   │   ├── multimodal/           # MultimodalResults, route cards
│   │   ├── map/                  # MapView, RouteLayer
│   │   └── ui/                   # Card, Badge, Button, Spinner
│   ├── pages/
│   │   ├── DashboardPage.tsx     # Overview + TransitDNA + evaluation metrics
│   │   ├── PlanTripPage.tsx      # Route planner (multimodal + road)
│   │   ├── HistoryPage.tsx       # Journey history + star-rating feedback
│   │   └── ProfilePage.tsx       # Profile + accessibility preferences + DNA reset
│   ├── services/
│   │   ├── multimodalService.ts  # POST /routes/multimodal
│   │   ├── intelligenceService.ts # evaluation, feedback, profile API calls
│   │   └── tripService.ts        # save/delete journeys & destinations
│   └── types/
│       └── multimodal.ts         # Frontend enriched route types
│
├── backend/
│   └── src/
│       ├── controllers/          # Express request handlers
│       ├── services/
│       │   ├── multimodalService.ts   # Candidate route generation
│       │   ├── accessibilityService.ts # Profile-aware filtering
│       │   ├── weatherService.ts      # OpenWeather + demo fallback
│       │   ├── crowdService.ts        # Station crowd estimation
│       │   ├── reliabilityService.ts  # CI + Monte Carlo + last mile
│       │   ├── transitDnaService.ts   # Scoring + explainability + learning
│       │   └── evaluationService.ts   # Research benchmark metrics
│       ├── models/               # Mongoose schemas (User, Journey)
│       ├── routes/               # Express routers
│       ├── data/                 # Demo datasets (transit, accessibility, crowd)
│       └── types/                # Shared backend TypeScript interfaces
│
├── .env.example                  # Frontend env template
├── backend/.env.example          # Backend env template
└── README.md                     # This file
```

---

## 7. Quick Start — Local Setup

### Prerequisites
- **Node.js** ≥ 22
- **MongoDB** running locally, or a free [MongoDB Atlas](https://www.mongodb.com/atlas) cluster
- **pnpm** (or npm) package manager

### Step 1 — Clone & install

```bash
git clone <your-repo-url>
cd TransitSwap-main

# Install frontend dependencies
npm install

# Install backend dependencies
cd backend && npm install && cd ..
```

### Step 2 — Configure environment

```bash
# Frontend
cp .env.example .env.local

# Backend
cp backend/.env.example backend/.env
# Edit backend/.env and fill in MONGODB_URI and JWT_SECRET
```

### Step 3 — Start development servers

**Terminal 1 — Backend:**
```bash
cd backend
npm run dev
# API running at http://localhost:5000
```

**Terminal 2 — Frontend:**
```bash
npm run dev
# UI running at http://localhost:5173
```

### Step 4 — Open in browser

Navigate to **http://localhost:5173** and use demo mode (no API keys required).

---

## 8. Environment Variables

### Frontend (`/.env.local`)

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_URL` | `http://localhost:5000/api` | Backend REST API base URL |

### Backend (`/backend/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `PORT` | No (default: 5000) | Express server port |
| `MONGODB_URI` | Optional for route demos; required for authentication, profiles, saved journeys, saved destinations, saved routes, feedback, and user reports. If absent, database-backed endpoints return clear 503 errors while route intelligence continues on demo/fallback data |
| `JWT_SECRET` | **Yes** | Secret for JWT signing. Change in production |
| `OPENWEATHER_API_KEY` | Optional | Free OpenWeatherMap key, a second source when Open-Meteo does not answer. Without either, the reading from the rider's own browser is used; without that, the app says the weather is unavailable (it never invents any) |
| `BUS_NETWORK` | No (default: `core`) | `full` adds options from BMTC's whole timetable to the ones from the 250 chosen routes (about 50 MB more memory) |
| `OSRM_API_URL` | No (default: the FOSSGIS servers `routing.openstreetmap.de/routed-car`, `/routed-foot`, `/routed-bike`, one per travel mode) | Optional override: your own OSRM server that carries the car, foot and bike networks. The public demo server `router.project-osrm.org` is ignored if set, because it only knows the car network (walking legs would come back at car speed and be drawn as straight lines) |
| `FRONTEND_URL` | No (default: `http://localhost:5173`) | Exact frontend origin trusted by production CORS. In development, any `localhost`/`127.0.0.1` origin is also allowed automatically |
| `NODE_ENV` | No (default: `development`) | Set to `production` on your hosting platform — enforces a real `JWT_SECRET` and strict CORS |

---

## 9. API Reference

> Phase 4 correction — this table previously listed 13 endpoints with several
> wrong paths (e.g. `POST /api/trips` instead of the real `POST /api/trips/save`)
> and an incorrect auth requirement on `/routes/multimodal`. All 50 endpoints
> that actually exist are listed below; this is kept in sync with
> `PHASE_2_API_CONTRACT.md`, which documents the exact frontend-service-to-route
> mapping.

### Health
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/health` | None | Status, timestamp, DB connectivity — no DB queries or computation, used as the deployment health check |

### Authentication
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/auth/register` | None | Create account |
| POST | `/api/auth/login` | None | Login, returns JWT |
| GET | `/api/auth/me` | JWT | Get current user |
| PUT | `/api/auth/profile` | JWT | Update name / accessibility profile |
| PUT | `/api/auth/preferences` | JWT | Update travel preferences (preferred mode, walking tolerance, budget, priority) |
| POST | `/api/auth/transitdna/reset` | JWT | Reset learned TransitDNA weights — clears both the profile baseline on the user document and the trained UserPreferenceModel the ranker actually reads |

### Geocoding
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/geocoding/search` | JWT | Proxies OpenStreetMap Nominatim (`?q=`) |

### Routes
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/routes` | JWT | Road routing via OSRM (driving / walking / cycling) |
| POST | `/api/routes/multimodal` | Optional | Calculate enriched, ranked multimodal routes; also returns `profileRules` ("How this profile was planned") and `weatherEffect`; optional `simulate.outages` applies a what-if station outage to that one search, and optional `weatherSeen` is the weather the rider's browser read, used only when the server cannot get it |
| POST | `/api/routes/multimodal/compare-profiles` | Optional | The same trip planned for all ten profiles, with what each chose and how it differs from Standard |
| GET | `/api/routes/nearby` | Optional | Nearest metro station and bus stop to a coordinate |
| POST | `/api/routes/swap` | None | Swap Now: plans again avoiding exactly what went wrong; stores nothing |
| POST | `/api/routes/fail-safe` | None | Fail-Safe Routes: tests a planned route (`legs`) for a missing bus, a broken lift and heavy rain, with a Plan B for each; stores nothing |

### Family link and fieldwork
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/share` | None | Starts sharing a trip; returns the link's token and the owner's key |
| GET | `/api/share/:token` | None | What a follower sees; 404 once stopped, expired or wrong |
| PUT | `/api/share/:token/position` | Owner key | The latest position (`x-owner-key`) |
| POST | `/api/share/:token/stop` | Owner key | Ends the link at once |
| POST | `/api/field/rides` | JWT | Logs a real ride against its plan |
| GET | `/api/field/rides/summary` | None | Average error of the logged rides |
| GET | `/api/field/rides.csv` | Admin | All logged rides |
| POST | `/api/field/surveys` | JWT | Sends a bus-stop survey with a photo |
| GET | `/api/field/surveys`, `/api/field/surveys/:id` | Admin | Surveys waiting for approval, and one with its photo |
| POST | `/api/field/surveys/:id/decision` | Admin | Approves or rejects a survey; an approved one is used by routes at once |

### Trips
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/trips/save` | JWT | Save a planned journey to history |
| GET | `/api/trips/history` | JWT | Get journey history (up to 100 most recent) |
| GET | `/api/trips/:id` | JWT | Get one journey |
| DELETE | `/api/trips/:id` | JWT | Delete a saved journey |
| POST | `/api/trips/:id/feedback` | JWT | Submit rating, issue tags, and optional actual duration |
| GET | `/api/trips/destinations` | JWT | List saved destinations |
| POST | `/api/trips/destinations` | JWT | Save a destination |
| DELETE | `/api/trips/destinations/:id` | JWT | Delete a saved destination |
| POST | `/api/trips/saved-routes` | JWT | Save a reusable route snapshot (distinct from a completed journey) |
| GET | `/api/trips/saved-routes` | JWT | List saved route snapshots |
| GET | `/api/trips/saved-routes/:id` | JWT | Get one saved route snapshot |
| DELETE | `/api/trips/saved-routes/:id` | JWT | Delete a saved route snapshot |

### Weather
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/weather` | JWT | Current weather + walking-impact rules for a coordinate |
| GET | `/api/weather/current` | JWT | Alias of the above |

### Accessibility
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/accessibility/stations` | JWT | List all accessibility records |
| GET | `/api/accessibility/stations/:stationId` | JWT | Get one station's accessibility record |
| GET | `/api/accessibility/stations/:stationId/reports` | JWT | Community-submitted reports for a station |
| POST | `/api/accessibility/report` | JWT | Submit a community accessibility report (response says what it does now: unverified, or routes now avoid the station); `working_again` clears earlier reports |
| GET | `/api/accessibility/live-status` | JWT | Stations with problems riders reported in the last 24 h (active or unverified) |
| GET | `/api/demo/coverage` | JWT | Demo Lab: how close every Bengaluru Urban locality is to a stop or station |
| POST | `/api/demo/learning` | JWT | Demo Lab: a simulated rider (`cost_saver`, `time_saver`, `comfort_first`) trains TransitDNA in memory; returns the weights after each choice and the probe trip ranked before/after (nothing stored) |

### Crowd
| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/crowd/report` | JWT | Submit a crowd-level report |
| GET | `/api/crowd/station/:stationId` | JWT | Current crowd estimate for a station |
| GET | `/api/crowd/history/:stationId` | JWT | Recent user reports + demo baseline for a station |

### Evaluation
> These 5 endpoints need a signed-in user (JWT): the first one runs many full route
> generations per call. The Research page calls the last four and shows a saved run of the first (§18).

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/evaluation` | JWT | Multi-criteria engine vs. 5 baselines (shortest-time, lowest-cost, least-walking, fewest-transfers, random) + ablation of all 9 ranking features, 22 demo scenarios |
| GET | `/api/evaluation/ml` | JWT | Synthetic Pairwise Logistic Regression benchmark |
| GET | `/api/evaluation/ml/status` | JWT | Current ML model status and learned weights |
| GET | `/api/evaluation/reliability/evaluation` | JWT | 80/20 prediction-interval coverage check |
| GET | `/api/evaluation/reliability/stats` | JWT | Historical prediction-error statistics |

### Admin
> All 13 routes below require a valid JWT **and** `role: "admin"` — there is no
> public way to create an admin account; see `backend/src/utils/seedAdmin.ts`.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/admin/overview` | Real record counts across every collection |
| GET | `/api/admin/stations` | List stations |
| POST | `/api/admin/stations` | Create a station |
| PUT | `/api/admin/stations/:stationId` | Update a station |
| PUT | `/api/admin/stations/:stationId/deactivate` | Deactivate a station |
| DELETE | `/api/admin/stations/:stationId` | Delete a station |
| GET | `/api/admin/accessibility` | List accessibility records |
| PUT | `/api/admin/accessibility/:stationId` | Update accessibility fields |
| PUT | `/api/admin/accessibility/:stationId/lift` | Mark a lift working / broken |
| GET | `/api/admin/crowd` | List crowd reports |
| DELETE | `/api/admin/crowd/:reportId` | Remove a crowd report |
| GET | `/api/admin/feedback` | List journey feedback (optional rating/issue filters) |
| GET | `/api/admin/dataset` | Dataset provenance summary |

---

## 10. Demo Mode

**TransitSwap works completely without any external API keys.** All demo data is clearly labelled.

| Service | Demo Fallback |
|---------|--------------|
| Weather | None: without a live source the app says the weather is unavailable. The demo conditions on Plan Trip are chosen by the rider and labelled |
| Crowd levels | `source: "DEMO_DATA"` — historical pattern estimates |
| Transit routes | Bengaluru Namma Metro (Purple/Green/Yellow Lines) + BMTC bus routes |
| Accessibility | `verificationSource: "Demo Accessibility Dataset"` |
| MongoDB | If absent, database-backed features return clear 503 errors; routing, weather fallback, accessibility, crowd estimates, reliability, TransitDNA scoring, and evaluation remain available where they do not require persistence |

> ⚠️ **Academic integrity note**: All demo data is clearly labelled as simulated. No fabricated user studies or accuracy claims appear in the codebase or documentation.

---

## 11. TransitDNA — Preference Learning

> Phase 4 correction — this section previously described a "conservative
> weight update, lr=0.05" nudge rule and 5 equally-weighted dimensions. That
> formula does not exist anywhere in the codebase. The actual mechanism —
> Pairwise Logistic Regression trained by batch gradient descent over 9
> features — is described below.

TransitDNA is TransitSwap's personalized mobility preference system. It combines two things:

- **Explicit preferences** — preferred mode, walking tolerance, budget preference and priority, set on the Profile page, applied as weight multipliers (see `transitDnaService.getPreferenceAdjustedWeights`).
- **Learned weights** — a per-user **Pairwise Logistic Regression** model (`backend/src/services/ml/logisticRegression.ts`), trained on the user's own recorded route choices.

### How It Works

1. **9-dimensional feature vector**: every candidate route is normalized (relative min-max across the candidate set) into `[time, cost, walking, reliability, accessibility, crowd, weather, connectionRisk, transfers]`, each in `[0, 1]` where 1.0 is best.

2. **Cold start**: before a user has enough data, scoring uses a fixed profile-preset weight vector (e.g. the `wheelchair` profile weights accessibility at 0.50; `fastest` weights time at 0.60 — see `mlPreferenceService.getProfileWeights`), adjusted by that user's explicit preferences.

3. **Recording a choice**: when a user saves a journey, the chosen route and its rejected alternatives are converted into pairwise feature-difference samples (`chosen_features − rejected_features`) and stored.

4. **Training**: once a user has at least 5 recorded samples, a Pairwise Logistic Regression model is trained by batch gradient descent (learning rate 0.05, 200 iterations, L2 regularization 0.01) to predict `P(chosen ≻ rejected) = σ(w · Δfeatures)`. Training starts from the rules' weights and is pulled towards them (`PRIOR_STRENGTH = 20`). The learned weights are used only when they predict at least one more of the rider's own left-out choices than the rules do (five parts, split by whole choice); otherwise the rules stay.

5. **Scoring**: `compositeScore = round(100 × (w · features + preferred_mode_bonus))`, where `w` is either the trained model (once personalized) or the profile preset (otherwise).

6. **Reset**: resetting TransitDNA from the Profile page clears the trained model and its training samples, returning that user to the profile-preset baseline.

### Validity of the learning (fixed in Phase 8)

Every choice is stored as **both** a `chosen − rejected` sample (label 1) and its mirror (label 0), so the training set contains both classes; accuracy is reported only on a shuffled, stratified held-out split. On the synthetic benchmark (`GET /api/evaluation/ml`, shown on the Research page) the model scores **91.7%, the same as the rule-based baseline**; the earlier version, which started from nothing, scored 87.5%. With simulated riders (`backend/scripts/measure-learning.ts`) it is never below the rules on average after 3 to 40 choices, and a rider who cares about one thing only goes from 59.7% (rules) to 80% after 40 choices. The cost is slower learning for such riders (the earlier version reached 83.7%). It equals the rules on the benchmark; it does not beat them.

---

## 12. Accessibility Engine

> Phase 4 correction — the profile list below previously named
> `visual_impairment`, `hearing_impairment` and `elderly`, none of which exist
> in the code. The 7 real profiles are listed below.

The accessibility engine (`accessibilityService.ts`) filters routes based on the user's declared mobility profile. Every profile gets a transparent 0–100 station score (step-free entrance, lift, ramp, escalator, tactile paving, accessible toilet, stair count, wheelchair-accessible — each contributing a fixed number of points); five profiles additionally enforce **hard constraints** that reject a route outright rather than just scoring it lower.

| Profile | Requirement |
|---------|------------|
| `standard` / `fastest` / `cheapest` / `comfort` | No hard filtering — soft scoring only |
| `wheelchair` | **Hard-blocked** if a station is marked not accessible, explicitly not wheelchair-accessible, has stairs with no lift and no ramp, has a platform recorded as not step-free, or has stairs and only a ramp (no lift, platform not confirmed step-free) |
| `senior` / `pregnant` / `luggage` | Hard-blocked only for extreme cases (marked not accessible AND >35 stairs); otherwise soft-scored on stairs, walking distance and transfers |
| `stroller` | Hard-blocked if marked not accessible, or >20 stairs with no lift/ramp |
| `reduced_mobility` | Hard-blocked if marked not accessible, or no step-free alternative with >15 stairs |

More hard rules apply beyond the station checks:

- **Walking/rolling limits** (`profilePolicy.ts`), for one stretch / for the whole trip: wheelchair **150 / 300 m**; senior, pregnant and stroller **300 / 500 m**; heavy luggage and reduced mobility **300 / 400 m**. An auto or a cab covers anything longer. (The paper and the Research page's wheelchair study use the earlier single cap of 1,200 m.)
- **Bus rule** — never for wheelchair, pregnant and stroller riders; for senior, heavy-luggage and reduced-mobility riders only when the bus is **LOW** crowd.
- **Metro stations** — a wheelchair user needs a step-free station, a stroller needs a lift, and the other four never get a station with stairs only.
- **Crowd rule** — a metro leg estimated **HIGH** crowd at the time of travel is excluded for all six accessibility profiles; for pregnant and stroller riders **MEDIUM** is excluded too when a LOW-crowd option exists. (The paper's rule looked at stations and did not cover reduced mobility.) Historical crowd readings are matched to the station's nearest reading on the same day type within 2 hours of the travel time; outside that window the crowd is "unavailable", and an unavailable estimate never excludes a route. User crowd reports (last 90 minutes) apply only to trips happening about now.

Unknown (missing) attributes never exclude a route; they produce a warning instead. Every excluded route is returned with a typed reason (`station`, `walking_distance`, `crowd`, `mode`, `service_hours`), shown on the Plan Trip page ("N other routes were excluded for your profile — see why"; and, when none is left, which routes existed and why each was ruled out).

Where OpenStreetMap maps a metro station's lifts and wheelchair access, those facts are used. The other station details and **every bus stop** come from a **synthetic prototype dataset** (`backend/src/data/accessibilityData.ts`): no station was physically surveyed, and each record says which kind it is. It is designed so a real field-surveyed or transit-authority dataset can replace it without changing the scoring/filtering logic above.

---

## 13. Reliability & Monte Carlo Simulation

> Phase 4 correction — this section previously described a Box-Muller
> normal-distribution Monte Carlo simulation and a `std_dev = mean × 0.08`
> confidence interval. Neither exists in the code. The actual mechanisms —
> a rule-based heuristic score, a data-driven statistical interval, and an
> empirical-resampling Monte Carlo — are described below.

### Reliability Score (0–100) — rule-based heuristic

Starts at 90 and adjusts (`reliabilityService.calculateReliability`):
- 0 transfers: +5. 1 transfer: −5. 2+ transfers: −12 per transfer.
- Bus segment present: −8. Metro segment present: +4. Auto segment present: −4.
- Weather walking-penalty >30%: −10; >15%: −4.
- HIGH crowd: −10. MEDIUM crowd: −3.

Clamped to [20, 99]. The code explicitly documents this as "a rule-based prototype estimate, not a calibrated ML model."

### 90% / 95% Arrival Prediction Interval — data-driven statistics

Computed from the **sample mean and sample standard deviation** of real historical `error = actual_duration − predicted_duration` observations (`historicalReliabilityService.calculatePredictionInterval`), with a hierarchical fallback (route-specific → mode-specific → overall) and a minimum of 5 observations:

```
interval = (predicted_duration + mean_error) ± z × sample_std_dev
z_90 = 1.645, z_95 = 1.96
```

When fewer than 5 historical observations exist, the endpoint returns a rule-of-thumb `×0.9…×1.15` band with `confidenceLevelPercent: 0` and `isDataDriven: false` — it never presents an unearned confidence level as real.

Displayed as: **"Expected arrival: 8:57 AM – 9:03 AM (90% confidence)"** once enough data exists.

### Monte Carlo Missed-Connection Simulation — empirical resampling

For routes with 1+ transfers (`reliabilityService.calculateMissedConnectionRisk`):
- 1,000 trials, each sampling a **real historical delay value** (not a synthesized normal distribution) independently for every transfer in the route.
- A trial counts as a missed connection if any sampled delay exceeds that transfer's buffer (bus: 6 min, metro: 4 min, other: 5 min — demo assumptions, not real schedule data).
- `overallRiskPercent = missed_trials / 1000`.
- A separate deterministic variant of the same calculation (no random sampling) is used only to rank Smart Departure candidate offsets against each other, so repeated requests for the same route always rank them the same way.

This risk score is shown on every route and is one of the 9 ranking features (as `connectionRisk = 1 − risk/100`, see §11), so a high-risk route is ranked lower, all else equal.

---

## 14. Explainable AI (XAI)

> Phase 4 correction — the tag strings below previously listed (e.g. "🏆 Best
> overall score", "🌧️ Less walking in rain") do not exist in the code. The
> table below gives representative examples of the real tags, each produced
> by `transitDnaService.generateWhyRecommended`.

Every recommended route displays up to 4 human-readable rationale tags explaining **why** it was recommended. Every tag is checked against the actual candidate set before being shown — e.g. "fastest" is only claimed when this route's duration genuinely equals the minimum across all candidates — and 19 dedicated tests assert exactly this honesty property.

| Example tag | When shown |
|-----|-----------|
| 🧠 Personalized based on your previous route choices | Only when a genuinely trained per-user model was used to rank this route |
| 🚇 / 🚌 / 🛺 Matches your preferred X mode | User's explicit `preferredMode` preference is present on this route |
| 🔄 Low transfer & missed-connection risk | Transfer risk ≤ 15% and this route has at least one transfer |
| 📊 Nominal X% arrival prediction interval | Only when the interval was genuinely computed from historical data (`isDataDriven: true`) — never shown for the rule-of-thumb fallback |
| ♿ Step-free access & elevator available | `wheelchair` profile, and this route's stations pass the accessibility check |
| ⚡ Fastest travel time among options | This route's duration equals the minimum in the candidate set |
| 💰 Lowest estimated fare | This route's fare equals the minimum in the candidate set |
| 🚶 Minimum walking distance | This route's walking distance equals the minimum in the candidate set |
| 🌱 Higher relative sustainability | This route's (non-emissions) sustainability score strictly beats at least one alternative |

This satisfies the **explainability requirement** without a complex model — the rationale is entirely rule-based, grounded against real route data, and fully auditable.

---

## 15. Research Evaluation Benchmark

> **Phase 9 rebuild** — the original 5-scenario, 2-baseline version of this
> benchmark used exact station coordinates for every scenario (every walk
> segment was the 0m degenerate case — see §13), so it reported 100%
> agreement with the shortest-time baseline on every run. That was a property
> of the scenario set, not evidence the ranking engine added nothing. Phase 9
> rebuilt the scenario set and the benchmark itself; see §18 for the current
> real numbers and PHASE_9_VERIFICATION.md for the full writeup.

The `GET /api/evaluation` endpoint evaluates **TransitSwap's ranking engine** against **5 baselines**:

| Baseline | Strategy |
|----------|----------|
| Shortest Travel Time | Always picks the route with minimum `totalDurationSeconds` |
| Lowest Cost | Always picks the route with minimum `totalFare` |
| Least Walking | Always picks the route with minimum `totalWalkingMeters` |
| Fewest Transfers | Always picks the route with minimum `transferCount` |
| Random | A seeded-random pick among the candidates (reproducible, not cherry-picked) |

### Metrics Reported

| Metric | Definition |
|--------|-----------|
| Agreement Rate (×5) | % of scenarios where the ranked-first route matches each baseline's pick |
| Reliability Improvement | Average reliability score gain vs the shortest-time baseline |
| Walking Savings | Average walking reduction vs the shortest-time baseline |
| Missed-Connection Risk | Average Monte Carlo risk %, engine vs shortest-time baseline |
| CI 90% Coverage | **Always `null`** on this benchmark — deliberately not reported here (it would need real held-out historical observations, not demo scenarios). See §13's `historicalReliabilityService.calculateCoverageEvaluation()`, which Phase 9 made real-data-aware: it computes coverage on actual stored `JourneyObservation` records when ≥10 exist, and only falls back to a clearly-labelled synthetic dataset otherwise |
| Ablation (9 features) | % of scenarios where zeroing one feature's weight (time / cost / walking / reliability / accessibility / crowd / weather / connectionRisk / transfers) changes the full model's top pick |
| Computation Latency | Mean, p50, and p95 ms across all 22 scenarios |

These metrics are displayed on the Research page, clearly labelled `isSimulatedBenchmark: true`, for viva demonstration — not as evidence of real-world performance. See §18 for why the specific numbers from any one run should not be treated as fixed results.

---

## 16. Data Sources & Transparency

| Data | Source | Label |
|------|--------|-------|
| Metro network | **Every operational Namma Metro station — 88 on four lines** (Purple 37, Green 32, Yellow 16, and the Pink Line's first section, Kalena Agrahara–SG Palya, 6, opened 14 Nov 2026), in the real order from OpenStreetMap's line routes, with English and Kannada names (`metroNetwork.json`, `backend/scripts/build-metro-network.py`); **positions, wheelchair access and mapped lifts/escalators from OpenStreetMap** (`metroStationsOsm.json`, `backend/scripts/build-metro-facilities.py`). The app knew 55 stations until Dec 2026 and sent riders on 2–3 km walks to a far station | **Real** (OSM, ODbL) |
| Auto fares | The official Bengaluru meter tariff from 1 Aug 2025: Rs 36 for the first 2 km, Rs 18/km after, half again from 10 pm to 5 am (`autoMeterFare`, `transitData.ts`). App cabs and wheelchair-accessible cabs have no official tariff: assumed fares, labelled | **Real** (tariff) + assumptions |
| Metro fares | BMRCL distance-slab fare chart in force from 9 Feb 2025 (Rs 10–90); a 5% revision announced for Feb 2026 was reported as put on hold | **Real** (BMRCL chart) |
| Metro crowding | BMRCL hourly ridership released under RTI (Aug–Sep 2025; github.com/Vonter/bmrcl-ridership-hourly, ODbL): station boardings + exits per hour, and how full the trains are on each stretch of track (station-pair trips laid along the lines, against the comfortable capacity of the scheduled trains — capacity and headways are stated assumptions). Built by `backend/scripts/build-metro-crowd.py` → `metroCrowdReal.json`. Typical for the hour, not live | **Real** (`HISTORICAL_DATA`) + assumptions |
| Bus network | **Real BMTC data** from the community GTFS feed (github.com/Vonter/bmtc-gtfs, ODbL, scraped from the Namma BMTC 2.0 app): 250 real routes with the number printed on the bus (e.g. 226-NA, 500-D, KIA-8), destination boards, 217 real stops, weekday first/last bus and headways, scheduled minutes between stops, stop-to-stop fares. TransitSwap keeps a subset (every locality, every metro station, the main bus points and the direct links between them) — `backend/scripts/build-bmtc-subset.py` → `transitDataBmtc.ts`. Timings are approximate (the source app's timetables are known to be inaccurate) | **Real** (GTFS, ODbL) |
| Bengaluru Urban localities | 221 real locality names with centre coordinates from OpenStreetMap (`bengaluruUrbanPlaces.json`, `backend/scripts/build-bengaluru-gazetteer.py`), searchable offline; every one is within 1.2 km of a real stop/station except Raghuvanahalli (nearest BMTC stop 1.3 km in BMTC's own data — reached by auto) | **Real** (OSM, ODbL) |
| Accessibility info | Metro: OpenStreetMap facts where mapped, the rest synthetic (each record says which). Bus stops: synthetic (no stop was surveyed) — see §12 | `external_dataset` / `synthetic_demo` |
| Weather | Open-Meteo (live current conditions or the forecast for the chosen hour); a demo weather switch exists for showing the rules | Live / Demo clearly labelled |
| Auto and cab travel times | The road distance and path from OSRM (OpenStreetMap), but not its empty-road time: a leg takes the longer of that and the distance at Bengaluru's typical speed for the hour — 14.6 km/h in the morning rush, 13.2 km/h in the evening rush, 16.6 km/h on average (TomTom Traffic Index 2025); night and shoulder-hour speeds are assumptions (`roadTraffic.ts`). Without this the router made Don Bosco Institute of Technology → Majestic (20.9 km) a 23-minute auto ride at 08:45 | **Real** (rush hours) + assumptions |
| Clock | Every time the server reads or prints is India Standard Time (`config/timezone.ts`), whatever the host's own zone (Render runs in UTC) | — |
| Crowd levels | Metro: real BMRCL ridership (above). Bus: a synthetic hourly model. Both overridden by authenticated rider reports from the last 90 minutes | `HISTORICAL_DATA` / `DEMO_DATA` / `RECENT_USER_REPORT` |
| Route geometry | OSRM road geometry for walk/auto legs (walking asks the FOSSGIS **foot** server, so a walk follows footpaths and streets with turn-by-turn steps at about 1.25 m/s); if the router is unreachable, a straight-line fallback marked "estimated". Bus legs follow the road shapes in BMTC's GTFS feed and metro legs the track in OpenStreetMap (`lineShapes.json`, `backend/scripts/build-line-shapes.py`); the driving router draws one only where a shape is missing | **Real** (shapes, track) / Computed |

**Locations** are used for planning only and not stored, with two exceptions the rider starts: a saved journey, and a family link, which keeps only the latest position until it ends.

---

## 17. Security

| Measure | Implementation |
|---------|---------------|
| Password storage | bcryptjs (salt rounds: 12) |
| Authentication | JWT (HS256, configurable expiry) |
| Input validation | express-validator on all POST/PUT endpoints |
| CORS | Restricted to configured `FRONTEND_URL` in production; any `localhost`/`127.0.0.1` origin in development |
| Rate limiting | `express-rate-limit` — 600 requests / 15 min per IP on all `/api` routes; 80 / 10 min for guest planning and for Fail-Safe Routes; 40 new family links / 10 min |
| Error messages | Generic messages returned to clients (no stack traces in production) |
| Secrets | Stored in `.env` — never committed to git |

`.env` and `.env.local` are listed in `.gitignore`.

---

## 18. Baseline Evaluation Results

> **Phase 9 rebuild.** Phases 4-5 replaced a fabricated ~15%/~29%/92%
> improvement with a real captured run; Phase 5 then migrated the network to
> Bengaluru. But every scenario through Phase 8 still used *exact* metro
> station coordinates for origin and destination, so every walk segment was
> the 0m degenerate case (§13) and candidate generation was still 4 fixed
> patterns (fixed in Phase 6) — both of which meant the benchmark could only
> ever report near-100% agreement with the shortest-time baseline, regardless
> of network size. Phase 9 rebuilt the scenario set (22 scenarios, offset
> ~180-390m from real named stations/stops — a "nearby address," not the
> station entrance) and the benchmark itself (3 new baselines, an
> ablation study, p50/p95 latency). The numbers below are a real captured run
> — re-run `GET /api/evaluation` yourself for a live number; the harness's
> own determinism is enforced by a test, not assumed (see
> `evaluationHarness.test.ts`).

Today's run (28 Dec 2026). Every trip leaves on a Monday at 08:45 in clear weather, over a fixed offline road model, so it repeats exactly: `npx ts-node --transpile-only scripts/generate-benchmark-snapshot.ts` from `backend/`. The Research page shows this same run:

| Baseline | Agreement Rate |
|----------|-----------------|
| Shortest Travel Time | **82%** |
| Lowest Cost | **18%** |
| Least Walking | **32%** |
| Fewest Transfers | **68%** |
| Random (seeded) | **36%** |

| Metric | TransitSwap | Shortest-Time Baseline |
|--------|-------------|------------------------|
| Avg. Reliability Score | 90/100 | 87/100 |
| Avg. Walking Distance | 927 m | 839 m |
| Missed-Connection Risk | 0%* | 0%* |
| CI 90% Coverage | `null` (never fabricated — see §15) | — |
| Computation, p50 / p95 (22 scenarios) | about 23 ms / 35 ms | — |

\* 0% here reflects insufficient stored journey-observation data to compute a real Monte Carlo risk in this demo environment (no `MONGODB_URI` configured), not a claim that transfers are risk-free — see §13.

**Ablation study** (% of scenarios where zeroing this one feature's weight changes the full model's top pick):

| Feature removed | Decision-change rate |
|---|---|
| travel time | 18% |
| fare | 14% |
| walking | 14% |
| reliability | 5% |
| accessibility | 5% |
| crowd | 0% |
| transfers | 0% |
| weather, missed-connection risk | 0% (the same for every route in this run) |

**Honest observation, and why:** for a standard rider in good weather, TransitSwap's first route is also the fastest one in 18 of 22 scenarios. In the other 4 it takes 1 to 6 minutes longer and scores 1 to 36 points higher on reliability. Travel time, fare and walking decide most first places; reliability and accessibility each flip one, and crowding and changes never flip one on their own. That is expected: this benchmark ranks for a rider without special needs. The accessibility profiles do not depend on these weights. Their rules remove unusable routes before any ranking, and the 522-trip study measures that.

**What was wrong before:** until 28 Dec 2026 this section quoted other numbers (86% agreement with the fastest route, 14 to 41% in the ablation). The benchmark had two faults. Its trips had no departure time, so the answer changed with the hour it was run. And it compared routes by a score cut off at 100, so in 13 of 22 scenarios several routes tied and the first in the list won. Riders were not affected: the app ranks with the uncut score. `evaluationHarness.test.ts` now checks that the benchmark gives the same answers at 08:45 and at 23:30 and picks the same first route as the app's own ranking.

**Sensitivity sweep** (`npm run sweep:sensitivity` from `backend/`): perturbing each of the 8 routing cost-model constants (§13) by ±20% and re-running every scenario's full candidate generation + ranking changes the top-ranked route on **at most 2 of 22 scenarios (9%)**, and on none in 8 of the 16 runs. Read plainly: this demo network's rankings are fairly robust to ±20% changes in these specific assumptions — not evidence the constants don't matter at all, but a real, measured answer to "are these numbers arbitrary?" rather than a guess.

---

## 19. Limitations & Future Work

| Limitation | Future Enhancement |
|-----------|-------------------|
| The network reaches every one of the 221 listed Bengaluru Urban localities (within 1.2 km of a real stop/station, except Raghuvanahalli, where BMTC's own data has no stop that close; tested in `urbanCoverage.test.ts`), but "every place" means those named localities, not every street. Bus timings come from an unofficial feed whose source app is known to be inaccurate; metro crowding is "typical for the hour" from 2025 RTI data, not live; bus-stop accessibility and bus crowding are synthetic | Use the official BMTC/BMRCL GTFS (and GTFS-Realtime occupancy) once published; field-survey bus stops |
| ~~Candidate generation is 4 fixed journey patterns, not a path search~~ — **resolved in Phase 6**: a bounded multi-criteria graph search now runs alongside the 4 patterns, with an exact Pareto-dominance filter as the correctness backstop (see §3) | A RAPTOR search over BMTC's whole timetable is built and tested behind `BUS_NETWORK=full`; it finds the earliest arrival, while the default search stays bounded |
| ~~The benchmark showed 0% difference from both baselines~~ — **resolved in Phase 9**: a rebuilt 22-scenario benchmark now shows genuine disagreement with every baseline (see §18) | Expand the scenario set further (≥50) and curate it against real reported trip pairs rather than hand-picked station names |
| ~~Missed-connection risk and transfer count were computed but not part of the ranking engine's scoring~~ — **resolved in Phase 7**: both are now 2 of the ranking engine's 9 weighted features | — |
| ~~Pairwise training samples recorded only the chosen-over-rejected direction~~ — **resolved in Phase 8**: every real choice now stores both directions (balanced 2-class labels); the benchmark's held-out accuracy was then honestly measured at 87.5% (down from a meaningless fake 100%), and is 91.7%, equal to the rules, since the model starts from them | Collect enough *real* user choices to retrain and re-report accuracy on genuine (not synthetic) held-out data |
| Metro crowding is typical for the hour (BMRCL ridership of 2025), not live; bus crowding is synthetic | Real-time crowd sensors or ticket-gate counts |
| Bus-stop accessibility is still made up (metro access and lifts come from OpenStreetMap where mapped); on today's network 36.8% of fastest routes are unusable for a wheelchair user, 15.9% counting real data only | The bus-stop survey (`/field/stop`, `docs/field/stops-to-survey.md`) replaces it stop by stop |
| TransitDNA learns from explicit route choices only | Implicit learning from additional signals (e.g. dwell time, repeat searches) |
| No real-time transit delays | Integrate GTFS-RT or transit agency delay APIs |
| Single city demo | Extend to multiple city datasets |

---

## 20. Viva Defence Guide

> Phase 4 correction — every answer below was rewritten against the actual
> code after the previous version was found to describe formulas (Box-Muller
> Monte Carlo, a 5% nudge rule, an 8%-of-mean standard deviation) that do not
> exist anywhere in the codebase. An examiner who reads the source would have
> immediately contradicted the old answers.

### Key Questions and Answers

**Q: What makes TransitSwap different from Google Maps?**

> Google Maps primarily optimizes for travel time. TransitSwap tests every route for what can go wrong and carries the Plan B before the rider leaves (Fail-Safe Routes); it plans for a whole group; and it scores candidate routes across 9 features — time, cost, walking distance, reliability, accessibility, crowd, weather, missed-connection risk and transfers — with per-mobility-profile hard accessibility constraints, and explains every recommendation in plain language, checked against the actual candidate set before being shown.

**Q: How does the Monte Carlo simulation work?**

> For a route with transfers, we run 1,000 trials. Each trial samples a delay for every transfer **directly from stored historical delay observations** (empirical resampling — not a parametric normal distribution, no Box-Muller transform anywhere in the code). If any sampled delay exceeds that transfer's buffer (metro 4 min, bus 6 min, other 5 min — demo assumptions), the trial counts as a missed connection. The share of missed trials is the risk shown on the route, and it is also one of the nine features that the ranking scores (`connectionRisk = 1 − risk/100`).

**Q: How does TransitDNA learn user preferences?**

> It trains a Pairwise Logistic Regression model per user: the chosen route and each rejected alternative become a 9-dimensional feature-difference sample, stored in both directions. Training starts from the rules' weights and is pulled towards them, and the result is used only when it predicts the rider's own left-out choices better than the rules do. On the synthetic benchmark it equals the rules (91.7%); it does not beat them, and we say so.

**Q: What happens if MongoDB is down?**

> The platform degrades gracefully by design — `config/db.ts` never exits the process on a failed connection, and every service checks `mongoose.connection.readyState` independently. Route calculation, weather, crowd estimates, accessibility filtering, reliability scoring and the research evaluation endpoints all keep working on seeded/demo data. Authentication, saved journeys, saved destinations, saved routes, and user-submitted reports correctly return a 503 instead of pretending to persist.

**Q: How do you ensure the accessibility filter is correct?**

> Each station has explicit nullable `hasLift`/`hasRamp`/`stairCount`/`wheelchairAccessible`/etc. fields, and 5 of the 7 profiles enforce these as hard constraints that reject a route outright (249 test assertions cover this). A station with **no accessibility record at all** is treated as status "unknown" with an explicit warning naming it — not silently dropped from scoring, which was a bug fixed in this phase.

**Q: What is the confidence interval based on?**

> A genuine statistical interval: the sample mean and sample standard deviation of real historical `actual − predicted` duration errors, with a z-based margin (90%: z=1.645, 95%: z=1.96) and a hierarchical fallback (route → mode → overall). Below 5 historical observations, it returns an honestly-labelled rule-of-thumb band with `confidenceLevelPercent: 0` rather than presenting an unearned number.

**Q: Is your evaluation against real users?**

> No. The benchmark compares the ranking engine with five simpler planners on 22 scenarios, clearly labelled `isSimulatedBenchmark: true`, and the accessibility and Plan B studies use simulated trips. The kit for a user study is ready (`docs/user-study/`); the Research page shows results only once there are some.

**Q: If the ranker ignores the Monte Carlo risk score, what's the point of computing it?**

> It no longer ignores it: since Phase 7, missed-connection risk and the number of changes are two of the nine ranking features, and a regression test checks that a riskier route ranks lower when all else is equal.

**Q: Your benchmark shows 100% agreement with the shortest-time baseline — doesn't that mean the multi-criteria engine adds nothing?**

> That was an early version with 5 scenarios. The rebuilt benchmark (22 scenarios, §18) agrees with the shortest-time planner on 82%, with the cheapest on 18%. For a rider without special needs, agreeing with the fastest route most of the time is expected; the differences appear when the rules of a profile apply.

---

## 21. Screenshots & Demo

The application includes the following main views (before and after pictures of each are in [`docs/ui-redesign/compare/`](docs/ui-redesign/compare/)):

- **Home, sign in and sign up** — a photograph hero with a search box, the seven travel profiles and their rules in plain words, and a split-screen sign-in with a one-press demo account
- **Dashboard** — greeting over a photograph, TransitDNA weights as bars, recent journeys, travel statistics, saved places and routes, sustainability score, transit hubs that open Plan Trip pre-filled
- **Plan Trip** — a map with a journey panel (a draggable bottom sheet on a phone): place search, **one-tap demo trips**, Leave now / Depart at, travel profile, route cards with big durations and leg chips, "Why recommended", confidence intervals, Monte Carlo risk, step-by-step timeline with bus numbers, last-mile options
- **Journey navigation** — a Google-Maps-style banner, voice guidance, arrival estimate, simulation with speeds and a "go off route" demo, automatic rerouting; on a laptop a side panel lists every step and the map fills the rest of the screen
- **History** — journeys grouped by day, with a star-rating and feedback panel that feeds TransitDNA
- **Saved Routes** — snapshots you can plan again in one tap
- **Profile** — mobility profile as icon cards, preferences, TransitDNA weights and reset
- **Research** — ML status, the pre-computed route-ranking benchmark vs 5 baselines (ablation, latency), prediction-interval coverage
- **Admin** — overview tiles, searchable and sortable station table, lift status and accessibility editing in dialogs, crowd reports, feedback, dataset, reports
- **Photo credits** (`/credits`) — every photograph's author, source and licence

How the redesign was planned, built phase by phase and verified (audit numbers, Lighthouse, keyboard run, what was **not** checked) is recorded in [`UI_REDESIGN_PLAN.md`](UI_REDESIGN_PLAN.md) and [`docs/ui-redesign/UI_REDESIGN_VERIFICATION.md`](docs/ui-redesign/UI_REDESIGN_VERIFICATION.md).

---

## 22. Contributing

This is a final-year engineering project. Contributions are welcome for:

- Adding new city GTFS datasets
- Improving the crowd estimation model
- Adding real-time transit agency API integrations
- UI/UX improvements

Please open an issue before submitting a pull request.

---

## 23. License

This project is submitted as part of a Bachelor of Engineering final-year project. Code is for academic and demonstration purposes.

---

## 24. Acknowledgements

- **OpenStreetMap / Nominatim** — Geocoding API
- **OSRM** — Open Source Routing Machine for road routing
- **OpenWeatherMap** — Weather data API
- **Bangalore Metro Rail Corporation (BMRCL) / Namma Metro** — Public line and station names (approximate coordinates, used for demo)
- **BMTC (Bangalore Metropolitan Transport Corporation)** — Public corridor/locality names (illustrative route numbers, used for demo)
- **Leaflet.js** — Open source interactive maps
- **Lucide** — Icon library
- React, Vite, Tailwind CSS, Express.js, MongoDB open source communities

---

## 25. Deployment

TransitSwap is prepared for a simple, standard deployment: a static frontend host, a Node backend host, and MongoDB Atlas. No Docker/Kubernetes/Terraform is required or used.

```
Frontend (Vercel / Netlify)
        │  VITE_API_URL
        ▼
Backend (Render / Railway) — Express, npm run build → dist/, npm start → dist/server.js
        │  MONGODB_URI
        ▼
MongoDB Atlas
```

### 25.1 Prerequisites
- A MongoDB Atlas cluster (or any reachable MongoDB instance) and its connection string.
- Accounts on your chosen static host (e.g. Vercel/Netlify) and Node host (e.g. Render/Railway).
- (Optional) An OpenWeatherMap API key — the app runs fine without one, using clearly-labelled demo weather.

### 25.2 Local setup
See [Section 7 — Quick Start](#7-quick-start--local-setup) for cloning, installing, and running both servers locally before deploying.

### 25.3 Environment variables
See [Section 8 — Environment Variables](#8-environment-variables) for the full table. In short:
- Backend needs `MONGODB_URI`, `JWT_SECRET` (a real, strong secret in production — the server refuses to start in `NODE_ENV=production` with the default dev secret), and `FRONTEND_URL` set to your deployed frontend's exact origin.
- Frontend needs `VITE_API_URL` set to your deployed backend's `/api` base URL — never `localhost` in production.
- `OPENWEATHER_API_KEY` stays optional; omitting it keeps the app on demo weather data, which is intentional for the final-year demo.
- Never commit a real `.env` file, MongoDB credentials, or API keys — `.env`/`.env.local` are already git-ignored, and only `.env.example` files (with placeholder values) are committed.

### 25.4 Frontend build & deployment (Vercel / Netlify)
```bash
npm install
npm run build      # outputs static assets to dist/
```
On your host: set the build command to `npm run build`, the output directory to `dist`, and add the `VITE_API_URL` environment variable pointing at your deployed backend (e.g. `https://your-backend.onrender.com/api`). Framework/provider choice is not hard-coded into the app.

**SPA routing (Phase 13):** this is a client-side-routed single-page app (React Router) — without a rewrite rule, a static host returns a real 404 on any direct load or refresh of a non-root path (e.g. `/dashboard`), because no file actually exists at that path. `vercel.json` (repo root) and `public/_redirects` (served at `dist/_redirects` by the Vite build) already provide this for Vercel and Netlify respectively — no extra host configuration needed on either.

### 25.5 Backend build & deployment (Render / Railway or equivalent)
```bash
cd backend
npm install
npm run build       # tsc → dist/
npm start            # node dist/server.js
```
On your host: set the build command to `npm run build` and the start command to `npm start`. Configure `MONGODB_URI`, `JWT_SECRET`, `FRONTEND_URL`, `NODE_ENV=production`, and (optionally) `OPENWEATHER_API_KEY` as environment variables on the platform — never in source code.

### 25.6 MongoDB Atlas
Create a free-tier Atlas cluster, add a database user, allow network access from your backend host (or `0.0.0.0/0` for a demo deployment), and copy the connection string into `MONGODB_URI`. Do not commit the username, password, or full connection string anywhere in the repository.

### 25.7 CORS
The backend only trusts the exact `FRONTEND_URL` origin in production (see [Section 17 — Security](#17-security)) — update it if your deployed frontend URL changes, and redeploy the backend.

### 25.8 Health check
`GET /api/health` is the deployment health-check endpoint. It returns immediately (no database queries or ML computation) with a status, timestamp, and database connectivity flag — point your hosting platform's health check at this path.

### 25.9 Demo mode / API fallbacks
If `OPENWEATHER_API_KEY` is not configured, the platform keeps weather on clearly-labelled demo data (see [Section 10 — Demo Mode](#10-demo-mode)). If `MONGODB_URI` is not configured, non-persistent route intelligence still runs, while authentication, saved journeys, saved destinations, saved routes, feedback, and user-submitted reports return controlled 503 errors instead of pretending to persist data.

### 25.10 Pre-deployment checklist
- [ ] `.env` / `.env.local` are not committed (already `.gitignore`d)
- [ ] `JWT_SECRET` is a real secret, not the default dev value, and set only via the hosting platform's environment variables
- [ ] MongoDB Atlas credentials are not committed anywhere in the repo
- [ ] `OPENWEATHER_API_KEY` (if used) is not committed
- [ ] `FRONTEND_URL` on the backend matches the deployed frontend's exact origin
- [ ] `VITE_API_URL` on the frontend points at the deployed backend, not `localhost`
- [ ] `GET /api/health` responds correctly from the deployed backend URL
- [ ] Rate limiting, authentication, and journey/saved-route ownership checks are all still active (unchanged from local — nothing in this section disables them)

---

## 26. Paper, architecture decisions & license

- **Paper** (`docs/paper/paper.md`): the full writeup — problem statement, related work, method, honest evaluation, limitations, future work — with 9 figures generated directly from `docs/paper/data.json`, itself the committed, reviewed output of `backend/scripts/generate-paper-data.ts` (reproduction steps are in the paper's own §7). Every number in the paper traces to that script or to `backend/scripts/sensitivity-sweep.ts` (Phase 9) — nothing in it is hand-estimated.
- **Architecture decision records** (`docs/adr/001`–`004`): why candidate generation moved from 4 fixed patterns to a graph search, why ranking uses a linear scorer, why ranking features use relative (not global) normalisation, and why the backend is designed to run with no database configured at all.
- **License**: MIT (see `LICENSE`).
- **Phase-by-phase development history**: `PHASE_0_BASELINE.md` through `PHASE_13_VERIFICATION.md` document every phase's objective, implementation, testing, and honest accounting of what was and wasn't completed.

---

*Built with ❤️ as a final-year engineering project — TransitSwap, 2026*
