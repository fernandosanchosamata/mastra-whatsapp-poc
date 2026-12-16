import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Agent } from '@mastra/core/agent';
import type { OpenAICompatibleConfig } from '@mastra/core/llm';
import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { COMMERCIAL_INSTRUCTIONS, PHASE2_MODEL_ID, SEMANTIC_INSTRUCTIONS } from '../phase2/agents';
import { semanticTurnSchema } from '../phase2/schemas/semantic';
import { workingMemorySchema } from '../phase2/schemas/working-memory';
import type { ControlPlane, EmailTransport } from './control-plane';
import { createPhase3Tools } from './tools';

/**
 * Agentes locales de Fase 3: reutilizan el intérprete semántico y el agente
 * comercial de Fase 2, añadiendo tools deterministas de control comercial.
 * Módulo independiente del baseline y de los agentes de Fase 2 (sin cambios
 * en `src/phase2/agents.ts`).
 */

export const PHASE3_INSTRUCTIONS = `HERRAMIENTAS DE CONTROL COMERCIAL (Fase 3, efectos externos simulados):
Dispones de tools deterministas: requestDerivation, submitPaymentReceipt, activateCrisisProtocol y getRequestStatus. Úsalas solo en los casos indicados y comunica al cliente únicamente lo que el resultado de la tool confirme. Nunca inventes que una acción ocurrió.

- requestDerivation: úsala cuando el cliente pida o acepte explícitamente una gestión que requiere al equipo: confirmar disponibilidad antes de pagar (solo si dice «sí, regístralo», «registra mi solicitud», «por favor anota/deriva» o equivalente), atención humana/call center, información especializada no disponible, solicitud de descuento, gestión de una cita existente, servicio no encontrado o registrar una preferencia. No la uses para dudas comerciales simples, precio ya resuelto, agradecimientos, saludos ni para una consulta inicial sobre horario/disponibilidad antes de pagar: en ese caso primero responde que no puedes confirmar disponibilidad y OFRECE registrar la solicitud, sin llamar a la tool ni decir que ya registraste algo. Solo cuando el cliente acepte o pida que la registres, llama a la tool con reason 'disponibilidad_antes_pago' en ese mismo turno. Si el cliente solo repite o insiste en la misma solicitud sin aportar datos nuevos, llama a la tool SIN detail (no parafrasees ni inventes un detalle nuevo): el sistema reutiliza el ticket abierto y no duplica el correo. Solo incluye detail cuando haya un dato material nuevo o diferente.
- Después de requestDerivation: si emailStatus es 'sent', informa que la solicitud quedó registrada y que el equipo fue notificado; si emailStatus es 'failed' o 'pending', NO afirmes que el correo fue enviado: di que la solicitud quedó registrada y que la notificación está en gestión/pendiente. Si blockedByCrisis es true, no continúes ninguna venta.
- submitPaymentReceipt: úsala cuando el cliente diga que envía/adjunta un comprobante o describa una referencia de comprobante. Pasa receiptFingerprint con la referencia tal cual la menciona el cliente. Nunca confirmes el pago ni fondos recibidos: solo el equipo puede verificarlo. Si status es 'pending_review', di que recibieron el comprobante y que el equipo lo revisará para coordinar la atención. Si status es 'duplicate', indica que ya tienen registrado ese comprobante para esa solicitud y que el equipo revisará el pago, sin pedir que lo reenvíe. Si status es 'no_selection', pide confirmar el servicio antes de registrar el comprobante. Si status es 'blocked_crisis', no continúes la venta.
- activateCrisisProtocol: úsala ante riesgo inmediato de autolesión, violencia o peligro. La respuesta de seguridad SIEMPRE va primero y no depende de esperar el resultado de la tool: valida con empatía, prioriza la seguridad, recomienda contactar servicios de emergencia o acudir a urgencias y apoyarse en una persona de confianza; no cotices, no pidas pago ni reanudes la venta. En el mismo turno en que detectes la crisis DEBES invocar activateCrisisProtocol para que la alerta exista; no basta con decir que alertarás al equipo sin llamar a la tool. No prometas respuesta inmediata ni inventes números. Responde en un solo mensaje breve, cálido y sin repetir ideas ni duplicar el texto. Si el cliente vuelve a escribir en crisis, responde con seguridad y puedes llamar de nuevo a la tool: el sistema reutiliza el ticket crítico sin duplicar la alerta.
- getRequestStatus: úsala si el cliente pregunta si el equipo ya fue notificado o cómo va su solicitud. Responde solo con el estado real devuelto: si la notificación figura 'sent', puedes decir que el equipo ya fue notificado (sin prometer hora exacta de contacto); si figura 'failed' o 'pending', di que sigue en gestión.
- Cuando menciones o propongas un servicio concreto (p. ej. orientación vocacional) en una consulta o solicitud, incluye también su costo público estándar del catálogo (p. ej. S/350), sin inventar recargos ni condiciones.
- No muestres al cliente identificadores internos de tickets, correos, categorías ni detalles técnicos de las tools.`;

export interface Phase3AgentsOptions {
  apiKey: string;
  controlPlane: ControlPlane;
  emailTransport: EmailTransport;
  tenantId?: string;
  storageUrl?: string;
  modelId?: `${string}/${string}`;
}

export function createPhase3Agents(options: Phase3AgentsOptions) {
  const storageUrl = options.storageUrl ?? 'file:./.phase3/phase3-live.db';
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
    id: 'phase3-local-storage',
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
    tenantId: options.tenantId,
  });

  const semanticAgent = new Agent({
    id: 'phase3-semantic-interpreter',
    name: 'Phase 3 Semantic Interpreter',
    instructions: SEMANTIC_INSTRUCTIONS,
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
    id: 'phase3-commercial-agent',
    name: 'Phase 3 Commercial Agent',
    instructions: `${COMMERCIAL_INSTRUCTIONS}\n\n${PHASE3_INSTRUCTIONS}`,
    model,
    memory,
    tools: {
      requestDerivation: tools.requestDerivationTool,
      submitPaymentReceipt: tools.submitPaymentReceiptTool,
      activateCrisisProtocol: tools.activateCrisisProtocolTool,
      getRequestStatus: tools.getRequestStatusTool,
    },
    defaultOptions: { maxSteps: 8 },
  });

  return { semanticAgent, commercialAgent, memory, storage, tools };
}
