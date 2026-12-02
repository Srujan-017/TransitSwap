# -*- coding: utf-8 -*-
"""
One-off tool that builds backend/src/data/bengaluruUrbanPlaces.json: the real locality names of Bengaluru Urban
district with coordinates taken from OpenStreetMap (Nominatim), kept only when OSM itself says the place is in the
"Bengaluru Urban" district, together with its taluk. The result is committed; the backend never calls Nominatim for it.

  python backend/scripts/build-bengaluru-gazetteer.py            (about 6 minutes: one request per second, as the
                                                                  Nominatim usage policy asks)
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "src", "data", "bengaluruUrbanPlaces.json")
RAW = os.path.join(HERE, "gazetteer_osm_cache.json")
UA = "TransitSwapCoverageBuilder/1.0 (student project; one-off gazetteer build)"

NAMES = """
Yelahanka|Yelahanka New Town|Yelahanka Satellite Town|Jakkur|Sahakara Nagar|Vidyaranyapura|Kodigehalli|Hebbal|Thanisandra|Hennur|Kothanur|Nagawara|Kalyan Nagar|HBR Layout|Banaswadi|Lingarajapuram|Ramamurthy Nagar|Horamavu|Babusapalya|Kammanahalli|RT Nagar|Ganganagar|Sanjay Nagar|Mathikere|Yeshwanthpur|Malleshwaram|Sadashivanagar|Vyalikaval|Palace Guttahalli|Peenya|Jalahalli|Dasarahalli|Nagasandra|Madavara|Chikkabanavara|Bagalur|Bettahalasur|Singanayakanahalli|Attur|Rajanukunte|Amruthahalli|Byatarayanapura|Bharathnagar|Mallasandra|Chikkabidarakallu|Soladevanahalli|Abbigere|Chokkasandra|Bagalagunte|Nelagadaranahalli|Herohalli|Kamakshipalya|Basaveshwaranagar|Rajajinagar|Mahalakshmi Layout|Nandini Layout|Laggere|Jnanabharathi|Nagarbhavi|Vijayanagar|Chandra Layout|Govindarajanagar|Magadi Road|Sunkadakatte|Goraguntepalya|Doddabommasandra|Kogilu|Jakkuru|Jalahalli West|Mathahalli|Hesaraghatta Road|Thindlu|Tumkur Road|
MG Road|Brigade Road|Richmond Town|Shivajinagar|Cunningham Road|Vasanth Nagar|Frazer Town|Cox Town|Ulsoor|Halasuru|Domlur|Indiranagar|Jeevanbhima Nagar|Murphy Town|Cooke Town|Benson Town|Seshadripuram|Gandhinagar|Majestic|Chickpet|KR Market|Chamarajpet|Basavanagudi|Gavipuram|Wilson Garden|Shanthinagar|Langford Town|Richards Town|Viveknagar|Koramangala|Ejipura|Adugodi|Lakkasandra|Sampangiramnagar|Cubbon Park|Vidhana Soudha|Kumara Park|Sheshadripuram|
Whitefield|Kadugodi|Hoodi|ITPL|Brookefield|Kundalahalli|Marathahalli|Munnekollal|Varthur|Gunjur|Bellandur|Kadubeesanahalli|Panathur|Carmelaram|Kasavanahalli|Harlur|HSR Layout|Agara|Jakkasandra|KR Puram|Tin Factory|Mahadevapura|Doddanekundi|AECS Layout|CV Raman Nagar|Kaggadasapura|HAL Airport Road|Murugeshpalya|Ramagondanahalli|Hagadur|Siddapura|Belathur|Kodathi|Dommasandra|Kannamangala|Avalahalli|Hope Farm|Bidarahalli|Seegehalli|Kolathur|Immadihalli|Thubarahalli|Whitefield Road|Devasandra|Basavanapura|Hoskote|
Jayanagar|JP Nagar|Banashankari|BTM Layout|Bommanahalli|Madiwala|Silk Board|Begur|Hulimavu|Arekere|Bannerghatta Road|Gottigere|Kothnur|Konanakunte|Uttarahalli|Subramanyapura|Padmanabhanagar|Girinagar|Hosakerehalli|Kathriguppe|Kumaraswamy Layout|Puttenahalli|Basapura|Electronic City|Hebbagodi|Singasandra|Hosa Road|Chandapura|Anekal|Attibele|Jigani|Bommasandra|Sarjapur|Kudlu|Haralur|Parappana Agrahara|Bilekahalli|Vasanthapura|Talaghattapura|Kanakapura Road|Raghuvanahalli|Vajarahalli|Anjanapura|Thataguni|Bannerghatta|Hongasandra|Mylasandra|Yelachenahalli|Mico Layout|Tilak Nagar|Wilson Garden|Lalbagh|Banashankari 3rd Stage|Chikkalasandra|Gollahalli|Hemigepura|
Kengeri|Kengeri Satellite Town|Kumbalagodu|Kambipura|Rajarajeshwari Nagar|Nayandahalli|Mysuru Road|Kommaghatta|Ullal|Pattanagere|Kenchanahalli|Bidadi|Kaggalipura|Srinivaspura|Chunchaghatta|Challaghatta|Deepanjali Nagar|Attiguppe|Hosahalli|Uttarahalli Hobli|Bheemanakuppe|Mailasandra|Harohalli|Thammenahalli|Vajarahalli Kanakapura Road|Sulikere|Manjunath Nagar|Nagadevanahalli|Kodipalya|
Devanahalli|Hennur Road|Hesarghatta|Doddaballapur|Nelamangala
"""
names = []
for chunk in NAMES.replace("\n", "|").split("|"):
    c = chunk.strip()
    if c and c not in names:
        names.append(c)

VIEWBOX = "77.35,13.22,77.90,12.60"      # left,top,right,bottom (a box around the district; OSM then says which district)
raw = {}
if os.path.exists(RAW):
    raw = json.load(open(RAW, encoding="utf-8"))


ALIASES = {"Talaghattapura": "Thalaghattapura", "Munnekollal": "Munnekolala", "Kogilu": "Kogilu Cross", "Jeevanbhima Nagar": "Jeevan Bhima Nagar",
           "Sampangiramnagar": "Sampangi Rama Nagar", "Hemigepura": "Hemmigepura", "Thataguni": "Thattaguni", "Babusapalya": "Babusab Palya",
           "Govindarajanagar": "Govindaraja Nagar", "Bettahalasur": "Bettahalasuru", "Srinivaspura": "Srinivasapura"}


def geocode(name):
    q = urllib.parse.urlencode({"q": f"{ALIASES.get(name, name)}, Bengaluru, Karnataka, India", "format": "json", "limit": 10,
                                "addressdetails": 1, "viewbox": VIEWBOX, "bounded": 1, "countrycodes": "in"})
    req = urllib.request.Request("https://nominatim.openstreetmap.org/search?" + q, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=25) as r:
        return json.load(r)


for i, n in enumerate(names, 1):
    if isinstance(raw.get(n), list) and raw[n]:
        continue          # already looked up; failed lookups are retried
    try:
        raw[n] = geocode(n)
    except Exception as e:  # noqa: BLE001
        raw[n] = {"error": str(e)}
        print("ERR", n, e, flush=True)
    if i % 20 == 0:
        json.dump(raw, open(RAW, "w", encoding="utf-8"), ensure_ascii=False)
        print(f"{i}/{len(names)}", flush=True)
    time.sleep(1.1)
json.dump(raw, open(RAW, "w", encoding="utf-8"), ensure_ascii=False)

# Prefer real place features; fall back to transit/commercial features at the locality; never roads, shops, lakes...
PREFERRED = ["suburb", "neighbourhood", "quarter", "village", "town", "hamlet", "locality", "city_district", "borough",
             "administrative", "residential"]
FALLBACK = ["station", "bus_stop", "stop", "halt", "commercial", "industrial"]
# Names that exist elsewhere (other districts) and for which OSM returns an unrelated same-name spot nearby.
DENY = {"Hoskote", "Doddaballapur", "Bidadi", "Harohalli", "Devanahalli", "Nelamangala", "Kolathur", "Hesarghatta"}
places, rejected = [], []
for n in names:
    res = raw.get(n)
    if n in DENY:
        rejected.append((n, "name belongs to another district / OSM returns a same-name spot"))
        continue
    if n.endswith(" Road") or n in ("Tumkur Road", "Kanakapura Road", "Whitefield Road", "Hesaraghatta Road"):
        rejected.append((n, "a road, not a locality"))
        continue
    if not isinstance(res, list) or not res:
        rejected.append((n, "no result"))
        continue
    inside = [h for h in res if h.get("address", {}).get("state_district") == "Bengaluru Urban"]
    hit = None
    for kind in PREFERRED + FALLBACK:
        hit = next((h for h in inside if h.get("type") == kind), None)
        if hit:
            break
    if not hit and inside:
        hit = inside[0]                       # last resort: a road/school/office named after the locality, inside the district
    if not hit:
        rejected.append((n, "not in Bengaluru Urban: " + res[0].get("display_name", "")[:50]))
        continue
    a = hit["address"]
    places.append({"name": n, "latitude": round(float(hit["lat"]), 5), "longitude": round(float(hit["lon"]), 5),
                   "taluk": a.get("county", "").replace("Bangalore", "Bengaluru") or "Bengaluru Urban",
                   "osmType": hit.get("type", "")})
# Nominatim returned a same-name spot elsewhere for these; the position below is the well-known one
# (Chickpet, Dasarahalli and Majestic match stations already in the network; Anekal, Bannerghatta and Sarjapur
# are the town centres). Everything else above is used exactly as OSM returned it.
OVERRIDES = {"Chickpet": (12.9664, 77.5755), "Dasarahalli": (13.0398, 77.5191), "Majestic": (12.9767, 77.5713),
             "Bannerghatta": (12.8003, 77.5772), "Anekal": (12.7110, 77.6956), "Sarjapur": (12.8606, 77.7867)}
for p_ in places:
    if p_["name"] in OVERRIDES:
        p_["latitude"], p_["longitude"] = OVERRIDES[p_["name"]]
        p_["osmType"] = "override"
places = [p_ for p_ in places if p_["name"] != "Jakkuru"]           # duplicate spelling of Jakkur
places.sort(key=lambda p: p["name"])
os.makedirs(os.path.dirname(OUT), exist_ok=True)
json.dump({"source": "OpenStreetMap contributors (ODbL), via Nominatim; coordinates are the centre of each OSM place",
           "district": "Bengaluru Urban", "count": len(places), "places": places},
          open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"kept {len(places)} of {len(names)}")
for n, why in rejected:
    print("REJECTED", n, "|", why.encode("ascii", "replace").decode())
