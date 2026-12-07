// Shared Hono generic so every router sees the same typed bindings (c.env.DB is a D1Database).
export type AppEnv = { Bindings: Env }
