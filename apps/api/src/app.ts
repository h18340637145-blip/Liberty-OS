import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { getRuntimeCapabilities, resolveAllowedCorsOrigins } from './config/env';
import type { DbAdapter } from './db/client';
import type { AppVariables } from './middleware/auth';
import { adminRoutes } from './routes/admin';
import { mpRoutes } from './routes/mp';

export function createApp(db: DbAdapter): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.use(
    '/*',
    cors({
      origin: (origin) => {
        const allowed = new Set<string>(resolveAllowedCorsOrigins());
        if (!origin) return Array.from(allowed)[0] || 'http://localhost:3000';
        const normalized = origin.replace(/\/+$/, '');
        return allowed.has(normalized) ? origin : '';
      },
      credentials: true,
      allowHeaders: ['Content-Type', 'Authorization'],
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    })
  );

  app.use('/*', async (c, next) => {
    c.set('db', db);
    await next();
  });

  app.get('/', (c) => {
    const caps = getRuntimeCapabilities(db.driver);
    return c.json({
      name: 'LIBERTY OS Unified API',
      version: '1.4.0',
      stage: 'stage-3-prd-2026-12-04',
      drivers: {
        db: caps.dbDriver,
        storage: caps.storageDriver,
      },
      surfaces: {
        miniprogram: '/api/v1/health',
        admin: '/api/admin/v1/auth/session',
      },
    });
  });

  app.route('/api/v1', mpRoutes);
  app.route('/api/admin/v1', adminRoutes);

  app.onError((err, c) => {
    // Never echo x-cloudbase-context or environment variables in error responses
    return c.json(
      {
        error: 'INTERNAL_SERVER_ERROR',
        message: err instanceof Error ? err.message : '服务内部错误',
      },
      500
    );
  });

  return app;
}
