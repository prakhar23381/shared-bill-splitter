import type { ReactNode } from 'react'
import { toApiError, useBills } from '../lib/queries'
import { BillCard } from './BillCard'
import { EmptyState, ErrorState, Skeleton, SlowHint } from './StatusViews'

export function BillsSection({
  homeId,
  memberNames,
}: {
  homeId: string
  memberNames: ReadonlyMap<string, string>
}) {
  const bills = useBills(homeId)

  let content: ReactNode
  if (bills.isPending) {
    content = (
      <>
        <Skeleton label="Loading bills" lines={4} />
        <SlowHint active />
      </>
    )
  } else if (bills.isError && bills.data === undefined) {
    content = (
      <ErrorState
        title="Could not load the bills"
        error={toApiError(bills.error)}
        onRetry={() => void bills.refetch()}
        retrying={bills.isFetching}
      />
    )
  } else if (bills.data.length === 0) {
    content = <EmptyState title="No bills yet.">Add a bill above to split it.</EmptyState>
  } else {
    content = (
      <div className="bill-list">
        {bills.data.map((bill) => (
          <BillCard key={bill.id} homeId={homeId} bill={bill} memberNames={memberNames} />
        ))}
      </div>
    )
  }

  return (
    <section aria-labelledby="bills-heading">
      <h2 id="bills-heading">Bills</h2>
      {/* A failed background refresh keeps the bills we already have on screen. */}
      {bills.isError && bills.data !== undefined ? (
        <p className="hint warning" role="status">
          Could not refresh the bills: {toApiError(bills.error).message}
        </p>
      ) : null}
      {content}
    </section>
  )
}
