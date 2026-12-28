import L from "leaflet"
import { useEffect } from "react"
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, ZoomControl, useMap } from "react-leaflet"
import { useT } from "../../i18n/I18nProvider"
import { haversine } from "../../navigation/geo"
import type { FollowedTrip } from "../../services/shareService"
import { isStraightLineEstimate, STRAIGHT_LINE_DASH } from "../../utils/pathQuality"
import { STREET_TILES } from "./mapTiles"

const LINE: Record<string, string> = { metro: "#1f5bd8", bus: "#0f766e", auto: "#e0a500", walking: "#475569" }
const RIDER = L.divIcon({
  className: "",
  iconSize: [26, 26],
  iconAnchor: [13, 13],
  html: `<div style="width:26px;height:26px;border-radius:50%;background:#1f5bd8;border:4px solid #fff;box-shadow:0 1px 6px rgba(15,23,42,.6);box-sizing:border-box"></div>`,
})

/** The traveller's phone had no road for this step yet: a straight line. The road follows by itself when their phone gets it. */
function isStraight({ mode, path }: FollowedTrip["steps"][number]): boolean {
  if (path?.length !== 2) return false
  const [from, to] = path.map(([longitude, latitude]) => ({ latitude, longitude }))
  return isStraightLineEstimate({ mode, distanceMeters: haversine(from, to), geometry: { coordinates: path } })
}

/** The whole journey first; after that the map only moves when the rider would leave the picture. */
function KeepInView({ trip }: { trip: FollowedTrip }) {
  const map = useMap()
  useEffect(() => {
    const points = trip.steps.flatMap((s) => s.path ?? []).map(([lng, lat]) => [lat, lng] as [number, number])
    map.fitBounds(L.latLngBounds([...points, [trip.destination.latitude, trip.destination.longitude]]), { padding: [30, 30], maxZoom: 16, animate: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map])
  const { latitude, longitude } = trip.position ?? {}
  useEffect(() => {
    if (latitude !== undefined && longitude !== undefined && !map.getBounds().contains([latitude, longitude])) map.panTo([latitude, longitude])
  }, [map, latitude, longitude])
  return null
}

export default function FollowMap({ trip }: { trip: FollowedTrip }) {
  const { t } = useT()
  return (
    <MapContainer center={[trip.destination.latitude, trip.destination.longitude]} zoom={13} zoomControl={false} className="h-full w-full">
      <TileLayer url={STREET_TILES.url} attribution={STREET_TILES.attribution} maxZoom={STREET_TILES.maxZoom} {...(STREET_TILES.subdomains ? { subdomains: STREET_TILES.subdomains } : {})} />
      <ZoomControl position="topright" />
      {trip.steps.map((s, i) => s.path && (
        <Polyline
          key={i}
          positions={s.path.map(([lng, lat]) => [lat, lng] as [number, number])}
          pathOptions={{ color: LINE[s.mode] ?? "#475569", weight: 5, opacity: i < trip.legIndex ? 0.35 : 0.9, dashArray: isStraight(s) ? STRAIGHT_LINE_DASH : undefined }}
        >
          {isStraight(s) && <Tooltip permanent direction="center" className="approx-path">{t("step.approxPath")}</Tooltip>}
        </Polyline>
      ))}
      <CircleMarker center={[trip.destination.latitude, trip.destination.longitude]} radius={9} pathOptions={{ color: "#fff", weight: 3, fillColor: "#dc2626", fillOpacity: 1 }} />
      {trip.position && <Marker position={[trip.position.latitude, trip.position.longitude]} icon={RIDER} keyboard={false} interactive={false} />}
      <KeepInView trip={trip} />
    </MapContainer>
  )
}
