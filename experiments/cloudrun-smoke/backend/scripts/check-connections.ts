import { loadConfig, loadLocalEnvFile } from '../src/config';
import { createDatabasePool } from '../src/db';

async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const pool = createDatabasePool(config);
  try {
    const grouped = await pool.query(`
      select coalesce(application_name, '(none)') as application,
             coalesce(state, '(none)') as state,
             count(*)::int as connections
        from pg_stat_activity
       where datname = current_database()
       group by 1, 2
       order by connections desc
    `);
    const summary = await pool.query(`
      select current_setting('max_connections')::int as max_connections,
             (select count(*)::int from pg_stat_activity where datname = current_database()) as current_connections,
             (select count(*)::int from pg_stat_activity
               where datname = current_database()
                 and application_name = 'gradia-cloudrun-smoke') as smoke_app_connections
    `);
    console.log(JSON.stringify({ summary: summary.rows[0], grouped: grouped.rows }, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[check-connections] failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
