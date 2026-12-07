import { describe, expect, it } from 'vitest'
import { formatCents, parseDollarsToCents } from './money'

describe('parseDollarsToCents', () => {
  it.each([
    ['12', 1200],
    ['12.3', 1230],
    ['12.34', 1234],
    ['0.29', 29],
    ['0.01', 1],
    [' 7.5 ', 750],
    ['1,200.00', 120000],
  ])('reads %j as %i cents', (input, cents) => {
    expect(parseDollarsToCents(input)).toBe(cents)
  })

  it.each(['', '0', '0.00', '-1', '1.234', 'abc', '1e3', '.5', '12.', 'NaN', '99999999999999'])(
    'rejects %j',
    (input) => {
      expect(parseDollarsToCents(input)).toBeNull()
    },
  )
})

describe('formatCents', () => {
  it.each([
    [0, '$0.00'],
    [5, '$0.05'],
    [334, '$3.34'],
    [123456, '$1,234.56'],
  ])('formats %i as %s', (cents, text) => {
    expect(formatCents(cents)).toBe(text)
  })
})
