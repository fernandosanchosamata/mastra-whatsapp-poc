import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Knowledge, knowledgeMemoryScopes } from '@mastra/core/knowledge';
import { LibSQLStore } from '@mastra/libsql';
import { TENANT_CONFIGS, tenantScope, type TenantConfig } from './tenants';

/**
 * RAG/Knowledge nativo de Mastra (alpha en @mastra/core@1.89.0) para
 * conocimiento autorizado por tenant. Cada negocio tiene su propio scope
 * `tenant:<tenantId>`; las reglas de acceso solo permiten lectura al propio
 * holder (`self: viewer`) y los tools del agente se ejecutan con los scopes
 * que el servidor pasa en cada run, nunca con scopes elegidos por el modelo.
 */

export interface TenantKnowledgeOptions {
  storageUrl?: string;
  configs?: Record<string, TenantConfig>;
}

export function createTenantKnowledge(options: TenantKnowledgeOptions = {}) {
  const storageUrl = options.storageUrl ?? 'file:./.phase4/knowledge.db';
  if (storageUrl.startsWith('file:')) {
    const filePath = storageUrl.slice('file:'.length);
    if (filePath && filePath !== ':memory:') {
      mkdirSync(dirname(filePath), { recursive: true });
    }
  }

  const storage = new LibSQLStore({
    id: 'phase4-knowledge-storage',
    url: storageUrl,
  });

  const knowledge = new Knowledge({
    id: 'phase4-tenant-knowledge',
    storage,
    scopes: {
      ...knowledgeMemoryScopes(),
      'tenant:$tenantId': {
        description: 'Conocimiento autorizado del tenant',
        access: [{ principal: 'self', role: 'viewer' }],
      },
    },
    tools: { read: true },
  });

  return { knowledge, storage, storageUrl };
}

export async function seedTenantKnowledge(
  knowledge: Knowledge,
  configs: Record<string, TenantConfig> = TENANT_CONFIGS,
): Promise<void> {
  for (const tenant of Object.values(configs)) {
    const scope = tenantScope(tenant.id);
    for (const page of tenant.knowledge) {
      await knowledge.upsertPage({
        scope,
        path: page.slug,
        name: page.title,
        description: page.description,
        body: page.body,
        author: 'seed:phase4',
      });
    }
  }
}

export async function seedDefaultTenantKnowledge(
  knowledge: Knowledge,
): Promise<void> {
  await seedTenantKnowledge(knowledge, TENANT_CONFIGS);
}
