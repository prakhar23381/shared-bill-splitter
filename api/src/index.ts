import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from './app-types'
import { HttpError } from './lib/errors'
import { billsRoutes } from './routes/bills'
import { homesRoutes } from './routes/homes'
import { paymentsRoutes } from './routes/payments'

const app = new Hono<AppEnv>().basePath('/api')

app.get('/health', (c) => c.json({ status: 'ok' }))
app.route('/', homesRoutes)
app.route('/', billsRoutes)
app.route('/', paymentsRoutes)

// Every error response is JSON: { "error": "message" }.
app.notFound((c) => c.json({ error: 'Not found' }, 404))

app.onError((err, c) => {
  if (err instanceof HttpError) return c.json({ error: err.message }, err.status)
  if (err instanceof HTTPException) {
    return c.json({ error: err.message || 'Request failed' }, err.status)
  }
  // Unexpected: log the details for us, show nothing internal to the client.
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

export default app
