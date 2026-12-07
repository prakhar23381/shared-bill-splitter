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

export interface BillRow {
  id: string
  home_id: string
  title: string
  total_cents: number
  created_at: string
}

/** The share columns the API returns. payment_key is deliberately not part of it. */
export interface ShareRow {
  id: string
  bill_id: string
  member_id: string
  amount_cents: number
  paid_at: string | null
}

/** Only used inside the pay flow, to compare idempotency keys. Never sent to clients. */
export interface ShareWithKeyRow extends ShareRow {
  payment_key: string | null
}

export interface BalanceRow {
  member_id: string
  name: string
  outstanding_cents: number
}

export interface ShareDto {
  id: string
  memberId: string
  amountCents: number
  paidAt: string | null
}

export interface BillDto {
  id: string
  homeId: string
  title: string
  totalCents: number
  shares: ShareDto[]
}

export interface BalanceDto {
  memberId: string
  name: string
  outstandingCents: number
}

export function toShareDto(row: ShareRow): ShareDto {
  return {
    id: row.id,
    memberId: row.member_id,
    amountCents: row.amount_cents,
    paidAt: row.paid_at,
  }
}

export function toBillDto(row: BillRow, shares: ShareDto[]): BillDto {
  return {
    id: row.id,
    homeId: row.home_id,
    title: row.title,
    totalCents: row.total_cents,
    shares,
  }
}

export function toBalanceDto(row: BalanceRow): BalanceDto {
  return { memberId: row.member_id, name: row.name, outstandingCents: row.outstanding_cents }
}
