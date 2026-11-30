import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { DbAdapter } from './db/client';
import type { AppVariables } from './middleware/auth';
import { adminRoutes } from './routes/admin';
import { mpRoutes } from './routes/mp';

export function createApp(db: DbAdapter): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  const configuredOrigins = (process.env.WEB_PUBLIC_URL ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const allowedOrigins = new Set<string>([
    ...configuredOrigins,
    'http://localhost:3000',
    'https://liberty-web-liberty-d7gdoydpg92d5d766.webapps.tcloudbase.com',
    'https://liberty-d7gdoydpg92d5d766-1317601323.tcloudbaseapp.com',
  ]);

  app.use(
    '/*',
    cors({
      origin: (origin) => {
        if (!origin) return configuredOrigins[0] || 'http://localhost:3000';
        const normalized = origin.replace(/\/+$/, '');
        return allowedOrigins.has(normalized) ? origin : '';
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

  app.get('/', (c) =>
    c.json({
      name: 'LIBERTY OS Unified API',
      version: '1.0.0',
      surfaces: {
        miniprogram: '/api/v1/health',
        admin: '/api/admin/v1/auth/session',
      },
    })
  );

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
