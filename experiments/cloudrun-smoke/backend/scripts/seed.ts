import { loadConfig, loadLocalEnvFile } from '../src/config';
import { createDatabasePool } from '../src/db';
import { createSupabaseClients } from '../src/auth';
import { uploadTenantObject } from '../src/storage';
import { TENANT_CONFIGS } from '../src/tenants';
import { TenantVectorStore } from '../src/vector';

/**
 * Seed sintético del smoke: 2 usuarios Auth, membresías por tenant, documentos
 * sintéticos en pgvector y archivos privados en Supabase Storage.
 * No usar datos reales. Ejecutar tras completar backend/.env y aplicar migraciones.
 */

const DEFAULT_TEST_PASSWORD = 'SmokeTest-2026!';

async function findUserByEmail(adminClient: ReturnType<typeof createSupabaseClients>['adminClient'], email: string) {
  let page = 1;
  while (page <= 20) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`No se pudo listar usuarios: ${error.message}`);
    const found = data.users.find((user) => user.email?.toLowerCase() === email.toLowerCase());
    if (found) return found;
    if (data.users.length < 200) return null;
    page += 1;
  }
  return null;
}

async function main() {
  loadLocalEnvFile();
  const config = loadConfig();
  const pool = createDatabasePool(config);
  const { adminClient } = createSupabaseClients(config);
  const password = process.env.SMOKE_TEST_PASSWORD?.trim() || DEFAULT_TEST_PASSWORD;
  const demoUsers = [
    { email: 'smoke-a@example.com', tenantId: 'tenant-senses-test' },
    { email: 'smoke-b@example.com', tenantId: 'tenant-demo-b' },
  ];

  try {
    for (const demo of demoUsers) {
      let user = await findUserByEmail(adminClient, demo.email);
      if (!user) {
        const created = await adminClient.auth.admin.createUser({
          email: demo.email,
          password,
          email_confirm: true,
        });
        if (created.error || !created.data.user) {
          throw new Error(`No se pudo crear usuario sintético ${demo.email}: ${created.error?.message ?? 'desconocido'}`);
        }
        user = created.data.user;
      }
      await pool.query(
        `insert into smoke_tenant_members (user_id, tenant_id, role, status)
         values ($1, $2, 'member', 'active')
         on conflict (user_id, tenant_id) do update set role = excluded.role, status = 'active'`,
        [user.id, demo.tenantId],
      );
      console.log('[seed] usuario sintético listo:', { email: demo.email, tenantId: demo.tenantId });
    }

    const vectorStore = config.embeddings.enabled ? new TenantVectorStore(config) : null;
    for (const tenant of Object.values(TENANT_CONFIGS)) {
      for (const page of tenant.knowledge) {
        await uploadTenantObject(
          config,
          adminClient,
          tenant.id,
          `${page.slug}.txt`,
          `${page.title}\n\n${page.body}`,
          'text/plain',
        );
        if (vectorStore) {
          await vectorStore.upsertDocument({
            tenantId: tenant.id,
            slug: page.slug,
            title: page.title,
            content: page.body,
          });
        }
      }
      console.log('[seed] conocimiento/archivos listos:', {
        tenantId: tenant.id,
        pages: tenant.knowledge.length,
        vector: Boolean(vectorStore),
      });
    }
    if (!vectorStore) {
      console.log('[seed] embeddings deshabilitados: se omitió indexación vectorial (completar EMBEDDINGS_API_KEY/OPENAI_API_KEY)');
    }
    console.log('[seed] contraseña sintética usada:', process.env.SMOKE_TEST_PASSWORD ? 'desde SMOKE_TEST_PASSWORD' : 'default documentado en scripts/seed.ts');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('[seed] failed:', error instanceof Error ? error.message : 'UnknownError');
  process.exit(1);
});
