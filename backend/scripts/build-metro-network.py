# -*- coding: utf-8 -*-
"""
Builds backend/src/data/metroNetwork.json: EVERY operational Namma Metro station, line by line, in the real order, from
OpenStreetMap (ODbL). The app used to know 55 stations; the real network has 88 (Purple 37, Green 32, Yellow 16 and the
first section of the Pink Line, 6, opened in November 2026), so riders were sent on 2-3 km walks to a far station when a
nearer one existed (Whitefield ITPL -> "walk 2.9 km to Hoodi" instead of Pattandur Agrahara next door).

Inputs (git-ignored, scripts/data/raw/osm/):
  overpass_metro.json         stations, lifts, escalators, entrances (query.overpassql, fetched 2026-12-02)
  overpass_metro_routes.json  the line route relations with their stops in order (query_routes.overpassql, 2026-12-23)

The 55 station ids the app already used keep their ids (tests, saved routes and accessibility records refer to them).
New stations get new ids per line (pl-24.., gl-23.., yl-11.., pk-01..). Each station carries its English and Kannada
names (OSM name / name:kn), its position and whether BMRCL's ridership data (RTI, Aug-Sep 2025) covers it: the Pink Line
opened after that data was collected, so its crowding stays a labelled estimate.

  python backend/scripts/build-metro-network.py
"""
import json
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "..", "src", "data")
RAW = os.path.join(HERE, "data", "raw", "osm")
OUT = os.path.join(DATA, "metroNetwork.json")
ROUTES_FETCHED = "2026-12-23"

# One direction of each line, in the direction the app lists it (Whitefield first, Madavara first, RV Road first,
# Kalena Agrahara first). OSM relation ids, "Namma Metro" network.
LINE_RELATIONS = {"PURPLE": 1798771, "GREEN": 7842287, "YELLOW": 19421944, "PINK": 21817260}
LINE_PREFIX = {"PURPLE": "pl", "GREEN": "gl", "YELLOW": "yl", "PINK": "pk"}

# Route stop names that differ from the station's own OSM name.
STOP_ALIASES = {
    "Nadaprabhu Kempegowda Station, Majestic (Purple Line)": "Nadaprabhu Kempegowda Station, Majestic",
    "Nadaprabhu Kempegowda Station, Majestic (Green Line)": "Nadaprabhu Kempegowda Station, Majestic",
    "Sri Balagangadharanatha Swamiji Stn., Hosahalli": "Sri Balagangadharanatha Swamiji Station, Hosahalli",
    "Vijayanagara": "Vijayanagar",
    "Bilekahalli-I.I.M.B": "Bilekahalli IIM-B",
    "N.S. Palya - J.P. Nagar 4th Phase": "N S Palya",
    "S.G. Palya (Suddagunte Palya)": "Suddaguntepalya",
}

# How a NEW station is named in the app ("<name> Metro", like the existing ones). The official long names are kept in
# osmName and are searchable too.
NEW_DISPLAY = {
    "Krishnarajapura": "KR Puram",
    "Sri Balagangadharanatha Swamiji Station, Hosahalli": "Hosahalli",
    "Infosys Foundation Konappana Agrahara": "Konappana Agrahara",
    "Biocon Hebbagodi": "Hebbagodi",
    "Bilekahalli IIM-B": "IIM Bangalore (Bilekahalli)",
    "N S Palya": "JP Nagar 4th Phase",
    "Suddaguntepalya": "SG Palya (Suddaguntepalya)",
}
# New stations with a known auto-rickshaw stand / big interchange area (the original seed marked its major stations the
# same way). A modelling choice, not a survey: autos are found near most stations.
NEW_AUTO_HUBS = {"Krishnarajapura", "BTM Layout", "Kalena Agrahara", "Mantri Square Sampige Road", "Peenya Industry"}

# BMRCL's own station names (the ridership dataset, scripts/build-metro-crowd.py LINES). Pink Line stations are absent.
sys.path.insert(0, HERE)


def norm(x):
    return re.sub(r"[^a-z0-9]", "", (x or "").lower())


