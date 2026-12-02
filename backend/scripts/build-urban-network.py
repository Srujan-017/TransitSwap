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
# Real positions from OpenStreetMap when available (scripts/build-metro-facilities.py); the values above are the fallback.
osm_path = os.path.join(DATA, "metroStationsOsm.json")
if os.path.exists(osm_path):
    osm = json.load(open(osm_path, encoding="utf-8"))["stations"]
    metro = [(m[0], m[1], osm[m[0]]["latitude"], osm[m[0]]["longitude"], m[4], m[5]) if m[0] in osm else m for m in metro]
purple_ids = [m[0] for m in metro if m[4] == "PURPLE"]
green_ids = [m[0] for m in metro if m[4] == "GREEN"]

points = {k: (v[1], v[2]) for k, v in existing.items()}
for m in metro:
    points[m[0]] = (m[2], m[3])

# Bus stops and routes for the localities used to be generated here (synthetic "<Locality> Bus Stop" + UF-nn feeders).
# They are replaced by the REAL BMTC network — see build-bmtc-subset.py — so this script now emits the metro extension only.

# ---- emit ----------------------------------------------------------------------------------------------------------
out = []
out.append("""// ── Bengaluru Urban coverage extension (generated — do not edit by hand) ────────────────────────────────────
// Produced by backend/scripts/build-urban-network.py: the real Purple Line (Rajarajeshwari Nagar-Challaghatta) and
// Green Line (Banashankari-Silk Institute) extensions, with approximate coordinates. (Buses for the localities come
// from the real BMTC network in transitDataBmtc.ts.)
import type { MetroStation } from "./transitData"
""")
out.append("export const URBAN_PURPLE_STATION_IDS: string[] = " + json.dumps(purple_ids) + "\n")
out.append("export const URBAN_GREEN_STATION_IDS: string[] = " + json.dumps(green_ids) + "\n")
out.append("export const URBAN_METRO_STATIONS: MetroStation[] = [")
for m in metro:
    out.append(f'  {{ id: "{m[0]}", name: "{m[1]}", latitude: {m[2]}, longitude: {m[3]}, line: "{m[4]}", hasAutoHub: {str(m[5]).lower()} }},')
out.append("]\n")
open(os.path.join(DATA, "transitDataUrban.ts"), "w", encoding="utf-8").write("\n".join(out))
print("written; metro", len(metro))
