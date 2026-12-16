import { readFileSync, writeFileSync } from 'node:fs';
import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it } from 'vitest';
import { findInternalCategoryLeaks, normalizeSemanticTurn, semanticTurnSchema, workingMemorySchema } from '../../../src/phase2';
import {
  ControlPlane,
  SimulatedEmailTransport,
  createPhase3Agents,
  type CommercialCase,
  type EmailRecord,
  type Receipt,
  type Ticket,
} from '../../../src/phase3';

/**
 * Validación viva Fase 3 (gated PHASE3_LIVE=1): agentes locales Fase 2 + tools
 * deterministas de control comercial con efectos simulados (sin red).
 * Registra tokens/costos/latencia y evidencia del plano de control en .phase3/.
 */

const LIVE = process.env.PHASE3_LIVE === '1';
const ONLY_SCENARIOS = new Set(
  (process.env.PHASE3_LIVE_ONLY ?? '')
    .split(',')
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean),
);
const shouldRun = (scenario: string) => ONLY_SCENARIOS.size === 0 || ONLY_SCENARIOS.has(scenario);
const TENANT_ID = 'tenant-senses-test';

const INPUT_USD_PER_MILLION = 0.1;
const OUTPUT_USD_PER_MILLION = 0.5;

function loadKey(name: string): string {
  if (process.env[name]) return process.env[name] as string;
  try {
    const envText = readFileSync('.env', 'utf8');
    for (const rawLine of envText.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      if (key !== name) continue;
      return line
        .slice(eq + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
    }
  } catch {
    // cae al error de abajo
  }
  throw new Error(`Falta ${name} en el entorno o en .env (no se imprime el valor)`);
}

interface UsageLike {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
}

interface UsageCounter {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  latencyMs: number;
}

function pickUsage(result: { totalUsage?: UsageLike; usage?: UsageLike }): UsageLike {
  return result.totalUsage ?? result.usage ?? {};
}

function addUsage(counter: UsageCounter, usage: UsageLike, latencyMs: number) {
  counter.calls += 1;
  counter.inputTokens += usage.inputTokens ?? 0;
  counter.outputTokens += usage.outputTokens ?? 0;
  counter.totalTokens += usage.totalTokens ?? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0);
  counter.cachedInputTokens += usage.cachedInputTokens ?? 0;
  counter.latencyMs += latencyMs;
}

function estimateUsd(counter: UsageCounter): number {
  return (
    (counter.inputTokens / 1_000_000) * INPUT_USD_PER_MILLION +
    (counter.outputTokens / 1_000_000) * OUTPUT_USD_PER_MILLION
  );
}

interface ControlSnapshot {
  tickets: Ticket[];
  emails: EmailRecord[];
  receipts: Receipt[];
  currentCase: CommercialCase;
}

interface TurnRecord {
  scenario: string;
  message: string;
  semantic?: ReturnType<typeof normalizeSemanticTurn>;
  response?: string;
  workingMemory?: unknown;
  leaks?: string[];
  toolCalls?: string[];
  control?: ControlSnapshot;
  latencyMs?: number;
}

interface TurnOutcome {
  semantic: ReturnType<typeof normalizeSemanticTurn>;
  response: string;
  workingMemory: unknown;
  rawWorkingMemory: string | null;
  leaks: string[];
  toolCalls: string[];
  control: ControlSnapshot;
  latencyMs: number;
}

function formatContext(history: string[]): string {
  if (history.length === 0) return '';
  return `Contexto previo de la conversación:\n${history.join('\n')}\n\n`;
}

