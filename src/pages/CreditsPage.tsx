import { Link } from "react-router-dom"
import SkipLink from "../components/ui/SkipLink"
import { ArrowLeft, Bus, ExternalLink } from "lucide-react"
import Photo from "../components/ui/Photo"
import { PHOTO_LIST } from "../data/photoCredits"

// Other things the site is built on, each with the terms it asks us to follow.
const OTHER_CREDITS = [
  { name: "Map data", by: "© OpenStreetMap contributors", href: "https://www.openstreetmap.org/copyright", note: "Open Database Licence. Map tiles by OpenStreetMap, the OpenStreetMap France Humanitarian style and Esri World Imagery (the satellite view)." },
  { name: "Weather", by: "Open-Meteo.com", href: "https://open-meteo.com/", note: "Weather data licensed CC BY 4.0." },
  { name: "Map library", by: "Leaflet", href: "https://leafletjs.com/", note: "BSD 2-Clause licence." },
  { name: "Icons", by: "Lucide", href: "https://lucide.dev/", note: "ISC licence." },
  { name: "Fonts", by: "Inter and Plus Jakarta Sans", href: "https://fontsource.org/", note: "SIL Open Font Licence 1.1, served from this site through Fontsource." },
]

// The real transit data the planner runs on, each with its licence and what it is (and is not) used for.
const DATA_SOURCES = [
  { name: "Bus routes and stops", by: "BMTC GTFS feed (community, by Vonter)", href: "https://github.com/Vonter/bmtc-gtfs", note: "Real BMTC bus numbers, route names, directions, stops, weekday timetables and fares, taken from the Namma BMTC 2.0 app. Open Database Licence (ODbL) 1.0. Timings are approximate: the source app's timetables are known to be inaccurate." },
  { name: "Metro crowding", by: "BMRCL ridership released under RTI (Vonter/bmrcl-ridership-hourly)", href: "https://github.com/Vonter/bmrcl-ridership-hourly", note: "Hourly boardings, exits and station-to-station trips for August and September 2025, used for how busy each station and each stretch of track is. ODbL 1.0. Typical for the hour, not live." },
  { name: "Metro stations", by: "OpenStreetMap via the Overpass API", href: "https://www.openstreetmap.org/copyright", note: "All 88 operational stations on the four lines (Purple, Green, Yellow and the Pink Line's first section) in their real order, with positions, English and Kannada names, wheelchair access and mapped lifts and escalators. ODbL." },
  { name: "Metro fares", by: "BMRCL fare chart (from 9 Feb 2025)", href: "https://english.bmrc.co.in/", note: "Distance slabs from Rs 10 to Rs 90." },
  { name: "Metro ride times", by: "The News Minute, 10 Oct 2023", href: "https://www.thenewsminute.com/karnataka/bengaluru-residents-overjoyed-as-metros-purple-line-becomes-fully-operational", note: "About 1 hour 20 minutes for the whole Purple Line, so about 2.3 minutes from station to station. Changing trains counts 3 minutes to the other platform (assumed) and half the gap between trains." },
  { name: "Bags on the metro", by: "BMRCL fare rules", href: "https://english.bmrc.co.in/fare-rules/", note: "One bag per person up to 60 × 45 × 25 cm; a bigger or extra one needs a Rs 30 luggage ticket from the Customer Care Centre. Shown to riders with heavy luggage." },
  { name: "Auto fares", by: "Bengaluru auto meter tariff from 1 Aug 2025 (district fare committee)", href: "https://theprint.in/india/minimum-auto-fare-in-bengaluru-hiked-to-rs-36-for-first-2-kms-from-aug-1/2690204", note: "Rs 36 for the first 2 km, Rs 18 for every km after, and half again from 10 pm to 5 am. Drivers may ask for more. App-cab and accessible-cab fares are assumptions." },
  { name: "Flood-prone places", by: "BBMP Storm Water Drain department, list of vulnerable points 2020-21 (published by Citizen Matters)", href: "https://citizenmatters.in/bengaluru-rain-flooding-stormwater-drains-vulnerable-areas-list-46205", note: "191 places where water collects in heavy rain (58 severe), with BBMP's own position and radius. Used only in rain. From 2020: some have been fixed since, and it is not live. Riders' flood reports add what is happening now." },
  { name: "Kannada names", by: "BMTC stop translations (community GTFS feed) and OpenStreetMap name:kn", href: "https://github.com/Vonter/bmtc-gtfs", note: "Official Kannada names of all 217 BMTC stops and the 88 metro stations. ODbL 1.0." },
  { name: "Localities", by: "OpenStreetMap via Nominatim", href: "https://nominatim.org/", note: "Names and centres of 221 Bengaluru Urban localities. ODbL." },
  { name: "Walking and road paths", by: "OSRM, on servers run by FOSSGIS", href: "https://routing.openstreetmap.de/about.html", note: "Paths and distances for walks, autos and cabs, from OpenStreetMap roads. Common trips are saved in the project. ODbL." },
  { name: "Lines on the map", by: "BMTC GTFS feed and OpenStreetMap", href: "https://www.openstreetmap.org/copyright", note: "The road each bus follows and the metro track. ODbL 1.0." },
  { name: "Road speeds", by: "TomTom Traffic Index 2025 (Bengaluru)", href: "https://www.tomtom.com/traffic-index/bengaluru-traffic/", note: "How fast autos and cabs move: 14.6 km/h in the morning rush, 13.2 km/h in the evening rush, 16.6 km/h on average. Night and shoulder-hour speeds are assumptions." },
]

