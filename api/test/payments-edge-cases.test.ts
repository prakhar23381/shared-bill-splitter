import { describe, expect, it } from 'vitest'
import { expectJsonError, getBalances, getBills, outstanding, pay } from './extra-helpers'
import { createBill, createHome } from './helpers'

async function setup(memberNames = ['Asha', 'Ben'], totalCents = 1000) {
  const { homeId, members } = await createHome(memberNames)
  const bill = await createBill(homeId, totalCents)
  const [firstShare, secondShare] = bill.body.shares
  if (!firstShare || !secondShare) throw new Error('expected at least two shares')
  return { homeId, members, billId: bill.body.id, firstShare, secondShare }
}

describe('pay: Idempotency-Key header', () => {
  it.each(['', '   '])('rejects the key %j with a JSON 400', async (key) => {
    const { billId, firstShare } = await setup()

    expectJsonError(await pay(billId, firstShare.id, key), 400)
  })

  it('rejects a key longer than 255 characters', async () => {
    const { billId, firstShare } = await setup()

    expectJsonError(await pay(billId, firstShare.id, 'k'.repeat(256)), 400)
  })

  it('accepts a key of exactly 255 characters', async () => {
    const { billId, firstShare } = await setup()

    expect((await pay(billId, firstShare.id, 'k'.repeat(255))).status).toBe(200)
  })

  it('checks the key before the share exists', async () => {
    expectJsonError(await pay('does-not-exist', 'does-not-exist'), 400)
  })

  it('leaves the share unpaid when the key is missing', async () => {
    const { homeId, billId, firstShare } = await setup()

    await pay(billId, firstShare.id)

    expect(outstanding(await getBalances(homeId))).toEqual([500, 500])
  })
})

describe('pay: success and replay', () => {
  it('returns exactly the share shape, with no payment key', async () => {
    const { billId, firstShare, members } = await setup()

    const paid = await pay(billId, firstShare.id, crypto.randomUUID())

    expect(paid.body).toEqual({
      id: firstShare.id,
      memberId: members[0]?.id,
      amountCents: 500,
      paidAt: expect.any(String),
    })
    expect(Number.isNaN(Date.parse(paid.body.paidAt ?? ''))).toBe(false)
  })

  it('replays the original answer even after a different key was refused', async () => {
    const { billId, firstShare } = await setup()
    const key = crypto.randomUUID()
    const first = await pay(billId, firstShare.id, key)

    const refused = await pay(billId, firstShare.id, crypto.randomUUID())
    const replay = await pay(billId, firstShare.id, key)

    expectJsonError(refused, 409)
    expect(replay.status).toBe(200)
    expect(replay.body).toEqual(first.body)
  })

  it('only pays the share it was asked to pay', async () => {
    const { homeId, billId, firstShare } = await setup()

    await pay(billId, firstShare.id, crypto.randomUUID())

    expect(outstanding(await getBalances(homeId))).toEqual([0, 500])
    const bills = await getBills(homeId)
    expect(bills.body.bills[0]?.shares.map((share) => share.paidAt === null)).toEqual([false, true])
  })

  it('treats the same key on a different share as a separate payment', async () => {
    const { homeId, billId, firstShare, secondShare } = await setup()
    const key = crypto.randomUUID()

    const a = await pay(billId, firstShare.id, key)
    const b = await pay(billId, secondShare.id, key)

    expect([a.status, b.status]).toEqual([200, 200])
    expect(outstanding(await getBalances(homeId))).toEqual([0, 0])
  })

  it('can pay a zero-cent share', async () => {
    const { homeId } = await createHome(['Asha', 'Ben', 'Chitra'])
    const bill = await createBill(homeId, 1)
    const zeroShare = bill.body.shares[2]
    if (!zeroShare) throw new Error('expected three shares')

    const paid = await pay(bill.body.id, zeroShare.id, crypto.randomUUID())

    expect(paid.status).toBe(200)
    expect(paid.body.amountCents).toBe(0)
  })
})

describe('pay: not found', () => {
  it('answers 404 for a share of another bill and leaves it unpaid', async () => {
    const { homeId, billId: billA } = await setup()
    const billB = await createBill(homeId, 200)
    const shareOfB = billB.body.shares[0]
    if (!shareOfB) throw new Error('expected a share')

    const paid = await pay(billA, shareOfB.id, crypto.randomUUID())

    expectJsonError(paid, 404)
    const bills = await getBills(homeId)
    const stored = bills.body.bills.find((bill) => bill.id === billB.body.id)
    expect(stored?.shares[0]?.paidAt).toBeNull()
  })

  it('answers JSON 404s that say what is missing', async () => {
    const { billId, firstShare } = await setup()

    const noBill = await pay('does-not-exist', firstShare.id, crypto.randomUUID())
    const noShare = await pay(billId, 'does-not-exist', crypto.randomUUID())

    expectJsonError(noBill, 404)
    expectJsonError(noShare, 404)
    expect(noBill.body).toEqual({ error: 'Bill not found' })
    expect(noShare.body).toEqual({ error: 'Share not found' })
  })
})

describe('pay: at the same time', () => {
  it('lets exactly one of two different keys win', async () => {
    const { homeId, billId, firstShare } = await setup()

    const results = await Promise.all([
      pay(billId, firstShare.id, crypto.randomUUID()),
      pay(billId, firstShare.id, crypto.randomUUID()),
    ])

    expect(results.map((r) => r.status).sort()).toEqual([200, 409])
    expect(outstanding(await getBalances(homeId))).toEqual([0, 500])
  })

  it('lets exactly one of ten different keys win and pays once', async () => {
    const { homeId, billId, firstShare } = await setup()

    const results = await Promise.all(
      Array.from({ length: 10 }, () => pay(billId, firstShare.id, crypto.randomUUID())),
    )

    const statuses = results.map((r) => r.status)
    expect(statuses.filter((status) => status === 200)).toHaveLength(1)
    expect(statuses.filter((status) => status === 409)).toHaveLength(9)
    expect(outstanding(await getBalances(homeId))).toEqual([0, 500])
  })

  it('gives the same answer to concurrent requests with the same key', async () => {
    const { homeId, billId, firstShare } = await setup()
    const key = crypto.randomUUID()

    const results = await Promise.all(
      Array.from({ length: 5 }, () => pay(billId, firstShare.id, key)),
    )

    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(new Set(results.map((r) => r.body.paidAt)).size).toBe(1)
    expect(outstanding(await getBalances(homeId))).toEqual([0, 500])
  })

  it('lets two members pay their own shares at the same time', async () => {
    const { homeId, billId, firstShare, secondShare } = await setup()

    const results = await Promise.all([
      pay(billId, firstShare.id, crypto.randomUUID()),
      pay(billId, secondShare.id, crypto.randomUUID()),
    ])

    expect(results.map((r) => r.status)).toEqual([200, 200])
    expect(outstanding(await getBalances(homeId))).toEqual([0, 0])
  })
})
