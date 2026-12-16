import type { InternalCategory, ServiceId } from '../phase2';

/**
 * Fase 3 — plano de control comercial determinista (local, datos sintéticos).
 *
 * Responsabilidades:
 * - Mantener estado comercial por (tenant, thread): selección, estado de pago, crisis.
 * - Registrar efectos externos simulados (tickets, correos, comprobantes) con idempotencia.
 * - Permitir recuperación de notificaciones fallidas sin duplicar tickets (GC44) y
 *   deduplicar comprobantes equivalentes (GC38).
 *
 * No confirma pagos ni fondos: solo el call center puede marcar un pago como verificado.
 * El LLM decide cuándo solicitar una acción, pero el resultado y la idempotencia son
 * deterministas y viven aquí.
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
  emailIds: string[];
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

/**
 * Fixture de envío de correo: nunca usa red. Permite simular fallo puntual
 * (GC44) o fallo persistente y registra cada intento.
 */
export class SimulatedEmailTransport implements EmailTransport {
  readonly attempts: string[] = [];
  readonly sent: string[] = [];
  private failOnceRemaining: number;
  private failAlways: boolean;
  private failOncePredicate?: (email: EmailRecord) => boolean;
  private predicateAlreadyFailed = false;

  constructor(
    options: {
      failOnce?: boolean;
      failAlways?: boolean;
      failOncePredicate?: (email: EmailRecord) => boolean;
    } = {},
  ) {
    this.failOnceRemaining = options.failOnce ? 1 : 0;
    this.failAlways = options.failAlways ?? false;
    this.failOncePredicate = options.failOncePredicate;
  }

  async send(email: EmailRecord): Promise<void> {
    this.attempts.push(email.idempotencyKey);
    if (this.failAlways) {
      throw new Error('Fallo simulado persistente del correo');
    }
    if (this.failOnceRemaining > 0) {
      this.failOnceRemaining -= 1;
      throw new Error('Fallo simulado temporal del correo');
    }
    if (this.failOncePredicate && !this.predicateAlreadyFailed && this.failOncePredicate(email)) {
      this.predicateAlreadyFailed = true;
      throw new Error('Fallo simulado temporal del correo');
    }
    this.sent.push(email.idempotencyKey);
  }
}

export interface ControlPlaneOptions {
  clock?: () => string;
  snapshot?: ControlPlaneSnapshot;
}

interface ControlPlaneSnapshot {
  tickets: Ticket[];
  emails: EmailRecord[];
  receipts: Receipt[];
  cases: CommercialCase[];
  counters: {
    ticket: number;
    email: number;
    receipt: number;
  };
}

function recipientFor(reason: TicketReason): EmailRecipient {
  switch (reason) {
    case 'revision_pago':
    case 'atencion_humana':
    case 'crisis':
      return 'call_center';
    case 'informacion_especializada':
    case 'servicio_no_encontrado':
      return 'equipo_especializado';
    default:
      return 'equipo';
  }
}

function priorityFor(reason: TicketReason, requested?: TicketPriority): TicketPriority {
  if (requested) return requested;
  if (reason === 'crisis') return 'critical';
  if (reason === 'revision_pago' || reason === 'atencion_humana') return 'high';
  return 'normal';
}

function normalizeDetail(detail?: string): string | undefined {
  const trimmed = detail?.trim();
  return trimmed ? trimmed : undefined;
}

const CRISIS_SAFETY_RESPONSE =
  'Lamento mucho que estés pasando por esto. Tu seguridad es lo primero: si hay peligro inmediato, ' +
  'contacta de inmediato a los servicios de emergencia de tu localidad o acude a la urgencia más cercana, ' +
  'y apóyate en una persona de confianza. No estás sola/o. Vamos a alertar al equipo especializado; ' +
  'no puedo prometerte una respuesta inmediata por este chat.';

/**
 * Respuesta mínima de seguridad para crisis. Es determinista e independiente de
 * que la herramienta de alerta termine o falle: la seguridad no espera al correo.
 */
export function composeCrisisSafetyResponse(): string {
  return CRISIS_SAFETY_RESPONSE;
}

/**
 * Guard determinista para acciones comerciales sensibles.
 * El agente nunca confirma pagos ni envía datos de pago en crisis o sin aceptación.
 */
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

export class ControlPlane {
  private readonly clock: () => string;
  private tickets = new Map<string, Ticket>();
  private emails = new Map<string, EmailRecord>();
  private receipts = new Map<string, Receipt>();
  private cases = new Map<string, CommercialCase>();
  private counters = { ticket: 0, email: 0, receipt: 0 };

