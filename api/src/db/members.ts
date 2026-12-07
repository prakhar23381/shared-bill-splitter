import type { MemberRow } from './types'

/**
 * Adds a member at the end of the home's order, in ONE statement:
 * - `FROM homes WHERE id = ?4` makes the insert produce no row when the home does not exist,
 *   so there is no gap between "check the home" and "insert" for another request to slip into.
 * - The position is MAX(position) + 1 inside the same statement. D1 runs one write at a time,
 *   so two concurrent inserts cannot read the same MAX. The UNIQUE (home_id, position)
 *   constraint is the safety net if that ever changed.
 *
 * Returns null when the home does not exist.
 */
export async function insertMember(
  db: D1Database,
  member: { id: string; homeId: string; name: string; createdAt: string },
): Promise<MemberRow | null> {
  return db
    .prepare(
      `INSERT INTO members (id, home_id, name, position, created_at)
       SELECT ?1, h.id, ?2,
              COALESCE((SELECT MAX(m.position) FROM members m WHERE m.home_id = h.id), 0) + 1,
              ?3
         FROM homes h
        WHERE h.id = ?4
       RETURNING id, home_id, name, position, created_at`,
    )
    .bind(member.id, member.name, member.createdAt, member.homeId)
    .first<MemberRow>()
}

/** Members of a home in the order they were added. */
export async function listMembers(db: D1Database, homeId: string): Promise<MemberRow[]> {
  const { results } = await db
    .prepare(
      `SELECT id, home_id, name, position, created_at
         FROM members
        WHERE home_id = ?1
        ORDER BY position`,
    )
    .bind(homeId)
    .all<MemberRow>()
  return results
}
