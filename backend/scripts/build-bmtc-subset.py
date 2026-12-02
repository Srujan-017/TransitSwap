# -*- coding: utf-8 -*-
"""
Builds backend/src/data/transitDataBmtc.ts — the bus network TransitSwap routes on — from REAL BMTC data: the community
BMTC GTFS feed (github.com/Vonter/bmtc-gtfs, ODbL-1.0, scraped from the Namma BMTC 2.0 app; ~5,000 routes, ~10,000 stops).

What is real: bus numbers as printed on the bus (route_short_name, e.g. 226-N), route names and directions (headsigns),
stop names and positions, the order of stops, weekday first/last departures and headways, scheduled minutes between stops,
and stop-to-stop fares (fare_rules). The feed's own README warns that the app's timetables are inaccurate, so timings are
labelled approximate.

What is chosen here (to keep route search fast): a set of KEY STOPS — the real stop nearest each of TransitSwap's 50 core
stop positions (their ids b-01..b-50 are kept), the busiest real stop beside every metro station, and a real stop within
1 km of every one of the 221 Bengaluru Urban localities — and a subset of real routes that serve them (greedy set cover,
plus the busiest trunk routes, plus whatever keeps the network connected). Each chosen route keeps only its key stops,
in the real order.

  python backend/scripts/build-bmtc-subset.py     (needs backend/scripts/data/raw/bmtc/bmtc.zip)
"""
import collections
import csv
import io
import json
import math
import os
import re
import statistics
import sys
import zipfile

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "src", "data")
ZIP = os.path.join(HERE, "data", "raw", "bmtc", "bmtc.zip")
OUT = os.path.join(DATA, "transitDataBmtc.ts")

CORE_MATCH_M = 500          # a core stop position -> nearest busy real stop within this
CORE_MATCH_FALLBACK_M = 900
METRO_FEEDER_M = 450        # busiest real stop beside each metro station
LOCALITY_M = 1000           # every locality gets a key stop within this (the coverage test allows 1.2 km)
TRUNK_ROUTES = 120          # the busiest routes, always kept if they serve >= 4 key stops
MAX_ROUTES = 420


def hav(a, b, c, d):
    r = math.pi / 180
    x = math.sin((c - a) * r / 2) ** 2 + math.cos(a * r) * math.cos(c * r) * math.sin((d - b) * r / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(x))


def minutes(clock):
    h, m, s = (int(x) for x in clock.split(":"))
    return h * 60 + m + s / 60


z = zipfile.ZipFile(ZIP)


