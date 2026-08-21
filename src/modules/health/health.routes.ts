/**
 * Health/readiness endpoints. Deliberately minimal — no internal infrastructure
 * details are exposed beyond coarse dependency status.
 */
import { Hono } from 'hono'
import type { HonoEnv } from '../../app/types'

export const healthRoutes = new Hono<HonoEnv>()

// Liveness: is the worker serving?
healthRoutes.get('/health', (c) => {
  return c.json({
    status: 'ok',
    environment: c.get('config')?.ENVIRONMENT ?? 'unknown',
    timestamp: new Date().toISOString(),
  })
})

interface DependencyStatus {
  database: 'ok' | 'error'
  cache: 'ok' | 'error'
}

// Readiness: can we reach critical dependencies? (for load balancers/monitors)
healthRoutes.get('/ready', async (c) => {
  const config = c.get('config')
  if (!config) {
    return c.json({ status: 'error' }, 500)
  }

  const status: DependencyStatus = { database: 'error', cache: 'error' }
  try {
    await config.DB.prepare('SELECT 1').first()
    status.database = 'ok'
  } catch {
    // reported below; details stay server-side
  }
  try {
    // Tiny read against KV to confirm binding + connectivity.
    await config.CACHE.get('healthcheck:probe')
    status.cache = 'ok'
  } catch {
    // reported below
  }

  const healthy = status.database === 'ok' && status.cache === 'ok'
  return c.json(
    {
      status: healthy ? 'ok' : 'degraded',
      dependencies: status,
      timestamp: new Date().toISOString(),
    },
    healthy ? 200 : 503,
  )
})
