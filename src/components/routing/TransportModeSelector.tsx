import { Car, Footprints, Bike } from "lucide-react"
import type { TextKey } from "../../i18n/en"
import { useT } from "../../i18n/I18nProvider"
import type { TransportMode } from "../../types/map"

interface Props {
  value: TransportMode
  onChange: (mode: TransportMode) => void
}

const MODES: { id: TransportMode; label: TextKey; icon: React.ReactNode }[] = [
  { id: "driving", label: "plan.drive", icon: <Car className="w-4 h-4" /> },
  { id: "walking", label: "mode.walk", icon: <Footprints className="w-4 h-4" /> },
  { id: "cycling", label: "plan.cycle", icon: <Bike className="w-4 h-4" /> },
]

export default function TransportModeSelector({ value, onChange }: Props) {
  const { t } = useT()
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-semibold text-navy-500 uppercase tracking-wider">
        {t("plan.transportMode")}
      </label>
      <div className="flex gap-2">
        {MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => onChange(m.id)}
            className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-full text-sm font-semibold transition-all ${
              value === m.id
                ? "bg-brand-500 text-white shadow-card"
                : "bg-navy-50 text-navy-600 hover:bg-navy-100"
            }`}
          >
            {m.icon}
            {t(m.label)}
          </button>
        ))}
      </div>
    </div>
  )
}
