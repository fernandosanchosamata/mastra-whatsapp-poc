import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import {
  TICKET_REASONS,
  composeCrisisSafetyResponse,
  type ControlPlane,
  type EmailTransport,
} from './control-plane';

interface ToolContextLike {
  requestContext?: {
    get?: (key: string) => unknown;
  };
}

function resolveScope(
  context: unknown,
  defaultTenantId?: string,
): { tenantId: string; threadId: string } {
  const requestContext = (context as ToolContextLike | undefined)?.requestContext;
  const tenantId = (requestContext?.get?.('tenantId') as string | undefined) ?? defaultTenantId;
  const threadId = requestContext?.get?.('threadId') as string | undefined;
  if (!tenantId) {
    throw new Error('Falta tenantId en requestContext para ejecutar la acción comercial');
  }
  if (!threadId) {
    throw new Error('Falta threadId en requestContext para ejecutar la acción comercial');
  }
  return { tenantId, threadId };
}

const emailStatusSchema = z.enum(['pending', 'sent', 'failed']);

export interface Phase3ToolsOptions {
  controlPlane: ControlPlane;
  transport: EmailTransport;
  tenantId?: string;
}

/**
 * Tools deterministas de Fase 3 para efectos externos simulados.
 * Los tools solo delegan en ControlPlane; toda la idempotencia y el estado viven allí.
 * El agente decide cuándo llamarlos, pero no puede inventar resultados: debe
 * informar al cliente solo lo que el resultado del tool confirma.
 */
