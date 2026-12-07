import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ApiError, api, errorMessageFrom, request } from './api'

const okSchema = z.object({ ok: z.literal(true) })

function stubFetch(implementation: typeof fetch) {
  const fetchMock = vi.fn<typeof fetch>(implementation)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function caught(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof ApiError) return error
    throw new Error(`expected an ApiError, got ${String(error)}`)
  }
  throw new Error('expected the request to fail')
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('request', () => {
  it('returns data that matches the schema', async () => {
    stubFetch(async () => Response.json({ ok: true }))

    await expect(request('/x', okSchema)).resolves.toEqual({ ok: true })
  })

  it('uses the API error message for a JSON error', async () => {
    stubFetch(async () => Response.json({ error: 'Home not found' }, { status: 404 }))

    const error = await caught(request('/x', okSchema))

    expect(error.status).toBe(404)
    expect(error.message).toBe('Home not found')
    expect(error.isTransient).toBe(false)
  })

  it('handles a 500 with an HTML body without throwing a parse error', async () => {
    stubFetch(async () => new Response('<html>Bad gateway</html>', { status: 500 }))

    const error = await caught(request('/x', okSchema))

    expect(error.status).toBe(500)
    expect(error.message).toBe('The server had a problem (500)')
    expect(error.isTransient).toBe(true)
  })

  it('treats a 200 with an unexpected shape as an error', async () => {
    stubFetch(async () => Response.json({ something: 'else' }))

    const error = await caught(request('/x', okSchema))

    expect(error.message).toBe('Unexpected response from the server')
  })

  it('turns a network failure into a transient error', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch')
    })

    const error = await caught(request('/x', okSchema))

    expect(error.status).toBe(0)
    expect(error.message).toBe('Could not reach the server')
    expect(error.isTransient).toBe(true)
  })

  it('gives up after the timeout', async () => {
    vi.useFakeTimers()
    stubFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          // Behave like fetch: reject when the signal aborts.
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          )
        }),
    )

    const pending = caught(request('/x', okSchema, { timeoutMs: 50 }))
    await vi.advanceTimersByTimeAsync(50)
    const error = await pending

    expect(error.status).toBe(0)
    expect(error.message).toBe('The server took too long to answer')
  })
})

describe('api.payShare', () => {
  it('sends the Idempotency-Key header', async () => {
    const fetchMock = stubFetch(async () =>
      Response.json({ id: 's', memberId: 'm', amountCents: 5, paidAt: '2026-01-01T00:00:00Z' }),
    )

    await api.payShare('bill', 'share', 'key-123')

    const init = fetchMock.mock.calls[0]?.[1]
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({ 'Idempotency-Key': 'key-123' })
  })
})

describe('errorMessageFrom', () => {
  it.each([
    [{ error: 'Nope' }, 'Nope'],
    [{ error: '' }, undefined],
    [{ error: 42 }, undefined],
    [null, undefined],
    ['text', undefined],
    [undefined, undefined],
  ])('reads %j as %j', (body, message) => {
    expect(errorMessageFrom(body)).toBe(message)
  })
})
