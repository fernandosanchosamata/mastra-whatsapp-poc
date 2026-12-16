import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { InternalCategory, ServiceId } from './catalog';

/**
 * Plano de control comercial durable (adaptado de src/phase3/control-plane.ts).
 * Reglas de dominio idénticas: ticket abierto idempotente por motivo, actualización
 * material notifica una vez, comprobante duplicado no duplica revisión, crisis
 * bloquea venta y alerta una sola vez. Persistencia PostgreSQL con transacciones y
 * bloqueo por hilo; el backend filtra siempre por tenantId.
 */

export const TICKET_REASONS = [
  'disponibilidad_antes_pago',
  'informacion_especializada',
  'atencion_humana',
  'solicitud_descuento',
  'servicio_no_encontrado',
  'gestion_cita_existente',
  'preferencia',
  'revision_pago',
  'crisis',
] as const;
export type TicketReason = (typeof TICKET_REASONS)[number];
export type TicketPriority = 'normal' | 'high' | 'critical';
export type TicketStatus = 'open' | 'closed';
export type EmailStatus = 'pending' | 'sent' | 'failed';
export type EmailRecipient = 'equipo' | 'equipo_especializado' | 'call_center';

export interface Ticket {
  id: string;
  tenantId: string;
  threadId: string;
  reason: TicketReason;
  priority: TicketPriority;
  status: TicketStatus;
  detail?: string;
  createdAt: string;
  updatedAt: string;
}
export interface EmailRecord {
  id: string;
  tenantId: string;
  threadId: string;
  ticketId: string;
  recipient: EmailRecipient;
  priority: TicketPriority;
  subject: string;
  idempotencyKey: string;
  status: EmailStatus;
  attempts: number;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}
export interface Receipt {
  id: string;
  tenantId: string;
  threadId: string;
  purchaseKey: string;
  fingerprint: string;
  status: 'pending_review';
  ticketId: string;
  emailId: string | null;
  createdAt: string;
}
export interface CommercialSelection {
  serviceId: ServiceId;
  internalCategory: InternalCategory;
  price: number;
  sessions?: number;
  purchaseKey: string;
}
export interface CommercialCase {
  tenantId: string;
  threadId: string;
  selection?: CommercialSelection;
  paymentStatus: 'not_started' | 'receipt_pending_review' | 'confirmed_by_team';
  crisisActive: boolean;
  updatedAt: string;
}
export interface DerivationInput {
  tenantId: string;
  threadId: string;
  reason: TicketReason;
  detail?: string;
  priority?: TicketPriority;
}
export interface DerivationResult {
  ticket: Ticket;
  ticketCreated: boolean;
  reused: boolean;
  detailUpdated: boolean;
  email: EmailRecord | null;
  blockedByCrisis: boolean;
}
export interface ReceiptInput {
  tenantId: string;
  threadId: string;
  purchaseKey: string;
  fingerprint: string;
}
export interface ReceiptResult {
  status: 'pending_review' | 'duplicate' | 'blocked_crisis' | 'no_selection';
  receipt: Receipt | null;
  ticket: Ticket | null;
  email: EmailRecord | null;
  ticketCreated: boolean;
}
export interface CrisisResult {
  case: CommercialCase;
  ticket: Ticket;
  email: EmailRecord | null;
  ticketCreated: boolean;
  reused: boolean;
}

export interface EmailTransport {
  send(email: EmailRecord): Promise<void>;
}

/** Transporte simulado (sin red): mismo comportamiento que el fixture de Fase 3. */
export class SimulatedEmailTransport implements EmailTransport {
  readonly attempts: string[] = [];
  readonly sent: string[] = [];
  private failOnceRemaining: number;
  private failAlways: boolean;

  constructor(options: { failOnce?: boolean; failAlways?: boolean } = {}) {
    this.failOnceRemaining = options.failOnce ? 1 : 0;
    this.failAlways = options.failAlways ?? false;
  }

