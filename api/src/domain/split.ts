/**
 * Splits `totalCents` into `count` whole-cent parts that add up to `totalCents` exactly.
 *
 * Every part gets floor(total / count). The leftover cents (total % count, always fewer
 * than `count`) go one each to the first parts, so earlier members pay at most 1 cent more:
 *   splitCents(1000, 3) → [334, 333, 333]
 *   splitCents(2, 3)    → [1, 1, 0]
 *
 * Only integer operations are used, so there is no floating-point rounding.
 */
export function splitCents(totalCents: number, count: number): number[] {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new RangeError('totalCents must be a positive safe integer')
  }
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError('count must be a positive safe integer')
  }

  const base = Math.floor(totalCents / count)
  const remainder = totalCents % count
  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0))
}
