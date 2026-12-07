// Money is always whole cents (integers). These helpers never multiply or divide floats.

/** 123456 → "$1,234.56". Integer division only, so there is no 0.1 + 0.2 style drift. */
export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const dollars = Math.floor(abs / 100).toLocaleString('en-US')
  const rest = String(abs % 100).padStart(2, '0')
  return `${sign}$${dollars}.${rest}`
}

/**
 * Turns what the user typed ("12", "12.5", "12.34", "1,200.00") into cents by reading the
 * digits as text. `parseFloat("0.29") * 100` would give 28.999…, this gives 29.
 * Returns null for anything that is not a positive amount with at most 2 decimals.
 */
export function parseDollarsToCents(input: string): number | null {
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(input.trim().replaceAll(',', ''))
  if (!match) return null
  const dollars = Number(match[1])
  const cents = Number((match[2] ?? '').padEnd(2, '0'))
  const total = dollars * 100 + cents
  return total > 0 && Number.isSafeInteger(total) ? total : null
}
