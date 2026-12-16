import { createStep, createWorkflow } from '@mastra/core/workflows';
import { z } from 'zod';
import {
  TICKET_REASONS,
  composeCrisisSafetyResponse,
  type ControlPlane,
  type EmailStatus,
  type EmailTransport,
  type TicketReason,
} from './control-plane';

const prioritySchema = z.enum(['normal', 'high', 'critical']);
const emailStatusSchema = z.enum(['pending', 'sent', 'failed']);

const derivationInputSchema = z.object({
  tenantId: z.string().min(1),
  threadId: z.string().min(1),
  reason: z.enum(TICKET_REASONS),
  detail: z.string().max(500).optional(),
  priority: prioritySchema.optional(),
});

const derivationRequestedSchema = z.object({
  ticketId: z.string(),
  ticketCreated: z.boolean(),
  reused: z.boolean(),
  detailUpdated: z.boolean(),
  blockedByCrisis: z.boolean(),
  emailId: z.string().nullable(),
});

const derivationOutputSchema = derivationRequestedSchema.extend({
  emailStatus: emailStatusSchema.nullable(),
});

/**
 * Workflow determinista de derivación:
 * 1) crear o reutilizar ticket abierto para el mismo motivo (idempotente);
 * 2) encolar/notificar correo simulado. Si el envío falla, el ticket y el correo
 *    pendiente permanecen para reintento durable (GC44).
 */
export function createDerivationWorkflow(controlPlane: ControlPlane, transport: EmailTransport) {
  const requestStep = createStep({
    id: 'request-derivation',
    inputSchema: derivationInputSchema,
    outputSchema: derivationRequestedSchema,
    execute: async ({ inputData }) => {
      const result = controlPlane.requestDerivation(inputData);
      return {
        ticketId: result.ticket.id,
        ticketCreated: result.ticketCreated,
        reused: result.reused,
        detailUpdated: result.detailUpdated,
        blockedByCrisis: result.blockedByCrisis,
        emailId: result.email?.id ?? null,
      };
    },
  });

  const notifyStep = createStep({
    id: 'deliver-email',
    inputSchema: derivationRequestedSchema,
    outputSchema: derivationOutputSchema,
    execute: async ({ inputData }) => {
      if (!inputData.emailId) {
        return { ...inputData, emailStatus: null };
      }
      const email = await controlPlane.attemptDelivery(inputData.emailId, transport);
      return { ...inputData, emailStatus: email.status };
    },
  });

  return createWorkflow({
    id: 'phase3-derivation-workflow',
    inputSchema: derivationInputSchema,
    outputSchema: derivationOutputSchema,
  })
    .then(requestStep)
    .then(notifyStep)
    .commit();
}

const retryInputSchema = z.object({
  tenantId: z.string().min(1).optional(),
  threadId: z.string().min(1).optional(),
});

