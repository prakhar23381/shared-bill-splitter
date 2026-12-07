import { z } from 'zod'

// Every API response is checked against these before the UI touches it. A response with an
// unexpected shape becomes a normal, handled error instead of a crash like `undefined.map`.

export const homeSchema = z.object({ id: z.string(), name: z.string() })

export const memberSchema = z.object({ id: z.string(), homeId: z.string(), name: z.string() })

export const homeDetailSchema = homeSchema.extend({ members: z.array(memberSchema) })

export const shareSchema = z.object({
  id: z.string(),
  memberId: z.string(),
  amountCents: z.int().nonnegative(),
  paidAt: z.string().nullable(),
})

export const billSchema = z.object({
  id: z.string(),
  homeId: z.string(),
  title: z.string(),
  totalCents: z.int().positive(),
  shares: z.array(shareSchema),
})

export const billsResponseSchema = z.object({ bills: z.array(billSchema) })

export const balanceSchema = z.object({
  memberId: z.string(),
  name: z.string(),
  outstandingCents: z.int().nonnegative(),
})

export const balancesResponseSchema = z.object({ balances: z.array(balanceSchema) })

export type Home = z.infer<typeof homeSchema>
export type Member = z.infer<typeof memberSchema>
export type HomeDetail = z.infer<typeof homeDetailSchema>
export type Share = z.infer<typeof shareSchema>
export type Bill = z.infer<typeof billSchema>
export type Balance = z.infer<typeof balanceSchema>
