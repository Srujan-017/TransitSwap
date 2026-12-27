# -*- coding: utf-8 -*-
"""
Builds backend/src/data/lineShapes.json: the road each bus really follows and the track each metro line really follows.

Until now a bus leg was drawn (and checked for flooding) as a straight line between a few stops, or as whatever road the
driving router would take, which is not the road the bus takes. BMTC's feed has the real road shape of every trip.

  bus    BMTC GTFS feed (scripts/data/raw/bmtc/bmtc.zip): shapes.txt, cut at each of our stops with the distances in
         stop_times.txt (shape_dist_traveled). Shapes come from the community feed, so they are BMTC's published road
         shapes, not a survey.
  metro  OpenStreetMap track (scripts/data/raw/osm/overpass_metro_tracks.json, query_tracks.overpassql, fetched
         2026-12-27, ODbL), cut at the point of the track nearest to each station.

Each leg between two neighbouring stops is one encoded polyline (Google's format, 5 decimals), simplified to 10 m. A leg
is null when BMTC's road shape does not come within 150 m of its own stop (the feed contradicts itself there): the app then
draws that leg as before instead of showing a road we know is wrong.

  python backend/scripts/build-line-shapes.py
"""
import collections
import csv
import io
import json
import math
import os
import re
import sys
import zipfile

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "src", "data")
RAW = os.path.join(HERE, "data", "raw")
OUT = os.path.join(DATA, "lineShapes.json")
TOLERANCE_M = 10
MAX_STOP_GAP_M = 150
LINE_RELATIONS = {"PURPLE": 1798771, "GREEN": 7842287, "YELLOW": 19421944, "PINK": 21817260}


def hav(a, b):
    r = math.pi / 180
    x = math.sin((b[0] - a[0]) * r / 2) ** 2 + math.cos(a[0] * r) * math.cos(b[0] * r) * math.sin((b[1] - a[1]) * r / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(x))


def length(points):
    return sum(hav(points[i], points[i + 1]) for i in range(len(points) - 1))


def flat(p, origin):
    """Metres east and north of `origin` (accurate enough inside one city)."""
    return ((p[1] - origin[1]) * 111320 * math.cos(origin[0] * math.pi / 180), (p[0] - origin[0]) * 110540)


def off_line(p, a, b):
    """Distance in metres from p to the segment a-b, and how far along the segment (0..1) the nearest point is."""
    (px, py), (bx, by) = flat(p, a), flat(b, a)
    size = bx * bx + by * by
    t = 0 if size == 0 else max(0, min(1, (px * bx + py * by) / size))
    return math.hypot(px - t * bx, py - t * by), t


def simplify(points):
    """Douglas-Peucker: drops points that lie within TOLERANCE_M of the line through their neighbours."""
    if len(points) <= 2:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        lo, hi = stack.pop()
        worst, at = 0, None
        for i in range(lo + 1, hi):
            d, _ = off_line(points[i], points[lo], points[hi])
            if d > worst:
                worst, at = d, i
        if worst > TOLERANCE_M:
            keep[at] = True
            stack += [(lo, at), (at, hi)]
    return [p for p, k in zip(points, keep) if k]


def simplify_line(points):
    """Simplified, but never more than 5% shorter: where a bus doubles back along the same road, both ways are kept."""
    short = simplify(points)
    if len(points) <= 3 or length(short) >= 0.95 * length(points):
        return short
    middle = len(points) // 2
    return simplify_line(points[: middle + 1])[:-1] + simplify_line(points[middle:])


def encode(points):
    out, last = [], (0, 0)
    for lat, lng in points:
        now = (round(lat * 1e5), round(lng * 1e5))
        for value in (now[0] - last[0], now[1] - last[1]):
            value = ~(value << 1) if value < 0 else value << 1
            while value >= 0x20:
                out.append(chr((0x20 | (value & 0x1F)) + 63))
                value >>= 5
            out.append(chr(value + 63))
        last = now
    return "".join(out)


def cut(points, along, start, end):
    """The part of a line between two distances along it (`along[i]` = distance of points[i])."""
    def at(distance):
        for i in range(len(points) - 1):
            if along[i] <= distance <= along[i + 1]:
                span = along[i + 1] - along[i]
                t = 0 if span == 0 else (distance - along[i]) / span
                return tuple(points[i][k] + (points[i + 1][k] - points[i][k]) * t for k in (0, 1))
        return points[0] if distance < along[0] else points[-1]
    inside = [p for p, d in zip(points, along) if start < d < end]
    return [at(start), *inside, at(end)]


