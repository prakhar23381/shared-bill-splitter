import type { BillRow, ShareRow } from './types'

export interface NewBill {
  id: string
  homeId: string
  title: string
  totalCents: number
  createdAt: string
  shares: { id: string; memberId: string; amountCents: number }[]
}

/**
 * Writes the bill and all its shares in one D1 batch. D1 runs a batch as a single
 * transaction: if any statement fails, none of them is applied, so a bill can never exist
 * with missing shares (and the shares always add up to the total).
 */
export async function insertBillWithShares(db: D1Database, bill: NewBill): Promise<void> {
  const insertBill = db
    .prepare(
      `INSERT INTO bills (id, home_id, title, total_cents, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    )
    .bind(bill.id, bill.homeId, bill.title, bill.totalCents, bill.createdAt)

  const insertShares = bill.shares.map((share) =>
    db
      .prepare(
        `INSERT INTO shares (id, bill_id, member_id, home_id, amount_cents)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(share.id, bill.id, share.memberId, bill.homeId, share.amountCents),
  )

  await db.batch([insertBill, ...insertShares])
}

export async function billExists(db: D1Database, billId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS found FROM bills WHERE id = ?1')
    .bind(billId)
    .first<{ found: number }>()
  return row !== null
}

/**
 * All bills of a home (newest first) and all their shares, in two queries instead of
 * one query per bill. Shares come back in member order, so each bill's list is too.
 *
 * Bills are read first on purpose: a bill and its shares are written in one batch, so any
 * bill we have read already has all of its shares in the table for the second query.
 */
export async function listBillsWithShares(
  db: D1Database,
  homeId: string,
): Promise<{ bills: BillRow[]; shares: ShareRow[] }> {
  const bills = await db
    .prepare(
      `SELECT id, home_id, title, total_cents, created_at
         FROM bills
        WHERE home_id = ?1
        ORDER BY created_at DESC, rowid DESC`,
    )
    .bind(homeId)
    .all<BillRow>()

  const shares = await db
    .prepare(
      `SELECT s.id, s.bill_id, s.member_id, s.amount_cents, s.paid_at
         FROM shares s
         JOIN members m ON m.id = s.member_id
        WHERE s.home_id = ?1
        ORDER BY m.position`,
    )
    .bind(homeId)
    .all<ShareRow>()

  return { bills: bills.results, shares: shares.results }
}
