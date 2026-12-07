import { Hono } from 'hono'
import type { AppEnv } from '../app-types'
import { insertBillWithShares, listBillsWithShares } from '../db/bills'
import { homeExists } from '../db/homes'
import { listMembers } from '../db/members'
import { type BillDto, type ShareDto, toBillDto, toShareDto } from '../db/types'
import { splitCents } from '../domain/split'
import { notFound, unprocessable } from '../lib/errors'
import { newId } from '../lib/ids'
import { nowIso } from '../lib/time'
import { createBillBody, parseJsonBody } from '../lib/validation'

export const billsRoutes = new Hono<AppEnv>()

billsRoutes.post('/homes/:homeId/bills', async (c) => {
  const homeId = c.req.param('homeId')

  // Check order: URL resource (404) → body (400 / 422) → business rule (422).
  if (!(await homeExists(c.env.DB, homeId))) throw notFound('Home not found')
  const body = await parseJsonBody(c, createBillBody)

  // Members in the order they were added: the extra cents go to the first ones.
  const members = await listMembers(c.env.DB, homeId)
  if (members.length === 0) throw unprocessable('Home has no members')

  const amounts = splitCents(body.totalCents, members.length)
  const shares = members.map((member, index) => ({
    id: newId(),
    memberId: member.id,
    // splitCents returns exactly one amount per member, so the fallback never runs.
    amountCents: amounts[index] ?? 0,
  }))
  const bill = {
    id: newId(),
    homeId,
    title: body.title,
    totalCents: body.totalCents,
    createdAt: nowIso(),
    shares,
  }

  await insertBillWithShares(c.env.DB, bill)

  // Built from the values we just wrote, so no second read is needed.
  const response: BillDto = {
    id: bill.id,
    homeId,
    title: bill.title,
    totalCents: bill.totalCents,
    shares: shares.map((share) => ({ ...share, paidAt: null })),
  }
  return c.json(response, 201)
})

billsRoutes.get('/homes/:homeId/bills', async (c) => {
  const homeId = c.req.param('homeId')
  if (!(await homeExists(c.env.DB, homeId))) throw notFound('Home not found')

  const { bills, shares } = await listBillsWithShares(c.env.DB, homeId)

  const sharesByBill = new Map<string, ShareDto[]>()
  for (const share of shares) {
    const list = sharesByBill.get(share.bill_id) ?? []
    list.push(toShareDto(share))
    sharesByBill.set(share.bill_id, list)
  }

  return c.json({ bills: bills.map((bill) => toBillDto(bill, sharesByBill.get(bill.id) ?? [])) })
})
