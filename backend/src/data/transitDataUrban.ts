// ── Bengaluru Urban coverage extension (generated — do not edit by hand) ────────────────────────────────────
// Produced by backend/scripts/build-urban-network.py: the real Purple Line (Rajarajeshwari Nagar-Challaghatta) and
// Green Line (Banashankari-Silk Institute) extensions, with approximate coordinates. (Buses for the localities come
// from the real BMTC network in transitDataBmtc.ts.)
import type { MetroStation } from "./transitData"

export const URBAN_PURPLE_STATION_IDS: string[] = ["pl-18", "pl-19", "pl-20", "pl-21", "pl-22", "pl-23"]

export const URBAN_GREEN_STATION_IDS: string[] = ["gl-15", "gl-16", "gl-17", "gl-18", "gl-19", "gl-20", "gl-21", "gl-22"]

export const URBAN_METRO_STATIONS: MetroStation[] = [
  { id: "pl-18", name: "Rajarajeshwari Nagar Metro", latitude: 12.9366, longitude: 77.519679, line: "PURPLE", hasAutoHub: true },
  { id: "pl-19", name: "Jnanabharathi Metro", latitude: 12.93542, longitude: 77.512177, line: "PURPLE", hasAutoHub: false },
  { id: "pl-20", name: "Pattanagere Metro", latitude: 12.924302, longitude: 77.49828, line: "PURPLE", hasAutoHub: false },
  { id: "pl-21", name: "Kengeri Bus Terminal Metro", latitude: 12.914788, longitude: 77.487773, line: "PURPLE", hasAutoHub: true },
  { id: "pl-22", name: "Kengeri Metro", latitude: 12.90791, longitude: 77.476578, line: "PURPLE", hasAutoHub: true },
  { id: "pl-23", name: "Challaghatta Metro", latitude: 12.897354, longitude: 77.461288, line: "PURPLE", hasAutoHub: true },
  { id: "gl-15", name: "Banashankari Metro", latitude: 12.915221, longitude: 77.573598, line: "GREEN", hasAutoHub: true },
  { id: "gl-16", name: "JP Nagar Metro", latitude: 12.907475, longitude: 77.573128, line: "GREEN", hasAutoHub: true },
  { id: "gl-17", name: "Yelachenahalli Metro", latitude: 12.89605, longitude: 77.570119, line: "GREEN", hasAutoHub: true },
  { id: "gl-18", name: "Konanakunte Cross Metro", latitude: 12.888967, longitude: 77.562667, line: "GREEN", hasAutoHub: false },
  { id: "gl-19", name: "Doddakallasandra Metro", latitude: 12.884643, longitude: 77.552755, line: "GREEN", hasAutoHub: false },
  { id: "gl-20", name: "Vajarahalli Metro", latitude: 12.877437, longitude: 77.544741, line: "GREEN", hasAutoHub: false },
  { id: "gl-21", name: "Thalaghattapura Metro", latitude: 12.87141, longitude: 77.538396, line: "GREEN", hasAutoHub: false },
  { id: "gl-22", name: "Silk Institute Metro", latitude: 12.86173, longitude: 77.529955, line: "GREEN", hasAutoHub: true },
]
