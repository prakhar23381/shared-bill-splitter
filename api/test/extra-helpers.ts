// Helpers for our own tests. helpers.ts must stay identical to the original, so these live here.
import { exports } from 'cloudflare:workers'
import { expect } from 'vitest'
import { type Balance, type Bill, call, type Member, type Share } from './helpers'

/** POST a raw string body (helpers.call always JSON-encodes, so it cannot send broken JSON). */
export async function rawPost(path: string, body: string) {
  const response = await exports.default.fetch(
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    }),
  )
  return { status: response.status, body: (await response.json()) as unknown }
}

/** Every error must be `{ "error": string }` with the expected status. */
export function expectJsonError(response: { status: number; body: unknown }, status: number) {
  expect(response.status).toBe(status)
  expect(response.body).toEqual({ error: expect.any(String) })
}

export function pay(billId: string, shareId: string, key?: string) {
  return call<Share>('POST', `/api/bills/${billId}/shares/${shareId}/pay`, {
    headers: key === undefined ? {} : { 'Idempotency-Key': key },
  })
}

export function getBalances(homeId: string) {
  return call<{ balances: Balance[] }>('GET', `/api/homes/${homeId}/balances`)
}

export function getBills(homeId: string) {
  return call<{ bills: Bill[] }>('GET', `/api/homes/${homeId}/bills`)
}

export function getHome(homeId: string) {
  return call<{ id: string; name: string; members: Member[] }>('GET', `/api/homes/${homeId}`)
}

export function outstanding(response: { body: { balances: Balance[] } }) {
  return response.body.balances.map((balance) => balance.outstandingCents)
}
