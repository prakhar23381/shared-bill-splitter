// Rows exactly as D1 returns them (snake_case), and the public JSON shapes (camelCase).
// Mappers live here so a column rename only touches one file.

export interface HomeRow {
  id: string
  name: string
  created_at: string
}

export interface MemberRow {
  id: string
  home_id: string
  name: string
  position: number
  created_at: string
}

export interface HomeDto {
  id: string
  name: string
}

export interface MemberDto {
  id: string
  homeId: string
  name: string
}

export function toHomeDto(row: HomeRow): HomeDto {
  return { id: row.id, name: row.name }
}

export function toMemberDto(row: MemberRow): MemberDto {
  return { id: row.id, homeId: row.home_id, name: row.name }
}
