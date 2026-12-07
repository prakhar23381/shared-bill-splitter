import { formatCents } from '../lib/money'
import type { Bill } from '../lib/schemas'
import { ShareRow } from './ShareRow'

export function BillCard({
  homeId,
  bill,
  memberNames,
}: {
  homeId: string
  bill: Bill
  memberNames: ReadonlyMap<string, string>
}) {
  const paidCount = bill.shares.filter((share) => share.paidAt !== null).length

  return (
    <article className="card bill">
      <header className="bill-header">
        <h3>{bill.title}</h3>
        <span className="bill-total">{formatCents(bill.totalCents)}</span>
      </header>
      <p className="muted small">
        {paidCount} of {bill.shares.length} paid
      </p>
      <ul className="shares">
        {bill.shares.map((share) => (
          <ShareRow
            key={share.id}
            homeId={homeId}
            billId={bill.id}
            share={share}
            memberName={memberNames.get(share.memberId) ?? 'Unknown member'}
          />
        ))}
      </ul>
    </article>
  )
}
