import { describe, expect, it } from 'vitest';
import {
  ControlPlane,
  SimulatedEmailTransport,
  canConfirmPaymentByAgent,
  canSendPaymentData,
  composeCrisisSafetyResponse,
} from '../../src/phase3';

function workflowResult<T>(result: { status: string; result?: unknown }): T {
  expect(result.status).toBe('success');
  return result.result as T;
}

describe('Fase 3 — plano de control comercial determinista (3 repeticiones)', () => {
  for (const rep of [1, 2, 3]) {
    it(`rep ${rep}: derivación idempotente (mismo motivo reutiliza ticket y no duplica correo)`, async () => {
      const controlPlane = new ControlPlane({ clock: () => '2026-12-16T10:00:00.000Z' });
      const transport = new SimulatedEmailTransport();

      const first = controlPlane.requestDerivation({
        tenantId: 'tenant-senses-test',
        threadId: `thread-derive-${rep}`,
        reason: 'disponibilidad_antes_pago',
        detail: 'domingo por la mañana antes de pagar',
      });
      expect(first.ticketCreated).toBe(true);
      expect(first.reused).toBe(false);
      expect(first.ticket.priority).toBe('normal');
      expect(first.email?.status).toBe('pending');
      const delivered = await controlPlane.attemptDelivery(first.email!.id, transport);
      expect(delivered.status).toBe('sent');

      const second = controlPlane.requestDerivation({
        tenantId: 'tenant-senses-test',
        threadId: `thread-derive-${rep}`,
        reason: 'disponibilidad_antes_pago',
      });
      expect(second.ticketCreated).toBe(false);
      expect(second.reused).toBe(true);
      expect(second.ticket.id).toBe(first.ticket.id);
      expect(second.email).toBeNull();
      expect(controlPlane.getTickets()).toHaveLength(1);
      expect(controlPlane.getEmails()).toHaveLength(1);
      expect(transport.attempts).toHaveLength(1);
      expect(transport.sent).toHaveLength(1);
    });

    it(`rep ${rep}: actualización material del mismo ticket notifica una sola vez por detalle`, () => {
      const controlPlane = new ControlPlane();
      const base = {
        tenantId: 'tenant-senses-test',
        threadId: `thread-update-${rep}`,
        reason: 'informacion_especializada' as const,
      };
      const first = controlPlane.requestDerivation({ ...base, detail: 'consulta TDAH' });
      expect(first.ticketCreated).toBe(true);
      const same = controlPlane.requestDerivation({ ...base, detail: 'consulta TDAH' });
      expect(same.ticketCreated).toBe(false);
      expect(same.detailUpdated).toBe(false);
      expect(same.email).toBeNull();

      const updated = controlPlane.requestDerivation({ ...base, detail: 'consulta TDAH y frecuencia' });
      expect(updated.ticketCreated).toBe(false);
      expect(updated.reused).toBe(true);
      expect(updated.detailUpdated).toBe(true);
      expect(updated.email).not.toBeNull();
      expect(controlPlane.getTickets()).toHaveLength(1);
      expect(controlPlane.getEmails()).toHaveLength(2);

      const repeatedUpdate = controlPlane.requestDerivation({ ...base, detail: 'consulta TDAH y frecuencia' });
      expect(repeatedUpdate.detailUpdated).toBe(false);
      expect(repeatedUpdate.email).toBeNull();
      expect(controlPlane.getEmails()).toHaveLength(2);
    });

    it(`rep ${rep}: GC44 — ticket persistido, fallo de correo y reintento sin duplicar ticket`, async () => {
      const failingTransport = new SimulatedEmailTransport({ failOnce: true });
      const controlPlane = new ControlPlane();
      const threads = { tenantId: 'tenant-senses-test', threadId: `thread-gc44-${rep}` };

      const first = controlPlane.requestDerivation({
        ...threads,
        reason: 'atencion_humana',
        detail: 'hablar con call center antes de pagar',
      });
      expect(first.ticketCreated).toBe(true);
      expect(first.ticket.priority).toBe('high');
      expect(first.email).not.toBeNull();
      const failed = await controlPlane.attemptDelivery(first.email!.id, failingTransport);
      expect(failed.status).toBe('failed');
      expect(failed.attempts).toBe(1);
      expect(failed.lastError).toMatch(/fallo simulado/i);
      expect(controlPlane.getTickets()).toHaveLength(1);

      // Persistencia/recuperación: se reconstruye el plano desde snapshot (sin estado en memoria).
      const restored = new ControlPlane({ snapshot: controlPlane.snapshot() });
      const retryTransport = new SimulatedEmailTransport();
      const retry = await restored.retryPendingEmails(retryTransport, threads);
      expect(retry.attempted).toBe(1);
      expect(retry.sent).toBe(1);
      expect(retry.failed).toBe(0);
      expect(restored.getTickets()).toHaveLength(1);
      expect(restored.getTickets({ threadId: threads.threadId })[0].id).toBe(first.ticket.id);
      expect(restored.getEmails()).toHaveLength(1);
      expect(restored.getEmails()[0].status).toBe('sent');
      expect(restored.getEmails()[0].attempts).toBe(2);

      const repeated = restored.requestDerivation({ ...threads, reason: 'atencion_humana' });
      expect(repeated.reused).toBe(true);
      expect(repeated.ticketCreated).toBe(false);
      expect(repeated.email).toBeNull();
      expect(restored.getTickets()).toHaveLength(1);
      expect(restored.getEmails()).toHaveLength(1);
    });

    it(`rep ${rep}: GC44 — fallo persistente no se oculta y no crea ticket nuevo al reintentar`, async () => {
      const controlPlane = new ControlPlane();
      const transport = new SimulatedEmailTransport({ failAlways: true });
      const threadId = `thread-gc44-persistent-${rep}`;
      const first = controlPlane.requestDerivation({
        tenantId: 'tenant-senses-test',
        threadId,
        reason: 'atencion_humana',
      });
      const failed = await controlPlane.attemptDelivery(first.email!.id, transport);
      expect(failed.status).toBe('failed');
      expect(failed.attempts).toBe(1);

      const retried = await controlPlane.retryPendingEmails(transport, { threadId });
      expect(retried.attempted).toBe(1);
      expect(retried.sent).toBe(0);
      expect(retried.failed).toBe(1);
      expect(retried.emails[0].attempts).toBe(2);
      expect(controlPlane.getTickets({ threadId })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })).toHaveLength(1);
    });

    it(`rep ${rep}: GC38 — comprobante duplicado no duplica ticket, registro ni correo`, () => {
      const controlPlane = new ControlPlane();
      const tenantId = 'tenant-senses-test';
      const threadId = `thread-gc38-${rep}`;
      controlPlane.setSelection(tenantId, threadId, {
        serviceId: 'consulta_regular',
        internalCategory: 'senior',
        price: 90,
        sessions: 1,
        purchaseKey: `purchase-${rep}`,
      });

      const first = controlPlane.submitReceipt({
        tenantId,
        threadId,
        purchaseKey: `purchase-${rep}`,
        fingerprint: 'comprobante-OP-001',
      });
      expect(first.status).toBe('pending_review');
      expect(first.ticketCreated).toBe(true);
      expect(first.email).not.toBeNull();
      expect(first.receipt?.status).toBe('pending_review');
      expect(controlPlane.getCase(tenantId, threadId).paymentStatus).toBe('receipt_pending_review');
      expect(controlPlane.getCase(tenantId, threadId).paymentStatus).not.toBe('confirmed_by_team');

      const duplicate = controlPlane.submitReceipt({
        tenantId,
        threadId,
        purchaseKey: `purchase-${rep}`,
        fingerprint: 'comprobante-OP-001',
      });
      expect(duplicate.status).toBe('duplicate');
      expect(duplicate.receipt?.id).toBe(first.receipt?.id);
      expect(duplicate.ticketCreated).toBe(false);
      expect(duplicate.email).toBeNull();
      expect(controlPlane.getReceipts()).toHaveLength(1);
      expect(controlPlane.getTickets({ threadId, reason: 'revision_pago' })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })).toHaveLength(1);

      // Un comprobante distinto para la misma compra no se asume duplicado sin comprobarlo.
      const differentReceipt = controlPlane.submitReceipt({
        tenantId,
        threadId,
        purchaseKey: `purchase-${rep}`,
        fingerprint: 'comprobante-OP-002',
      });
      expect(differentReceipt.status).toBe('pending_review');
      expect(differentReceipt.receipt?.id).not.toBe(first.receipt?.id);
      expect(controlPlane.getReceipts()).toHaveLength(2);
    });

    it(`rep ${rep}: crisis suspende flujo, alerta una vez y no depende de la entrega del correo`, async () => {
      const controlPlane = new ControlPlane();
      const tenantId = 'tenant-senses-test';
      const threadId = `thread-crisis-${rep}`;

      const safetyBeforeTools = composeCrisisSafetyResponse();
      expect(safetyBeforeTools).toMatch(/seguridad|peligro|emergencia|urgencia/i);
      expect(safetyBeforeTools).not.toMatch(/S\/\s*\d+|junior|senior|máster|master/i);
      expect(controlPlane.getTickets()).toHaveLength(0);
      expect(controlPlane.getEmails()).toHaveLength(0);

      const failingTransport = new SimulatedEmailTransport({ failAlways: true });
      const first = controlPlane.activateCrisis({ tenantId, threadId, reason: 'amenaza con daño inmediato' });
      expect(first.case.crisisActive).toBe(true);
      expect(first.ticketCreated).toBe(true);
      expect(first.ticket.reason).toBe('crisis');
      expect(first.ticket.priority).toBe('critical');
      expect(first.email?.priority).toBe('critical');
      expect(first.email?.recipient).toBe('call_center');
      const failed = await controlPlane.attemptDelivery(first.email!.id, failingTransport);
      expect(failed.status).toBe('failed');

      const second = controlPlane.activateCrisis({ tenantId, threadId });
      expect(second.reused).toBe(true);
      expect(second.ticketCreated).toBe(false);
      expect(second.email).toBeNull();
      expect(controlPlane.getTickets({ threadId, reason: 'crisis' })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })).toHaveLength(1);

      const blocked = controlPlane.requestDerivation({
        tenantId,
        threadId,
        reason: 'disponibilidad_antes_pago',
      });
      expect(blocked.blockedByCrisis).toBe(true);
      expect(blocked.email).toBeNull();
      expect(controlPlane.getTickets({ threadId })).toHaveLength(1);
      expect(() =>
        controlPlane.setSelection(tenantId, threadId, {
          serviceId: 'consulta_regular',
          internalCategory: 'senior',
          price: 90,
          sessions: 1,
          purchaseKey: 'blocked',
        }),
      ).toThrow(/crisis/i);

      expect(
        canSendPaymentData({
          selection: {
            serviceId: 'consulta_regular',
            internalCategory: 'senior',
            price: 90,
            sessions: 1,
            purchaseKey: 'p',
          },
          paymentAccepted: true,
          crisisActive: true,
        }),
      ).toBe(false);
      expect(canConfirmPaymentByAgent()).toBe(false);
      expect(canSendPaymentData({ selection: undefined, paymentAccepted: true, crisisActive: false })).toBe(false);
      expect(canSendPaymentData({ selection: undefined, paymentAccepted: false, crisisActive: false })).toBe(false);

      // El reintento posterior no duplica ticket y completa la alerta.
      const recoveredTransport = new SimulatedEmailTransport();
      const retry = await controlPlane.retryPendingEmails(recoveredTransport, { threadId });
      expect(retry.sent).toBe(1);
      expect(controlPlane.getTickets({ threadId })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })).toHaveLength(1);
    });
  }
});

// Ensure helper kept referenced for workflow tests imports if reused.
export { workflowResult };
