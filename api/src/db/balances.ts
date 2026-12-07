import type { BalanceRow } from './types'

/**
 * What each member of the home still owes: the sum of their unpaid shares over all bills.
 * LEFT JOIN keeps members with no shares; COALESCE turns their empty sum into 0.
 * Computed on every read, so it can never drift away from the shares themselves.
 */
export async function getBalances(db: D1Database, homeId: string): Promise<BalanceRow[]> {
  const { results } = await db
    .prepare(
      `SELECT m.id AS member_id,
              m.name,
              COALESCE(SUM(CASE WHEN s.paid_at IS NULL THEN s.amount_cents END), 0)
                AS outstanding_cents
         FROM members m
         LEFT JOIN shares s ON s.member_id = m.id
        WHERE m.home_id = ?1
        GROUP BY m.id
        ORDER BY m.position`,
    )
    .bind(homeId)
    .all<BalanceRow>()
  return results
}
