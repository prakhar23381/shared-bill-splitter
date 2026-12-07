import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useMemo } from 'react'
import { AddBillForm } from '../components/AddBillForm'
import { BalancesPanel } from '../components/BalancesPanel'
import { BillsSection } from '../components/BillsSection'
import { MembersPanel } from '../components/MembersPanel'
import { EmptyState, ErrorState, Skeleton, SlowHint } from '../components/StatusViews'
import { toApiError, useHome } from '../lib/queries'
import { rememberHome } from '../lib/recentHomes'

export const Route = createFileRoute('/homes/$homeId')({
  component: HomePage,
})

function HomePage() {
  const { homeId } = Route.useParams()
  const home = useHome(homeId)

  useEffect(() => {
    if (home.data) rememberHome(home.data)
  }, [home.data])

  const memberNames = useMemo(
    () => new Map((home.data?.members ?? []).map((member) => [member.id, member.name])),
    [home.data],
  )

  if (home.isError && toApiError(home.error).status === 404) {
    return (
      <EmptyState title="Home not found.">
        It may have been typed wrong. <Link to="/">Go to the start page</Link>
      </EmptyState>
    )
  }

  return (
    <div className="home-page">
      <header className="page-header">
        {home.data ? (
          <h1>{home.data.name}</h1>
        ) : home.isError ? (
          <ErrorState
            title="Could not load this home"
            error={toApiError(home.error)}
            onRetry={() => void home.refetch()}
            retrying={home.isFetching}
          />
        ) : (
          <>
            <Skeleton label="Loading home" lines={1} />
            <SlowHint active />
          </>
        )}
      </header>

      {/*
        Each section loads and fails on its own: if balances fail, bills still show.
        The bills section does not wait for the home; names fill in when it arrives.
      */}
      <div className="layout">
        <div className="main-column">
          {home.data ? (
            <AddBillForm homeId={homeId} memberCount={home.data.members.length} />
          ) : null}
          <BillsSection homeId={homeId} memberNames={memberNames} />
        </div>
        <aside className="side-column">
          {home.data ? <MembersPanel homeId={homeId} members={home.data.members} /> : null}
          <BalancesPanel homeId={homeId} />
        </aside>
      </div>
    </div>
  )
}
