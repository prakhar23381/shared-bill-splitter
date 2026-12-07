import type { HomeRow } from './types'

export async function insertHome(
  db: D1Database,
  home: { id: string; name: string; createdAt: string },
): Promise<HomeRow> {
  const row = await db
    .prepare(
      `INSERT INTO homes (id, name, created_at) VALUES (?1, ?2, ?3)
       RETURNING id, name, created_at`,
    )
    .bind(home.id, home.name, home.createdAt)
    .first<HomeRow>()
  // RETURNING always yields the inserted row; a null here means D1 misbehaved.
  if (!row) throw new Error('insertHome returned no row')
  return row
}

export async function homeExists(db: D1Database, homeId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS found FROM homes WHERE id = ?1')
    .bind(homeId)
    .first<{ found: number }>()
  return row !== null
}

export async function getHome(db: D1Database, homeId: string): Promise<HomeRow | null> {
  return db
    .prepare('SELECT id, name, created_at FROM homes WHERE id = ?1')
    .bind(homeId)
    .first<HomeRow>()
}
