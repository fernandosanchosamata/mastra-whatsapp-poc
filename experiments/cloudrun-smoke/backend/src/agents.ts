import { Agent } from '@mastra/core/agent';
import type { OpenAICompatibleConfig } from '@mastra/core/llm';
import { Mastra } from '@mastra/core/mastra';
import { createTool } from '@mastra/core/tools';
import { Memory } from '@mastra/memory';
import { PostgresStore } from '@mastra/pg';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AppConfig } from './config';
import { DurableControlPlane, SimulatedEmailTransport } from './control-plane';
import {
  PHASE3_INSTRUCTIONS,
  PHASE4_INSTRUCTIONS,
  SEMANTIC_INSTRUCTIONS,
  buildCommercialInstructions,
} from './instructions';
import { semanticTurnSchema } from './semantic';
import { getTenantConfig } from './tenants';
import { createSmokeTools } from './tools';
import { workingMemorySchema } from './working-memory';
import { TenantVectorStore, embedText, type KnowledgeHit } from './vector';
import {
  createCrisisWorkflow,
  createDerivationWorkflow,
  createReceiptReviewWorkflow,
  createRetryPendingWorkflow,
} from './workflows';

export function getCommercialInstructionsForTenant(tenantId: string): string {
  const tenant = getTenantConfig(tenantId);
  const base = buildCommercialInstructions({
    tenantName: tenant.displayName,
    catalog: tenant.catalog,
    businessInfo: tenant.businessInfo,
    consultationDurationMinutes: tenant.consultationDurationMinutes,
    extraPublicRules: tenant.publicPolicies,
  });
  return `${base}\n\n${PHASE3_INSTRUCTIONS}\n\n${PHASE4_INSTRUCTIONS}`;
}

function requireTenantFromContext(requestContext: { get?: (key: string) => unknown } | undefined): string {
  const tenantId = requestContext?.get?.('tenantId');
  if (typeof tenantId !== 'string' || !tenantId) throw new Error('Falta tenantId en requestContext');
  getTenantConfig(tenantId);
  return tenantId;
}

export interface SmokeRuntimeOptions {
  config: AppConfig;
  pool: Pool;
  /** Inyectable en tests; por defecto usa embeddings reales si están configurados. */
  knowledgeSearch?: (tenantId: string, query: string, topK?: number) => Promise<KnowledgeHit[]>;
}

export async function createSmokeRuntime(options: SmokeRuntimeOptions) {
  const { config, pool } = options;

  const storage = new PostgresStore({ id: 'cloudrun-smoke-storage', pool });
  if (typeof (storage as { init?: () => Promise<void> }).init === 'function') {
    await (storage as { init: () => Promise<void> }).init();
  }

  const memory = new Memory({
    storage,
    options: {
      lastMessages: 20,
      generateTitle: false,
      workingMemory: {
        enabled: true,
        scope: 'thread',
        schema: workingMemorySchema,
      },
    },
  });

  const controlPlane = new DurableControlPlane(pool);
  const emailTransport = new SimulatedEmailTransport();
  const tools = createSmokeTools({ controlPlane, transport: emailTransport });
  const vectorStore = config.embeddings.enabled ? new TenantVectorStore(config) : null;

  const searchKnowledge =
    options.knowledgeSearch ??
    (vectorStore
      ? (tenantId: string, query: string, topK?: number) => vectorStore.search(tenantId, query, topK)
      : undefined);

  const knowledgeTool = searchKnowledge
    ? createTool({
        id: 'search-tenant-knowledge',
        description:
          'Busca conocimiento autorizado del negocio actual (políticas, plazos, medios de pago) usando pgvector con filtro obligatorio por tenant. Úsala cuando el cliente pregunte por políticas o información que no esté en el catálogo. Responde solo con lo que devuelva; no inventes.',
        inputSchema: z.object({ query: z.string().min(1).max(400), topK: z.number().int().min(1).max(5).optional() }),
        outputSchema: z.object({
          hits: z.array(
            z.object({
              slug: z.string(),
              title: z.string(),
              content: z.string(),
              score: z.number(),
            }),
          ),
        }),
        execute: async (inputData, context) => {
          const tenantId = requireTenantFromContext(
            (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)?.requestContext,
          );
          const hits = await searchKnowledge(tenantId, inputData.query, inputData.topK ?? 3);
          return {
            hits: hits.map((hit) => ({
              slug: hit.slug,
              title: hit.title,
              content: hit.content,
              score: hit.score,
            })),
          };
        },
      })
    : null;

  const model: OpenAICompatibleConfig = {
    id: config.openRouterModel as `${string}/${string}`,
    apiKey: config.openRouterApiKey,
  };

  const semanticAgent = new Agent({
    id: 'smoke-semantic-interpreter',
    name: 'Smoke Semantic Interpreter',
    instructions: ({ requestContext }) => {
      requireTenantFromContext(requestContext);
      return SEMANTIC_INSTRUCTIONS;
    },
    model,
    defaultOptions: {
      maxSteps: 1,
      structuredOutput: { schema: semanticTurnSchema, errorStrategy: 'strict' },
    },
  });

  const commercialAgent = new Agent({
    id: 'smoke-commercial-agent',
    name: 'Smoke Commercial Agent',
    instructions: ({ requestContext }) => getCommercialInstructionsForTenant(requireTenantFromContext(requestContext)),
    model,
    memory,
    tools: {
      requestDerivation: tools.requestDerivationTool,
      submitPaymentReceipt: tools.submitPaymentReceiptTool,
      activateCrisisProtocol: tools.activateCrisisProtocolTool,
      getRequestStatus: tools.getRequestStatusTool,
      ...(knowledgeTool ? { searchTenantKnowledge: knowledgeTool } : {}),
    },
    defaultOptions: { maxSteps: 8 },
  });

  const workflows = {
    derivationWorkflow: createDerivationWorkflow(controlPlane, emailTransport),
    retryPendingWorkflow: createRetryPendingWorkflow(controlPlane, emailTransport),
    crisisWorkflow: createCrisisWorkflow(controlPlane, emailTransport),
    receiptReviewWorkflow: createReceiptReviewWorkflow(controlPlane, emailTransport),
  };

  const mastra = new Mastra({
    agents: { semanticAgent, commercialAgent },
    workflows,
    storage,
    logger: false,
  });

  return {
    mastra,
    storage,
    memory,
    semanticAgent,
    commercialAgent,
    controlPlane,
    emailTransport,
    vectorStore,
    workflows,
    embedText: (text: string) => embedText(config, text),
  };
}

export type SmokeRuntime = Awaited<ReturnType<typeof createSmokeRuntime>>;
