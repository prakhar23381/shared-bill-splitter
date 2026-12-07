import { describe, expect, it } from 'vitest'
import { splitCents } from '../src/domain/split'

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

describe('splitCents', () => {
  it.each([
    [3000, 3, [1000, 1000, 1000]],
    [1000, 3, [334, 333, 333]],
    [1001, 3, [334, 334, 333]],
    [2, 3, [1, 1, 0]],
    [1, 3, [1, 0, 0]],
    [4999, 1, [4999]],
    [7, 7, [1, 1, 1, 1, 1, 1, 1]],
  ])('splits %i cents between %i members as %j', (total, count, expected) => {
    expect(splitCents(total, count)).toEqual(expected)
  })

  it('always adds up to the total, is non-increasing, and differs by at most 1 cent', () => {
    for (let count = 1; count <= 25; count++) {
      for (const total of [1, 2, 3, 99, 100, 101, 999, 1000, 1001, 100001, 123456789]) {
        const parts = splitCents(total, count)

        expect(parts).toHaveLength(count)
        expect(sum(parts)).toBe(total)
        expect(parts.every((part) => Number.isInteger(part) && part >= 0)).toBe(true)
        for (let i = 1; i < parts.length; i++) {
          const previous = parts[i - 1] ?? 0
          const current = parts[i] ?? 0
          expect(previous - current === 0 || previous - current === 1).toBe(true)
        }
      }
    }
  })

  it('handles the largest safe total exactly', () => {
    const parts = splitCents(Number.MAX_SAFE_INTEGER, 7)

    expect(sum(parts)).toBe(Number.MAX_SAFE_INTEGER)
  })

  it.each([0, -1, 10.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    'refuses a total of %d',
    (total) => {
      expect(() => splitCents(total, 2)).toThrow(RangeError)
    },
  )

  it.each([0, -1, 1.5])('refuses a member count of %d', (count) => {
    expect(() => splitCents(100, count)).toThrow(RangeError)
  })
})
