import { loadConfig, loadLocalEnvFile } from '../src/config';
import { createDatabasePool, redactDatabaseUrl } from '../src/db';

async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const pool = createDatabasePool(config);
  try {
    const result = await pool.query(
      `select current_database() as database, current_user as db_user,
              current_setting('server_version_num')::int as version_num,
              (select count(*)::int from pg_stat_ssl where pid = pg_backend_pid() and ssl) as ssl_backend_count`,
    );
    const row = result.rows[0];
    const remote = Boolean(config.database.ssl);
    console.log(
      JSON.stringify({
        ok: true,
        target: redactDatabaseUrl(config.database.connectionString),
        database: row.database,
        user: row.db_user,
        serverVersionNum: row.version_num,
        clientTls: remote ? 'enabled (rejectUnauthorized: true)' : 'disabled (localhost)',
        sslCaLoaded: Boolean(
          config.database.ssl && typeof config.database.ssl === 'object' && 'ca' in config.database.ssl
            ? (config.database.ssl as { ca?: string }).ca
            : undefined,
        ),
        // A través del Session Pooler (Supavisor), pg_stat_ssl refleja el tramo
        // pooler->Postgres, no el tramo cliente->pooler; la validación TLS del
        // cliente se comprueba con la CA (sin CA falla self-signed certificate).
        poolerBackendSsl: Number(row.ssl_backend_count) > 0,
        poolMax: config.database.poolMax,
        vectorPoolMax: config.database.vectorPoolMax,
      }),
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[check-db] failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