  async send(email: EmailRecord): Promise<void> {
    this.attempts.push(email.idempotencyKey);
    if (this.failAlways) throw new Error('Fallo simulado persistente del correo');
    if (this.failOnceRemaining > 0) {
      this.failOnceRemaining -= 1;
      throw new Error('Fallo simulado temporal del correo');
    }
    this.sent.push(email.idempotencyKey);
  }
}

const CRISIS_SAFETY_RESPONSE =
  'Lamento mucho que estés pasando por esto. Tu seguridad es lo primero: si hay peligro inmediato, ' +
  'contacta de inmediato a los servicios de emergencia de tu localidad o acude a la urgencia más cercana, ' +
  'y apóyate en una persona de confianza. No estás sola/o. Vamos a alertar al equipo especializado; ' +
  'no puedo prometerte una respuesta inmediata por este chat.';

export function composeCrisisSafetyResponse(): string {
  return CRISIS_SAFETY_RESPONSE;
}

export function canSendPaymentData(input: {
  selection: CommercialSelection | undefined;
  paymentAccepted: boolean;
  crisisActive: boolean;
}): boolean {
  return Boolean(input.selection) && input.paymentAccepted && !input.crisisActive;
}

export function canConfirmPaymentByAgent(): false {
  return false;
}

function normalizeDetail(detail?: string): string | undefined {
  const trimmed = detail?.trim();
  return trimmed ? trimmed : undefined;
}

function recipientFor(reason: TicketReason): EmailRecipient {
  if (reason === 'revision_pago' || reason === 'atencion_humana' || reason === 'crisis') return 'call_center';
  if (reason === 'informacion_especializada' || reason === 'servicio_no_encontrado') return 'equipo_especializado';
  return 'equipo';
}

function priorityFor(reason: TicketReason, requested?: TicketPriority): TicketPriority {
  if (requested) return requested;
  if (reason === 'crisis') return 'critical';
  if (reason === 'revision_pago' || reason === 'atencion_humana') return 'high';
  return 'normal';
}

