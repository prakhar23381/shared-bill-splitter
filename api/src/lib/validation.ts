import type { Context } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../app-types'
import { badRequest, unprocessable } from './errors'

const nameSchema = z
  .string({ error: 'name must be a string' })
  .trim()
  .min(1, { error: 'name must not be empty' })
  .max(100, { error: 'name must be at most 100 characters' })

const BODY_MUST_BE_OBJECT = 'Request body must be a JSON object'

export const createHomeBody = z.object({ name: nameSchema }, { error: BODY_MUST_BE_OBJECT })
export const createMemberBody = z.object({ name: nameSchema }, { error: BODY_MUST_BE_OBJECT })

const TOTAL_CENTS_ERROR = 'totalCents must be a positive whole number of cents'

export const createBillBody = z.object(
  {
    title: z
      .string({ error: 'title must be a string' })
      .trim()
      .min(1, { error: 'title must not be empty' })
      .max(200, { error: 'title must be at most 200 characters' }),
    // z.int() only accepts safe integers: it rejects strings, null, 10.5, NaN and 1e20.
    totalCents: z.int({ error: TOTAL_CENTS_ERROR }).positive({ error: TOTAL_CENTS_ERROR }),
  },
  { error: BODY_MUST_BE_OBJECT },
)

/**
 * Reads the request body as JSON and validates it.
 * - Not valid JSON (or empty)      → 400
 * - Valid JSON, wrong content      → 422 with the first problem as the message
 * Returns the parsed, trimmed data with its type inferred from the schema.
 */
export async function parseJsonBody<T>(c: Context<AppEnv>, schema: z.ZodType<T>): Promise<T> {
  const text = await c.req.text()
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw badRequest('Request body must be valid JSON')
  }

  const result = schema.safeParse(raw)
  if (!result.success) {
    throw unprocessable(result.error.issues[0]?.message ?? 'Request body is invalid')
  }
  return result.data
}