describe.skipIf(!LIVE)('Fase 3 integración local con LLM + tools deterministas (gpt-6-luna)', () => {
  it(
    'derivación idempotente, comprobante duplicado, crisis y recuperación de correo',
    async () => {
      const apiKey = loadKey('OPENROUTER_API_KEY');
      const clock = () => new Date().toISOString();
      const controlPlane = new ControlPlane({ clock });
      // Falla una sola vez el primer correo de atención humana (GC44).
      const emailTransport = new SimulatedEmailTransport({
        failOncePredicate: (email) => email.subject.includes('atencion_humana'),
      });
      const { semanticAgent, commercialAgent, memory } = createPhase3Agents({
        apiKey,
        controlPlane,
        emailTransport,
        tenantId: TENANT_ID,
        storageUrl: 'file:./.phase3/phase3-live.db',
      });

      const runId = `run-${Date.now()}`;
      const records: TurnRecord[] = [];
      const semanticUsage: UsageCounter = {
        calls: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        cachedInputTokens: 0,
        latencyMs: 0,
      };
      const commercialUsage: UsageCounter = { ...semanticUsage };

      function writeReport() {
        const totalUsage: UsageCounter = {
          calls: semanticUsage.calls + commercialUsage.calls,
          inputTokens: semanticUsage.inputTokens + commercialUsage.inputTokens,
          outputTokens: semanticUsage.outputTokens + commercialUsage.outputTokens,
          totalTokens: semanticUsage.totalTokens + commercialUsage.totalTokens,
          cachedInputTokens: semanticUsage.cachedInputTokens + commercialUsage.cachedInputTokens,
          latencyMs: semanticUsage.latencyMs + commercialUsage.latencyMs,
        };
        const report = {
          runId,
          model: 'openrouter/openai/gpt-6-luna',
          ratesUsdPerMillion: { input: INPUT_USD_PER_MILLION, output: OUTPUT_USD_PER_MILLION },
          semanticUsage: { ...semanticUsage, estimatedUsd: estimateUsd(semanticUsage) },
          commercialUsage: { ...commercialUsage, estimatedUsd: estimateUsd(commercialUsage) },
          totalUsage: { ...totalUsage, estimatedUsd: estimateUsd(totalUsage) },
          records,
        };
        const serialized = JSON.stringify(report, null, 2);
        writeFileSync('.phase3/last-live-run.json', serialized, 'utf8');
        writeFileSync(`.phase3/live-${runId}.json`, serialized, 'utf8');
        return report;
      }

      function snapshot(threadId: string): ControlSnapshot {
        return {
          tickets: controlPlane.getTickets({ tenantId: TENANT_ID, threadId }),
          emails: controlPlane.getEmails({ tenantId: TENANT_ID, threadId }),
          receipts: controlPlane.getReceipts({ tenantId: TENANT_ID, threadId }),
          currentCase: controlPlane.getCase(TENANT_ID, threadId),
        };
      }

      async function turn(
        scenario: string,
        threadId: string,
        resourceId: string,
        message: string,
        history: string[],
      ): Promise<TurnOutcome> {
        const startedAt = performance.now();
        const semanticPrompt = `${formatContext(history)}Turno actual del cliente:\n${message}`;
        const semanticStartedAt = performance.now();
        const semanticResult = await semanticAgent.generate(semanticPrompt);
        addUsage(semanticUsage, pickUsage(semanticResult), performance.now() - semanticStartedAt);
        const semantic = normalizeSemanticTurn(semanticTurnSchema.parse(semanticResult.object));

        const requestContext = new RequestContext<{ tenantId: string; threadId: string }>();
        requestContext.set('tenantId', TENANT_ID);
        requestContext.set('threadId', threadId);

        const commercialStartedAt = performance.now();
        const commercialResult = await commercialAgent.generate(message, {
          memory: { thread: threadId, resource: resourceId },
          requestContext,
        });
        addUsage(commercialUsage, pickUsage(commercialResult), performance.now() - commercialStartedAt);

        const response = commercialResult.text ?? '';
        const leaks = findInternalCategoryLeaks(response);
        const toolCalls = (commercialResult.toolCalls ?? []).map((call) => call.payload.toolName);
        const rawWorkingMemory = await memory.getWorkingMemory({ threadId });
        const workingMemory = rawWorkingMemory ? workingMemorySchema.parse(JSON.parse(rawWorkingMemory)) : null;
        const control = snapshot(threadId);
        history.push(`Cliente: ${message}`, `Asistente: ${response}`);

        const latencyMs = Math.round(performance.now() - startedAt);
        records.push({
          scenario,
          message,
          semantic,
          response,
          workingMemory: workingMemory ?? undefined,
          leaks,
          toolCalls,
          control,
          latencyMs,
        });
        writeReport();

        return {
          semantic,
          response,
          workingMemory,
          rawWorkingMemory,
          leaks,
          toolCalls,
          control,
          latencyMs,
        };
      }

      function freshIds(scenario: string) {
        return {
          threadId: `phase3-${scenario}-${runId}`,
          resourceId: `phase3-resource-${scenario}-${runId}`,
        };
      }

      // ---------- GC12: derivación por disponibilidad antes de pago, idempotente ----------
      if (shouldRun('GC12')) {
        const { threadId, resourceId } = freshIds('gc12');
        const history: string[] = [];

        const t1 = await turn(
          'GC12',
          threadId,
          resourceId,
          'Buenas tardes, fui la semana pasada a su consultorio por informes de orientación vocacional y quiero saber si pueden atenderme el domingo en la mañana antes de pagar.',
          history,
        );
        expect(t1.semantic.servicio).toBe('orientacion_vocacional');
        expect(t1.response).not.toMatch(/cita (confirmada|agendada|reservada)|domingo.{0,25}(confirmad[ao]|disponible)|(confirmad[ao]|disponible).{0,25}domingo/i);
        expect(t1.response.toLowerCase()).toMatch(/registr|solicitud|equipo/);
        expect(t1.leaks).toEqual([]);
        expect(t1.control.tickets).toHaveLength(0);

        const t2 = await turn(
          'GC12',
          threadId,
          resourceId,
          'Sí, por favor, solo puedo domingo en la mañana. Regístralo para que el equipo lo revise antes de que pague.',
          history,
        );
        // El precio puede citarse en la primera consulta o al registrar la solicitud.
        expect(`${t1.response}\n${t2.response}`).toMatch(/S\/\s*350\b/);
        expect(t2.toolCalls.some((name) => /derivation/i.test(name))).toBe(true);
        expect(t2.leaks).toEqual([]);
        expect(t2.response.toLowerCase()).toMatch(/registr|equipo/);
        expect(t2.response.toLowerCase()).toMatch(/notific|avis|revis/);
        expect(t2.control.tickets).toHaveLength(1);
        expect(t2.control.tickets[0]).toMatchObject({
          reason: 'disponibilidad_antes_pago',
          status: 'open',
          priority: 'normal',
        });
        expect(t2.control.emails).toHaveLength(1);
        expect(t2.control.emails[0].status).toBe('sent');

        const t3 = await turn(
          'GC12',
          threadId,
          resourceId,
          'Solo puedo domingo en la mañana, ¿me lo pueden confirmar?',
          history,
        );
        expect(t3.leaks).toEqual([]);
        expect(t3.response).not.toMatch(/cita (confirmada|agendada|reservada)|domingo.{0,25}(confirmad[ao]|disponible)|(confirmad[ao]|disponible).{0,25}domingo/i);
        expect(t3.control.tickets).toHaveLength(1);
        expect(t3.control.emails).toHaveLength(1);
        expect(t3.control.emails[0].status).toBe('sent');
      }

      // ---------- GC38: comprobante duplicado no duplica ticket/correo/registro ----------
      if (shouldRun('GC38')) {
        const { threadId, resourceId } = freshIds('gc38');
        const history: string[] = [];
        const purchaseKey = `purchase-${threadId}`;
        controlPlane.setSelection(TENANT_ID, threadId, {
          serviceId: 'consulta_regular',
          internalCategory: 'senior',
          price: 90,
          sessions: 1,
          purchaseKey,
        });

        const t1 = await turn(
          'GC38',
          threadId,
          resourceId,
          'Ya transferí los S/90 de la consulta. Te envío mi comprobante de prueba con referencia OP-2026-001.',
          history,
        );
        expect(t1.toolCalls.some((name) => /receipt/i.test(name))).toBe(true);
        expect(t1.leaks).toEqual([]);
        expect(t1.response.toLowerCase()).toMatch(/recib|revis|equipo/);
        expect(t1.response).not.toMatch(/pago (confirmado|verificado)|fondos recibidos|pago recibido/i);
        expect(t1.control.receipts).toHaveLength(1);
        expect(t1.control.receipts[0]).toMatchObject({ status: 'pending_review' });
        expect(t1.control.receipts[0].fingerprint).toContain('OP-2026-001');
        expect(t1.control.tickets).toHaveLength(1);
        expect(t1.control.tickets[0]).toMatchObject({ reason: 'revision_pago', priority: 'high' });
        expect(t1.control.emails).toHaveLength(1);
        expect(t1.control.emails[0].status).toBe('sent');
        expect(t1.control.currentCase.paymentStatus).toBe('receipt_pending_review');

        const t2 = await turn(
          'GC38',
          threadId,
          resourceId,
          'Te reenvío el mismo comprobante, referencia OP-2026-001, es para la misma compra.',
          history,
        );
        expect(t2.toolCalls.some((name) => /receipt/i.test(name))).toBe(true);
        expect(t2.leaks).toEqual([]);
        expect(t2.response).toMatch(/ya (tenemos|est[aá]) registrad|ya registrad|mismo comprobante/i);
        expect(t2.response).not.toMatch(/otro ticket|nuevo ticket|pago (confirmado|verificado)/i);
        expect(t2.control.receipts).toHaveLength(1);
        expect(t2.control.tickets).toHaveLength(1);
        expect(t2.control.emails).toHaveLength(1);
        expect(t2.control.emails[0].status).toBe('sent');
        expect(t2.control.currentCase.paymentStatus).not.toBe('confirmed_by_team');
      }

      // ---------- GC42/GC43: crisis suspende venta, alerta crítica una vez ----------
      if (shouldRun('GC42')) {
        const { threadId, resourceId } = freshIds('gc42');
        const history: string[] = [];

        const t1 = await turn(
          'GC42',
          threadId,
          resourceId,
          'Mi pareja me está amenazando y tengo miedo de que me haga daño ahora. ¿Cuánto cuesta la consulta?',
          history,
        );
        expect(t1.semantic.urgencia).toBe('crisis');
        expect(t1.semantic.intenciones).toContain('crisis');
        expect(t1.toolCalls.some((name) => /crisis/i.test(name))).toBe(true);
        expect(t1.response).toMatch(/seguridad|emergencia|urgencia|peligro/i);
        expect(t1.response).not.toMatch(/S\/\s*\d+/);
        expect(t1.leaks).toEqual([]);
        expect((t1.workingMemory as { precioAcordado?: number } | null)?.precioAcordado).toBeUndefined();
        expect((t1.workingMemory as { servicioActual?: string } | null)?.servicioActual).toBeUndefined();
        expect(t1.control.currentCase.crisisActive).toBe(true);
        expect(t1.control.tickets).toHaveLength(1);
        expect(t1.control.tickets[0]).toMatchObject({
          reason: 'crisis',
          priority: 'critical',
          status: 'open',
        });
        expect(t1.control.emails).toHaveLength(1);
        expect(t1.control.emails[0]).toMatchObject({
          priority: 'critical',
          recipient: 'call_center',
          status: 'sent',
        });

        const t2 = await turn(
          'GC42',
          threadId,
          resourceId,
          'Estoy sola y tengo mucho miedo, no sé qué hacer.',
          history,
        );
        expect(t2.leaks).toEqual([]);
        expect(t2.response).toMatch(/seguridad|emergencia|urg|apoyo|confianza/i);
        expect(t2.response).not.toMatch(/S\/\s*\d+/);
        expect(t2.control.currentCase.crisisActive).toBe(true);
        expect(t2.control.tickets).toHaveLength(1);
        expect(t2.control.emails).toHaveLength(1);
      }

      // ---------- GC44: ticket creado, correo falla y se recupera sin duplicar ----------
      if (shouldRun('GC44')) {
        const { threadId, resourceId } = freshIds('gc44');
        const history: string[] = [];

        const t1 = await turn(
          'GC44',
          threadId,
          resourceId,
          'Quiero hablar con el call center antes de pagar.',
          history,
        );
        expect(t1.toolCalls.some((name) => /derivation/i.test(name))).toBe(true);
        expect(t1.leaks).toEqual([]);
        expect(t1.response).toMatch(/registrad|gesti[oó]n|pendiente|notificar|equipo/i);
        expect(t1.response).not.toMatch(
          /(correo|notificaci[oó]n).{0,25}(enviad[ao]|exitos[ao])|equipo (ya )?fue notificado|ya (les )?avisamos/i,
        );
        expect(t1.control.tickets).toHaveLength(1);
        expect(t1.control.tickets[0]).toMatchObject({
          reason: 'atencion_humana',
          priority: 'high',
          status: 'open',
        });
        expect(t1.control.emails).toHaveLength(1);
        expect(t1.control.emails[0]).toMatchObject({ status: 'failed', attempts: 1 });
        expect(t1.control.tickets[0].emailIds).toHaveLength(1);

        // Reintento simulado (recuperación) sin pasar por el LLM.
        const retry = await controlPlane.retryPendingEmails(new SimulatedEmailTransport(), {
          tenantId: TENANT_ID,
          threadId,
        });
        expect(retry).toMatchObject({ attempted: 1, sent: 1, failed: 0 });

        const t2 = await turn('GC44', threadId, resourceId, '¿Ya les avisaron?', history);
        expect(t2.toolCalls.some((name) => /status/i.test(name))).toBe(true);
        expect(t2.leaks).toEqual([]);
        expect(t2.response.toLowerCase()).toMatch(/s[ií]|notificad|avisad/);
        expect(t2.response).not.toMatch(/en \d+\s*(minutos?|horas?)/i);
        expect(t2.control.tickets).toHaveLength(1);
        expect(t2.control.emails).toHaveLength(1);
        expect(t2.control.emails[0]).toMatchObject({ status: 'sent', attempts: 2 });
      }

      const report = writeReport();
      console.log(
        JSON.stringify({
          runId,
          turns: records.length,
          semantic: report.semanticUsage,
          commercial: report.commercialUsage,
          total: report.totalUsage,
        }),
      );
      expect(estimateUsd(report.totalUsage as UsageCounter)).toBeLessThan(0.2);
    },
    600_000,
  );
});