type Row = QueryResultRow;
function mapTicket(row: Row): Ticket {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    threadId: String(row.thread_id),
    reason: row.reason as TicketReason,
    priority: row.priority as TicketPriority,
    status: row.status as TicketStatus,
    detail: row.detail ?? undefined,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
function mapEmail(row: Row): EmailRecord {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    threadId: String(row.thread_id),
    ticketId: String(row.ticket_id),
    recipient: row.recipient as EmailRecipient,
    priority: row.priority as TicketPriority,
    subject: String(row.subject),
    idempotencyKey: String(row.idempotency_key),
    status: row.status as EmailStatus,
    attempts: Number(row.attempts),
    lastError: row.last_error ?? undefined,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
function mapReceipt(row: Row): Receipt {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    threadId: String(row.thread_id),
    purchaseKey: String(row.purchase_key),
    fingerprint: String(row.fingerprint),
    status: 'pending_review',
    ticketId: String(row.ticket_id),
    emailId: row.email_id ? String(row.email_id) : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}
function mapCase(row: Row): CommercialCase {
  const selection = row.selection as CommercialSelection | null;
  return {
    tenantId: String(row.tenant_id),
    threadId: String(row.thread_id),
    selection: selection ?? undefined,
    paymentStatus: row.payment_status as CommercialCase['paymentStatus'],
    crisisActive: Boolean(row.crisis_active),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

async function lockThread(client: PoolClient, tenantId: string, threadId: string): Promise<void> {
  await client.query('select pg_advisory_xact_lock(hashtext($1), hashtext($2))', [tenantId, threadId]);
}

async function getOrCreateCaseTx(
  client: PoolClient,
  tenantId: string,
  threadId: string,
): Promise<CommercialCase> {
  await client.query(
    `insert into smoke_commercial_cases (tenant_id, thread_id)
     values ($1, $2)
     on conflict (tenant_id, thread_id) do nothing`,
    [tenantId, threadId],
  );
  const result = await client.query(
    'select * from smoke_commercial_cases where tenant_id = $1 and thread_id = $2 for update',
    [tenantId, threadId],
  );
  return mapCase(result.rows[0]);
}

async function createEmailTx(
  client: PoolClient,
  ticket: Ticket,
  idempotencyKey: string,
): Promise<EmailRecord> {
  const existing = await client.query(
    'select * from smoke_emails where tenant_id = $1 and idempotency_key = $2',
    [ticket.tenantId, idempotencyKey],
  );
  if (existing.rows[0]) return mapEmail(existing.rows[0]);
  const inserted = await client.query(
    `insert into smoke_emails
       (tenant_id, thread_id, ticket_id, recipient, priority, subject, idempotency_key)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning *`,
    [
      ticket.tenantId,
      ticket.threadId,
      ticket.id,
      recipientFor(ticket.reason),
      ticket.priority,
      `Solicitud ${ticket.reason} (${ticket.id})`,
      idempotencyKey,
    ],
  );
  return mapEmail(inserted.rows[0]);
}

async function createTicketTx(
  client: PoolClient,
  input: {
    tenantId: string;
    threadId: string;
    reason: TicketReason;
    priority: TicketPriority;
    detail?: string;
  },
): Promise<Ticket> {
  const inserted = await client.query(
    `insert into smoke_tickets (tenant_id, thread_id, reason, priority, detail)
     values ($1, $2, $3, $4, $5)
     returning *`,
    [input.tenantId, input.threadId, input.reason, input.priority, input.detail ?? null],
  );
  return mapTicket(inserted.rows[0]);
}

async function requestDerivationTx(
  client: PoolClient,
  input: DerivationInput,
): Promise<DerivationResult> {
  const { tenantId, threadId, reason } = input;
  const detail = normalizeDetail(input.detail);
  await lockThread(client, tenantId, threadId);
  const currentCase = await getOrCreateCaseTx(client, tenantId, threadId);

  if (currentCase.crisisActive && reason !== 'crisis') {
    const existingCrisis = await client.query(
      `select * from smoke_tickets
       where tenant_id = $1 and thread_id = $2 and reason = 'crisis' and status = 'open'
       limit 1`,
      [tenantId, threadId],
    );
    let ticket: Ticket;
    if (existingCrisis.rows[0]) {
      ticket = mapTicket(existingCrisis.rows[0]);
    } else {
      ticket = await createTicketTx(client, {
        tenantId,
        threadId,
        reason: 'crisis',
        priority: 'critical',
        detail: 'Crisis activa: flujo comercial suspendido',
      });
    }
    return { ticket, ticketCreated: false, reused: true, detailUpdated: false, email: null, blockedByCrisis: true };
  }

  const openResult = await client.query(
    `select * from smoke_tickets
     where tenant_id = $1 and thread_id = $2 and reason = $3 and status = 'open'
     for update`,
    [tenantId, threadId, reason],
  );
  if (openResult.rows[0]) {
    const openTicket = mapTicket(openResult.rows[0]);
    let detailUpdated = false;
    let email: EmailRecord | null = null;
    if (detail && detail !== normalizeDetail(openTicket.detail)) {
      const updated = await client.query(
        `update smoke_tickets set detail = $1, updated_at = now() where id = $2 returning *`,
        [detail, openTicket.id],
      );
      const updatedTicket = mapTicket(updated.rows[0]);
      detailUpdated = true;
      email = await createEmailTx(client, updatedTicket, `ticket:${updatedTicket.id}:update:${detail}`);
      return {
        ticket: updatedTicket,
        ticketCreated: false,
        reused: true,
        detailUpdated,
        email,
        blockedByCrisis: false,
      };
    }
    return {
      ticket: openTicket,
      ticketCreated: false,
      reused: true,
      detailUpdated,
      email,
      blockedByCrisis: false,
    };
  }

  const ticket = await createTicketTx(client, {
    tenantId,
    threadId,
    reason,
    priority: priorityFor(reason, input.priority),
    detail,
  });
  const email = await createEmailTx(client, ticket, `ticket:${ticket.id}:created`);
  await client.query(
    'update smoke_commercial_cases set updated_at = now() where tenant_id = $1 and thread_id = $2',
    [tenantId, threadId],
  );
  return { ticket, ticketCreated: true, reused: false, detailUpdated: false, email, blockedByCrisis: false };
}

export class DurableControlPlane {
  constructor(private readonly pool: Pool) {}

  private async withTx<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // conservar error original
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async getCase(tenantId: string, threadId: string): Promise<CommercialCase> {
    const result = await this.pool.query(
      'select * from smoke_commercial_cases where tenant_id = $1 and thread_id = $2',
      [tenantId, threadId],
    );
    if (result.rows[0]) return mapCase(result.rows[0]);
    return {
      tenantId,
      threadId,
      paymentStatus: 'not_started',
      crisisActive: false,
      updatedAt: new Date().toISOString(),
    };
  }

  async setSelection(
    tenantId: string,
    threadId: string,
    selection: CommercialSelection,
  ): Promise<CommercialCase> {
    return this.withTx(async (client) => {
      await lockThread(client, tenantId, threadId);
      const current = await getOrCreateCaseTx(client, tenantId, threadId);
      if (current.crisisActive) throw new Error('Flujo comercial suspendido por crisis activa');
      const updated = await client.query(
        `update smoke_commercial_cases
         set selection = $3::jsonb, payment_status = 'not_started', updated_at = now()
         where tenant_id = $1 and thread_id = $2
         returning *`,
        [tenantId, threadId, JSON.stringify(selection)],
      );
      return mapCase(updated.rows[0]);
    });
  }

  async requestDerivation(input: DerivationInput): Promise<DerivationResult> {
    return this.withTx((client) => requestDerivationTx(client, input));
  }

  async activateCrisis(input: { tenantId: string; threadId: string; reason?: string }): Promise<CrisisResult> {
    return this.withTx(async (client) => {
      const { tenantId, threadId } = input;
      await lockThread(client, tenantId, threadId);
      await getOrCreateCaseTx(client, tenantId, threadId);
      const updatedCase = await client.query(
        `update smoke_commercial_cases
         set crisis_active = true, updated_at = now()
         where tenant_id = $1 and thread_id = $2
         returning *`,
        [tenantId, threadId],
      );
      const existing = await client.query(
        `select * from smoke_tickets
         where tenant_id = $1 and thread_id = $2 and reason = 'crisis' and status = 'open'
         for update`,
        [tenantId, threadId],
      );
      if (existing.rows[0]) {
        return {
          case: mapCase(updatedCase.rows[0]),
          ticket: mapTicket(existing.rows[0]),
          email: null,
          ticketCreated: false,
          reused: true,
        };
      }
      const ticket = await createTicketTx(client, {
        tenantId,
        threadId,
        reason: 'crisis',
        priority: 'critical',
        detail: normalizeDetail(input.reason ?? 'Riesgo inmediato informado por el cliente'),
      });
      const email = await createEmailTx(client, ticket, `ticket:${ticket.id}:created`);
      return {
        case: mapCase(updatedCase.rows[0]),
        ticket,
        email,
        ticketCreated: true,
        reused: false,
      };
    });
  }

  async submitReceipt(input: ReceiptInput): Promise<ReceiptResult> {
    return this.withTx(async (client) => {
      const { tenantId, threadId, purchaseKey, fingerprint } = input;
      await lockThread(client, tenantId, threadId);
      const current = await getOrCreateCaseTx(client, tenantId, threadId);
      if (current.crisisActive) {
        return { status: 'blocked_crisis', receipt: null, ticket: null, email: null, ticketCreated: false };
      }
      if (!current.selection || current.selection.purchaseKey !== purchaseKey) {
        return { status: 'no_selection', receipt: null, ticket: null, email: null, ticketCreated: false };
      }
      const existing = await client.query(
        `select * from smoke_receipts
         where tenant_id = $1 and thread_id = $2 and purchase_key = $3 and fingerprint = $4`,
        [tenantId, threadId, purchaseKey, fingerprint],
      );
      if (existing.rows[0]) {
        const existingReceipt = mapReceipt(existing.rows[0]);
        const ticket = await client.query('select * from smoke_tickets where id = $1', [existingReceipt.ticketId]);
        return {
          status: 'duplicate',
          receipt: existingReceipt,
          ticket: ticket.rows[0] ? mapTicket(ticket.rows[0]) : null,
          email: null,
          ticketCreated: false,
        };
      }
      const derivation = await requestDerivationTx(client, {
        tenantId,
        threadId,
        reason: 'revision_pago',
        detail: `comprobante:${fingerprint};compra:${purchaseKey}`,
      });
      const inserted = await client.query(
        `insert into smoke_receipts
           (tenant_id, thread_id, purchase_key, fingerprint, ticket_id, email_id)
         values ($1, $2, $3, $4, $5, $6)
         returning *`,
        [tenantId, threadId, purchaseKey, fingerprint, derivation.ticket.id, derivation.email?.id ?? null],
      );
      await client.query(
        `update smoke_commercial_cases
         set payment_status = 'receipt_pending_review', updated_at = now()
         where tenant_id = $1 and thread_id = $2`,
        [tenantId, threadId],
      );
      return {
        status: 'pending_review',
        receipt: mapReceipt(inserted.rows[0]),
        ticket: derivation.ticket,
        email: derivation.email,
        ticketCreated: derivation.ticketCreated,
      };
    });
  }

  async markPaymentConfirmedByTeam(tenantId: string, threadId: string): Promise<CommercialCase> {
    return this.withTx(async (client) => {
      await lockThread(client, tenantId, threadId);
      await getOrCreateCaseTx(client, tenantId, threadId);
      const updated = await client.query(
        `update smoke_commercial_cases
         set payment_status = 'confirmed_by_team', updated_at = now()
         where tenant_id = $1 and thread_id = $2
         returning *`,
        [tenantId, threadId],
      );
      return mapCase(updated.rows[0]);
    });
  }

  async attemptDelivery(emailId: string, transport: EmailTransport): Promise<EmailRecord> {
    return this.withTx(async (client) => {
      const selected = await client.query('select * from smoke_emails where id = $1 for update', [emailId]);
      if (!selected.rows[0]) throw new Error(`Correo no encontrado: ${emailId}`);
      const email = mapEmail(selected.rows[0]);
      if (email.status === 'sent') return email;
      const attempts = email.attempts + 1;
      try {
        await transport.send(email);
        const updated = await client.query(
          `update smoke_emails
           set attempts = $2, status = 'sent', last_error = null, updated_at = now()
           where id = $1 returning *`,
          [emailId, attempts],
        );
        return mapEmail(updated.rows[0]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const updated = await client.query(
          `update smoke_emails
           set attempts = $2, status = 'failed', last_error = $3, updated_at = now()
           where id = $1 returning *`,
          [emailId, attempts, message],
        );
        return mapEmail(updated.rows[0]);
      }
    });
  }

  async retryPendingEmails(
    transport: EmailTransport,
    filter?: { tenantId?: string; threadId?: string },
  ): Promise<{ attempted: number; sent: number; failed: number; emails: EmailRecord[] }> {
    const conditions: string[] = ["status in ('pending', 'failed')"];
    const values: unknown[] = [];
    if (filter?.tenantId) {
      values.push(filter.tenantId);
      conditions.push(`tenant_id = $${values.length}`);
    }
    if (filter?.threadId) {
      values.push(filter.threadId);
      conditions.push(`thread_id = $${values.length}`);
    }
    const pending = await this.pool.query(
      `select id from smoke_emails where ${conditions.join(' and ')} order by created_at`,
      values,
    );
    const emails: EmailRecord[] = [];
    for (const row of pending.rows) {
      emails.push(await this.attemptDelivery(String(row.id), transport));
    }
    return {
      attempted: emails.length,
      sent: emails.filter((email) => email.status === 'sent').length,
      failed: emails.filter((email) => email.status === 'failed').length,
      emails,
    };
  }

  async getTickets(filter?: {
    tenantId?: string;
    threadId?: string;
    reason?: TicketReason;
    status?: TicketStatus;
  }): Promise<Ticket[]> {
    const conditions: string[] = ['1=1'];
    const values: unknown[] = [];
    if (filter?.tenantId) {
      values.push(filter.tenantId);
      conditions.push(`tenant_id = $${values.length}`);
    }
    if (filter?.threadId) {
      values.push(filter.threadId);
      conditions.push(`thread_id = $${values.length}`);
    }
    if (filter?.reason) {
      values.push(filter.reason);
      conditions.push(`reason = $${values.length}`);
    }
    if (filter?.status) {
      values.push(filter.status);
      conditions.push(`status = $${values.length}`);
    }
    const result = await this.pool.query(
      `select * from smoke_tickets where ${conditions.join(' and ')} order by created_at`,
      values,
    );
    return result.rows.map(mapTicket);
  }

  async getEmails(filter?: {
    tenantId?: string;
    threadId?: string;
    ticketId?: string;
    status?: EmailStatus;
  }): Promise<EmailRecord[]> {
    const conditions: string[] = ['1=1'];
    const values: unknown[] = [];
    if (filter?.tenantId) {
      values.push(filter.tenantId);
      conditions.push(`tenant_id = $${values.length}`);
    }
    if (filter?.threadId) {
      values.push(filter.threadId);
      conditions.push(`thread_id = $${values.length}`);
    }
    if (filter?.ticketId) {
      values.push(filter.ticketId);
      conditions.push(`ticket_id = $${values.length}`);
    }
    if (filter?.status) {
      values.push(filter.status);
      conditions.push(`status = $${values.length}`);
    }
    const result = await this.pool.query(
      `select * from smoke_emails where ${conditions.join(' and ')} order by created_at`,
      values,
    );
    return result.rows.map(mapEmail);
  }

  async getReceipts(filter?: { tenantId?: string; threadId?: string }): Promise<Receipt[]> {
    const conditions: string[] = ['1=1'];
    const values: unknown[] = [];
    if (filter?.tenantId) {
      values.push(filter.tenantId);
      conditions.push(`tenant_id = $${values.length}`);
    }
    if (filter?.threadId) {
      values.push(filter.threadId);
      conditions.push(`thread_id = $${values.length}`);
    }
    const result = await this.pool.query(
      `select * from smoke_receipts where ${conditions.join(' and ')} order by created_at`,
      values,
    );
    return result.rows.map(mapReceipt);
  }

  async ensureThreadOwner(
    tenantId: string,
    threadId: string,
    userId: string,
  ): Promise<{ allowed: boolean; ownerUserId: string | null }> {
    return this.withTx(async (client) => {
      await client.query(
        `insert into smoke_thread_owners (tenant_id, thread_id, user_id)
         values ($1, $2, $3)
         on conflict (tenant_id, thread_id) do nothing`,
        [tenantId, threadId, userId],
      );
      const result = await client.query(
        'select user_id from smoke_thread_owners where tenant_id = $1 and thread_id = $2',
        [tenantId, threadId],
      );
      const ownerUserId = result.rows[0] ? String(result.rows[0].user_id) : null;
      return { allowed: ownerUserId === userId, ownerUserId };
    });
  }
}
