# -*- coding: utf-8 -*-
"""
Generates backend/src/data/transitDataUrban.ts: the additive Bengaluru Urban extension of the seeded network.

  1. Metro: the real Purple Line western extension (Rajarajeshwari Nagar ... Challaghatta) and the real Green Line
     southern extension (Banashankari ... Silk Institute), appended after the existing terminals.
  2. Bus: a greedy set-cover over the 221-locality gazetteer places a "<Locality> Bus Stop" wherever a locality is more
     than 1.2 km from every existing stop/station, then connects them with radial feeder routes from the nearest hub.

All coordinates are approximate and every stop, route, frequency and timetable is synthetic (like the existing seed).
Run:  python backend/scripts/build-urban-network.py
"""
import json
import math
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "src", "data")
COVER_M = 1200.0


def hav(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    d = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371000.0 * 2 * math.asin(math.sqrt(d))


def bearing(a, b):
    la1, la2 = math.radians(a[0]), math.radians(b[0])
    dlo = math.radians(b[1] - a[1])
    y = math.sin(dlo) * math.cos(la2)
    x = math.cos(la1) * math.sin(la2) - math.sin(la1) * math.cos(la2) * math.cos(dlo)
    return (math.degrees(math.atan2(y, x)) + 360) % 360


places = json.load(open(os.path.join(DATA, "bengaluruUrbanPlaces.json"), encoding="utf-8"))["places"]
ext = json.load(open(os.path.join(HERE, "metro_extension_coordinates.json"), encoding="utf-8"))
src = open(os.path.join(DATA, "transitData.ts"), encoding="utf-8").read()
existing = {}   # id -> (name, lat, lng)
for m in re.finditer(r'\{ id: "((?:pl|gl|yl|b)-\d+)", name: "([^"]+)",\s*latitude: ([\d.]+), longitude: ([\d.]+)', src):
    existing[m.group(1)] = (m.group(2), float(m.group(3)), float(m.group(4)))
assert len(existing) == 91, len(existing)
assert "pl-18" not in existing

# ---- metro extension ----------------------------------------------------------------------------------------------
def lerp(a, b, t):
    return (round(a[0] + (b[0] - a[0]) * t, 5), round(a[1] + (b[1] - a[1]) * t, 5))

rrn, kbt = tuple(ext["Rajarajeshwari Nagar"]), tuple(ext["Kengeri Bus Terminal"])
purple = [  # (name, coords, hasAutoHub)   real order along the line; Jnanabharathi/Pattanagere interpolated (approximate)
    ("Rajarajeshwari Nagar", rrn, True),
    ("Jnanabharathi", lerp(rrn, kbt, 1 / 3), False),
    ("Pattanagere", lerp(rrn, kbt, 2 / 3), False),
    ("Kengeri Bus Terminal", kbt, True),
    ("Kengeri", tuple(ext["Kengeri"]), True),
    ("Challaghatta", tuple(ext["Challaghatta"]), True),
]
green = [   # along Kanakapura Road; Banashankari and JP Nagar are placed on the road (approximate)
    ("Banashankari", (12.9155, 77.5738), True),
    ("JP Nagar", (12.9065, 77.5733), True),
    ("Yelachenahalli", tuple(ext["Yelachenahalli"]), True),
    ("Konanakunte Cross", tuple(ext["Konanakunte Cross"]), False),
    ("Doddakallasandra", tuple(ext["Doddakallasandra"]), False),
    ("Vajarahalli", tuple(ext["Vajarahalli"]), False),
    ("Thalaghattapura", tuple(ext["Thalaghattapura"]), False),
    ("Silk Institute", tuple(ext["Silk Institute"]), True),
]
metro = []   # (id, name, lat, lng, line, auto)
for i, (n, c, auto) in enumerate(purple):
    metro.append((f"pl-{18 + i}", f"{n} Metro", c[0], c[1], "PURPLE", auto))
for i, (n, c, auto) in enumerate(green):
    metro.append((f"gl-{15 + i}", f"{n} Metro", c[0], c[1], "GREEN", auto))
purple_ids = [m[0] for m in metro if m[4] == "PURPLE"]
green_ids = [m[0] for m in metro if m[4] == "GREEN"]

points = {k: (v[1], v[2]) for k, v in existing.items()}
for m in metro:
    points[m[0]] = (m[2], m[3])

# ---- colocated hub bus stops at the new/terminal metro stations ----------------------------------------------------
stops = []   # [id, name, lat, lng]
next_b = 51
hub_ids = ["b-03", "b-01", "b-15", "b-34", "b-24", "b-49", "b-16", "b-20", "b-40", "b-07", "b-46", "b-45", "b-13",
           "b-27", "b-36", "b-47", "b-50", "b-23", "b-42", "b-17", "b-08", "b-26", "b-25", "b-19", "b-44"]
for sid, label in (("pl-18", "Rajarajeshwari Nagar"), ("pl-23", "Challaghatta"), ("gl-15", "Banashankari"), ("gl-16", "JP Nagar"),
                   ("gl-22", "Silk Institute"), ("yl-10", "Bommasandra"), ("gl-01", "Madavara")):
    lat, lng = points[sid]
    bid = f"b-{next_b}"
    next_b += 1
    stops.append([bid, f"{label} Metro Bus Stop", round(lat + 0.0003, 5), round(lng + 0.0003, 5)])
    points[bid] = (stops[-1][2], stops[-1][3])
    hub_ids.append(bid)

# ---- set cover over the gazetteer ----------------------------------------------------------------------------------
existing_names = {v[0].lower() for v in existing.values()} | {m[1].lower() for m in metro} | {s[1].lower() for s in stops}
def nearest(c):
    return min(hav(c, p) for p in points.values())

uncovered = [p for p in places if nearest((p["latitude"], p["longitude"])) > COVER_M]
print("uncovered before bus stops:", len(uncovered), "of", len(places))
new_stops = []
while uncovered:
    best = None
    for cand in uncovered:
        cc = (cand["latitude"], cand["longitude"])
        gain = sum(1 for q in uncovered if hav(cc, (q["latitude"], q["longitude"])) <= COVER_M)
        key = (gain, nearest(cc))
        if best is None or key > best[0]:
            best = (key, cand)
    cand = best[1]
    cc = (cand["latitude"], cand["longitude"])
    name = f'{cand["name"]} Bus Stop'
    bid = f"b-{next_b}"
    next_b += 1
    assert name.lower() not in existing_names, name
    existing_names.add(name.lower())
    new_stops.append([bid, name, cand["latitude"], cand["longitude"]])
    points[bid] = cc
    uncovered = [q for q in uncovered if hav(cc, (q["latitude"], q["longitude"])) > COVER_M]
stops += new_stops
print("new bus stops (incl. metro hubs):", len(stops))

# ---- feeder routes -------------------------------------------------------------------------------------------------
by_hub = {}
for s in new_stops:
    c = (s[2], s[3])
    h = min(hub_ids, key=lambda hid: hav(c, points[hid]))
    by_hub.setdefault(h, []).append(s)

def short(name):
    return re.sub(r" (Bus Stop|Bus Stand|Bus Station)$", "", name)

names_of = {k: v[0] for k, v in existing.items()}
names_of.update({s[0]: s[1] for s in stops})
routes = []
SECTOR = 45
MAXSTOPS = 7
for h in sorted(by_hub, key=lambda x: int(x.split("-")[1])):
    hp = points[h]
    sectors = {}
    for s in by_hub[h]:
        sectors.setdefault(int(bearing(hp, (s[2], s[3])) // SECTOR), []).append(s)
    # merge a lone-stop sector into the neighbouring sector when that one has room (fewer, longer routes)
    keys = sorted(sectors)
    for k in keys:
        if len(sectors[k]) == 1:
            for nb in ((k + 1) % 8, (k - 1) % 8):
                if nb in sectors and len(sectors[nb]) < MAXSTOPS and nb != k:
                    sectors[nb] += sectors.pop(k)
                    break
    for k in sorted(sectors):
        chain = sorted(sectors[k], key=lambda s: hav(hp, (s[2], s[3])))
        for i in range(0, len(chain), MAXSTOPS):
            part = chain[i:i + MAXSTOPS]
            far = hav(hp, (part[-1][2], part[-1][3]))
            if far <= 6000:
                freq, peak = 15, 10
            elif far <= 12000:
                freq, peak = 20, 12
            else:
                freq, peak = 30, 20
            routes.append({"hub": h, "stops": [h] + [s[0] for s in part], "freq": freq, "peak": peak, "last": part[-1][1]})
print("feeder routes:", len(routes))

# ---- emit ----------------------------------------------------------------------------------------------------------
out = []
out.append("""// ── Bengaluru Urban coverage extension (generated — do not edit by hand) ────────────────────────────────────
// Produced by backend/scripts/build-urban-network.py from the 221-locality gazetteer (bengaluruUrbanPlaces.json, real
// OpenStreetMap place names/centres). Everything here is SEEDED / SYNTHETIC in the same way as the rest of
// transitData.ts: the metro stations are the real Purple Line (Rajarajeshwari Nagar-Challaghatta) and Green Line
// (Banashankari-Silk Institute) extensions with approximate coordinates; each bus stop sits at the centre of a
// locality that was more than 1.2 km from every earlier stop; the feeder routes are generated radial chains from
// the nearest hub. Route numbers (UF-nn), frequencies and timetables are invented, not BMTC data.
import type { MetroStation, BusStop, BusRoute } from "./transitData"
""")
out.append("export const URBAN_PURPLE_STATION_IDS: string[] = " + json.dumps(purple_ids) + "\n")
out.append("export const URBAN_GREEN_STATION_IDS: string[] = " + json.dumps(green_ids) + "\n")
out.append("export const URBAN_METRO_STATIONS: MetroStation[] = [")
for m in metro:
    out.append(f'  {{ id: "{m[0]}", name: "{m[1]}", latitude: {m[2]}, longitude: {m[3]}, line: "{m[4]}", hasAutoHub: {str(m[5]).lower()} }},')
out.append("]\n")
out.append("export const URBAN_BUS_STOPS: BusStop[] = [")
for s in stops:
    out.append(f'  {{ id: "{s[0]}", name: "{s[1]}", latitude: {s[2]}, longitude: {s[3]}, routes: [] }},')
out.append("]\n")
out.append("export const URBAN_BUS_ROUTES: BusRoute[] = [")
for i, r in enumerate(routes):
    rid, num = f"R{21 + i}", f"UF-{i + 1:02d}"
    nm = f"{num} — {short(names_of[r['hub']])} ↔ {short(r['last'])} (Bengaluru Urban feeder)"
    out.append(f'  {{ id: "{rid}", name: "{nm}", number: "{num}", stops: {json.dumps(r["stops"])}, frequencyMinutes: {r["freq"]}, peakFrequencyMinutes: {r["peak"]} }},')
out.append("]\n")
open(os.path.join(DATA, "transitDataUrban.ts"), "w", encoding="utf-8").write("\n".join(out))
print("written; stops", len(stops), "routes", len(routes), "metro", len(metro))
