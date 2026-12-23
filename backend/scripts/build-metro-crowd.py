# -*- coding: utf-8 -*-
"""
Builds backend/src/data/metroCrowdReal.json: how crowded each Namma Metro station and each stretch of track is, hour by
hour, from REAL ridership — BMRCL's hourly station and station-pair counts, released under RTI and published as the
Vonter/bmrcl-ridership-hourly dataset (ODbL-1.0).

  station load  = (boardings + exits at the station in that hour, averaged over the days of that day type)
                  / the 95th percentile of all station-hours on weekdays (06:00-22:00)  -> 0..1
  section load  = riders passing between two neighbouring stations in that hour (every station-pair trip is laid along
                  the line, changing at Majestic / RV Road) / the comfortable capacity of the trains scheduled that hour
                  (60 / headway x 1,000 riders per 6-coach train)                           -> 0..1

Days whose total ridership is under 75% of the median weekday (public holidays such as 15 Aug) are left out of the
weekday average. Trips are counted in the hour they started. Capacity and headways are stated assumptions (see ASSUMPTIONS).

  python backend/scripts/build-metro-crowd.py      (needs the three .csv.zip files in backend/scripts/data/raw/bmrcl/)
"""
import collections
import csv
import datetime as dt
import io
import json
import os
import statistics
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "data", "raw", "bmrcl")
OUT = os.path.join(HERE, "..", "src", "data", "metroCrowdReal.json")

# Real station order of each line, exactly as the dataset's own enhance.py lists it (Vonter/bmrcl-ridership-hourly).
LINES = {
    "PURPLE": ["Challaghatta", "Kengeri", "Kengeri Bus Terminal", "Pattanagere", "Jnanabharathi", "Rajarajeshwari Nagar",
               "Pantharapalya - Nayandahalli", "Mysore Road", "Deepanjali Nagar", "Attiguppe", "Vijayanagar",
               "Sri Balagangadharanatha Swamiji Station, Hosahalli", "Magadi Road", "Krantivira Sangolli Rayanna Railway Station",
               "Nadaprabhu Kempegowda Station, Majestic", "Sir M. Visvesvaraya Stn., Central College",
               "Dr. B. R. Ambedkar Station, Vidhana Soudha", "Cubbon Park", "Mahatma Gandhi Road", "Trinity", "Halasuru",
               "Indiranagar", "Swami Vivekananda Road", "Baiyappanahalli", "Benniganahalli", "Krishnarajapura", "Singayyanapalya",
               "Garudacharpalya", "Hoodi", "Seetharampalya", "Kundalahalli", "Nallurahalli", "Sri Sathya Sai Hospital",
               "Pattandur Agrahara", "Kadugodi Tree Park", "Hopefarm Channasandra", "Whitefield (Kadugodi)"],
    "GREEN": ["Madavara", "Chikkabidarakallu", "Manjunathanagara", "Nagasandra", "Dasarahalli", "Jalahalli", "Peenya Industry",
              "Peenya", "Goraguntepalya", "Yeshwantpur", "Sandal Soap Factory", "Mahalakshmi", "Rajajinagar", "Mahakavi Kuvempu Road",
              "Srirampura", "Mantri Square Sampige Road", "Nadaprabhu Kempegowda Station, Majestic", "Chickpete",
              "Krishna Rajendra Market", "National College", "Lalbagh", "South End Circle", "Jayanagar", "Rashtreeya Vidyalaya Road",
              "Banashankari", "Jaya Prakash Nagar", "Yelachenahalli", "Konanakunte Cross", "Doddakallasandra", "Vajarahalli",
              "Thalaghattapura", "Silk Institute"],
    "YELLOW": ["Rashtreeya Vidyalaya Road", "Ragigudda", "Jayadeva Hospital", "BTM Layout", "Central Silk Board", "Bommanahalli",
               "Hongasandra", "Kudlu Gate", "Singasandra", "Hosa Road", "Beratena Agrahara", "Electronic City",
               "Infosys Foundation Konappana Agrahara", "Huskur Road", "Biocon Hebbagodi", "Delta Electronics Bommasandra"],
}
# TransitSwap station id -> BMRCL station name.
ID_TO_REAL = {
    "pl-01": "Whitefield (Kadugodi)", "pl-02": "Hoodi", "pl-03": "Baiyappanahalli", "pl-04": "Swami Vivekananda Road",
    "pl-05": "Indiranagar", "pl-06": "Halasuru", "pl-07": "Trinity", "pl-08": "Mahatma Gandhi Road", "pl-09": "Cubbon Park",
    "pl-10": "Dr. B. R. Ambedkar Station, Vidhana Soudha", "pl-11": "Sir M. Visvesvaraya Stn., Central College",
    "pl-12": "Nadaprabhu Kempegowda Station, Majestic", "pl-13": "Krantivira Sangolli Rayanna Railway Station",
    "pl-14": "Magadi Road", "pl-15": "Vijayanagar", "pl-16": "Pantharapalya - Nayandahalli", "pl-17": "Mysore Road",
    "pl-18": "Rajarajeshwari Nagar", "pl-19": "Jnanabharathi", "pl-20": "Pattanagere", "pl-21": "Kengeri Bus Terminal",
    "pl-22": "Kengeri", "pl-23": "Challaghatta",
    "gl-01": "Madavara", "gl-02": "Nagasandra", "gl-03": "Dasarahalli", "gl-04": "Jalahalli", "gl-05": "Peenya",
    "gl-06": "Yeshwantpur", "gl-07": "Mahalakshmi", "gl-08": "Rajajinagar", "gl-09": "Srirampura", "gl-10": "Chickpete",
    "gl-11": "Krishna Rajendra Market", "gl-12": "Lalbagh", "gl-13": "Jayanagar", "gl-14": "Rashtreeya Vidyalaya Road",
    "gl-15": "Banashankari", "gl-16": "Jaya Prakash Nagar", "gl-17": "Yelachenahalli", "gl-18": "Konanakunte Cross",
    "gl-19": "Doddakallasandra", "gl-20": "Vajarahalli", "gl-21": "Thalaghattapura", "gl-22": "Silk Institute",
    "yl-01": "Jayadeva Hospital", "yl-02": "Central Silk Board", "yl-03": "Bommanahalli", "yl-04": "Hongasandra",
    "yl-05": "Kudlu Gate", "yl-06": "Singasandra", "yl-07": "Hosa Road", "yl-08": "Electronic City", "yl-09": "Huskur Road",
    "yl-10": "Delta Electronics Bommasandra",
}
# The complete network (scripts/build-metro-network.py) adds the stations the app did not know before. Every station
# BMRCL's data covers gets its real hourly crowding; the Pink Line (opened Nov 2026, after the data was collected) does
# not, and keeps the labelled estimate in crowdData.ts.
_network = json.load(open(os.path.join(HERE, "..", "src", "data", "metroNetwork.json"), encoding="utf-8"))["stations"]
for _sid, _st in _network.items():
    if _st["bmrclRidership"]:
        assert ID_TO_REAL.get(_sid, _st["osmName"]) == _st["osmName"], (_sid, ID_TO_REAL.get(_sid), _st["osmName"])
        ID_TO_REAL[_sid] = _st["osmName"]