  constructor(options: ControlPlaneOptions = {}) {
    this.clock = options.clock ?? (() => new Date().toISOString());
    if (options.snapshot) {
      this.loadSnapshot(options.snapshot);
    }
  }

  private caseKey(tenantId: string, threadId: string): string {
    return `${tenantId}::${threadId}`;
  }

  private getOrCreateCase(tenantId: string, threadId: string): CommercialCase {
    const key = this.caseKey(tenantId, threadId);
    let current = this.cases.get(key);
    if (!current) {
      current = {
        tenantId,
        threadId,
        paymentStatus: 'not_started',
        crisisActive: false,
        updatedAt: this.clock(),
      };
      this.cases.set(key, current);
    }
    return current;
  }

  private touchCase(tenantId: string, threadId: string): void {
    const current = this.getOrCreateCase(tenantId, threadId);
    current.updatedAt = this.clock();
  }

  getCase(tenantId: string, threadId: string): CommercialCase {
    const current = this.getOrCreateCase(tenantId, threadId);
    return {
      ...current,
      selection: current.selection ? { ...current.selection } : undefined,
    };
  }

  setSelection(tenantId: string, threadId: string, selection: CommercialSelection): CommercialCase {
    const current = this.getOrCreateCase(tenantId, threadId);
    if (current.crisisActive) {
      throw new Error('Flujo comercial suspendido por crisis activa');
    }
    current.selection = { ...selection };
    current.paymentStatus = 'not_started';
    current.updatedAt = this.clock();
    return this.getCase(tenantId, threadId);
  }

  getTickets(filter?: { tenantId?: string; threadId?: string; reason?: TicketReason; status?: TicketStatus }): Ticket[] {
    return Array.from(this.tickets.values())
      .filter((ticket) => {
        if (filter?.tenantId && ticket.tenantId !== filter.tenantId) return false;
        if (filter?.threadId && ticket.threadId !== filter.threadId) return false;
        if (filter?.reason && ticket.reason !== filter.reason) return false;
        if (filter?.status && ticket.status !== filter.status) return false;
        return true;
      })
      .map((ticket) => ({ ...ticket, emailIds: [...ticket.emailIds] }));
  }

  getEmails(filter?: { tenantId?: string; threadId?: string; ticketId?: string; status?: EmailStatus }): EmailRecord[] {
    return Array.from(this.emails.values())
      .filter((email) => {
        if (filter?.tenantId && email.tenantId !== filter.tenantId) return false;
        if (filter?.threadId && email.threadId !== filter.threadId) return false;
        if (filter?.ticketId && email.ticketId !== filter.ticketId) return false;
        if (filter?.status && email.status !== filter.status) return false;
        return true;
      })
      .map((email) => ({ ...email }));
  }

  getEmailsByIds(ids: string[]): EmailRecord[] {
    return ids
      .map((id) => this.emails.get(id))
      .filter((email): email is EmailRecord => Boolean(email))
      .map((email) => ({ ...email }));
  }

  getReceipts(filter?: { tenantId?: string; threadId?: string }): Receipt[] {
    return Array.from(this.receipts.values())
      .filter((receipt) => {
        if (filter?.tenantId && receipt.tenantId !== filter.tenantId) return false;
        if (filter?.threadId && receipt.threadId !== filter.threadId) return false;
        return true;
      })
      .map((receipt) => ({ ...receipt }));
  }