def main():
    stations_raw = json.load(open(os.path.join(RAW, "overpass_metro.json"), encoding="utf-8"))["elements"]
    osm_station = {}
    for e in stations_raw:
        t = e.get("tags", {})
        if t.get("railway") != "station":
            continue
        name = t.get("name")
        lat, lon = (e["lat"], e["lon"]) if "lat" in e else (e["center"]["lat"], e["center"]["lon"])
        # Prefer the node over a way for the same station (the node is the station point).
        if name not in osm_station or e["type"] == "node":
            osm_station[name] = {"name": name, "nameKn": t.get("name:kn"), "latitude": round(lat, 6), "longitude": round(lon, 6)}

    routes = json.load(open(os.path.join(RAW, "overpass_metro_routes.json"), encoding="utf-8"))["elements"]
    nodes = {e["id"]: e for e in routes if e["type"] == "node"}
    rels = {e["id"]: e for e in routes if e["type"] == "relation"}

    # The ids the app already uses: id -> OSM station name (metroStationsOsm.json, built from the same OSM data).
    existing = json.load(open(os.path.join(DATA, "metroStationsOsm.json"), encoding="utf-8"))["stations"]
    id_of_name = {v["osmName"]: k for k, v in existing.items()}
    old_names = {}
    # The display names the app already shows for the old ids (transitData.ts / transitDataUrban.ts), read so the
    # generated file can carry them too.
    for path in ("transitData.ts", "transitDataUrban.ts"):
        text = open(os.path.join(DATA, path), encoding="utf-8").read()
        for sid, name in re.findall(r'id:\s*"((?:pl|gl|yl)-\d+)",\s*name:\s*"([^"]+)"', text):
            old_names[sid] = name

    bmrcl_lines = {}
    crowd_src = open(os.path.join(HERE, "build-metro-crowd.py"), encoding="utf-8").read()
    lines_block = crowd_src[crowd_src.index("LINES = {"):crowd_src.index("}", crowd_src.index("LINES = {")) + 1]
    bmrcl_names = set(re.findall(r'"([^"]+)"', lines_block)) - {"PURPLE", "GREEN", "YELLOW"}

    next_num = {"PURPLE": 24, "GREEN": 23, "YELLOW": 11, "PINK": 1}
    lines = {}
    stations = {}
    for line, rid in LINE_RELATIONS.items():
        seq = []
        for m in rels[rid]["members"]:
            if m["type"] != "node" or not m["role"].startswith("stop"):
                continue
            stop_name = nodes[m["ref"]]["tags"].get("name")
            name = STOP_ALIASES.get(stop_name, stop_name)
            if seq and seq[-1] == name:
                continue
            seq.append(name)
        ids = []
        for name in seq:
            assert name in osm_station, f"{line}: no OSM station called {name!r}"
            sid = id_of_name.get(name)
            if sid is None:
                # An interchange met on an earlier line already has its new id.
                sid = next((k for k, v in stations.items() if v["osmName"] == name), None)
            is_new = sid is None or sid not in existing
            if sid is None:
                sid = f"{LINE_PREFIX[line]}-{next_num[line]:02d}"
                next_num[line] += 1
            st = osm_station[name]
            if sid not in stations:
                display = old_names.get(sid) or f"{NEW_DISPLAY.get(name, name)} Metro"
                stations[sid] = {
                    "name": display,
                    "osmName": name,
                    # OSM's Kannada name, with the word for metro added unless the name already has it.
                    "nameKn": (st["nameKn"] if re.search("ಮೆಟ್ರ", st["nameKn"]) else st["nameKn"] + " ಮೆಟ್ರೋ") if st["nameKn"] else None,
                    "line": line,
                    "latitude": st["latitude"],
                    "longitude": st["longitude"],
                    "isNew": is_new,
                    "hasAutoHub": name in NEW_AUTO_HUBS if is_new else None,
                    "bmrclRidership": name in bmrcl_names,
                }
            ids.append(sid)
        lines[line] = ids

    # Sanity: every BMRCL station is in the network, interchanges are shared, nothing is duplicated.
    missing = sorted(n for n in bmrcl_names if n not in {s["osmName"] for s in stations.values()})
    assert not missing, missing
    assert lines["GREEN"].count("pl-12") == 1 and "gl-14" in lines["YELLOW"] and "yl-01" in lines["PINK"], "interchanges"
    assert len(stations) == len({s["osmName"] for s in stations.values()})

    json.dump({
        "source": "OpenStreetMap contributors (ODbL): Namma Metro line route relations (stops in order) and station nodes "
                  "(names in English and Kannada, positions). Station list checked against BMRCL's ridership data (RTI).",
        "license": "ODbL-1.0",
        "fetched": ROUTES_FETCHED,
        "notes": "Pink Line: first section Kalena Agrahara - SG Palya (6 stations), opened 14 Nov 2026; no BMRCL ridership "
                 "data exists for it yet. Kannada names are OSM's name:kn with the word for metro added.",
        "lines": lines,
        "stations": stations,
    }, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    new = [k for k, v in stations.items() if v["isNew"]]
    print(f"written {OUT}: {len(stations)} stations ({len(new)} new) on {len(lines)} lines:",
          {k: len(v) for k, v in lines.items()})
    for sid in new:
        s = stations[sid]
        print(" ", sid, s["name"], "|", s["osmName"], "|", s["nameKn"], "| BMRCL data:", s["bmrclRidership"])


main()