ASSUMPTIONS = {
    "trainComfortCapacity": 1000,          # riders per 6-coach train, comfortably (not crush load)
    "offPeakHeadwayMin": {"PURPLE": 5, "GREEN": 6, "YELLOW": 8},   # the app's own line frequencies (transitData.ts)
    "peakFactor": 0.6,                     # weekday 08-11 and 17-20: trains run at 60% of the off-peak headway
    "shoulderFactor": 1.5,                 # 05-07 and after 21: 1.5x the off-peak headway
    "stationReferencePercentile": 95,
    "holidayThreshold": 0.75,
}


def read(name):
    z = zipfile.ZipFile(os.path.join(RAW, name))
    return csv.DictReader(io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8"), delimiter=";")


def headway(line, day_type, hour):
    base = ASSUMPTIONS["offPeakHeadwayMin"][line]
    if day_type == "weekday" and (8 <= hour < 11 or 17 <= hour < 20):
        return base * ASSUMPTIONS["peakFactor"]
    if hour < 7 or hour >= 21:
        return base * ASSUMPTIONS["shoulderFactor"]
    return base


# ── day types, with holiday-like days dropped from weekdays ────────────────────────────────────────────────────────
entries = list(read("station-hourly.csv.zip"))
exits = list(read("station-hourly-exits.csv.zip"))
day_total = collections.Counter()
for r in entries:
    day_total[r["Date"]] += int(r["Ridership"])
weekday_days = [d for d in day_total if dt.date.fromisoformat(d).weekday() < 5]
median_weekday = statistics.median(day_total[d] for d in weekday_days)
holidays = sorted(d for d in weekday_days if day_total[d] < ASSUMPTIONS["holidayThreshold"] * median_weekday)


def day_type(date):
    if date in holidays:
        return None
    return "weekday" if dt.date.fromisoformat(date).weekday() < 5 else "weekend"


# ── station throughput ───────────────────────────────────────────────────────────────────────────────────────────
through = collections.defaultdict(float)           # (station, daytype, hour) -> sum over days
days_of = collections.defaultdict(set)
for rows in (entries, exits):
    for r in rows:
        t = day_type(r["Date"])
        if t is None:
            continue
        through[(r["Station"], t, int(r["Hour"]))] += int(r["Ridership"])
        days_of[t].add(r["Date"])
mean_through = {k: v / len(days_of[k[1]]) for k, v in through.items()}
weekday_values = sorted(v for (s, t, h), v in mean_through.items() if t == "weekday" and 6 <= h <= 22)
ref = weekday_values[int(len(weekday_values) * ASSUMPTIONS["stationReferencePercentile"] / 100)]

stations = {}
for sid, real in ID_TO_REAL.items():
    rec = {"name": real}
    for t in ("weekday", "weekend"):
        riders = [round(mean_through.get((real, t, h), 0.0)) for h in range(24)]
        rec[t + "Riders"] = riders
        rec[t] = [round(min(1.0, r / ref), 3) for r in riders]
    stations[sid] = rec
missing = [sid for sid, real in ID_TO_REAL.items() if not any(stations[sid]["weekdayRiders"])]
assert not missing, missing

# ── section loads from station-pair trips ────────────────────────────────────────────────────────────────────────
adj = collections.defaultdict(list)
line_of_edge = {}
for line, seq in LINES.items():
    for a, b in zip(seq, seq[1:]):
        adj[a].append(b)
        adj[b].append(a)
        line_of_edge[(a, b)] = line
        line_of_edge[(b, a)] = line


def path(a, b):
    prev = {a: None}
    queue = collections.deque([a])
    while queue:
        x = queue.popleft()
        if x == b:
            break
        for y in adj[x]:
            if y not in prev:
                prev[y] = x
                queue.append(y)
    out = [b]
    while prev[out[-1]] is not None:
        out.append(prev[out[-1]])
    return out[::-1]


path_cache = {}
section = collections.defaultdict(float)            # (a, b, daytype, hour) -> riders summed over days
od_days = collections.defaultdict(set)
for r in read("stationpair-hourly.csv.zip"):
    t = day_type(r["Date"])
    if t is None:
        continue
    o, d = r["Origin Station"], r["Destination Station"]
    n = int(r["Ridership"])
    od_days[t].add(r["Date"])
    if n == 0 or o == d or o not in adj or d not in adj:
        continue
    key = (o, d)
    if key not in path_cache:
        path_cache[key] = path(o, d)
    h = int(r["Hour"])
    p = path_cache[key]
    for a, b in zip(p, p[1:]):
        section[(a, b, t, h)] += n

sections = {}
for line, seq in LINES.items():
    out = {}
    for direction, s in (("forward", seq), ("backward", seq[::-1])):
        rows = []
        for a, b in zip(s, s[1:]):
            rec = {"from": a, "to": b}
            for t in ("weekday", "weekend"):
                riders = [section.get((a, b, t, h), 0.0) / max(1, len(od_days[t])) for h in range(24)]
                cap = [60 / headway(line, t, h) * ASSUMPTIONS["trainComfortCapacity"] for h in range(24)]
                rec[t + "Riders"] = [round(x) for x in riders]
                rec[t] = [round(min(1.0, x / c), 3) for x, c in zip(riders, cap)]
            rows.append(rec)
        out[direction] = rows
    sections[line] = out

json.dump({
    "source": "BMRCL hourly ridership released under RTI — station entries/exits 1-18 Aug and 1-30 Sep 2025, station-pair trips 1-18 Aug 2025 — "
              "as published in github.com/Vonter/bmrcl-ridership-hourly (ODbL-1.0).",
    "license": "ODbL-1.0",
    "assumptions": ASSUMPTIONS,
    "stationReferenceRidersPerHour": round(ref),
    "holidaysExcluded": holidays,
    "days": {t: len(v) for t, v in days_of.items()},
    "odDays": {t: len(v) for t, v in od_days.items()},
    "lines": LINES,
    "idToReal": ID_TO_REAL,
    "stations": stations,
    "sections": sections,
}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("reference riders/hour:", round(ref), "| holidays excluded:", holidays, "| days:", {t: len(v) for t, v in days_of.items()},
      "| od days:", {t: len(v) for t, v in od_days.items()})
for sid in ("pl-12", "pl-08", "pl-23", "gl-14", "yl-08"):
    s = stations[sid]
    print(sid, s["name"][:28].ljust(28), "wkday 09h", s["weekdayRiders"][9], s["weekday"][9], "| 14h", s["weekdayRiders"][14], s["weekday"][14])
pur = sections["PURPLE"]["forward"]
for rec in pur:
    if rec["from"].startswith("Nadaprabhu") or rec["from"] == "Mahatma Gandhi Road" or rec["from"] == "Challaghatta":
        print("PURPLE fwd", rec["from"][:20], ">", rec["to"][:20], "09h", rec["weekdayRiders"][9], rec["weekday"][9], "| 14h", rec["weekdayRiders"][14], rec["weekday"][14], "| 18h", rec["weekdayRiders"][18], rec["weekday"][18])
print("size KB", round(os.path.getsize(OUT) / 1024))
