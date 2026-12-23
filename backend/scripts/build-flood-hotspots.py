# -*- coding: utf-8 -*-
"""
Builds backend/src/data/floodHotspots.json: Bengaluru's known flood-prone spots, for Monsoon mode.

Source: BBMP (Bruhat Bengaluru Mahanagara Palike) Storm Water Drain department, "List of vulnerable points identified for
the year 2020-21" (dated 18 May 2020): every severely and moderately vulnerable place with its latitude and longitude, a
"vulnerable buffer" radius in metres and remarks. Published by Citizen Matters ("Is your neighbourhood at risk of flooding
this monsoon?", 5 Jun 2020), which links the PDF:
  https://citizenmatters.in/wp-content/uploads/2020/06/SWD-Vul-lat-long-details-18.5.2020-1.pdf
Download it to backend/scripts/data/raw/flood/SWD-Vul-lat-long-details-18.5.2020.pdf (git-ignored), then:

  pip install pymupdf
  python backend/scripts/build-flood-hotspots.py

Honest limits, carried into the data and shown in the app: the list is from 2020 (some spots have been fixed since; the
remarks say so where BBMP did), positions are BBMP's own, and it says where water collects, not where it is collecting
now. Rows whose coordinates fall outside Bengaluru (typing errors in the PDF, e.g. latitude 12.01 for a city ward) are
dropped and counted.
"""
import json
import os
import re
import sys

import fitz  # PyMuPDF

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "data", "raw", "flood", "SWD-Vul-lat-long-details-18.5.2020.pdf")
OUT = os.path.join(HERE, "..", "src", "data", "floodHotspots.json")

LAT = re.compile(r"^1[23]\.\d{3,}$")
LON = re.compile(r"^77\.\d{3,}$")
BUFFER = re.compile(r"^(\d{2,4})\s*(?:M|m)?$")
RL = re.compile(r"^\d{3}\.\d{3}$")
INDEX = re.compile(r"^\d{1,3}$")
HEADER = re.compile(
    r"^(=== PAGE|Latitude|Longitude|Geographic coordinates|Sl\.? ?No\.?|Vulnerable Locations|Vulnerable Buffer|radius \(m\)|"
    r"Remarks|RL's|\(m\)|BRUHUT|STORM WATER DRAIN|List of vulnerable points|.*ZONE)\b",
    re.IGNORECASE,
)
SEVERE = re.compile(r"Severely Vulnerable", re.IGNORECASE)
MODERATE = re.compile(r"Moderately Vulnerable", re.IGNORECASE)
# Inside Bengaluru Urban (with a margin): anything outside is a typing error in the PDF.
BBOX = (12.70, 13.30, 77.30, 77.90)


def tokens():
    doc = fitz.open(RAW)
    out = []
    for page_no, page in enumerate(doc, start=1):
        out.append(f"=== PAGE {page_no}")
        out.extend(line.strip() for line in page.get_text().splitlines() if line.strip())
    return out


def clean(text):
    text = re.sub(r"\s+", " ", text).strip(" ,.-")
    return text


def main():
    t = tokens()
    severity_marks = [(i, "severe" if SEVERE.search(x) else "moderate") for i, x in enumerate(t) if SEVERE.search(x) or MODERATE.search(x)]
    rows, dropped = [], []
    lat_positions = [i for i in range(len(t) - 1) if LAT.match(t[i]) and LON.match(t[i + 1])]
    prev_end = 0
    for n, j in enumerate(lat_positions):
        # The row's index is the last small integer before the latitude that is followed by text (the place name):
        # a name can itself end in a number on its own line ("Ward No / 108").
        start = None
        for k in range(j - 1, prev_end - 1, -1):
            if INDEX.match(t[k]) and k + 1 < j and not INDEX.match(t[k + 1]) and not LAT.match(t[k + 1]):
                start = k
                break
        name_tokens = t[(start + 1 if start is not None else prev_end):j]
        name = clean(" ".join(x for x in name_tokens if not HEADER.match(x) and not SEVERE.search(x) and not MODERATE.search(x)))
        lat, lon = float(t[j]), float(t[j + 1])
        k = j + 2
        radius = None
        if k < len(t) and BUFFER.match(t[k]):
            radius = int(BUFFER.match(t[k]).group(1))
            k += 1
        # Remarks run to the RL (a level like 885.000) or to the next row's index.
        next_lat = lat_positions[n + 1] if n + 1 < len(lat_positions) else len(t)
        remark_tokens = []
        while k < next_lat:
            if RL.match(t[k]):
                k += 1
                break
            if INDEX.match(t[k]) and k + 1 < next_lat and not INDEX.match(t[k + 1]) and not RL.match(t[k + 1]):
                break  # the next row starts here
            if not HEADER.match(t[k]) and not SEVERE.search(t[k]) and not MODERATE.search(t[k]):
                remark_tokens.append(t[k])
            k += 1
        prev_end = k
        severity = "moderate"
        for pos, sev in severity_marks:
            if pos < (start if start is not None else j):
                severity = sev
        row = {
            "name": name,
            "latitude": round(lat, 6),
            "longitude": round(lon, 6),
            "radiusM": max(50, min(radius or 150, 500)),
            "severity": severity,
            "remarks": clean(" ".join(remark_tokens)),
        }
        if not (BBOX[0] <= lat <= BBOX[1] and BBOX[2] <= lon <= BBOX[3]) or not name:
            dropped.append(row)
            continue
        rows.append(row)

    # The same place listed twice (two divisions, or two drains at one junction): keep one, the more severe.
    unique = {}
    for row in rows:
        key = (round(row["latitude"], 4), round(row["longitude"], 4))
        if key not in unique or (row["severity"] == "severe" and unique[key]["severity"] != "severe"):
            unique[key] = row
    spots = list(unique.values())
    for i, spot in enumerate(spots, start=1):
        spot["id"] = f"fl-{i:03d}"

    json.dump({
        "source": "BBMP Storm Water Drain department, 'List of vulnerable points identified for the year 2020-21' (18 May 2020), "
                  "published by Citizen Matters (5 Jun 2020).",
        "sourceUrl": "https://citizenmatters.in/bengaluru-rain-flooding-stormwater-drains-vulnerable-areas-list-46205",
        "note": "Where water is known to collect in heavy rain, with BBMP's own position and 'vulnerable buffer' radius. From 2020: "
                "some spots have been fixed since (see remarks). Not live flooding: riders' flood reports add that.",
        "spots": spots,
    }, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    sev = sum(1 for s in spots if s["severity"] == "severe")
    print(f"written {OUT}: {len(spots)} spots ({sev} severe, {len(spots) - sev} moderate); {len(dropped)} rows dropped "
          f"(coordinates outside Bengaluru or no name); {len(rows) - len(spots)} duplicates merged")
    for d in dropped:
        print("  dropped:", d["name"][:60], d["latitude"], d["longitude"])
    for s in spots[:8]:
        print(" ", s["id"], s["severity"], s["radiusM"], s["name"][:70], s["latitude"], s["longitude"], "|", s["remarks"][:50])


main()
