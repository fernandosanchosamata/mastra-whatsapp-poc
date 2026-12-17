import { loadConfig, loadLocalEnvFile } from '../src/config';
import { createDatabasePool, redactDatabaseUrl } from '../src/db';

async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const pool = createDatabasePool(config);
  try {
    const result = await pool.query(
      `select current_database() as database, current_user as db_user,
              (select ssl from pg_stat_ssl where pid = pg_backend_pid()) as ssl,
              current_setting('server_version_num')::int as version_num`,
    );
    const row = result.rows[0];
    console.log(
      JSON.stringify({
        ok: true,
        target: redactDatabaseUrl(config.database.connectionString),
        database: row.database,
        user: row.db_user,
        ssl: row.ssl,
        serverVersionNum: row.version_num,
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
