import { NavLink } from "react-router-dom"
import { Bookmark, FlaskConical, History, House, LogIn, Route, UserRound } from "lucide-react"
import { useAuthContext } from "../context/AuthContext"
import { useT } from "../i18n/I18nProvider"
import type { TextKey } from "../i18n/en"

const TABS: Array<{ to: string; label: TextKey; Icon: typeof House }> = [
  { to: "/dashboard", label: "nav.home", Icon: House },
  { to: "/plan", label: "nav.plan", Icon: Route },
  { to: "/saved-routes", label: "nav.savedShort", Icon: Bookmark },
  { to: "/history", label: "nav.history", Icon: History },
  { to: "/profile", label: "nav.profile", Icon: UserRound },
]

// A visitor without an account can plan trips and use the Demo Lab; the rest needs a sign-in.
const GUEST_TABS: Array<{ to: string; label: TextKey; Icon: typeof House }> = [
  { to: "/", label: "nav.home", Icon: House },
  { to: "/plan", label: "nav.plan", Icon: Route },
  { to: "/demo-lab", label: "nav.demoLab", Icon: FlaskConical },
  { to: "/login", label: "nav.signInShort", Icon: LogIn },
]

/**
 * The phone's main navigation: five tabs fixed to the bottom of the screen, like an app. Shown only below 768 px; on a
 * desktop the top bar carries the same links, and this bar is not in the layout at all (display: none), so a link is
 * never offered twice at the same time. Each tab is at least 64 px tall, past the 44 px touch-target guideline. The live
 * navigation screen sits above this bar (z-index 60 against 40).
 */
export default function BottomTabBar() {
  const { isAuthenticated } = useAuthContext()
  const { t } = useT()
  const tabs = isAuthenticated ? TABS : GUEST_TABS
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-navy-200 bg-white/95 backdrop-blur md:hidden pb-[env(safe-area-inset-bottom)]">
      <ul className={`mx-auto grid max-w-xl ${tabs.length === 5 ? "grid-cols-5" : "grid-cols-4"}`}>
        {tabs.map(({ to, label, Icon }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={to === "/"}
              className={({ isActive }) =>
                `relative flex min-h-16 flex-col items-center justify-center gap-0.5 px-1 text-xs font-semibold transition-colors ${
                  isActive ? "text-brand-700" : "text-navy-600 hover:text-navy-900"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span aria-hidden="true" className={`absolute top-0 h-0.5 w-8 rounded-b-full ${isActive ? "bg-brand-500" : "bg-transparent"}`} />
                  <Icon className="h-5 w-5" aria-hidden="true" strokeWidth={isActive ? 2.4 : 2} />
                  <span>{t(label)}</span>
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
