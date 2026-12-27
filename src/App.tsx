import { Suspense, lazy } from "react"
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom"
import { AuthProvider, useAuthContext } from "./context/AuthContext"
import { I18nProvider } from "./i18n/I18nProvider"
import MainLayout from "./layouts/MainLayout"
import LandingPage from "./pages/LandingPage"
import LoginPage from "./pages/LoginPage"
import RegisterPage from "./pages/RegisterPage"
import NotFoundPage from "./pages/NotFoundPage"
import LoadingSpinner from "./components/ui/LoadingSpinner"

// Phase 11 (P11) — Landing/Login/Register stay eager (they're the first
// screen an unauthenticated visitor loads), but everything behind
// ProtectedRoute is route-split into its own chunk and only fetched once a
// user actually navigates there, instead of all 6 pages — including the
// admin console most users never open — inflating the one 459 kB main
// bundle every visitor downloads upfront (PROJECT_MASTER_PLAN.md §26 P11 /
// §9 "459 kB main chunk"). MapView.tsx was already lazy-loaded this same way.
const DashboardPage = lazy(() => import("./pages/DashboardPage"))
const PlanTripPage = lazy(() => import("./pages/PlanTripPage"))
const ProfilePage = lazy(() => import("./pages/ProfilePage"))
const HistoryPage = lazy(() => import("./pages/HistoryPage"))
const SavedRoutesPage = lazy(() => import("./pages/SavedRoutesPage"))
const AdminDashboardPage = lazy(() => import("./pages/AdminDashboardPage"))
const ResearchPage = lazy(() => import("./pages/ResearchPage"))
const DemoLabPage = lazy(() => import("./pages/DemoLabPage"))
const AccessMapPage = lazy(() => import("./pages/AccessMapPage"))
const FollowTripPage = lazy(() => import("./pages/FollowTripPage"))
// The team's field forms (upgrade plan, tasks 7 and 8).
const TestRidePage = lazy(() => import("./pages/TestRidePage"))
const StopSurveyPage = lazy(() => import("./pages/StopSurveyPage"))
// Public (no sign-in) and tiny; loaded only when someone follows a "Photo credits" link.
const CreditsPage = lazy(() => import("./pages/CreditsPage"))

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuthContext()
  if (isLoading) return <LoadingSpinner fullPage size="lg" text="Loading TransitSwap…" />
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return <>{children}</>
}

// Problem 23 — frontend gate is a UX convenience only; the backend independently
// enforces requireAdmin on every /api/admin/* route regardless of what this shows.
function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, user } = useAuthContext()
  if (isLoading) return <LoadingSpinner fullPage size="lg" text="Loading TransitSwap…" />
  if (!isAuthenticated) return <Navigate to="/login" replace />
  if (user?.role !== "admin") return <Navigate to="/dashboard" replace />
  return <>{children}</>
}

// Pages anyone may use, signed in or not (planning a trip, the Demo Lab). They wait for the saved session to be checked
// first, so a signed-in rider's own profile and learned preferences are used from the very first search, but they never
// send a visitor to the sign-in page.
function AuthReady({ children }: { children: React.ReactNode }) {
  const { isLoading } = useAuthContext()
  if (isLoading) return <LoadingSpinner fullPage size="lg" text="Loading TransitSwap…" />
  return <>{children}</>
}

function GuestRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuthContext()
  if (isLoading) return <LoadingSpinner fullPage size="lg" text="Loading TransitSwap…" />
  if (isAuthenticated) return <Navigate to="/dashboard" replace />
  return <>{children}</>
}

function AppRoutes() {
  return (
    <Routes>
      {/* Public */}
      <Route path="/" element={<LandingPage />} />
      <Route path="/credits" element={<Suspense fallback={<LoadingSpinner fullPage />}><CreditsPage /></Suspense>} />

      {/* A shared journey: opened by family from a link, with no account */}
      <Route path="/follow/:token" element={<Suspense fallback={<LoadingSpinner fullPage />}><FollowTripPage /></Suspense>} />

      {/* Guest-only (redirect to dashboard if logged in) */}
      <Route path="/login" element={<GuestRoute><LoginPage /></GuestRoute>} />
      <Route path="/register" element={<GuestRoute><RegisterPage /></GuestRoute>} />

      {/* Open to everyone: plan a trip and try the Demo Lab without an account (saving needs one). */}
      <Route element={<AuthReady><MainLayout /></AuthReady>}>
        <Route
          path="/plan"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <PlanTripPage />
            </Suspense>
          }
        />
        <Route
          path="/demo-lab"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <DemoLabPage />
            </Suspense>
          }
        />
        <Route
          path="/access-map"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <AccessMapPage />
            </Suspense>
          }
        />
      </Route>

      {/* Protected app */}
      <Route element={<ProtectedRoute><MainLayout /></ProtectedRoute>}>
        <Route
          path="/dashboard"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <DashboardPage />
            </Suspense>
          }
        />
        <Route
          path="/profile"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <ProfilePage />
            </Suspense>
          }
        />
        <Route
          path="/history"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <HistoryPage />
            </Suspense>
          }
        />
        <Route
          path="/saved-routes"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <SavedRoutesPage />
            </Suspense>
          }
        />
        <Route
          path="/research"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <ResearchPage />
            </Suspense>
          }
        />
        <Route
          path="/field/ride"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <TestRidePage />
            </Suspense>
          }
        />
        <Route
          path="/field/stop"
          element={
            <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
              <StopSurveyPage />
            </Suspense>
          }
        />
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <Suspense fallback={<LoadingSpinner fullPage size="lg" text="Loading…" />}>
                <AdminDashboardPage />
              </Suspense>
            </AdminRoute>
          }
        />
      </Route>

      {/* 404 */}
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <I18nProvider>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </I18nProvider>
    </BrowserRouter>
  )
}
