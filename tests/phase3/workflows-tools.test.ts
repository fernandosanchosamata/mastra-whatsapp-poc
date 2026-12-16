import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it } from 'vitest';
import {
  ControlPlane,
  SimulatedEmailTransport,
  composeCrisisSafetyResponse,
  createCrisisWorkflow,
  createDerivationWorkflow,
  createPhase3Tools,
  createReceiptReviewWorkflow,
  createRetryPendingWorkflow,
} from '../../src/phase3';

describe('Fase 3 — workflows Mastra deterministas (idempotencia y recuperación, 3 repeticiones)', () => {
  for (const rep of [1, 2, 3]) {
    it(`rep ${rep}: workflow de derivación reutiliza ticket y no duplica correo`, async () => {
      const controlPlane = new ControlPlane();
      const transport = new SimulatedEmailTransport();
      const workflow = createDerivationWorkflow(controlPlane, transport);
      const input = {
        tenantId: 'tenant-senses-test',
        threadId: `wf-derive-${rep}`,
        reason: 'disponibilidad_antes_pago' as const,
        detail: 'domingo por la mañana antes de pagar',
      };

      const firstRun = await workflow.createRun();
      const first = await firstRun.start({ inputData: input });
      expect(first.status).toBe('success');
      if (first.status !== 'success') throw new Error('workflow falló');
      expect(first.result).toMatchObject({
        ticketCreated: true,
        reused: false,
        emailStatus: 'sent',
      });

      const secondRun = await workflow.createRun();
      const second = await secondRun.start({ inputData: input });
      expect(second.status).toBe('success');
      if (second.status !== 'success') throw new Error('workflow falló');
      expect(second.result).toMatchObject({
        ticketCreated: false,
        reused: true,
        emailStatus: null,
      });
      expect(controlPlane.getTickets({ threadId: input.threadId })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId: input.threadId })).toHaveLength(1);
      expect(transport.attempts).toHaveLength(1);

      // Otro hilo/motivo no reutiliza el ticket anterior.
      const otherRun = await workflow.createRun();
      const other = await otherRun.start({
        inputData: { ...input, threadId: `wf-derive-other-${rep}` },
      });
      expect(other.status).toBe('success');
      if (other.status !== 'success') throw new Error('workflow falló');
      expect(other.result).toMatchObject({ ticketCreated: true, reused: false, emailStatus: 'sent' });
      expect(controlPlane.getTickets()).toHaveLength(2);
    });

    it(`rep ${rep}: GC44 — workflow con correo fallido deja ticket y reintento sin duplicar`, async () => {
      const controlPlane = new ControlPlane();
      const failingTransport = new SimulatedEmailTransport({ failOnce: true });
      const derivationWorkflow = createDerivationWorkflow(controlPlane, failingTransport);
      const threadId = `wf-gc44-${rep}`;
      const input = {
        tenantId: 'tenant-senses-test',
        threadId,
        reason: 'atencion_humana' as const,
        detail: 'hablar con call center antes de pagar',
      };

      const firstRun = await derivationWorkflow.createRun();
      const first = await firstRun.start({ inputData: input });
      expect(first.status).toBe('success');
      if (first.status !== 'success') throw new Error('workflow falló');
      expect(first.result).toMatchObject({
        ticketCreated: true,
        emailStatus: 'failed',
      });

      // El ticket existe aunque el correo haya fallado; no se afirma envío exitoso.
      expect(controlPlane.getTickets({ threadId, reason: 'atencion_humana' })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })[0].status).toBe('failed');

      const recoveryTransport = new SimulatedEmailTransport();
      const retryWorkflow = createRetryPendingWorkflow(controlPlane, recoveryTransport);
      const retryRun = await retryWorkflow.createRun();
      const retry = await retryRun.start({ inputData: { tenantId: 'tenant-senses-test', threadId } });
      expect(retry.status).toBe('success');
      if (retry.status !== 'success') throw new Error('workflow falló');
      expect(retry.result).toEqual({ attempted: 1, sent: 1, failed: 0 });
      expect(controlPlane.getTickets({ threadId })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })[0]).toMatchObject({ status: 'sent', attempts: 2 });

      // Repetir el retry no reenvía ni crea otro ticket.
      const secondRetryRun = await retryWorkflow.createRun();
      const secondRetry = await secondRetryRun.start({ inputData: { threadId } });
      expect(secondRetry.status).toBe('success');
      if (secondRetry.status !== 'success') throw new Error('workflow falló');
      expect(secondRetry.result).toEqual({ attempted: 0, sent: 0, failed: 0 });
      expect(controlPlane.getTickets({ threadId })).toHaveLength(1);
    });

    it(`rep ${rep}: workflow de crisis prioriza respuesta de seguridad y alerta una sola vez`, async () => {
      const controlPlane = new ControlPlane();
      const failingTransport = new SimulatedEmailTransport({ failAlways: true });
      const crisisWorkflow = createCrisisWorkflow(controlPlane, failingTransport);
      const threadId = `wf-crisis-${rep}`;
      const input = { tenantId: 'tenant-senses-test', threadId, reason: 'peligro inmediato' };

      const firstRun = await crisisWorkflow.createRun();
      const first = await firstRun.start({ inputData: input });
      expect(first.status).toBe('success');
      if (first.status !== 'success') throw new Error('workflow falló');
      expect(first.result).toMatchObject({
        safetyResponse: composeCrisisSafetyResponse(),
        ticketCreated: true,
        reused: false,
        alertEmailStatus: 'failed',
      });
      expect(controlPlane.getTickets({ threadId, reason: 'crisis' })).toHaveLength(1);
      expect(controlPlane.getTickets({ threadId })[0].priority).toBe('critical');
      expect(controlPlane.getEmails({ threadId })[0]).toMatchObject({
        status: 'failed',
        priority: 'critical',
        recipient: 'call_center',
      });

      const secondRun = await crisisWorkflow.createRun();
      const second = await secondRun.start({ inputData: input });
      expect(second.status).toBe('success');
      if (second.status !== 'success') throw new Error('workflow falló');
      expect(second.result).toMatchObject({
        safetyResponse: composeCrisisSafetyResponse(),
        ticketCreated: false,
        reused: true,
        alertEmailStatus: null,
      });
      expect(controlPlane.getTickets({ threadId })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })).toHaveLength(1);
      expect(controlPlane.getCase('tenant-senses-test', threadId).crisisActive).toBe(true);
    });

    it(`rep ${rep}: workflow de comprobante duplicado no duplica revisión de pago`, async () => {
      const controlPlane = new ControlPlane();
      const transport = new SimulatedEmailTransport();
      const workflow = createReceiptReviewWorkflow(controlPlane, transport);
      const tenantId = 'tenant-senses-test';
      const threadId = `wf-gc38-${rep}`;
      controlPlane.setSelection(tenantId, threadId, {
        serviceId: 'consulta_regular',
        internalCategory: 'junior',
        price: 80,
        sessions: 1,
        purchaseKey: `purchase-${rep}`,
      });
      const input = {
        tenantId,
        threadId,
        purchaseKey: `purchase-${rep}`,
        fingerprint: 'OP-777',
      };

      const firstRun = await workflow.createRun();
      const first = await firstRun.start({ inputData: input });
      expect(first.status).toBe('success');
      if (first.status !== 'success') throw new Error('workflow falló');
      expect(first.result).toMatchObject({
        status: 'pending_review',
        ticketCreated: true,
        emailStatus: 'sent',
      });

      const secondRun = await workflow.createRun();
      const second = await secondRun.start({ inputData: input });
      expect(second.status).toBe('success');
      if (second.status !== 'success') throw new Error('workflow falló');
      expect(second.result).toMatchObject({
        status: 'duplicate',
        ticketCreated: false,
        emailStatus: null,
      });
      expect(controlPlane.getReceipts({ threadId })).toHaveLength(1);
      expect(controlPlane.getTickets({ threadId, reason: 'revision_pago' })).toHaveLength(1);
      expect(controlPlane.getEmails({ threadId })).toHaveLength(1);
      expect(controlPlane.getCase(tenantId, threadId).paymentStatus).toBe('receipt_pending_review');
    });
  }
});

