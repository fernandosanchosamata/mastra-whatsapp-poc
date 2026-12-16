import { serve } from '@hono/node-server';
import { createApp } from './app';
import { createSmokeRuntime } from './agents';
import { loadConfig, loadLocalEnvFile } from './config';
import { createDatabasePool, redactDatabaseUrl } from './db';

async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const pool = createDatabasePool(config);
  const runtime = await createSmokeRuntime({ config, pool });
  const app = await createApp({ config, pool, runtime });
  const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
    console.log('[cloudrun-smoke] listening', {
      port: info.port,
      nodeEnv: config.nodeEnv,
      database: redactDatabaseUrl(config.database.connectionString),
      poolMax: config.database.poolMax,
      vectorPoolMax: config.database.vectorPoolMax,
      embeddings: config.embeddings.enabled ? config.embeddings.model : 'disabled',
      corsOrigins: config.corsOrigins,
    });
  });

  const shutdown = async () => {
    server.close();
    await runtime.vectorStore?.disconnect().catch(() => undefined);
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((error) => {
  console.error('[cloudrun-smoke] startup failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
