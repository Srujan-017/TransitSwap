import { useId, useState, type FormEvent } from "react"
import { useNavigate } from "react-router-dom"
import { ArrowRight, MapPin } from "lucide-react"
import Button from "../ui/Button"
import ProfileIcon from "../ui/ProfileIcon"
import { useT } from "../../i18n/I18nProvider"
import type { TextKey } from "../../i18n/en"

const PROFILES: Array<{ id: string; label: TextKey }> = [
  { id: "standard", label: "profile.standard" },
  { id: "fastest", label: "profile.fastest" },
  { id: "cheapest", label: "profile.cheapest" },
  { id: "wheelchair", label: "profile.wheelchair" },
  { id: "senior", label: "profile.senior" },
]

/** The same key and shape PlanTripPage reads once, then clears (see readLandingSearch there). */
export const LANDING_SEARCH_KEY = "ts_landing_search"

interface HeroSearchProps {
  /** Kept for callers; everyone now goes straight to the planner (planning needs no account, saving does). */
  isAuthenticated?: boolean
}

/**
 * The "Where to?" box on the Landing page. What a visitor types (and the travel profile they pick) is carried through
 * sessionStorage and pre-fills the planner's own search, so nobody has to type it twice. Planning needs no account.
 */
export default function HeroSearch(_props: HeroSearchProps) {
  const [origin, setOrigin] = useState("")
  const [destination, setDestination] = useState("")
  const [profile, setProfile] = useState("standard")
  const navigate = useNavigate()
  const { t } = useT()
  const profileLabelId = useId()

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    if (origin.trim() || destination.trim()) {
      try {
        sessionStorage.setItem(LANDING_SEARCH_KEY, JSON.stringify({ origin: origin.trim(), destination: destination.trim(), profile }))
      } catch {
        // Private-browsing contexts can throw on sessionStorage access; never block navigation over a convenience.
      }
    }
    navigate("/plan")
  }

  const field =
    "w-full min-h-12 rounded-control border border-navy-200 bg-white pl-11 pr-4 py-3 text-sm text-navy-900 placeholder-navy-500 transition-colors focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/25"

  return (
    <form onSubmit={handleSubmit} className="overflow-hidden rounded-sheet bg-white shadow-pop" aria-label="Plan a journey">
      <div className="space-y-4 p-5 sm:p-6">
        <div className="space-y-2.5">
          <div className="relative">
            <span aria-hidden="true" className="absolute left-4 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-brand-500 bg-white" />
            <input
              type="text"
              aria-label="From"
              placeholder={t("landing.from")}
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              className={field}
            />
          </div>
          <div className="relative">
            <MapPin aria-hidden="true" className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-danger" />
            <input
              type="text"
              aria-label="To"
              placeholder={t("landing.to")}
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              className={field}
            />
          </div>
        </div>

        <div role="group" aria-labelledby={profileLabelId}>
          <p id={profileLabelId} className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-navy-500">
            {t("landing.profile")}
          </p>
          <div className="flex flex-wrap gap-2">
            {PROFILES.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={profile === p.id}
                onClick={() => setProfile(p.id)}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  profile === p.id ? "bg-brand-500 text-white" : "bg-navy-100 text-navy-700 hover:bg-navy-200"
                }`}
              >
                <ProfileIcon id={p.id} className="h-4 w-4" />
                {t(p.label)}
              </button>
            ))}
          </div>
        </div>

        <Button type="submit" fullWidth size="lg" icon={<ArrowRight className="h-4 w-4" />} iconPosition="right">
          {t("landing.find")}
        </Button>
      </div>
    </form>
  )
}
