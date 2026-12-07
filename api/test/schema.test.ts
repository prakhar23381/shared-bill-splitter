import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

// These tests write to D1 directly, skipping the API, to prove the schema itself
// rejects bad data even if the application code had a bug.

const now = '2026-01-01T00:00:00.000Z'

async function seedHome() {
  const homeId = crypto.randomUUID()
  const memberId = crypto.randomUUID()
  const billId = crypto.randomUUID()
  await env.DB.batch([
    env.DB.prepare('INSERT INTO homes (id, name, created_at) VALUES (?1, ?2, ?3)').bind(
      homeId,
      'Home',
      now,
    ),
    env.DB.prepare(
      'INSERT INTO members (id, home_id, name, position, created_at) VALUES (?1, ?2, ?3, 1, ?4)',
    ).bind(memberId, homeId, 'Asha', now),
    env.DB.prepare(
      'INSERT INTO bills (id, home_id, title, total_cents, created_at) VALUES (?1, ?2, ?3, 100, ?4)',
    ).bind(billId, homeId, 'Rent', now),
  ])
  return { homeId, memberId, billId }
}

function insertBill(homeId: string, totalCents: unknown) {
  return env.DB.prepare(
    'INSERT INTO bills (id, home_id, title, total_cents, created_at) VALUES (?1, ?2, ?3, ?4, ?5)',
  )
    .bind(crypto.randomUUID(), homeId, 'Bill', totalCents, now)
    .run()
}

function insertShare(share: {
  billId: string
  memberId: string
  homeId: string
  amountCents: number
  paidAt?: string | null
  paymentKey?: string | null
}) {
  return env.DB.prepare(
    `INSERT INTO shares (id, bill_id, member_id, home_id, amount_cents, paid_at, payment_key)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  )
    .bind(
      crypto.randomUUID(),
      share.billId,
      share.memberId,
      share.homeId,
      share.amountCents,
      share.paidAt ?? null,
      share.paymentKey ?? null,
    )
    .run()
}

describe('schema constraints', () => {
  it('rejects a member of a home that does not exist (members_home_fk)', async () => {
    const insert = env.DB.prepare(
      'INSERT INTO members (id, home_id, name, position, created_at) VALUES (?1, ?2, ?3, 1, ?4)',
    )
      .bind(crypto.randomUUID(), 'no-such-home', 'Asha', now)
      .run()

    await expect(insert).rejects.toThrow(/FOREIGN KEY constraint failed/)
  })

  it('rejects two members in the same position (members_home_position_unique)', async () => {
    const { homeId } = await seedHome()

    const insert = env.DB.prepare(
      'INSERT INTO members (id, home_id, name, position, created_at) VALUES (?1, ?2, ?3, 1, ?4)',
    )
      .bind(crypto.randomUUID(), homeId, 'Ben', now)
      .run()

    await expect(insert).rejects.toThrow(
      /UNIQUE constraint failed: members.home_id, members.position/,
    )
  })

  it.each([0, -1, 10.5, 'abc'])(
    'rejects a bill total of %j (bills_total_positive_integer)',
    async (total) => {
      const { homeId } = await seedHome()

      await expect(insertBill(homeId, total)).rejects.toThrow(/bills_total_positive_integer/)
    },
  )

  it('rejects a blank home name (homes_name_not_blank)', async () => {
    const insert = env.DB.prepare('INSERT INTO homes (id, name, created_at) VALUES (?1, ?2, ?3)')
      .bind(crypto.randomUUID(), '   ', now)
      .run()

    await expect(insert).rejects.toThrow(/homes_name_not_blank/)
  })

  it('rejects a negative share (shares_amount_non_negative_integer)', async () => {
    const { homeId, memberId, billId } = await seedHome()

    await expect(insertShare({ billId, memberId, homeId, amountCents: -1 })).rejects.toThrow(
      /shares_amount_non_negative_integer/,
    )
  })

  it('rejects a second share for the same member and bill (shares_bill_member_unique)', async () => {
    const { homeId, memberId, billId } = await seedHome()
    await insertShare({ billId, memberId, homeId, amountCents: 100 })

    await expect(insertShare({ billId, memberId, homeId, amountCents: 100 })).rejects.toThrow(
      /UNIQUE constraint failed: shares.bill_id, shares.member_id/,
    )
  })

  it('rejects a share that mixes a bill of one home with a member of another', async () => {
    const homeA = await seedHome()
    const homeB = await seedHome()

    // Bill of home A, member of home B: whichever home_id we claim, one composite FK fails.
    await expect(
      insertShare({
        billId: homeA.billId,
        memberId: homeB.memberId,
        homeId: homeA.homeId,
        amountCents: 100,
      }),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/)
    await expect(
      insertShare({
        billId: homeA.billId,
        memberId: homeB.memberId,
        homeId: homeB.homeId,
        amountCents: 100,
      }),
    ).rejects.toThrow(/FOREIGN KEY constraint failed/)
  })

  it('rejects a paid share without a payment key (shares_paid_state_consistent)', async () => {
    const { homeId, memberId, billId } = await seedHome()

    await expect(
      insertShare({ billId, memberId, homeId, amountCents: 100, paidAt: now, paymentKey: null }),
    ).rejects.toThrow(/shares_paid_state_consistent/)
    await expect(
      insertShare({ billId, memberId, homeId, amountCents: 100, paidAt: null, paymentKey: 'k' }),
    ).rejects.toThrow(/shares_paid_state_consistent/)
  })

  it('accepts a valid share, including a zero amount', async () => {
    const { homeId, memberId, billId } = await seedHome()

    const result = await insertShare({ billId, memberId, homeId, amountCents: 0 })

    expect(result.success).toBe(true)
  })
})
