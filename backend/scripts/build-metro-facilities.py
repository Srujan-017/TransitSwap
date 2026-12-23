# -*- coding: utf-8 -*-
"""
Builds backend/src/data/metroStationsOsm.json: the REAL position and mapped accessibility facilities of every Namma Metro
station in the network, from OpenStreetMap (ODbL), fetched with one Overpass API query (scripts/data/raw/osm/).

Per station: the OSM station's position (node, or way centre); its wheelchair=* tag; lifts (highway=elevator) and
escalators (highway=steps + conveying=*) mapped within 250 m; subway entrances within 300 m; toilets tagged
toilets:wheelchair=yes within 300 m. OSM coverage is good but not complete: a lift that is not mapped is "not mapped",
not "absent", and the app says so.

  python backend/scripts/build-metro-facilities.py
"""
import json
import math
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "src", "data")
RAW = os.path.join(HERE, "data", "raw", "osm", "overpass_metro.json")
FETCHED = "2026-12-02"


def hav(a, b, c, d):
    r = math.pi / 180
    x = math.sin((c - a) * r / 2) ** 2 + math.cos(a * r) * math.cos(c * r) * math.sin((d - b) * r / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(x))


def pos(e):
    return (e["lat"], e["lon"]) if "lat" in e else (e["center"]["lat"], e["center"]["lon"])


def norm(x):
    return re.sub(r"[^a-z0-9]", "", x.lower())


els = json.load(open(RAW, encoding="utf-8"))["elements"]
# Every station of the complete network (scripts/build-metro-network.py), by the name OSM gives it.
id_to_real = {sid: st["osmName"] for sid, st in json.load(open(os.path.join(DATA, "metroNetwork.json"), encoding="utf-8"))["stations"].items()}
stations = [e for e in els if e.get("tags", {}).get("railway") == "station"]
lifts = [pos(e) for e in els if e.get("tags", {}).get("highway") == "elevator"]
escalators = [pos(e) for e in els if e.get("tags", {}).get("conveying")]
entrances = [pos(e) for e in els if e.get("tags", {}).get("railway") == "subway_entrance"]
toilets = [pos(e) for e in els if e.get("tags", {}).get("toilets:wheelchair") == "yes"]

out = {}
for sid, real in sorted(id_to_real.items()):
    named = [e for e in stations if norm(e["tags"].get("name", "")) == norm(real)]
    if not named:
        named = [e for e in stations if norm(real) in norm(e["tags"].get("name", "")) or norm(e["tags"].get("name", "")) in norm(real)]
    assert named, f"no OSM station for {sid} {real}"
    node = next((e for e in named if e["type"] == "node"), named[0])
    lat, lon = pos(node)
    wheelchair = next((e["tags"]["wheelchair"] for e in named if "wheelchair" in e["tags"]), None)
    near = lambda pts, m: sum(1 for p in pts if hav(lat, lon, p[0], p[1]) <= m)  # noqa: E731
    out[sid] = {"osmName": node["tags"].get("name"), "latitude": round(lat, 6), "longitude": round(lon, 6), "wheelchair": wheelchair,
                "lifts": near(lifts, 250), "escalators": near(escalators, 250), "entrances": near(entrances, 300),
                "accessibleToilets": near(toilets, 300)}

json.dump({"source": "OpenStreetMap contributors (ODbL), Overpass API query of Bengaluru metro stations, lifts, escalators, "
                     "entrances and wheelchair toilets", "license": "ODbL-1.0", "fetched": FETCHED, "stations": out},
          open(os.path.join(DATA, "metroStationsOsm.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(out), "stations;",
      sum(1 for s in out.values() if s["wheelchair"] == "yes"), "wheelchair=yes;",
      sum(1 for s in out.values() if s["lifts"]), "with lifts mapped;",
      sum(1 for s in out.values() if s["escalators"]), "with escalators mapped;",
      sum(1 for s in out.values() if s["accessibleToilets"]), "with a wheelchair toilet mapped")
for sid in ("pl-12", "pl-23", "gl-14", "yl-08", "pl-16", "pl-17"):
    print(sid, out[sid])