# ── our routes and stops ───────────────────────────────────────────────────────────────────────────────────────────
source = open(os.path.join(DATA, "transitDataBmtc.ts"), encoding="utf-8").read()
stop_gtfs = {m.group(1): (m.group(4), (float(m.group(2)), float(m.group(3)))) for m in
             re.finditer(r'\{ id: "(b-\d+)", name: "[^"]+", latitude: ([\d.]+), longitude: ([\d.]+), routes: \[\], gtfsStopId: "([^"]+)"', source)}
our_routes = [json.loads(line.rstrip(",")) for line in (raw.strip() for raw in source.splitlines()) if line.startswith('{"id": "bm-')]
print("our routes:", len(our_routes), "| our stops:", len(stop_gtfs))

# ── BMTC's trips, stops along them, and road shapes (only for our routes) ──────────────────────────────────────────
feed = zipfile.ZipFile(os.path.join(RAW, "bmtc", "bmtc.zip"))


def rows(name):
    return csv.reader(io.TextIOWrapper(feed.open(name), encoding="utf-8"))


def table(name, *wanted):
    reader = rows(name)
    header = next(reader)
    at = [header.index(w) for w in wanted]
    for row in reader:
        yield [row[i] for i in at]


wanted_routes = {r["gtfsRouteId"] for r in our_routes}
trip_of = {}
for route_id, trip_id, shape_id in table("trips.txt", "route_id", "trip_id", "shape_id"):
    if route_id in wanted_routes:
        trip_of[trip_id] = (route_id, shape_id)
trip_stops = collections.defaultdict(list)
for trip_id, seq, stop_id, dist in table("stop_times.txt", "trip_id", "stop_sequence", "stop_id", "shape_dist_traveled"):
    if trip_id in trip_of:
        trip_stops[trip_id].append((int(seq), stop_id, float(dist or "nan")))
patterns = collections.defaultdict(collections.Counter)
for trip_id, stops in trip_stops.items():
    stops.sort()
    route_id, shape_id = trip_of[trip_id]
    patterns[route_id][(shape_id, tuple((s, d) for _, s, d in stops))] += 1


def stops_along(route, pattern):
    """Distances of our stops along this pattern, or None when they are not all on it, in order."""
    found, i = [], 0
    for stop_id in route["stops"]:
        gtfs = stop_gtfs[stop_id][0]
        while i < len(pattern) and pattern[i][0] != gtfs:
            i += 1
        if i == len(pattern) or math.isnan(pattern[i][1]):
            return None
        found.append(pattern[i][1])
    return found


chosen, missing = {}, []
for route in our_routes:
    for (shape_id, pattern), _ in patterns[route["gtfsRouteId"]].most_common():
        along = stops_along(route, pattern)
        if along and all(b > a for a, b in zip(along, along[1:])):
            chosen[route["id"]] = (route, shape_id, along)
            break
    else:
        missing.append(route["number"])
wanted_shapes = {shape_id for _, shape_id, _ in chosen.values()}
shape_points = collections.defaultdict(list)
for shape_id, lat, lng, seq, dist in table("shapes.txt", "shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence", "shape_dist_traveled"):
    if shape_id in wanted_shapes:
        shape_points[shape_id].append((int(seq), float(lat), float(lng), float(dist or "nan")))
print("routes with a stop pattern:", len(chosen), "| without:", missing, "| shapes read:", len(shape_points))

