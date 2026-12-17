import { loadConfig, loadLocalEnvFile } from '../src/config';
import { createDatabasePool } from '../src/db';
import { createSupabaseClients } from '../src/auth';

/** Comprobación SOLO LECTURA del proyecto Supabase remoto (no aplica migraciones ni modifica datos). */
async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const pool = createDatabasePool(config);
  const { adminClient } = createSupabaseClients(config);
  try {
    const schema = await pool.query(`
      select
        to_regclass('public.smoke_tenant_members') is not null as has_tenant_members,
        to_regclass('public.smoke_thread_owners') is not null as has_thread_owners,
        to_regclass('public.smoke_commercial_cases') is not null as has_commercial_cases,
        to_regclass('public.smoke_tickets') is not null as has_tickets,
        to_regclass('public.smoke_emails') is not null as has_emails,
        to_regclass('public.smoke_receipts') is not null as has_receipts,
        exists(select 1 from pg_extension where extname = 'vector') as has_vector,
        exists(select 1 from pg_extension where extname = 'pgcrypto') as has_pgcrypto,
        (select count(*)::int from auth.users) as auth_users_count
    `);
    const row = schema.rows[0];

    let authAdminOk = false;
    let authAdminError: string | null = null;
    try {
      const listed = await adminClient.auth.admin.listUsers({ page: 1, perPage: 1 });
      authAdminOk = !listed.error;
      if (listed.error) authAdminError = listed.error.message.slice(0, 120);
    } catch {
      authAdminError = 'exception';
    }

    let bucketExists = false;
    let bucketError: string | null = null;
    try {
      const bucket = await adminClient.storage.getBucket(config.supabase.storageBucket);
      bucketExists = !bucket.error && Boolean(bucket.data);
      if (bucket.error) bucketError = bucket.error.message.slice(0, 120);
    } catch {
      bucketError = 'exception';
    }

    console.log(
      JSON.stringify(
        {
          schema: {
            hasTenantMembers: Boolean(row.has_tenant_members),
            hasThreadOwners: Boolean(row.has_thread_owners),
            hasCommercialCases: Boolean(row.has_commercial_cases),
            hasTickets: Boolean(row.has_tickets),
            hasEmails: Boolean(row.has_emails),
            hasReceipts: Boolean(row.has_receipts),
            hasVectorExtension: Boolean(row.has_vector),
            hasPgcrypto: Boolean(row.has_pgcrypto),
            authUsersCount: Number(row.auth_users_count),
          },
          supabase: {
            secretKeyAdminReadOk: authAdminOk,
            authAdminError,
            storageBucket: config.supabase.storageBucket,
            bucketExists,
            bucketError,
            embeddingsEnabled: config.embeddings.enabled,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[check-remote] failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
