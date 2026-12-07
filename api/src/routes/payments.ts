import { Hono } from 'hono'
import type { AppEnv } from '../app-types'
import { billExists } from '../db/bills'
import { claimShare, findShareInBill } from '../db/shares'
import { toShareDto } from '../db/types'
import { badRequest, conflict, notFound } from '../lib/errors'
import { nowIso } from '../lib/time'

export const paymentsRoutes = new Hono<AppEnv>()

const MAX_KEY_LENGTH = 255

paymentsRoutes.post('/bills/:billId/shares/:shareId/pay', async (c) => {
  const billId = c.req.param('billId')
  const shareId = c.req.param('shareId')

  // 1. The key is required: without it a retry could not be told apart from a new payment.
  const key = c.req.header('Idempotency-Key')?.trim()
  if (!key) throw badRequest('Idempotency-Key header is required')
  if (key.length > MAX_KEY_LENGTH) {
    throw badRequest(`Idempotency-Key must be at most ${MAX_KEY_LENGTH} characters`)
  }

  // 2. Try to win the share in one atomic statement (see claimShare).
  const claimed = await claimShare(c.env.DB, {
    billId,
    shareId,
    paymentKey: key,
    paidAt: nowIso(),
  })
  if (claimed) return c.json(toShareDto(claimed), 200)

  // 3. We did not win. Read the share to find out why. Our UPDATE has already run, so if
  //    another request paid the share, its paid_at and payment_key are visible now.
  const share = await findShareInBill(c.env.DB, billId, shareId)
  if (!share) {
    throw notFound((await billExists(c.env.DB, billId)) ? 'Share not found' : 'Bill not found')
  }

  // Same key: this is a retry of the payment that succeeded. Answer with the stored result
  // (same paidAt) and change nothing.
  if (share.payment_key === key) return c.json(toShareDto(share), 200)

  // A different key already paid this share.
  throw conflict('Share is already paid')
})