# GTFS leaves the unit of shape_dist_traveled open; this feed uses metres. Checked against the measured length below.
ratios = []
dropped = []
bus = {}
worst_stop = (0, "")
for route_id, (route, shape_id, along) in chosen.items():
    points = sorted(shape_points[shape_id])
    line = [(p[1], p[2]) for p in points]
    measured = [0.0]
    for i in range(len(line) - 1):
        measured.append(measured[-1] + hav(line[i], line[i + 1]))
    stated = [p[3] for p in points]
    unit = measured[-1] / stated[-1] if stated[-1] else float("nan")
    ratios.append(unit)
    legs, metres = [], []
    for (from_id, start), (to_id, end) in zip(zip(route["stops"], along), list(zip(route["stops"], along))[1:]):
        part = cut(line, stated, start, end)
        gap = max(hav(part[0], stop_gtfs[from_id][1]), hav(part[-1], stop_gtfs[to_id][1]))
        if gap > MAX_STOP_GAP_M:
            dropped.append(f"{route['number']} {from_id}>{to_id} ({gap:.0f} m off)")
            legs.append(None)
        else:
            worst_stop = max(worst_stop, (gap, f"{route['number']} {from_id}>{to_id}"))
            legs.append(encode(simplify_line(part)))
        metres.append(round(end - start))
    bus[route_id] = {"legs": legs, "metres": metres}
assert 0.9 < min(ratios) and max(ratios) < 1.1, "shape_dist_traveled is not in metres"
print("legs without a usable shape:", len(dropped), dropped)
print(f"measured / stated length: {min(ratios):.3f} to {max(ratios):.3f} | farthest a leg ends from its stop: {worst_stop[0]:.0f} m ({worst_stop[1]})")

# ── metro track ────────────────────────────────────────────────────────────────────────────────────────────────────
network = json.load(open(os.path.join(DATA, "metroNetwork.json"), encoding="utf-8"))
osm = json.load(open(os.path.join(RAW, "osm", "overpass_metro_tracks.json"), encoding="utf-8"))
ways = {e["id"]: e for e in osm["elements"] if e["type"] == "way"}
relations = {e["id"]: e for e in osm["elements"] if e["type"] == "relation"}
position = {sid: (s["latitude"], s["longitude"]) for sid, s in network["stations"].items()}
metro, worst_station = {}, (0, "")
for line_id, stations in network["lines"].items():
    members = [ways[m["ref"]] for m in relations[LINE_RELATIONS[line_id]]["members"] if m["type"] == "way" and m["ref"] in ways]
    track, last_node = [], None
    for index, way in enumerate(members):
        nodes, points = way["nodes"], [(g["lat"], g["lon"]) for g in way["geometry"]]
        if last_node is None:
            following = members[index + 1]["nodes"] if index + 1 < len(members) else []
            flip = nodes[0] in (following[:1] + following[-1:])
        else:
            flip = nodes[-1] == last_node
        if flip:
            nodes, points = nodes[::-1], points[::-1]
        track += points if not track else points[1:]
        last_node = nodes[-1]
    along = [0.0]
    for i in range(len(track) - 1):
        along.append(along[-1] + hav(track[i], track[i + 1]))
    if hav(track[0], position[stations[0]]) > hav(track[-1], position[stations[0]]):
        track, along = track[::-1], [along[-1] - d for d in along[::-1]]
    stops = []
    for station_id in stations:
        best = min(((*off_line(position[station_id], track[i], track[i + 1]), i) for i in range(len(track) - 1)), key=lambda x: x[0])
        stops.append(along[best[2]] + best[1] * (along[best[2] + 1] - along[best[2]]))
        if best[0] > worst_station[0]:
            worst_station = (best[0], station_id)
    assert all(b > a for a, b in zip(stops, stops[1:])), (line_id, "stations out of order along the track")
    for (a, start), (b, end) in zip(zip(stations, stops), list(zip(stations, stops))[1:]):
        metro[f"{a}>{b}"] = encode(simplify_line(cut(track, along, start, end)))
print(f"metro hops: {len(metro)} | farthest a station is from the track: {worst_station[0]:.0f} m ({worst_station[1]})")

with open(OUT, "w", encoding="utf-8", newline="\n") as f:
    json.dump({
        "source": {
            "bus": "BMTC road shapes: community GTFS feed github.com/Vonter/bmtc-gtfs (ODbL-1.0)",
            "metro": "Metro track: OpenStreetMap contributors (ODbL), fetched 2026-12-27",
            "toleranceMetres": TOLERANCE_M,
        },
        "bus": bus,
        "metro": metro,
    }, f, ensure_ascii=False, separators=(",", ":"))
    f.write("\n")
print("wrote", os.path.relpath(OUT, os.path.join(HERE, "..", "..")), round(os.path.getsize(OUT) / 1024), "KB")
