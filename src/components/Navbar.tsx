import { useEffect, useId, useRef, useState } from "react"
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom"
import { Accessibility, Award, Bus, ChevronDown, FlaskConical, History, LogOut, Shield, User } from "lucide-react"
import { useAuthContext } from "../context/AuthContext"
import Avatar from "./ui/Avatar"
import LanguageSwitch from "./LanguageSwitch"
import { useT } from "../i18n/I18nProvider"

/**
 * The top bar. On a desktop it holds the logo, the five main links and the account menu. On a phone (below 768 px) the main
 * links live in the bottom tab bar instead (BottomTabBar), so this bar shrinks to the logo and the account menu, which
 * also carries the links the tab bar has no room for (Research, and Admin for admins).
 */
export default function Navbar() {
  const { isAuthenticated, user, logout } = useAuthContext()
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const menuId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const firstName = user?.name?.split(" ")[0] ?? ""

  // A new page closes the menu; Escape closes it and puts focus back on its button.
  useEffect(() => { setOpen(false) }, [pathname])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open])

  const handleLogout = () => {
    setOpen(false)
    logout()
    navigate("/")
  }

  // The rider's own pages first; the pages that show judges and examiners how it works (Demo Lab, Research) live in
  // the "For judges" menu beside them, so a rider's bar stays short and calm.
  const navLinks = isAuthenticated
    ? [
        { to: "/dashboard", label: t("nav.home") },
        { to: "/plan", label: t("nav.plan") },
        { to: "/saved-routes", label: t("nav.saved") },
        { to: "/history", label: t("nav.history") },
        ...(user?.role === "admin" ? [{ to: "/admin", label: "Admin", lgOnly: true }] : []),
      ]
    : // A visitor without an account can plan trips and try the Demo Lab.
      [
        { to: "/plan", label: t("nav.plan") },
      ]
  const judgeLinks = isAuthenticated
    ? [
        { to: "/demo-lab", label: t("nav.demoLab"), note: t("nav.demoLabNote") },
        { to: "/access-map", label: t("nav.accessMap"), note: t("nav.accessMapNote") },
        { to: "/research", label: t("nav.research"), note: t("nav.researchNote") },
      ]
    : [
        { to: "/demo-lab", label: t("nav.demoLab"), note: t("nav.demoLabNote") },
        { to: "/access-map", label: t("nav.accessMap"), note: t("nav.accessMapNote") },
      ]
  const [judgesOpen, setJudgesOpen] = useState(false)
  const judgesMenuId = useId()
  const judgesButtonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { setJudgesOpen(false) }, [pathname])
  useEffect(() => {
    if (!judgesOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setJudgesOpen(false)
        judgesButtonRef.current?.focus()
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [judgesOpen])

  const menuLink = "flex min-h-11 items-center gap-2.5 px-4 py-2.5 text-sm text-navy-700 transition-colors hover:bg-navy-50"

  return (
    <header className="sticky top-0 z-50 border-b border-navy-100 bg-white/90 backdrop-blur-lg">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-3">
          {/* Logo */}
          <Link to={isAuthenticated ? "/dashboard" : "/"} className="flex flex-shrink-0 items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-900">
              <Bus className="h-[18px] w-[18px] text-white" aria-hidden="true" />
            </div>
            {/* Between a phone and a laptop the six links need the room, so the wordmark is read aloud but not shown. */}
            <span className="font-display text-lg font-bold tracking-tight text-navy-900 max-lg:sr-only">TransitSwap</span>
          </Link>

          {/* Main links: desktop only (a phone uses the bottom tab bar). The landing page has its own section links. */}
          {(isAuthenticated || pathname !== "/") && (
            <nav aria-label="Main" className="hidden items-center gap-1 rounded-full bg-navy-100/70 p-1 md:flex">
              {navLinks.map((l) => (
                <NavLink
                  key={l.to}
                  to={l.to}
                  className={({ isActive }) =>
                    `whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors lg:px-4 ${"lgOnly" in l ? "max-lg:hidden" : ""} ${
                      isActive ? "bg-white text-navy-900 shadow-card" : "text-navy-600 hover:text-navy-900"
                    }`
                  }
                >
                  {l.label}
                </NavLink>
              ))}
              <div className="relative">
                <button
                  ref={judgesButtonRef}
                  type="button"
                  onClick={() => setJudgesOpen((v) => !v)}
                  aria-expanded={judgesOpen}
                  aria-controls={judgesMenuId}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-3 py-2 text-sm font-medium transition-colors lg:px-4 ${
                    judgeLinks.some((l) => pathname.startsWith(l.to)) ? "bg-white text-navy-900 shadow-card" : "text-navy-600 hover:text-navy-900"
                  }`}
                >
                  <Award className="h-3.5 w-3.5" aria-hidden="true" /> {t("nav.judges")}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${judgesOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                </button>
                {judgesOpen && (
                  <>
                    <div className="fixed inset-0 z-10" aria-hidden="true" onClick={() => setJudgesOpen(false)} />
                    <div id={judgesMenuId} className="absolute right-0 z-20 mt-2 w-72 overflow-hidden rounded-panel border border-navy-100 bg-white py-2 shadow-float">
                      {judgeLinks.map((l) => (
                        <Link key={l.to} to={l.to} className="flex min-h-11 flex-col px-4 py-2.5 transition-colors hover:bg-navy-50">
                          <span className="text-sm font-semibold text-navy-900">{l.label}</span>
                          <span className="text-xs text-navy-600">{l.note}</span>
                        </Link>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </nav>
          )}

          {/* Language and account */}
          <div className="ml-auto flex items-center gap-2 md:ml-0">
            <LanguageSwitch />
          </div>
          {/* Account */}
          {isAuthenticated ? (
            <div className="relative">
              <button
                ref={buttonRef}
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-controls={menuId}
                aria-label="Account menu"
                className="flex min-h-11 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3 transition-colors hover:bg-navy-100"
              >
                <Avatar name={user?.name ?? "?"} size="sm" />
                <span className="hidden text-sm font-medium text-navy-700 lg:inline">{firstName}</span>
                <ChevronDown className={`h-3.5 w-3.5 text-navy-500 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
              </button>
              {open && (
                <>
                  <div className="fixed inset-0 z-10" aria-hidden="true" onClick={() => setOpen(false)} />
                  <div id={menuId} className="absolute right-0 z-20 mt-2 w-64 overflow-hidden rounded-panel border border-navy-100 bg-white py-2 shadow-float">
                    <div className="border-b border-navy-100 px-4 py-3">
                      <p className="text-sm font-semibold text-navy-900">{user?.name}</p>
                      <p className="mt-0.5 truncate text-xs text-navy-500">{user?.email}</p>
                    </div>
                    <Link to="/profile" className={menuLink}><User className="h-4 w-4" aria-hidden="true" /> Profile &amp; Preferences</Link>
                    <Link to="/history" className={menuLink}><History className="h-4 w-4" aria-hidden="true" /> Travel History</Link>
                    {/* On a phone the bottom tab bar has no room for these, so they live here. */}
                    <Link to="/access-map" className={`${menuLink} md:hidden`}><Accessibility className="h-4 w-4" aria-hidden="true" /> {t("nav.accessMap")}</Link>
                    <Link to="/research" className={`${menuLink} md:hidden`}><FlaskConical className="h-4 w-4" aria-hidden="true" /> Research</Link>
                    <Link to="/demo-lab" className={`${menuLink} md:hidden`}><FlaskConical className="h-4 w-4" aria-hidden="true" /> Demo Lab</Link>
                    {user?.role === "admin" && (
                      <Link to="/admin" className={`${menuLink} lg:hidden`}><Shield className="h-4 w-4" aria-hidden="true" /> Admin</Link>
                    )}
                    <hr className="my-1 border-navy-100" />
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex min-h-11 w-full items-center gap-2.5 px-4 py-2.5 text-sm text-danger transition-colors hover:bg-red-50"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" /> Sign Out
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link to="/login" className="px-4 py-2 text-sm font-medium text-navy-700 transition-colors hover:text-navy-900">
                {t("nav.signIn")}
              </Link>
              <Link to="/register" className="rounded-full bg-navy-900 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-navy-800">
                {t("nav.getStarted")}
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
