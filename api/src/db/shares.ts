import type { ShareRow, ShareWithKeyRow } from './types'

/**
 * Tries to mark the share as paid, in ONE statement (compare-and-set).
 *
 * The WHERE clause only matches a share that exists, belongs to this bill AND is still
 * unpaid. D1 runs one write at a time, so when two requests race, the first one sets
 * paid_at and the second one's WHERE matches nothing. Exactly one request can win.
 *
 * Returns the paid share if this call won, or null if it did not (missing or already paid).
 */
export async function claimShare(
  db: D1Database,
  claim: { billId: string; shareId: string; paymentKey: string; paidAt: string },
): Promise<ShareRow | null> {
  return db
    .prepare(
      `UPDATE shares
          SET paid_at = ?1, payment_key = ?2
        WHERE id = ?3 AND bill_id = ?4 AND paid_at IS NULL
       RETURNING id, bill_id, member_id, amount_cents, paid_at`,
    )
    .bind(claim.paidAt, claim.paymentKey, claim.shareId, claim.billId)
    .first<ShareRow>()
}

/** Reads a share only if it belongs to the given bill, including the key that paid it. */
export async function findShareInBill(
  db: D1Database,
  billId: string,
  shareId: string,
): Promise<ShareWithKeyRow | null> {
  return db
    .prepare(
      `SELECT id, bill_id, member_id, amount_cents, paid_at, payment_key
         FROM shares
        WHERE id = ?1 AND bill_id = ?2`,
    )
    .bind(shareId, billId)
    .first<ShareWithKeyRow>()
}
