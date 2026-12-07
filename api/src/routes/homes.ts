import { Hono } from 'hono'
import type { AppEnv } from '../app-types'
import { getBalances } from '../db/balances'
import { getHome, homeExists, insertHome } from '../db/homes'
import { insertMember, listMembers } from '../db/members'
import { toBalanceDto, toHomeDto, toMemberDto } from '../db/types'
import { notFound } from '../lib/errors'
import { newId } from '../lib/ids'
import { nowIso } from '../lib/time'
import { createHomeBody, createMemberBody, parseJsonBody } from '../lib/validation'

export const homesRoutes = new Hono<AppEnv>()

homesRoutes.post('/homes', async (c) => {
  const body = await parseJsonBody(c, createHomeBody)
  const home = await insertHome(c.env.DB, { id: newId(), name: body.name, createdAt: nowIso() })
  return c.json(toHomeDto(home), 201)
})

homesRoutes.post('/homes/:homeId/members', async (c) => {
  const homeId = c.req.param('homeId')

  // Check order: the resource in the URL first (404), then the body (400 / 422).
  if (!(await homeExists(c.env.DB, homeId))) throw notFound('Home not found')
  const body = await parseJsonBody(c, createMemberBody)

  const member = await insertMember(c.env.DB, {
    id: newId(),
    homeId,
    name: body.name,
    createdAt: nowIso(),
  })
  // The insert itself also checks the home, so this stays correct without the check above.
  if (!member) throw notFound('Home not found')
  return c.json(toMemberDto(member), 201)
})

homesRoutes.get('/homes/:homeId', async (c) => {
  const homeId = c.req.param('homeId')
  const home = await getHome(c.env.DB, homeId)
  if (!home) throw notFound('Home not found')

  const members = await listMembers(c.env.DB, homeId)
  return c.json({ ...toHomeDto(home), members: members.map(toMemberDto) })
})

homesRoutes.get('/homes/:homeId/balances', async (c) => {
  const homeId = c.req.param('homeId')
  if (!(await homeExists(c.env.DB, homeId))) throw notFound('Home not found')

  const balances = await getBalances(c.env.DB, homeId)
  return c.json({ balances: balances.map(toBalanceDto) })
})
