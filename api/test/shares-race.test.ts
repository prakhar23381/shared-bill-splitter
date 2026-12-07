import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { claimShare, findShareInBill } from '../src/db/shares'
import { createBill, createHome } from './helpers'

// The HTTP tests in payments-edge-cases.test.ts fire requests with Promise.all, but locally
// the gap between two statements is tiny, so a read-then-write bug could still pass them.
// Here we force the dangerous order by hand: BOTH requests read the share as unpaid first,
// THEN both try to pay it. A design that decides on the read would pay twice. Ours decides
// inside the UPDATE, so the second claim must fail no matter what it read before.

async function unpaidShare() {
  const { homeId } = await createHome(['Asha', 'Ben'])
  const bill = await createBill(homeId, 1000)
  const share = bill.body.shares[0]
  if (!share) throw new Error('expected a share')
  return { billId: bill.body.id, shareId: share.id }
}

describe('claimShare under the worst interleaving', () => {
  it('lets only the first of two stale readers pay', async () => {
    const { billId, shareId } = await unpaidShare()

    const readByA = await findShareInBill(env.DB, billId, shareId)
    const readByB = await findShareInBill(env.DB, billId, shareId)
    expect(readByA?.paid_at).toBeNull()
    expect(readByB?.paid_at).toBeNull()

    const claimA = await claimShare(env.DB, {
      billId,
      shareId,
      paymentKey: 'key-a',
      paidAt: '2026-01-01T00:00:00.000Z',
    })
    const claimB = await claimShare(env.DB, {
      billId,
      shareId,
      paymentKey: 'key-b',
      paidAt: '2026-01-01T00:00:01.000Z',
    })

    expect(claimA?.paid_at).toBe('2026-01-01T00:00:00.000Z')
    expect(claimB).toBeNull()
    const stored = await findShareInBill(env.DB, billId, shareId)
    expect(stored?.payment_key).toBe('key-a')
    expect(stored?.paid_at).toBe('2026-01-01T00:00:00.000Z')
  })

  it('does not overwrite paid_at when the same key claims again', async () => {
    const { billId, shareId } = await unpaidShare()
    await claimShare(env.DB, { billId, shareId, paymentKey: 'k', paidAt: 'first' })

    const again = await claimShare(env.DB, { billId, shareId, paymentKey: 'k', paidAt: 'second' })

    expect(again).toBeNull()
    expect((await findShareInBill(env.DB, billId, shareId))?.paid_at).toBe('first')
  })

  it('cannot claim a share through the wrong bill', async () => {
    const { shareId } = await unpaidShare()
    const other = await unpaidShare()

    const claim = await claimShare(env.DB, {
      billId: other.billId,
      shareId,
      paymentKey: 'k',
      paidAt: 'now',
    })

    expect(claim).toBeNull()
  })
})