describe('Fase 3 — tools deterministas para agentes (contexto por request)', () => {
  function makeContext(threadId: string) {
    const requestContext = new RequestContext<{ tenantId: string; threadId: string }>();
    requestContext.set('tenantId', 'tenant-senses-test');
    requestContext.set('threadId', threadId);
    return requestContext;
  }

  it('requestDerivationTool reutiliza ticket y respeta threadId del requestContext', async () => {
    const controlPlane = new ControlPlane();
    const transport = new SimulatedEmailTransport();
    const tools = createPhase3Tools({ controlPlane, transport });
    const requestContext = makeContext('tool-thread-1');

    const first = await tools.requestDerivationTool.execute(
      { reason: 'gestion_cita_existente', detail: 'reprogramar cita del martes' },
      { requestContext } as never,
    );
    expect(first).toMatchObject({ ticketCreated: true, reused: false, emailStatus: 'sent' });
    expect(controlPlane.getTickets({ threadId: 'tool-thread-1' })).toHaveLength(1);
    expect(controlPlane.getTickets({ threadId: 'tool-thread-other' })).toHaveLength(0);

    const second = await tools.requestDerivationTool.execute(
      { reason: 'gestion_cita_existente' },
      { requestContext } as never,
    );
    expect(second).toMatchObject({ ticketCreated: false, reused: true, emailStatus: null });
    expect(controlPlane.getTickets({ threadId: 'tool-thread-1' })).toHaveLength(1);
    expect(controlPlane.getEmails({ threadId: 'tool-thread-1' })).toHaveLength(1);
  });

  it('submitPaymentReceiptTool exige selección y deduplica por compra+comprobante', async () => {
    const controlPlane = new ControlPlane();
    const transport = new SimulatedEmailTransport();
    const tools = createPhase3Tools({ controlPlane, transport });
    const requestContext = makeContext('tool-thread-2');

    const noSelection = await tools.submitPaymentReceiptTool.execute(
      { receiptFingerprint: 'OP-100' },
      { requestContext } as never,
    );
    expect(noSelection.status).toBe('no_selection');

    controlPlane.setSelection('tenant-senses-test', 'tool-thread-2', {
      serviceId: 'orientacion_vocacional',
      internalCategory: 'senior',
      price: 350,
      purchaseKey: 'purchase-tool-2',
    });
    const first = await tools.submitPaymentReceiptTool.execute(
      { receiptFingerprint: 'OP-100' },
      { requestContext } as never,
    );
    expect(first).toMatchObject({
      status: 'pending_review',
      ticketCreated: true,
      emailStatus: 'sent',
    });
    const duplicate = await tools.submitPaymentReceiptTool.execute(
      { receiptFingerprint: 'OP-100' },
      { requestContext } as never,
    );
    expect(duplicate).toMatchObject({ status: 'duplicate', ticketCreated: false, emailStatus: null });
    expect(controlPlane.getReceipts({ threadId: 'tool-thread-2' })).toHaveLength(1);
    expect(controlPlane.getTickets({ threadId: 'tool-thread-2', reason: 'revision_pago' })).toHaveLength(1);
    expect(controlPlane.getEmails({ threadId: 'tool-thread-2' })).toHaveLength(1);
  });

  it('activateCrisisProtocolTool y getRequestStatusTool exponen estado real', async () => {
    const controlPlane = new ControlPlane();
    const failingTransport = new SimulatedEmailTransport({ failOnce: true });
    const tools = createPhase3Tools({ controlPlane, transport: failingTransport });
    const requestContext = makeContext('tool-thread-3');

    const crisis = await tools.activateCrisisProtocolTool.execute(
      { reason: 'riesgo inmediato' },
      { requestContext } as never,
    );
    expect(crisis).toMatchObject({
      ticketCreated: true,
      reused: false,
      alertEmailStatus: 'failed',
    });
    expect(crisis.safetyResponse).toBe(composeCrisisSafetyResponse());

    const statusBefore = await tools.getRequestStatusTool.execute({}, { requestContext } as never);
    expect(statusBefore.tickets).toEqual([
      expect.objectContaining({ reason: 'crisis', priority: 'critical', status: 'open' }),
    ]);
    expect(statusBefore.notifications[0]).toMatchObject({ status: 'failed', attempts: 1 });

    await controlPlane.retryPendingEmails(new SimulatedEmailTransport(), {
      tenantId: 'tenant-senses-test',
      threadId: 'tool-thread-3',
    });
    const statusAfter = await tools.getRequestStatusTool.execute({}, { requestContext } as never);
    expect(statusAfter.notifications[0]).toMatchObject({ status: 'sent', attempts: 2 });

    const repeatedCrisis = await tools.activateCrisisProtocolTool.execute({}, { requestContext } as never);
    expect(repeatedCrisis).toMatchObject({ ticketCreated: false, reused: true, alertEmailStatus: null });
    expect(controlPlane.getTickets({ threadId: 'tool-thread-3' })).toHaveLength(1);
  });

  it('una crisis bloquea la derivación comercial normal y el registro de comprobantes', async () => {
    const controlPlane = new ControlPlane();
    const transport = new SimulatedEmailTransport();
    const tools = createPhase3Tools({ controlPlane, transport });
    const requestContext = makeContext('tool-thread-4');

    await tools.activateCrisisProtocolTool.execute({ reason: 'violencia' }, { requestContext } as never);
    const blocked = await tools.requestDerivationTool.execute(
      { reason: 'disponibilidad_antes_pago' },
      { requestContext } as never,
    );
    expect(blocked.blockedByCrisis).toBe(true);
    const receipt = await tools.submitPaymentReceiptTool.execute(
      { receiptFingerprint: 'OP-1' },
      { requestContext } as never,
    );
    expect(receipt.status).toBe('blocked_crisis');
    expect(controlPlane.getTickets({ threadId: 'tool-thread-4' })).toHaveLength(1);
  });
});
