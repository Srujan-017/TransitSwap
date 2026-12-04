import { Link } from "react-router-dom"

/** The quiet footer under every signed-in page: what this is, and where the credits live. */
export default function AppFooter() {
  return (
    <footer className="border-t border-navy-100 bg-white">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-sm text-navy-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p>
          © {new Date().getFullYear()} TransitSwap · A student project. Bus, metro and place data are real open data; bus crowding and bus-stop accessibility are synthetic.
        </p>
        <nav aria-label="Footer" className="flex gap-4">
          <Link to="/credits" className="font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700">Photo credits</Link>
        </nav>
      </div>
    </footer>
  )
}
