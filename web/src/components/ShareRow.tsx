import { useRef, useState } from 'react'
import type { ApiError } from '../lib/api'
import { formatCents } from '../lib/money'
import { toApiError, usePayShare } from '../lib/queries'
import type { Share } from '../lib/schemas'

function payErrorMessage(error: ApiError): string {
  if (error.status === 409) return 'Someone already paid this share.'
  if (error.status === 404) return 'This bill or share no longer exists.'
  if (error.isTransient) return `${error.message}. The share is still unpaid. Try again.`
  return error.message
}

export function ShareRow({
  homeId,
  billId,
  share,
  memberName,
}: {
  homeId: string
  billId: string
  share: Share
  memberName: string
}) {
  const pay = usePayShare(homeId, billId)
  const [error, setError] = useState<string | null>(null)

  // One Idempotency-Key per payment attempt. If the request fails because of the network,
  // a timeout or a 5xx, we KEEP the key: the first request may have reached the server and
  // succeeded, and retrying with the same key then gets that result back instead of a 409.
  const keyRef = useRef<string | null>(null)

  function handlePay() {
    keyRef.current ??= crypto.randomUUID()
    setError(null)
    pay.mutate(
      { shareId: share.id, idempotencyKey: keyRef.current },
      {
        onSuccess: () => {
          keyRef.current = null
        },
        onError: (raw) => {
          const apiError = toApiError(raw)
          // A definite answer (404/409) ends this attempt; a transient failure does not.
          if (!apiError.isTransient) keyRef.current = null
          setError(payErrorMessage(apiError))
        },
      },
    )
  }

  const paid = share.paidAt !== null

  return (
    <li className={`share ${paid ? 'share-paid' : ''}`}>
      <div className="share-main">
        <span className="share-name">{memberName}</span>
        <span className="share-amount">{formatCents(share.amountCents)}</span>
        {paid ? (
          <span className="badge paid" title={share.paidAt ?? undefined}>
            Paid {formatPaidAt(share.paidAt)}
          </span>
        ) : (
          <button
            type="button"
            className="button small"
            onClick={handlePay}
            disabled={pay.isPending}
            aria-label={`Pay ${formatCents(share.amountCents)} for ${memberName}`}
          >
            {pay.isPending ? 'Paying…' : error ? 'Retry' : 'Pay'}
          </button>
        )}
      </div>
      {error ? (
        <p className="row-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  )
}

function formatPaidAt(paidAt: string | null): string {
  if (!paidAt) return ''
  const date = new Date(paidAt)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString()
}
