# -*- coding: utf-8 -*-
"""
Builds backend/src/data/busStopNamesKn.json: the Kannada name of every BMTC stop the app uses, from BMTC's own data
(translations.txt of the community GTFS feed, github.com/Vonter/bmtc-gtfs, ODbL-1.0), keyed by the app's stop id.
(5-day plan, phase 6: Kannada route steps.)

  python backend/scripts/build-bus-stop-names-kn.py     (needs scripts/data/raw/bmtc/bmtc.zip)
"""
import csv
import io
import json
import os
import re
import sys
import zipfile

sys.stdout.reconfigure(encoding="utf-8", errors="replace")
HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "data", "raw", "bmtc", "bmtc.zip")
DATA = os.path.join(HERE, "..", "src", "data")

kn = {}
with zipfile.ZipFile(RAW) as z:
    for row in csv.DictReader(io.StringIO(z.read("translations.txt").decode("utf-8"))):
        if row["table_name"] == "stops" and row["field_name"] == "stop_name" and row["language"] == "kn":
            kn[row["record_id"]] = row["translation"].strip()

text = open(os.path.join(DATA, "transitDataBmtc.ts"), encoding="utf-8").read()
stops = re.findall(r'\{ id: "(b-\d+)", name: "([^"]+)", [^}]*?gtfsStopId: "([^"]+)" \}', text)
out = {sid: kn[gid] for sid, name, gid in stops if gid in kn}
json.dump({"source": "BMTC stop names in Kannada, from the translations of the community BMTC GTFS feed (ODbL-1.0)", "names": out},
          open(os.path.join(DATA, "busStopNamesKn.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"{len(stops)} stops in the app, {len(out)} with a Kannada name")
for sid, name, gid in stops[:4]:
    print(" ", sid, name, "->", out.get(sid))
