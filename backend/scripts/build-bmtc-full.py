# -*- coding: utf-8 -*-
"""
Builds backend/src/data/bmtcFull.json: BMTC's whole timetable in a compact form (upgrade plan, task 18). Source: the community BMTC GTFS
feed (github.com/Vonter/bmtc-gtfs, ODbL-1.0, from the Namma BMTC 2.0 app), the same one build-bmtc-subset.py uses.

Kept as published: every stop, bus number, stop order, departure and stop-to-stop fare. Nearly every trip along the
same stops takes the same time in the feed, so a pattern needs one list of minutes (the few that differ are patterns of their own). The feed's README says the timetables are inaccurate: times are approximate.
Fares: one character per pair of stops (its place in "prices", from code 35), and "!" where BMTC gives no fare.

  python -I backend/scripts/build-bmtc-full.py     (needs backend/scripts/data/raw/bmtc/bmtc.zip; about a minute)
"""
import base64
import collections
import csv
import gzip
import io
import json
import os
import sys
import zipfile

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "src", "data", "bmtcFull.json")
z = zipfile.ZipFile(os.path.join(HERE, "data", "raw", "bmtc", "bmtc.zip"))


def rows(name):
    reader = csv.reader(io.TextIOWrapper(z.open(name), encoding="utf-8"))
    head = next(reader)
    return head, reader


def table(name):
    head, reader = rows(name)
    return [dict(zip(head, r)) for r in reader]


def minutes(clock):
    h, m, s = (int(x) for x in clock.split(":"))
    return h * 60 + m + s / 60


routes = {r["route_id"]: r for r in table("routes.txt")}
trips = {r["trip_id"]: r for r in table("trips.txt")}
stop_rows = {r["stop_id"]: r for r in table("stops.txt")}
trip_stops = collections.defaultdict(list)
for trip, arrival, _, stop, seq, *_ in rows("stop_times.txt")[1]:
    trip_stops[trip].append((int(seq), stop, minutes(arrival)))

# One pattern: a route, a direction, an order of stops and the minutes between them (in tenths).
patterns = collections.defaultdict(lambda: {"deps": collections.defaultdict(set), "heads": collections.Counter()})
timings = collections.defaultdict(list)     # the different timings seen along the same stops


def timing(line, times):
    """The timing already seen that differs by at most half a minute at every stop, or this one."""
    for seen in timings[line]:
        if max(abs(a - b) for a, b in zip(seen, times)) <= 5:
            return seen
    timings[line].append(times)
    return times


for trip, visits in trip_stops.items():
    visits.sort()
    t = trips[trip]
    start = visits[0][2]
    line = (t["route_id"], t["direction_id"], tuple(s for _, s, _ in visits))
    p = patterns[(*line, timing(line, tuple(round((m - start) * 10) for _, _, m in visits)))]
    p["deps"][t["service_id"].split(":")[1]].add(round(start))
    p["heads"][t["trip_headsign"].strip()] += 1

price = {r["fare_id"]: float(r["price"]) for r in table("fare_attributes.txt")}
prices = sorted(set(price.values()))
code = {fare: chr(35 + prices.index(value)) for fare, value in price.items()}
assert len(prices) < 220, len(prices)  # one Latin-1 character each
by_route = collections.defaultdict(dict)
for fare, route, a, b, *_ in rows("fare_rules.txt")[1]:
    by_route[route][(a, b)] = code[fare]

keys = sorted(patterns, key=lambda k: (routes[k[0]]["route_short_name"], k))
stop_ids = sorted({s for k in keys for s in k[2]})
stop_at = {s: i for i, s in enumerate(stop_ids)}
route_ids = sorted({k[0] for k in keys})
route_at = {r: i for i, r in enumerate(route_ids)}
missing = pairs = 0
out = []
for key in keys:
    route, _, seq, times = key
    p = patterns[key]
    fares = by_route[route]
    line = []
    for i, a in enumerate(seq):
        for b in seq[i + 1:]:
            c = fares.get((a, b)) or fares.get((b, a)) or "!"
            pairs += 1
            missing += c == "!"
            line.append(c)
    out.append({
        "r": route_at[route],
        "h": p["heads"].most_common(1)[0][0],
        "s": [stop_at[s] for s in seq],
        "t": [b - a for a, b in zip((0,) + times, times)],
        "d": {days: sorted(d) for days, d in sorted(p["deps"].items())},
        "f": "".join(line),
    })

network = {
    "prices": prices,
    "stops": [[s, stop_rows[s]["stop_name"].strip(), round(float(stop_rows[s]["stop_lat"]) * 1e5), round(float(stop_rows[s]["stop_lon"]) * 1e5)] for s in stop_ids],
    "routes": [[r, routes[r]["route_short_name"].strip(), routes[r]["route_long_name"].strip(), routes[r]["route_desc"].strip()] for r in route_ids],
    "patterns": out,
}
packed = gzip.compress(json.dumps(network, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9, mtime=0)
with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    json.dump({
        "source": "BMTC routes, stops, timetable and fares: community GTFS feed github.com/Vonter/bmtc-gtfs (ODbL-1.0), from the Namma BMTC 2.0 app; times approximate",
        "builtBy": "backend/scripts/build-bmtc-full.py",
        "format": "gzip, base64",
        "stops": len(stop_ids), "routes": len(route_ids), "patterns": len(out), "trips": len(trip_stops),
        "stopPairs": pairs, "stopPairsWithoutFare": missing,
        "data": base64.b64encode(packed).decode("ascii"),
    }, f, indent=1)
print(f"{len(stop_ids)} stops, {len(route_ids)} routes, {len(out)} patterns, {len(trip_stops)} trips; {missing} of {pairs} stop pairs have no fare ({100 * missing / pairs:.1f}%); {os.path.getsize(OUT) / 1e6:.2f} MB")