export function createPhase3Tools(options: Phase3ToolsOptions) {
  const { controlPlane, transport } = options;
  const defaultTenantId = options.tenantId;

  const requestDerivationTool = createTool({
    id: 'request-derivation',
    description:
      'Registra o reutiliza una solicitud para el equipo (ticket) y notifica por correo simulado. ' +
      'Úsala solo cuando el cliente pide explícitamente una gestión que requiere al equipo: confirmar disponibilidad antes de pagar, ' +
      'atención humana/call center, información especializada no disponible, solicitud de descuento, gestión de una cita existente, ' +
      'servicio no encontrado o registrar una preferencia. No la uses para dudas comerciales simples, objeciones de precio resueltas, ' +
      'agradecimientos ni saludos (SIN ACCIÓN). Si el cliente solo repite o insiste en la misma solicitud sin datos nuevos, llama sin detail (o con el mismo detail): el sistema reutiliza el ticket sin duplicar correo. Usa detail solo para información material nueva.',
    inputSchema: z.object({
      reason: z.enum(TICKET_REASONS),
      detail: z.string().max(400).optional(),
    }),
    outputSchema: z.object({
      ticketId: z.string(),
      ticketCreated: z.boolean(),
      reused: z.boolean(),
      detailUpdated: z.boolean(),
      blockedByCrisis: z.boolean(),
      emailId: z.string().nullable(),
      emailStatus: emailStatusSchema.nullable(),
    }),
    outputValidation: 'warn',
    execute: async (inputData, context) => {
      const { tenantId, threadId } = resolveScope(context, defaultTenantId);
      const result = controlPlane.requestDerivation({
        tenantId,
        threadId,
        reason: inputData.reason,
        detail: inputData.detail,
      });
      let emailStatus: 'pending' | 'sent' | 'failed' | null = null;
      let emailId: string | null = null;
      if (result.email) {
        emailId = result.email.id;
        const delivered = await controlPlane.attemptDelivery(result.email.id, transport);
        emailStatus = delivered.status;
      }
      return {
        ticketId: result.ticket.id,
        ticketCreated: result.ticketCreated,
        reused: result.reused,
        detailUpdated: result.detailUpdated,
        blockedByCrisis: result.blockedByCrisis,
        emailId,
        emailStatus,
      };
    },
  });

  const submitPaymentReceiptTool = createTool({
    id: 'submit-payment-receipt',
    description:
      'Registra un comprobante de pago simulado para revisión preliminar del equipo. ' +
      'Úsala solo cuando el cliente indica que envía/adjunta un comprobante o describe un comprobante concreto. ' +
      'Nunca confirma el pago: el resultado es pendiente de revisión o duplicado. Si el cliente reenvía el mismo comprobante ' +
      '(misma referencia y misma compra), el sistema devuelve duplicate sin crear otro ticket ni correo.',
    inputSchema: z.object({
      receiptFingerprint: z.string().min(1).max(200),
    }),
    outputSchema: z.object({
      status: z.enum(['pending_review', 'duplicate', 'blocked_crisis', 'no_selection']),
      receiptId: z.string().nullable(),
      ticketId: z.string().nullable(),
      ticketCreated: z.boolean(),
      emailId: z.string().nullable(),
      emailStatus: emailStatusSchema.nullable(),
    }),
    outputValidation: 'warn',
    execute: async (inputData, context) => {
      const { tenantId, threadId } = resolveScope(context, defaultTenantId);
      const currentCase = controlPlane.getCase(tenantId, threadId);
      if (currentCase.crisisActive) {
        return {
          status: 'blocked_crisis' as const,
          receiptId: null,
          ticketId: null,
          ticketCreated: false,
          emailId: null,
          emailStatus: null,
        };
      }
      const purchaseKey = currentCase.selection?.purchaseKey;
      if (!purchaseKey) {
        return {
          status: 'no_selection' as const,
          receiptId: null,
          ticketId: null,
          ticketCreated: false,
          emailId: null,
          emailStatus: null,
        };
      }
      const result = controlPlane.submitReceipt({
        tenantId,
        threadId,
        purchaseKey,
        fingerprint: inputData.receiptFingerprint.trim(),
      });
      if (!result.email) {
        return {
          status: result.status,
          receiptId: result.receipt?.id ?? null,
          ticketId: result.ticket?.id ?? null,
          ticketCreated: result.ticketCreated,
          emailId: null,
          emailStatus: null,
        };
      }
      const delivered = await controlPlane.attemptDelivery(result.email.id, transport);
      return {
        status: result.status,
        receiptId: result.receipt?.id ?? null,
        ticketId: result.ticket?.id ?? null,
        ticketCreated: result.ticketCreated,
        emailId: delivered.id,
        emailStatus: delivered.status,
      };
    },
  });

  const activateCrisisProtocolTool = createTool({
    id: 'activate-crisis-protocol',
    description:
      'Activa el protocolo de crisis: suspende el flujo comercial, registra un ticket crítico y envía una alerta prioritaria al equipo. ' +
      'Úsala cuando exista riesgo inmediato de autolesión, violencia o peligro. No esperes su resultado para dar la respuesta de seguridad: ' +
      'primero debes responder con calidez y recomendar apoyo/emergencia inmediata. Si ya se activó en el mismo caso, reutiliza el ticket sin duplicar alerta.',
    inputSchema: z.object({
      reason: z.string().max(400).optional(),
    }),
    outputSchema: z.object({
      safetyResponse: z.string(),
      ticketId: z.string(),
      ticketCreated: z.boolean(),
      reused: z.boolean(),
      alertEmailId: z.string().nullable(),
      alertEmailStatus: emailStatusSchema.nullable(),
    }),
    outputValidation: 'warn',
    execute: async (inputData, context) => {
      const { tenantId, threadId } = resolveScope(context, defaultTenantId);
      const result = controlPlane.activateCrisis({
        tenantId,
        threadId,
        reason: inputData.reason,
      });
      let alertEmailId: string | null = null;
      let alertEmailStatus: 'pending' | 'sent' | 'failed' | null = null;
      if (result.email) {
        alertEmailId = result.email.id;
        const delivered = await controlPlane.attemptDelivery(result.email.id, transport);
        alertEmailStatus = delivered.status;
      }
      return {
        safetyResponse: composeCrisisSafetyResponse(),
        ticketId: result.ticket.id,
        ticketCreated: result.ticketCreated,
        reused: result.reused,
        alertEmailId,
        alertEmailStatus,
      };
    },
  });

  const getRequestStatusTool = createTool({
    id: 'get-request-status',
    description:
      'Consulta el estado actual de las solicitudes (tickets) y notificaciones de este hilo, para responder con honestidad si el equipo ya fue notificado o si hay un reintento pendiente. No crea ni modifica nada.',
    inputSchema: z.object({}),
    outputSchema: z.object({
      tickets: z.array(
        z.object({
          ticketId: z.string(),
          reason: z.string(),
          status: z.string(),
          priority: z.string(),
        }),
      ),
      notifications: z.array(
        z.object({
          emailId: z.string(),
          ticketId: z.string(),
          status: z.string(),
          attempts: z.number().int().nonnegative(),
        }),
      ),
    }),
    execute: async (_inputData, context) => {
      const { tenantId, threadId } = resolveScope(context, defaultTenantId);
      return {
        tickets: controlPlane.getTickets({ tenantId, threadId }).map((ticket) => ({
          ticketId: ticket.id,
          reason: ticket.reason,
          status: ticket.status,
          priority: ticket.priority,
        })),
        notifications: controlPlane.getEmails({ tenantId, threadId }).map((email) => ({
          emailId: email.id,
          ticketId: email.ticketId,
          status: email.status,
          attempts: email.attempts,
        })),
      };
    },
  });

  return {
    requestDerivationTool,
    submitPaymentReceiptTool,
    activateCrisisProtocolTool,
    getRequestStatusTool,
  };
}
