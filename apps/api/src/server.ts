import { serve } from '@hono/node-server';
import pino from 'pino';
import { createApp } from './app';
import { createDefaultDbAdapter } from './db/client';

const logger = pino({ name: 'liberty-api' });

async function main(): Promise<void> {
  const port = Number(process.env.PORT || 3001);
  const db = await createDefaultDbAdapter();
  const app = createApp(db);

  const server = serve({ fetch: app.fetch, port }, (info) => {
    logger.info({ port: info.port, nodeEnv: process.env.NODE_ENV || 'development' }, 'LIBERTY API started');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down LIBERTY API...');
    server.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

void main();
