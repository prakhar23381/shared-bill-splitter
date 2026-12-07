import type { z } from 'zod'
import {
  type Balance,
  type Bill,
  balancesResponseSchema,
  billSchema,
  billsResponseSchema,
  type Home,
  type HomeDetail,
  homeDetailSchema,
  homeSchema,
  type Member,
  memberSchema,
  type Share,
  shareSchema,
} from './schemas'

/** Status 0 means the request never got an HTTP answer: network error or timeout. */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }

  /** Worth retrying: the server failed or we never reached it. 4xx answers will not change. */
  get isTransient(): boolean {
    return this.status === 0 || this.status >= 500
  }
}

export const DEFAULT_TIMEOUT_MS = 10_000

interface RequestOptions {
  method?: 'GET' | 'POST'
  body?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
}

/**
 * The only place the app calls fetch. Whatever happens (network down, timeout, a 500 with
 * an HTML body, a 200 with the wrong shape) it either returns data that matched `schema`
 * or throws an ApiError with a message that is safe to show.
 */
export async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  options: RequestOptions = {},
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)

  try {
    const response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...options.headers },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    })
    const json = safeJsonParse(await response.text())

    if (!response.ok) {
      const fallback =
        response.status >= 500
          ? `The server had a problem (${response.status})`
          : `Request failed (${response.status})`
      throw new ApiError(response.status, errorMessageFrom(json) ?? fallback)
    }

    const parsed = schema.safeParse(json)
    if (!parsed.success) throw new ApiError(response.status, 'Unexpected response from the server')
    return parsed.data
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (controller.signal.aborted) throw new ApiError(0, 'The server took too long to answer')
    throw new ApiError(0, 'Could not reach the server')
  } finally {
    clearTimeout(timer)
  }
}

/** Never throws: a body that is not JSON (e.g. an HTML error page) becomes undefined. */
export function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Reads `{ "error": "..." }` if that is what the body looks like. */
export function errorMessageFrom(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null || !('error' in body)) return undefined
  const { error } = body
  return typeof error === 'string' && error.trim() !== '' ? error : undefined
}

// ---- Endpoints -------------------------------------------------------------------------

export const api = {
  createHome: (name: string): Promise<Home> =>
    request('/homes', homeSchema, { method: 'POST', body: { name } }),

  getHome: (homeId: string): Promise<HomeDetail> =>
    request(`/homes/${encodeURIComponent(homeId)}`, homeDetailSchema),

  addMember: (homeId: string, name: string): Promise<Member> =>
    request(`/homes/${encodeURIComponent(homeId)}/members`, memberSchema, {
      method: 'POST',
      body: { name },
    }),

  getBills: async (homeId: string): Promise<Bill[]> =>
    (await request(`/homes/${encodeURIComponent(homeId)}/bills`, billsResponseSchema)).bills,

  createBill: (homeId: string, title: string, totalCents: number): Promise<Bill> =>
    request(`/homes/${encodeURIComponent(homeId)}/bills`, billSchema, {
      method: 'POST',
      body: { title, totalCents },
    }),

  getBalances: async (homeId: string): Promise<Balance[]> =>
    (await request(`/homes/${encodeURIComponent(homeId)}/balances`, balancesResponseSchema))
      .balances,

  payShare: (billId: string, shareId: string, idempotencyKey: string): Promise<Share> =>
    request(
      `/bills/${encodeURIComponent(billId)}/shares/${encodeURIComponent(shareId)}/pay`,
      shareSchema,
      { method: 'POST', headers: { 'Idempotency-Key': idempotencyKey } },
    ),
}