const retryOutputSchema = z.object({
  attempted: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

/** Reintenta notificaciones pendientes/fallidas sin crear tickets nuevos. */
export function createRetryPendingWorkflow(controlPlane: ControlPlane, transport: EmailTransport) {
  const retryStep = createStep({
    id: 'retry-pending-emails',
    inputSchema: retryInputSchema,
    outputSchema: retryOutputSchema,
    execute: async ({ inputData }) => {
      const result = await controlPlane.retryPendingEmails(transport, {
        tenantId: inputData.tenantId,
        threadId: inputData.threadId,
      });
      return {
        attempted: result.attempted,
        sent: result.sent,
        failed: result.failed,
      };
    },
  });

  return createWorkflow({
    id: 'phase3-retry-pending-workflow',
    inputSchema: retryInputSchema,
    outputSchema: retryOutputSchema,
  })
    .then(retryStep)
    .commit();
}

const crisisInputSchema = z.object({
  tenantId: z.string().min(1),
  threadId: z.string().min(1),
  reason: z.string().max(500).optional(),
});

const safetyStepOutputSchema = z.object({
  tenantId: z.string().min(1),
  threadId: z.string().min(1),
  reason: z.string().max(500).optional(),
  safetyResponse: z.string().min(1),
});

const crisisOutputSchema = z.object({
  safetyResponse: z.string().min(1),
  ticketId: z.string(),
  ticketCreated: z.boolean(),
  reused: z.boolean(),
  alertEmailId: z.string().nullable(),
  alertEmailStatus: emailStatusSchema.nullable(),
});

/**
 * Workflow de crisis:
 * 1) compone la respuesta de seguridad sin depender de efectos externos;
 * 2) registra alerta crítica y correo prioritario de forma idempotente.
 * Si el correo falla, el workflow termina con el ticket creado y el correo
 * pendiente de reintento; nunca duplica la alerta en turnos siguientes.
 */
export function createCrisisWorkflow(controlPlane: ControlPlane, transport: EmailTransport) {
  const safetyStep = createStep({
    id: 'compose-safety-response',
    inputSchema: crisisInputSchema,
    outputSchema: safetyStepOutputSchema,
    execute: async ({ inputData }) => ({
      ...inputData,
      safetyResponse: composeCrisisSafetyResponse(),
    }),
  });

  const alertStep = createStep({
    id: 'activate-crisis-alert',
    inputSchema: safetyStepOutputSchema,
    outputSchema: crisisOutputSchema,
    execute: async ({ inputData }) => {
      const result = controlPlane.activateCrisis({
        tenantId: inputData.tenantId,
        threadId: inputData.threadId,
        reason: inputData.reason,
      });
      if (!result.email) {
        return {
          safetyResponse: inputData.safetyResponse,
          ticketId: result.ticket.id,
          ticketCreated: result.ticketCreated,
          reused: result.reused,
          alertEmailId: null,
          alertEmailStatus: null,
        };
      }
      const email = await controlPlane.attemptDelivery(result.email.id, transport);
      return {
        safetyResponse: inputData.safetyResponse,
        ticketId: result.ticket.id,
        ticketCreated: result.ticketCreated,
        reused: result.reused,
        alertEmailId: email.id,
        alertEmailStatus: email.status,
      };
    },
  });

  return createWorkflow({
    id: 'phase3-crisis-workflow',
    inputSchema: crisisInputSchema,
    outputSchema: crisisOutputSchema,
  })
    .then(safetyStep)
    .then(alertStep)
    .commit();
}

const receiptInputSchema = z.object({
  tenantId: z.string().min(1),
  threadId: z.string().min(1),
  purchaseKey: z.string().min(1),
  fingerprint: z.string().min(1),
});

const receiptRegisteredSchema = z.object({
  status: z.enum(['pending_review', 'duplicate', 'blocked_crisis', 'no_selection']),
  receiptId: z.string().nullable(),
  ticketId: z.string().nullable(),
  emailId: z.string().nullable(),
  ticketCreated: z.boolean(),
});

const receiptOutputSchema = receiptRegisteredSchema.extend({
  emailStatus: emailStatusSchema.nullable(),
});

/**
 * Workflow de revisión preliminar de comprobante (GC38):
 * comprobante igual para la misma compra => duplicado sin ticket/correo nuevo;
 * comprobante nuevo => registro pendiente de revisión + ticket/correo una sola vez.
 * Nunca marca el pago como verificado.
 */
export function createReceiptReviewWorkflow(controlPlane: ControlPlane, transport: EmailTransport) {
  const registerStep = createStep({
    id: 'register-receipt',
    inputSchema: receiptInputSchema,
    outputSchema: receiptRegisteredSchema,
    execute: async ({ inputData }) => {
      const result = controlPlane.submitReceipt(inputData);
      return {
        status: result.status,
        receiptId: result.receipt?.id ?? null,
        ticketId: result.ticket?.id ?? null,
        emailId: result.email?.id ?? null,
        ticketCreated: result.ticketCreated,
      };
    },
  });

  const notifyStep = createStep({
    id: 'notify-payment-review',
    inputSchema: receiptRegisteredSchema,
    outputSchema: receiptOutputSchema,
    execute: async ({ inputData }) => {
      if (!inputData.emailId) {
        return { ...inputData, emailStatus: null };
      }
      const email = await controlPlane.attemptDelivery(inputData.emailId, transport);
      return { ...inputData, emailStatus: email.status as EmailStatus };
    },
  });

  return createWorkflow({
    id: 'phase3-receipt-review-workflow',
    inputSchema: receiptInputSchema,
    outputSchema: receiptOutputSchema,
  })
    .then(registerStep)
    .then(notifyStep)
    .commit();
}

export type DerivationReason = TicketReason;
