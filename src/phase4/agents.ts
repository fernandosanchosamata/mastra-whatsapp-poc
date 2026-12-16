import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Agent } from '@mastra/core/agent';
import type { Knowledge } from '@mastra/core/knowledge';
import type { OpenAICompatibleConfig } from '@mastra/core/llm';
import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { SEMANTIC_INSTRUCTIONS } from '../phase2/agents';
import { PHASE2_MODEL_ID } from '../phase2/agents';
import { semanticTurnSchema } from '../phase2/schemas/semantic';
import { workingMemorySchema } from '../phase2/schemas/working-memory';
import { PHASE3_INSTRUCTIONS } from '../phase3/agents';
import type { ControlPlane, EmailTransport } from '../phase3/control-plane';
import { createPhase3Tools } from '../phase3/tools';
import { getTenantCommercialInstructions, getTenantConfig } from './tenants';

/**
 * Agentes locales de Fase 4:
 * - instrucciones dinámicas por tenant resueltas con RequestContext nativo;
 * - catálogo/precios/dirección/políticas desde la ficha del tenant;
 * - tools de control comercial Fase 3 con tenantId/threadId del requestContext;
 * - Knowledge nativo con scopes `tenant:<tenantId>` pasados por el servidor.
 */

export const PHASE4_INSTRUCTIONS = `CONOCIMIENTO AUTORIZADO DEL NEGOCIO (Mastra Knowledge):
- Dispones de herramientas de solo lectura para consultar páginas de conocimiento autorizado del negocio actual (políticas, plazos, medios de pago y condiciones). Úsalas cuando el cliente pregunte por políticas o información que no esté en el catálogo.
- Responde solo con lo que encuentres en las páginas del negocio actual; si no hay página o no cubre la pregunta, dilo con honestidad y ofrece derivar al equipo.
- No uses conocimiento de otro negocio ni inventes políticas, plazos o condiciones. Los precios, servicios, duración y dirección siempre provienen del catálogo y la ficha pública autorizada del negocio actual que figuran en tus instrucciones.
- No incluyas en el texto visible referencias internas de Knowledge (por ejemplo «tenant:...», rutas con «#», enlaces markdown a páginas, códigos de página) ni identificadores internos de tenant. Responde la información de forma natural, como máximo mencionando el título público de la política si aporta claridad.`;

export function requireTenantId(requestContext: { get?: (key: string) => unknown } | undefined): string {
  const tenantId = requestContext?.get?.('tenantId');
  if (typeof tenantId !== 'string' || !tenantId) {
    throw new Error('Falta tenantId en requestContext; no se puede resolver la configuración del negocio');
  }
  getTenantConfig(tenantId);
  return tenantId;
}

export function resolvePhase4CommercialInstructions(
  requestContext: { get?: (key: string) => unknown } | undefined,
): string {
  const tenantId = requireTenantId(requestContext);
  return `${getTenantCommercialInstructions(tenantId)}\n\n${PHASE3_INSTRUCTIONS}\n\n${PHASE4_INSTRUCTIONS}`;
}

export interface Phase4AgentsOptions {
  apiKey: string;
  controlPlane: ControlPlane;
  emailTransport: EmailTransport;
  knowledge?: Knowledge;
  storageUrl?: string;
  modelId?: `${string}/${string}`;
}

export function createPhase4Agents(options: Phase4AgentsOptions) {
  const storageUrl = options.storageUrl ?? 'file:./.phase4/phase4-live.db';
  if (storageUrl.startsWith('file:')) {
    const filePath = storageUrl.slice('file:'.length);
    if (filePath && filePath !== ':memory:') {
      mkdirSync(dirname(filePath), { recursive: true });
    }
  }

  const model: OpenAICompatibleConfig = {
    id: options.modelId ?? PHASE2_MODEL_ID,
    apiKey: options.apiKey,
  };

  const storage = new LibSQLStore({
    id: 'phase4-local-storage',
    url: storageUrl,
  });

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

  const tools = createPhase3Tools({
    controlPlane: options.controlPlane,
    transport: options.emailTransport,
  });

  const semanticAgent = new Agent({
    id: 'phase4-semantic-interpreter',
    name: 'Phase 4 Semantic Interpreter',
    instructions: ({ requestContext }) => {
      requireTenantId(requestContext);
      return SEMANTIC_INSTRUCTIONS;
    },
    model,
    defaultOptions: {
      maxSteps: 1,
      structuredOutput: {
        schema: semanticTurnSchema,
        errorStrategy: 'strict',
      },
    },
  });

  const commercialAgent = new Agent({
    id: 'phase4-commercial-agent',
    name: 'Phase 4 Commercial Agent',
    instructions: ({ requestContext }) => resolvePhase4CommercialInstructions(requestContext),
    model,
    memory,
    tools: {
      requestDerivation: tools.requestDerivationTool,
      submitPaymentReceipt: tools.submitPaymentReceiptTool,
      activateCrisisProtocol: tools.activateCrisisProtocolTool,
      getRequestStatus: tools.getRequestStatusTool,
    },
    ...(options.knowledge ? { knowledge: options.knowledge } : {}),
    defaultOptions: { maxSteps: 8 },
  });

  return { semanticAgent, commercialAgent, memory, storage, tools };
}