  private createEmailForTicket(ticket: Ticket, idempotencyKey: string): EmailRecord {
    const existing = Array.from(this.emails.values()).find((email) => email.idempotencyKey === idempotencyKey);
    if (existing) return { ...existing };

    this.counters.email += 1;
    const now = this.clock();
    const email: EmailRecord = {
      id: `email-${this.counters.email}`,
      tenantId: ticket.tenantId,
      threadId: ticket.threadId,
      ticketId: ticket.id,
      recipient: recipientFor(ticket.reason),
      priority: ticket.priority,
      subject: `Solicitud ${ticket.reason} (${ticket.id})`,
      idempotencyKey,
      status: 'pending',
      attempts: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.emails.set(email.id, email);
    ticket.emailIds.push(email.id);
    return { ...email };
  }

  requestDerivation(input: DerivationInput): DerivationResult {
    const { tenantId, threadId, reason } = input;
    const detail = normalizeDetail(input.detail);
    const currentCase = this.getOrCreateCase(tenantId, threadId);

    if (currentCase.crisisActive && reason !== 'crisis') {
      const existingTicket = Array.from(this.tickets.values()).find(
        (ticket) =>
          ticket.tenantId === tenantId &&
          ticket.threadId === threadId &&
          ticket.reason === 'crisis' &&
          ticket.status === 'open',
      );
      const fallbackTicket =
        existingTicket ??
        this.createTicket(tenantId, threadId, 'crisis', 'critical', normalizeDetail('Crisis activa: flujo comercial suspendido'));
      return {
        ticket: { ...fallbackTicket, emailIds: [...fallbackTicket.emailIds] },
        ticketCreated: false,
        reused: true,
        detailUpdated: false,
        email: null,
        blockedByCrisis: true,
      };
    }

    const openTicket = Array.from(this.tickets.values()).find(
      (ticket) =>
        ticket.tenantId === tenantId &&
        ticket.threadId === threadId &&
        ticket.reason === reason &&
        ticket.status === 'open',
    );

    if (openTicket) {
      let detailUpdated = false;
      let email: EmailRecord | null = null;
      const previousDetail = normalizeDetail(openTicket.detail);
      if (detail && detail !== previousDetail) {
        openTicket.detail = detail;
        openTicket.updatedAt = this.clock();
        detailUpdated = true;
        const updateKey = `ticket:${openTicket.id}:update:${detail}`;
        email = this.createEmailForTicket(openTicket, updateKey);
      }
      this.touchCase(tenantId, threadId);
      return {
        ticket: { ...openTicket, emailIds: [...openTicket.emailIds] },
        ticketCreated: false,
        reused: true,
        detailUpdated,
        email,
        blockedByCrisis: false,
      };
    }

    const ticket = this.createTicket(tenantId, threadId, reason, priorityFor(reason, input.priority), detail);
    const email = this.createEmailForTicket(ticket, `ticket:${ticket.id}:created`);
    this.touchCase(tenantId, threadId);
    return {
      ticket: { ...ticket, emailIds: [...ticket.emailIds] },
      ticketCreated: true,
      reused: false,
      detailUpdated: false,
      email,
      blockedByCrisis: false,
    };
  }

  private createTicket(
    tenantId: string,
    threadId: string,
    reason: TicketReason,
    priority: TicketPriority,
    detail?: string,
  ): Ticket {
    this.counters.ticket += 1;
    const now = this.clock();
    const ticket: Ticket = {
      id: `ticket-${this.counters.ticket}`,
      tenantId,
      threadId,
      reason,
      priority,
      status: 'open',
      detail,
      emailIds: [],
      createdAt: now,
      updatedAt: now,
    };
    this.tickets.set(ticket.id, ticket);
    return ticket;
  }

  activateCrisis(input: { tenantId: string; threadId: string; reason?: string }): CrisisResult {
    const { tenantId, threadId } = input;
    const currentCase = this.getOrCreateCase(tenantId, threadId);
    const detail = normalizeDetail(input.reason ?? 'Riesgo inmediato informado por el cliente');
    const wasActive = currentCase.crisisActive;
    currentCase.crisisActive = true;
    currentCase.updatedAt = this.clock();

    const existingTicket = Array.from(this.tickets.values()).find(
      (ticket) =>
        ticket.tenantId === tenantId &&
        ticket.threadId === threadId &&
        ticket.reason === 'crisis' &&
        ticket.status === 'open',
    );

    if (existingTicket) {
      return {
        case: this.getCase(tenantId, threadId),
        ticket: { ...existingTicket, emailIds: [...existingTicket.emailIds] },
        email: null,
        ticketCreated: false,
        reused: true,
      };
    }

    const ticket = this.createTicket(tenantId, threadId, 'crisis', 'critical', detail);
    const email = this.createEmailForTicket(ticket, `ticket:${ticket.id}:created`);
    return {
      case: this.getCase(tenantId, threadId),
      ticket: { ...ticket, emailIds: [...ticket.emailIds] },
      email,
      ticketCreated: !wasActive,
      reused: false,
    };
  }

  submitReceipt(input: ReceiptInput): ReceiptResult {
    const { tenantId, threadId, purchaseKey, fingerprint } = input;
    const currentCase = this.getOrCreateCase(tenantId, threadId);
    if (currentCase.crisisActive) {
      return { status: 'blocked_crisis', receipt: null, ticket: null, email: null, ticketCreated: false };
    }
    if (!currentCase.selection || currentCase.selection.purchaseKey !== purchaseKey) {
      return { status: 'no_selection', receipt: null, ticket: null, email: null, ticketCreated: false };
    }

    const existing = Array.from(this.receipts.values()).find(
      (receipt) =>
        receipt.tenantId === tenantId &&
        receipt.threadId === threadId &&
        receipt.purchaseKey === purchaseKey &&
        receipt.fingerprint === fingerprint,
    );
    if (existing) {
      const ticket = this.tickets.get(existing.ticketId) ?? null;
      return {
        status: 'duplicate',
        receipt: { ...existing },
        ticket: ticket ? { ...ticket, emailIds: [...ticket.emailIds] } : null,
        email: null,
        ticketCreated: false,
      };
    }

    const derivation = this.requestDerivation({
      tenantId,
      threadId,
      reason: 'revision_pago',
      detail: `comprobante:${fingerprint};compra:${purchaseKey}`,
    });
    this.counters.receipt += 1;
    const receipt: Receipt = {
      id: `receipt-${this.counters.receipt}`,
      tenantId,
      threadId,
      purchaseKey,
      fingerprint,
      status: 'pending_review',
      ticketId: derivation.ticket.id,
      emailId: derivation.email?.id ?? null,
      createdAt: this.clock(),
    };
    this.receipts.set(receipt.id, receipt);
    currentCase.paymentStatus = 'receipt_pending_review';
    currentCase.updatedAt = this.clock();

    return {
      status: 'pending_review',
      receipt: { ...receipt },
      ticket: derivation.ticket,
      email: derivation.email,
      ticketCreated: derivation.ticketCreated,
    };
  }

  /** Solo el call center/backoffice puede verificar un pago; el agente nunca. */
  markPaymentConfirmedByTeam(tenantId: string, threadId: string): CommercialCase {
    const current = this.getOrCreateCase(tenantId, threadId);
    current.paymentStatus = 'confirmed_by_team';
    current.updatedAt = this.clock();
    return this.getCase(tenantId, threadId);
  }

  async attemptDelivery(emailId: string, transport: EmailTransport): Promise<EmailRecord> {
    const email = this.emails.get(emailId);
    if (!email) throw new Error(`Correo no encontrado: ${emailId}`);
    if (email.status === 'sent') return { ...email };

    email.attempts += 1;
    email.updatedAt = this.clock();
    try {
      await transport.send({ ...email });
      email.status = 'sent';
      delete email.lastError;
    } catch (error) {
      email.status = 'failed';
      email.lastError = error instanceof Error ? error.message : String(error);
    }
    return { ...email };
  }

  async retryPendingEmails(
    transport: EmailTransport,
    filter?: { tenantId?: string; threadId?: string },
  ): Promise<{ attempted: number; sent: number; failed: number; emails: EmailRecord[] }> {
    const pending = Array.from(this.emails.values()).filter((email) => {
      if (email.status === 'sent') return false;
      if (filter?.tenantId && email.tenantId !== filter.tenantId) return false;
      if (filter?.threadId && email.threadId !== filter.threadId) return false;
      return true;
    });
    const results: EmailRecord[] = [];
    for (const email of pending) {
      results.push(await this.attemptDelivery(email.id, transport));
    }
    return {
      attempted: pending.length,
      sent: results.filter((email) => email.status === 'sent').length,
      failed: results.filter((email) => email.status === 'failed').length,
      emails: results,
    };
  }

  snapshot(): ControlPlaneSnapshot {
    return {
      tickets: this.getTickets(),
      emails: this.getEmails(),
      receipts: this.getReceipts(),
      cases: Array.from(this.cases.values()).map((current) => ({
        ...current,
        selection: current.selection ? { ...current.selection } : undefined,
      })),
      counters: { ...this.counters },
    };
  }

  private loadSnapshot(snapshot: ControlPlaneSnapshot): void {
    for (const ticket of snapshot.tickets) {
      this.tickets.set(ticket.id, { ...ticket, emailIds: [...ticket.emailIds] });
    }
    for (const email of snapshot.emails) {
      this.emails.set(email.id, { ...email });
    }
    for (const receipt of snapshot.receipts) {
      this.receipts.set(receipt.id, { ...receipt });
    }
    for (const current of snapshot.cases) {
      const copy: CommercialCase = {
        ...current,
        selection: current.selection ? { ...current.selection } : undefined,
      };
      this.cases.set(this.caseKey(copy.tenantId, copy.threadId), copy);
    }
    this.counters = { ...snapshot.counters };
  }
}