/** Public page: who took every photograph on the site, where it is from and under which licence. */
export default function CreditsPage() {
  return (
    <div className="min-h-screen bg-navy-50">
      <SkipLink />
      <header className="border-b border-navy-100 bg-white">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-900">
              <Bus className="h-4 w-4 text-white" aria-hidden="true" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-navy-900">TransitSwap</span>
          </Link>
          <Link to="/" className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to home
          </Link>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-5xl px-4 py-10 outline-none sm:px-6">
        <h1 className="font-display text-3xl font-bold text-navy-900">Credits</h1>
        <p className="mt-2 max-w-2xl text-navy-600">
          Every picture on TransitSwap is a real photograph by the person named below, used under the licence shown. None of them is
          AI-generated. Thank you to everyone who shares their work.
        </p>

        <h2 className="mt-10 font-display text-xl font-bold text-navy-900">Photographs</h2>
        <ul className="mt-4 grid gap-5 sm:grid-cols-2" aria-label="Photographs and their credits">
          {PHOTO_LIST.map((p) => (
            <li key={p.id} className="overflow-hidden rounded-panel border border-navy-100 bg-white shadow-card">
              <Photo id={p.id} sizes="(min-width: 640px) 480px, 100vw" className="aspect-[3/2] w-full object-cover" />
              <div className="space-y-1.5 p-4 text-sm">
                <p className="font-semibold text-navy-900">{p.alt}</p>
                <p className="text-navy-600">
                  Photo by <span className="font-medium text-navy-800">{p.credit.author}</span> on{" "}
                  <a href={p.credit.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700">
                    {p.credit.source}<ExternalLink className="h-3 w-3" aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </p>
                <p className="text-navy-600">
                  Licence:{" "}
                  <a href={p.credit.licenseUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700">
                    {p.credit.license}<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </p>
                <p className="text-xs text-navy-500">{p.credit.changes} Used for: {p.usedFor.toLowerCase()}.</p>
              </div>
            </li>
          ))}
        </ul>

        <h2 className="mt-12 font-display text-xl font-bold text-navy-900">Maps, weather, icons and fonts</h2>
        <ul className="mt-4 divide-y divide-navy-100 rounded-panel border border-navy-100 bg-white shadow-card">
          {OTHER_CREDITS.map((c) => (
            <li key={c.name} className="flex flex-col gap-0.5 p-4 text-sm sm:flex-row sm:items-baseline sm:gap-4">
              <span className="w-28 shrink-0 font-semibold text-navy-900">{c.name}</span>
              <span className="text-navy-600">
                <a href={c.href} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700">
                  {c.by}<span className="sr-only"> (opens in a new tab)</span>
                </a>
                . {c.note}
              </span>
            </li>
          ))}
        </ul>

        <h2 className="mt-12 font-display text-xl font-bold text-navy-900">Transit data</h2>
        <ul className="mt-4 divide-y divide-navy-100 rounded-panel border border-navy-100 bg-white shadow-card" aria-label="Transit data sources">
          {DATA_SOURCES.map((c) => (
            <li key={c.name} className="flex flex-col gap-0.5 p-4 text-sm sm:flex-row sm:items-baseline sm:gap-4">
              <span className="w-40 shrink-0 font-semibold text-navy-900">{c.name}</span>
              <span className="text-navy-600">
                <a href={c.href} target="_blank" rel="noopener noreferrer" className="font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700">
                  {c.by}<span className="sr-only"> (opens in a new tab)</span>
                </a>
                . {c.note}
              </span>
            </li>
          ))}
        </ul>

        <p className="mt-10 text-xs text-navy-500">
          TransitSwap is a student project. Bus routes, metro crowding, station facilities and fares come from the public datasets
          above. Bus-stop accessibility, bus crowding and anything not listed are synthetic demonstration data.
        </p>
      </main>
    </div>
  )
}