def rows(name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8"))


# ── GTFS ───────────────────────────────────────────────────────────────────────────────────────────────────────────
stops = {r["stop_id"]: (r["stop_name"].strip(), float(r["stop_lat"]), float(r["stop_lon"])) for r in rows("stops.txt")}
routes = {r["route_id"]: r for r in rows("routes.txt")}
weekday_services = set()
for r in rows("calendar.txt"):
    if r["monday"] == "1" and r["tuesday"] == "1" and r["wednesday"] == "1":
        weekday_services.add(r["service_id"])
trip_meta = {}
for r in rows("trips.txt"):
    trip_meta[r["trip_id"]] = (r["route_id"], r["service_id"], r["trip_headsign"].strip(), r["direction_id"])
trip_stops = collections.defaultdict(list)
for r in rows("stop_times.txt"):
    trip_stops[r["trip_id"]].append((int(r["stop_sequence"]), r["stop_id"], minutes(r["arrival_time"])))

# Per (route, direction): the most common stop pattern, its weekday departures and scheduled minutes along it.
patterns = collections.defaultdict(collections.Counter)
times_of = collections.defaultdict(list)
deps = collections.defaultdict(list)
heads = collections.defaultdict(collections.Counter)
stop_trips = collections.Counter()
for trip, st in trip_stops.items():
    rid, svc, head, dirn = trip_meta[trip]
    if svc not in weekday_services:
        continue
    st.sort()
    seq = tuple(s for _, s, _ in st)
    key = (rid, dirn)
    patterns[key][seq] += 1
    times_of[(key, seq)].append([t - st[0][2] for _, _, t in st])
    deps[key].append(st[0][2])
    heads[key][head] += 1
    for s in set(seq):
        stop_trips[s] += 1

# ── inputs from TransitSwap ───────────────────────────────────────────────────────────────────────────────────────
places = json.load(open(os.path.join(DATA, "bengaluruUrbanPlaces.json"), encoding="utf-8"))["places"]
coord_re = re.compile(r'\{ id: "((?:pl|gl|yl|b)-\d+)", name: "([^"]+)",\s*latitude: ([\d.]+), longitude: ([\d.]+)')
core_src = open(os.path.join(DATA, "transitData.ts"), encoding="utf-8").read()
urban_src = open(os.path.join(DATA, "transitDataUrban.ts"), encoding="utf-8").read()
metro = {}
core = {}
for m in coord_re.finditer(core_src):
    (metro if not m.group(1).startswith("b-") else core)[m.group(1)] = (m.group(2), float(m.group(3)), float(m.group(4)))
for m in coord_re.finditer(urban_src):
    if not m.group(1).startswith("b-"):
        metro[m.group(1)] = (m.group(2), float(m.group(3)), float(m.group(4)))
core = {k: v for k, v in core.items() if int(k.split("-")[1]) <= 50}
# Metro stations sit where OpenStreetMap maps them (the app moves them there at runtime too).
osm_path = os.path.join(DATA, "metroStationsOsm.json")
if os.path.exists(osm_path):
    for sid, st in json.load(open(osm_path, encoding="utf-8"))["stations"].items():
        if sid in metro:
            metro[sid] = (metro[sid][0], st["latitude"], st["longitude"])
assert len(core) == 50 and len(metro) == 55, (len(core), len(metro))

served = {s for s in stops if stop_trips[s] > 0}


def busiest_near(lat, lng, radius):
    cands = [(stop_trips[s], -hav(lat, lng, stops[s][1], stops[s][2]), s) for s in served if hav(lat, lng, stops[s][1], stops[s][2]) <= radius]
    return max(cands)[2] if cands else None


# ── key stops ─────────────────────────────────────────────────────────────────────────────────────────────────────
key_ids = {}          # gtfs stop id -> our id
our = {}              # our id -> gtfs stop id
for cid in sorted(core, key=lambda k: int(k.split("-")[1])):
    name, lat, lng = core[cid]
    s = busiest_near(lat, lng, CORE_MATCH_M) or busiest_near(lat, lng, CORE_MATCH_FALLBACK_M)
    assert s, f"no real stop near {cid} {name}"
    if s in key_ids:                                   # two core stops on the same real stop: take the next busiest
        alt = [x for x in served if x not in key_ids and hav(lat, lng, stops[x][1], stops[x][2]) <= CORE_MATCH_FALLBACK_M]
        s = max(alt, key=lambda x: (stop_trips[x], -hav(lat, lng, stops[x][1], stops[x][2])))
    key_ids[s] = cid
    our[cid] = s
next_id = 51


def add_key(s):
    global next_id
    if s in key_ids:
        return key_ids[s]
    sid = f"b-{next_id:02d}" if next_id < 100 else f"b-{next_id}"
    next_id += 1
    key_ids[s] = sid
    our[sid] = s
    return sid


metro_feeder = {}
for mid, (name, lat, lng) in sorted(metro.items()):
    s = busiest_near(lat, lng, METRO_FEEDER_M)
    if s:
        metro_feeder[mid] = add_key(s)
uncovered_localities = []
for p in places:
    lat, lng = p["latitude"], p["longitude"]
    if any(hav(lat, lng, stops[s][1], stops[s][2]) <= LOCALITY_M for s in key_ids):
        continue
    s = busiest_near(lat, lng, 500) or busiest_near(lat, lng, LOCALITY_M)
    if s:
        add_key(s)
    else:
        uncovered_localities.append(p["name"])
print("key stops:", len(key_ids), "| metro feeders:", len(metro_feeder), "| localities with no real stop within 1 km:", uncovered_localities)

# ── routes ────────────────────────────────────────────────────────────────────────────────────────────────────────
def display_number(short):
    toks = short.split()
    num = " ".join(toks[:2]) if len(toks) > 1 and len(toks[0]) <= 2 else toks[0]
    return num.strip(" .,;")              # the source has stray punctuation on a few numbers ("279-F.")


cands = []
for key, counter in patterns.items():
    seq, n_pattern = counter.most_common(1)[0]
    trips_dir = sum(counter.values())
    compressed = []
    idx_in_seq = []
    for i, s in enumerate(seq):
        if s in key_ids and key_ids[s] not in compressed:
            compressed.append(key_ids[s])
            idx_in_seq.append(i)
    if len(compressed) < 2:
        continue
    rid, dirn = key
    cands.append({"key": key, "rid": rid, "number": display_number(routes[rid]["route_short_name"]), "seq": seq, "stops": compressed,
                  "idx": idx_in_seq, "trips": trips_dir})
print("candidate route patterns with >= 2 key stops:", len(cands))

# one direction per GTFS route (the busier one); one route per displayed number (the busier one)
best_by_rid = {}
for c in cands:
    if c["rid"] not in best_by_rid or c["trips"] > best_by_rid[c["rid"]]["trips"]:
        best_by_rid[c["rid"]] = c
# Every GTFS route (busier direction) can be chosen; trunk selection takes one route per bus number.
pool = list(best_by_rid.values())
best_by_number = {}
for c in pool:
    if c["number"] not in best_by_number or c["trips"] > best_by_number[c["number"]]["trips"]:
        best_by_number[c["number"]] = c

chosen = []
chosen_ids = set()


def choose(c):
    if c["rid"] in chosen_ids:
        return
    chosen.append(c)
    chosen_ids.add(c["rid"])


for c in sorted([c for c in best_by_number.values() if len(c["stops"]) >= 4], key=lambda c: -c["trips"])[:TRUNK_ROUTES]:
    choose(c)
uncovered = set(our) - {s for c in chosen for s in c["stops"]}
while uncovered and len(chosen) < MAX_ROUTES:
    options = [c for c in cands if c["rid"] not in chosen_ids and uncovered & set(c["stops"])]
    if not options:
        break
    best = max(options, key=lambda c: (len(uncovered & set(c["stops"])), math.log1p(c["trips"])))
    choose(best)
    uncovered -= set(best["stops"])


# Direct links between the 50 core stops (the city's main bus points: Majestic, Shivajinagar, KR Market, Hebbal, ...):
# wherever BMTC runs a direct bus between two of them (within 15 km), keep the busiest such route, so the planner can
# offer that direct bus.
core_ids = [cid for cid in our if cid in core]
for i, a in enumerate(core_ids):
    for b in core_ids[i + 1:]:
        sa, sb = stops[our[a]], stops[our[b]]
        if hav(sa[1], sa[2], sb[1], sb[2]) > 15000:
            continue
        if any(a in c["stops"] and b in c["stops"] for c in chosen):
            continue
        direct = [c for c in cands if a in c["stops"] and b in c["stops"]]
        if direct and len(chosen) < MAX_ROUTES:
            choose(max(direct, key=lambda c: c["trips"]))
print("after core-pair links:", len(chosen), "routes")

# A key stop that no route links to another key stop: take the busiest route through it and make that route's busiest
# other stop a key stop too, so the route (and the stop) can be used.
for u in sorted(uncovered):
    g = our[u]
    passing = [(sum(cnt.values()), key, cnt.most_common(1)[0][0]) for key, cnt in patterns.items() if g in cnt.most_common(1)[0][0]]
    if not passing:
        continue
    trips_, key, seq = max(passing)
    partner = max((x for x in seq if x != g), key=lambda x: stop_trips[x])
    add_key(partner)
    compressed, idx_in_seq = [], []
    for i, x in enumerate(seq):
        if x in key_ids and key_ids[x] not in compressed:
            compressed.append(key_ids[x])
            idx_in_seq.append(i)
    rid, dirn = key
    cand = {"key": key, "rid": rid, "number": display_number(routes[rid]["route_short_name"]), "seq": seq, "stops": compressed,
            "idx": idx_in_seq, "trips": sum(patterns[key].values())}
    cands.append(cand)
    if rid in chosen_ids:
        chosen[:] = [c for c in chosen if c["rid"] != rid]
        chosen_ids.discard(rid)
    choose(cand)
uncovered = set(our) - {x for c in chosen for x in c["stops"]}


def components():
    parent = {s: s for s in our}

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x
    for c in chosen:
        for a in c["stops"][1:]:
            parent[find(a)] = find(c["stops"][0])
    # walking transfers (<= 600 m) also connect stops, as in the route search
    ids = list(our)
    for i, a in enumerate(ids):
        sa = stops[our[a]]
        for b in ids[i + 1:]:
            sb = stops[our[b]]
            if hav(sa[1], sa[2], sb[1], sb[2]) <= 600:
                parent[find(a)] = find(b)
    groups = collections.defaultdict(set)
    for s in our:
        groups[find(s)].add(s)
    return sorted(groups.values(), key=len, reverse=True)


for _ in range(200):
    comps = components()
    if len(comps) <= 1 or len(chosen) >= MAX_ROUTES:
        break
    main = comps[0]
    linked = False
    for comp in comps[1:]:
        bridge = [c for c in cands if c["rid"] not in chosen_ids and set(c["stops"]) & comp and set(c["stops"]) & main]
        if bridge:
            choose(max(bridge, key=lambda c: c["trips"]))
            linked = True
            break
    if not linked:
        break
comps = components()
print("chosen routes:", len(chosen), "| uncovered key stops:", len(uncovered), "| components:", [len(c) for c in comps][:6])

# drop key stops no chosen route serves (they would be dead ends)
served_ids = {s for c in chosen for s in c["stops"]}
dead = [s for s in our if s not in served_ids]
for s in dead:
    if s in core:
        print("WARNING core stop not served:", s, core[s][0])
for s in dead:
    if s not in core:
        del key_ids[our[s]]
        del our[s]


# ── headways, times, fares ────────────────────────────────────────────────────────────────────────────────────────
def clock(m):
    m = int(round(m)) % (24 * 60)
    return f"{m // 60:02d}:{m % 60:02d}"


def headways(dep_list):
    d = sorted(dep_list)
    gaps_peak, gaps_off = [], []
    for a, b in zip(d, d[1:]):
        g = b - a
        if g <= 0 or g > 180:
            continue
        hour = (a % 1440) / 60
        (gaps_peak if (7 <= hour < 10 or 17 <= hour < 20) else gaps_off).append(g)
    all_gaps = gaps_peak + gaps_off
    off = statistics.median(gaps_off) if gaps_off else (statistics.median(all_gaps) if all_gaps else 60)
    peak = statistics.median(gaps_peak) if gaps_peak else off
    return max(3, min(120, round(off))), max(3, min(120, round(min(peak, off))))


wanted_pairs = collections.defaultdict(set)        # gtfs route id -> {(gtfs from, gtfs to)}
for c in chosen:
    ids = [our[s] for s in c["stops"] if s in our]
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            wanted_pairs[c["rid"]].add((ids[i], ids[j]))
            wanted_pairs[c["rid"]].add((ids[j], ids[i]))
fare_price = {r["fare_id"]: float(r["price"]) for r in rows("fare_attributes.txt")}
fares = collections.defaultdict(dict)
for r in rows("fare_rules.txt"):
    rid = r["route_id"]
    if rid in wanted_pairs and (r["origin_id"], r["destination_id"]) in wanted_pairs[rid]:
        fares[rid][(r["origin_id"], r["destination_id"])] = fare_price.get(r["fare_id"])

# Displayed numbers must be unique: a second variant of the same number shows its full BMTC short name (e.g. "104 KBS-IIHS").
seen_numbers = set()
for c in sorted(chosen, key=lambda c: -c["trips"]):
    if c["number"] in seen_numbers:
        c["number"] = routes[c["rid"]]["route_short_name"].strip().strip(".,;")
    k = 2
    base = c["number"]
    while c["number"] in seen_numbers:
        c["number"] = f"{base} ({k})"
        k += 1
    seen_numbers.add(c["number"])

out_routes = []
for i, c in enumerate(sorted(chosen, key=lambda c: (c["number"]))):
    stops_ours = [s for s in c["stops"] if s in our]
    if len(stops_ours) < 2:
        continue
    seq_times = times_of[(c["key"], c["seq"])]
    pos = {s: c["seq"].index(our[s]) for s in stops_ours}
    stop_minutes = [round(statistics.median(t[pos[s]] for t in seq_times), 1) for s in stops_ours]
    if any(b < a for a, b in zip(stop_minutes, stop_minutes[1:])):
        stop_minutes = None                              # loops / odd timings: fall back to the distance model
    off, peak = headways(deps[c["key"]])
    first, last = clock(min(deps[c["key"]])), clock(max(deps[c["key"]]))
    head_fwd = heads[c["key"]].most_common(1)[0][0]
    other = (c["rid"], "1" if c["key"][1] == "0" else "0")
    head_back = heads[other].most_common(1)[0][0] if heads.get(other) else stops[c["seq"][0]][0]
    rf = {}
    for a in stops_ours:
        for b in stops_ours:
            if a != b:
                p = fares[c["rid"]].get((our[a], our[b]))
                if p:
                    rf[f"{a}>{b}"] = int(p) if p == int(p) else p
    r = routes[c["rid"]]
    service = "AC (Vajra)" if "Vajra" in r["route_desc"] and "Vayu" not in r["route_desc"] else ("Airport (Vayu Vajra)" if "Vayu Vajra" in r["route_desc"] else "Ordinary")
    out_routes.append({
        "id": f"bm-{i + 1:03d}", "number": c["number"], "name": f'{c["number"]} — {r["route_long_name"].replace("⇔", "↔")}',
        "stops": stops_ours, "frequencyMinutes": off, "peakFrequencyMinutes": peak, "firstBus": first, "lastBus": last,
        "headsigns": {"forward": head_fwd, "backward": head_back}, "stopMinutes": stop_minutes, "fares": rf,
        "serviceType": service, "gtfsRouteId": c["rid"], "weekdayTrips": c["trips"],
    })

def nearest_place(lat, lng):
    return min(places, key=lambda p: hav(lat, lng, p["latitude"], p["longitude"]))["name"]


# Stop names: BMTC's own stop name. When it does not already name a locality (e.g. "Siemens", "Swabiman Park"), the
# nearest locality is added in brackets so riders know the area: "Siemens (Electronic City)". The same name twice
# (usually the two sides of one road) gets "(opposite side)" or the area.
def norm(x):
    return re.sub(r"[^a-z0-9]", "", x.lower())


def label_for(nm, lat, lng):
    near = sorted(((hav(lat, lng, p["latitude"], p["longitude"]), p["name"]) for p in places))
    if any(norm(name) in norm(nm) for d, name in near if d <= 3000):
        return nm
    d, name = near[0]
    return f"{nm} ({name})" if d <= 2500 else nm


out_stops = []
used = {}
for sid in sorted(our, key=lambda k: int(k.split("-")[1])):
    nm, lat, lng = stops[our[sid]]
    label = label_for(nm, lat, lng)
    if label in used:
        olat, olng = used[label]
        alt = f"{label} (opposite side)" if hav(lat, lng, olat, olng) <= 400 else f"{nm} ({nearest_place(lat, lng)})"
        k = 2
        candidate = alt
        while candidate in used:
            candidate = f"{alt} {k}"
            k += 1
        label = candidate
    used[label] = (lat, lng)
    out_stops.append({"id": sid, "name": label, "latitude": round(lat, 6), "longitude": round(lng, 6), "gtfsStopId": our[sid]})

# ── emit ──────────────────────────────────────────────────────────────────────────────────────────────────────────
def js(v):
    return json.dumps(v, ensure_ascii=False)


lines = ["""// ── Real BMTC bus network (generated — do not edit by hand) ─────────────────────────────────────────────────────
// Built by backend/scripts/build-bmtc-subset.py from the community BMTC GTFS feed (github.com/Vonter/bmtc-gtfs,
// ODbL-1.0; scraped from the Namma BMTC 2.0 app; feed version %s). REAL: bus numbers (as printed on the bus), route names,
// directions, stop names and positions, stop order, weekday first/last bus and headways, scheduled minutes between stops,
// stop-to-stop fares. CHOSEN HERE: which stops and routes TransitSwap keeps (see the script). APPROXIMATE: timings — the
// feed's own README says the app's timetables are inaccurate.
import type { BusStop, BusRoute } from "./transitData"
""" % (z.read("feed_info.txt").decode().splitlines()[1].split(",")[5])]
lines.append("export const BMTC_SOURCE = " + js("BMTC routes, stops and timetables: community GTFS feed github.com/Vonter/bmtc-gtfs (ODbL-1.0), from the Namma BMTC 2.0 app; timings approximate") + "\n")
# Localities that have no BMTC stop at all (in the whole feed) within 1.2 km — honest gaps, reached by auto.
no_stop = []
for p in places:
    d = min(hav(p["latitude"], p["longitude"], stops[x][1], stops[x][2]) for x in served)
    if d > 1200:
        no_stop.append({"name": p["name"], "nearestBmtcStopM": round(d)})
lines.append("/** Localities with no BMTC stop (anywhere in BMTC's own data) within 1.2 km; riders reach transit by auto. */")
lines.append("export const BMTC_LOCALITIES_WITHOUT_STOP: Array<{ name: string; nearestBmtcStopM: number }> = " + js(no_stop) + "\n")
lines.append("export const BMTC_BUS_STOPS: BusStop[] = [")
for s in out_stops:
    lines.append(f'  {{ id: "{s["id"]}", name: {js(s["name"])}, latitude: {s["latitude"]}, longitude: {s["longitude"]}, routes: [], gtfsStopId: "{s["gtfsStopId"]}" }},')
lines.append("]\n")
lines.append("export const BMTC_BUS_ROUTES: BusRoute[] = [")
for r in out_routes:
    lines.append("  " + js(r) + ",")
lines.append("]\n")
open(OUT, "w", encoding="utf-8").write("\n".join(lines))
cov_missing = [p["name"] for p in places if not any(hav(p["latitude"], p["longitude"], s["latitude"], s["longitude"]) <= 1200 for s in out_stops)
                                                                            and not any(hav(p["latitude"], p["longitude"], m[1], m[2]) <= 1200 for m in metro.values())]
print(f"written {OUT}: {len(out_stops)} stops, {len(out_routes)} routes, {sum(1 for r in out_routes if r['fares'])} with fares, "
      f"{sum(1 for r in out_routes if r['stopMinutes'])} with scheduled times; localities not within 1.2 km of a stop/station: {cov_missing}")
print("size KB", round(os.path.getsize(OUT) / 1024))
kum = [r for r in out_routes if any("Kumbalagodu" in next(s["name"] for s in out_stops if s["id"] == x) for x in r["stops"])]
print("routes at Kumbalagodu:", [(r["number"], r["headsigns"]["forward"], r["frequencyMinutes"]) for r in kum])
