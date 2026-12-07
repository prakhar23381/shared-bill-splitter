import { createRootRoute, type ErrorComponentProps, Link, Outlet } from '@tanstack/react-router'

export const Route = createRootRoute({
  component: RootLayout,
  errorComponent: RootError,
  notFoundComponent: NotFound,
})

function RootLayout() {
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">
          Bill Splitter
        </Link>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </div>
  )
}

/** Last line of defense: a render error anywhere shows this instead of a blank page. */
export function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <div className="app">
      <main className="page">
        <div className="error-box" role="alert">
          <p className="error-title">Something went wrong on this page.</p>
          <p>{error instanceof Error ? error.message : 'Unknown error'}</p>
          <button type="button" className="button secondary" onClick={reset}>
            Try again
          </button>
        </div>
      </main>
    </div>
  )
}

export function NotFound() {
  return (
    <div className="empty">
      <p className="empty-title">Page not found.</p>
      <Link to="/">Go to the start page</Link>
    </div>
  )
}
