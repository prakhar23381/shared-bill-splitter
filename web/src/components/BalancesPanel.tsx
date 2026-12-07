import type { ReactNode } from 'react'
import { formatCents } from '../lib/money'
import { toApiError, useBalances } from '../lib/queries'
import { EmptyState, ErrorState, Skeleton } from './StatusViews'

export function BalancesPanel({ homeId }: { homeId: string }) {
  const balances = useBalances(homeId)

  let content: ReactNode
  if (balances.isPending) {
    content = <Skeleton label="Loading balances" lines={2} />
  } else if (balances.isError && balances.data === undefined) {
    content = (
      <ErrorState
        title="Could not load balances"
        error={toApiError(balances.error)}
        onRetry={() => void balances.refetch()}
        retrying={balances.isFetching}
      />
    )
  } else if (balances.data.length === 0) {
    content = <EmptyState title="No members yet." />
  } else {
    content = (
      <ul className="balances">
        {balances.data.map((balance) => (
          <li key={balance.memberId}>
            <span>{balance.name}</span>
            <span className={balance.outstandingCents === 0 ? 'settled' : 'owes'}>
              {balance.outstandingCents === 0 ? 'Settled' : formatCents(balance.outstandingCents)}
            </span>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <section className="card" aria-labelledby="balances-heading" aria-live="polite">
      <h2 id="balances-heading">Still owed</h2>
      {content}
    </section>
  )
}
