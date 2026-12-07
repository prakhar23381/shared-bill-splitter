import { describe, expect, it } from 'vitest'
import { expectJsonError, getBalances, getBills, getHome, outstanding, pay } from './extra-helpers'
import { call, createBill, createHome } from './helpers'

describe('balances: edge cases', () => {
  it('returns an empty list for a home with no members', async () => {
    const { homeId } = await createHome([])

    const balances = await getBalances(homeId)

    expect(balances.status).toBe(200)
    expect(balances.body).toEqual({ balances: [] })
  })

  it('lists members with no bills at 0, in the order they were added', async () => {
    const { homeId, members } = await createHome(['Asha', 'Ben', 'Chitra'])

    const balances = await getBalances(homeId)

    expect(balances.body.balances).toEqual(
      members.map((member) => ({ memberId: member.id, name: member.name, outstandingCents: 0 })),
    )
  })

  it('keeps a fully paid member in the list at 0', async () => {
    const { homeId } = await createHome(['Asha'])
    const bill = await createBill(homeId, 700)
    const share = bill.body.shares[0]
    if (!share) throw new Error('expected a share')

    await pay(bill.body.id, share.id, crypto.randomUUID())

    expect(outstanding(await getBalances(homeId))).toEqual([0])
  })

  it('does not count bills of another home', async () => {
    const homeA = await createHome(['Asha', 'Ben'])
    const homeB = await createHome(['Chitra', 'Dev'])
    await createBill(homeA.homeId, 1000)
    await createBill(homeB.homeId, 9999)

    expect(outstanding(await getBalances(homeA.homeId))).toEqual([500, 500])
  })

  it('answers a JSON 404 for a missing home', async () => {
    expectJsonError(await getBalances('does-not-exist'), 404)
  })
})

describe('GET /api/homes/:homeId', () => {
  it('returns the home with its members in order', async () => {
    const { homeId, members } = await createHome(['Asha', 'Ben'])

    const home = await getHome(homeId)

    expect(home.status).toBe(200)
    expect(home.body).toEqual({ id: homeId, name: 'Test home', members })
  })

  it('answers a JSON 404 for a missing home', async () => {
    expectJsonError(await getHome('does-not-exist'), 404)
  })
})

describe('GET /api/homes/:homeId/bills', () => {
  it('returns an empty list for a home with no bills', async () => {
    const { homeId } = await createHome(['Asha'])

    expect((await getBills(homeId)).body).toEqual({ bills: [] })
  })

  it('returns bills newest first, each with its shares in member order and paid state', async () => {
    const { homeId, members } = await createHome(['Asha', 'Ben', 'Chitra'])
    const older = await createBill(homeId, 1000)
    const newer = await createBill(homeId, 300)
    const firstShare = older.body.shares[0]
    if (!firstShare) throw new Error('expected a share')
    const paid = await pay(older.body.id, firstShare.id, crypto.randomUUID())

    const bills = await getBills(homeId)

    expect(bills.body.bills.map((bill) => bill.id)).toEqual([newer.body.id, older.body.id])
    const olderBill = bills.body.bills[1]
    expect(olderBill?.shares.map((share) => share.memberId)).toEqual(members.map((m) => m.id))
    expect(olderBill?.shares.map((share) => share.amountCents)).toEqual([334, 333, 333])
    expect(olderBill?.shares[0]?.paidAt).toBe(paid.body.paidAt)
  })

  it('does not include bills of another home', async () => {
    const homeA = await createHome(['Asha'])
    const homeB = await createHome(['Ben'])
    await createBill(homeB.homeId, 500)

    expect((await getBills(homeA.homeId)).body.bills).toEqual([])
  })

  it('answers a JSON 404 for a missing home', async () => {
    expectJsonError(await getBills('does-not-exist'), 404)
  })
})

describe('unexpected methods', () => {
  it('answers a JSON 404 for a method that is not supported', async () => {
    expectJsonError(await call('GET', '/api/bills/x/shares/y/pay'), 404)
  })
})
