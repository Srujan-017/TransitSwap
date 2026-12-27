import L from "leaflet"
import { useMemo } from "react"
import { MapContainer, Marker, TileLayer, Tooltip, ZoomControl } from "react-leaflet"
import { useT } from "../../i18n/I18nProvider"
import { AREA_KINDS, AREA_LOOK, type AccessArea, type AreaKind } from "../../utils/accessMap"
import { STREET_TILES } from "./mapTiles"

interface Props {
  areas: AccessArea[]
  /** Names of the areas to stand out; null shows all alike. */
  highlighted: Set<string> | null
}

const pin = (kind: AreaKind, size: number) => L.divIcon({
  className: "",
  iconSize: [size, size],
  iconAnchor: [size / 2, size / 2],
  html: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true"><path d="${AREA_LOOK[kind].shape}" fill="${AREA_LOOK[kind].color}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`,
})

/** Every locality as a coloured shape. The same rows are in the table under it, so the marks are left out of the tab order. */
export default function AccessMap({ areas, highlighted }: Props) {
  const { t } = useT()
  const pins = useMemo(() => Object.fromEntries(AREA_KINDS.map((k) => [k, { usual: pin(k, 18), big: pin(k, 28) }])) as Record<AreaKind, { usual: L.DivIcon; big: L.DivIcon }>, [])
  return (
    <MapContainer center={[12.98, 77.6]} zoom={10} scrollWheelZoom={false} zoomControl={false} className="h-full w-full">
      <TileLayer url={STREET_TILES.url} attribution={STREET_TILES.attribution} maxZoom={STREET_TILES.maxZoom} {...(STREET_TILES.subdomains ? { subdomains: STREET_TILES.subdomains } : {})} />
      <ZoomControl position="topright" />
      {areas.map((area) => {
        const on = highlighted?.has(area.name) ?? false
        return (
          <Marker
            key={`${area.name} ${area.latitude}`}
            position={[area.latitude, area.longitude]}
            icon={on ? pins[area.kind].big : pins[area.kind].usual}
            opacity={highlighted && !on ? 0.3 : 1}
            zIndexOffset={on ? 1000 : 0}
            keyboard={false}
          >
            <Tooltip>
              <strong>{area.name}</strong><br />
              {t(`am.${area.kind}`)}
              {area.kind !== "at_destination" && area.minutes !== null && <><br />{t("am.trip", { minutes: area.minutes, fare: area.fare ?? 0 })}</>}
            </Tooltip>
          </Marker>
        )
      })}
    </MapContainer>
  )
}
