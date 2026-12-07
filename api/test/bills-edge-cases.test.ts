import { describe, expect, it } from 'vitest'
import { expectJsonError, getBills, rawPost } from './extra-helpers'
import { type Bill, call, createBill, createHome } from './helpers'

function postBill(homeId: string, body: unknown) {
  return call<Bill>('POST', `/api/homes/${homeId}/bills`, { body })
}

describe('create a bill: amounts', () => {
  it.each([0, -1, -100, 10.5, 0.01, '1000', null, true, [], {}, 1e20, 2 ** 53])(
    'rejects totalCents %j with a JSON 422',
    async (totalCents) => {
      const { homeId } = await createHome(['Asha'])

      expectJsonError(await postBill(homeId, { title: 'Rent', totalCents }), 422)
    },
  )

  it('rejects a missing totalCents', async () => {
    const { homeId } = await createHome(['Asha'])

    expectJsonError(await postBill(homeId, { title: 'Rent' }), 422)
  })

  it('accepts the largest safe whole number of cents and still adds up', async () => {
    const { homeId } = await createHome(['Asha', 'Ben', 'Chitra'])

    const bill = await createBill(homeId, Number.MAX_SAFE_INTEGER)

    expect(bill.status).toBe(201)
    const sum = bill.body.shares.reduce((total, share) => total + share.amountCents, 0)
    expect(sum).toBe(Number.MAX_SAFE_INTEGER)
  })

  it.each([
    [1, [1, 0, 0]],
    [2, [1, 1, 0]],
    [1001, [334, 334, 333]],
  ])('splits %i cents between 3 members as %j', async (total, expected) => {
    const { homeId } = await createHome(['Asha', 'Ben', 'Chitra'])

    const bill = await createBill(homeId, total)

    expect(bill.body.shares.map((share) => share.amountCents)).toEqual(expected)
  })
})

describe('create a bill: other input', () => {
  it.each([
    ['a missing title', { totalCents: 100 }],
    ['an empty title', { title: '', totalCents: 100 }],
    ['a blank title', { title: '   ', totalCents: 100 }],
    ['a number title', { title: 5, totalCents: 100 }],
    ['a title over 200 characters', { title: 'x'.repeat(201), totalCents: 100 }],
    ['an array body', [{ title: 'Rent', totalCents: 100 }]],
  ])('rejects %s with 422', async (_label, body) => {
    const { homeId } = await createHome(['Asha'])

    expectJsonError(await postBill(homeId, body), 422)
  })

  it('rejects invalid JSON with 400', async () => {
    const { homeId } = await createHome(['Asha'])

    expectJsonError(await rawPost(`/api/homes/${homeId}/bills`, '{"title":'), 400)
  })

  it('returns the full bill shape with a trimmed title', async () => {
    const { homeId, members } = await createHome(['Asha', 'Ben'])

    const bill = await postBill(homeId, { title: '  Internet ', totalCents: 1001 })

    expect(bill.status).toBe(201)
    expect(bill.body).toEqual({
      id: expect.any(String),
      homeId,
      title: 'Internet',
      totalCents: 1001,
      shares: [
        { id: expect.any(String), memberId: members[0]?.id, amountCents: 501, paidAt: null },
        { id: expect.any(String), memberId: members[1]?.id, amountCents: 500, paidAt: null },
      ],
    })
  })

  it('answers 404 for a missing home even when the body is invalid (URL is checked first)', async () => {
    expectJsonError(await postBill('does-not-exist', { title: '', totalCents: -1 }), 404)
  })
})

describe('create a bill: home with no members', () => {
  it('answers a JSON 422 and writes no bill', async () => {
    const { homeId } = await createHome([])

    expectJsonError(await createBill(homeId, 1000), 422)

    const bills = await getBills(homeId)
    expect(bills.body.bills).toEqual([])
  })

  it('checks the amount before the members', async () => {
    const { homeId } = await createHome([])

    const bill = await postBill(homeId, { title: 'Rent', totalCents: 0 })

    expectJsonError(bill, 422)
    expect((bill.body as unknown as { error: string }).error).toMatch(/totalCents/)
  })
})

describe('create a bill: members', () => {
  it('only splits between members of the same home', async () => {
    const homeA = await createHome(['Asha', 'Ben'])
    await createHome(['Chitra', 'Dev', 'Esha'])

    const bill = await createBill(homeA.homeId, 1000)

    expect(bill.body.shares.map((share) => share.memberId)).toEqual(
      homeA.members.map((member) => member.id),
    )
  })

  it('does not charge a member added after the bill', async () => {
    const { homeId } = await createHome(['Asha'])
    await createBill(homeId, 1000)
    await call('POST', `/api/homes/${homeId}/members`, { body: { name: 'Late' } })

    const bills = await getBills(homeId)

    expect(bills.body.bills[0]?.shares.map((share) => share.amountCents)).toEqual([1000])
  })
})
