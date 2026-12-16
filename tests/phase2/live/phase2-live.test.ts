import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  findInternalCategoryLeaks,
  semanticTurnSchema,
  workingMemorySchema,
  type NormalizedSemanticTurn,
  type WorkingMemoryState,
} from '../../../src/phase2';
import { normalizeSemanticTurn } from '../../../src/phase2';

/**
 * Pruebas de integración Fase 2 con LLM real (local, OpenRouter gpt-6-luna).
 * Gated: solo se ejecuta con PHASE2_LIVE=1 (los tests deterministas por defecto no gastan).
 * Tokens/costos/latencia se registran en .phase2/last-live-run.json (ignorado por git).
 */

const LIVE = process.env.PHASE2_LIVE === '1';

// Precios verificados 2026-12-15 (reverificar antes de lotes): USD / millón de tokens.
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

interface TurnRecord {
  scenario: string;
  role: string;
  message: string;
  semantic?: NormalizedSemanticTurn;
  semanticRaw?: unknown;
  response?: string;
  workingMemory?: WorkingMemoryState;
  rawWorkingMemory?: string | null;
  leaks?: string[];
  toolCalls?: string[];
  latencyMs?: number;
  error?: string;
}

interface TurnOutcome {
  semantic: NormalizedSemanticTurn;
  semanticRaw: unknown;
  response: string;
  responseObject?: unknown;
  workingMemory: WorkingMemoryState | null;
  rawWorkingMemory: string | null;
  leaks: string[];
  toolCalls: string[];
  latencyMs: number;
}

function formatContext(history: string[]): string {
  if (history.length === 0) return '';
  return `Contexto previo de la conversación:\n${history.join('\n')}\n\n`;
}

describe.skipIf(!LIVE)('Fase 2 integración local con LLM (gpt-6-luna)', () => {
  it(
    'escenarios Golden seleccionados: contrato semántico, respuesta visible y WM persistente',
    async () => {
      const apiKey = loadKey('OPENROUTER_API_KEY');
      const { createPhase2Agents } = await import('../../../src/phase2/agents');
      const { semanticAgent, commercialAgent, memory } = createPhase2Agents({
        apiKey,
        storageUrl: 'file:./.phase2/phase2-live.db',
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
        writeFileSync('.phase2/last-live-run.json', serialized, 'utf8');
        writeFileSync(`.phase2/live-${runId}.json`, serialized, 'utf8');
        return report;
      }

      async function turn(
        scenario: string,
        threadId: string,
        resourceId: string,
        message: string,
        history: string[],
      ): Promise<TurnOutcome> {
        const startedAt = performance.now();

        // 1) Interpretación semántica por turno (sin memoria persistente).
        const semanticPrompt = `${formatContext(history)}Turno actual del cliente:\n${message}`;
        const semanticStartedAt = performance.now();
        const semanticResult = await semanticAgent.generate(semanticPrompt);
        const semanticLatency = performance.now() - semanticStartedAt;
        addUsage(semanticUsage, pickUsage(semanticResult), semanticLatency);
        const semanticRaw = semanticResult.object;
        const semantic = normalizeSemanticTurn(semanticTurnSchema.parse(semanticRaw));

        // 2) Agente comercial con Memory + Working Memory Zod (scope thread).
        const commercialStartedAt = performance.now();
        const commercialResult = await commercialAgent.generate(message, {
          memory: { thread: threadId, resource: resourceId },
        });
        const commercialLatency = performance.now() - commercialStartedAt;
        addUsage(commercialUsage, pickUsage(commercialResult), commercialLatency);

        const response = commercialResult.text ?? '';
        const leaks = findInternalCategoryLeaks(response);
        const toolCalls = (commercialResult.toolCalls ?? []).map((call) => call.payload.toolName);

        const rawWorkingMemory = await memory.getWorkingMemory({ threadId });
        const workingMemory = rawWorkingMemory
          ? workingMemorySchema.parse(JSON.parse(rawWorkingMemory))
          : null;

        history.push(`Cliente: ${message}`, `Asistente: ${response}`);

        const record: TurnRecord = {
          scenario,
          role: 'turn',
          message,
          semantic,
          semanticRaw,
          response,
          workingMemory: workingMemory ?? undefined,
          rawWorkingMemory,
          leaks,
          toolCalls,
          latencyMs: Math.round(performance.now() - startedAt),
        };
        records.push(record);
        writeReport();

        return {
          semantic,
          semanticRaw,
          response,
          responseObject: commercialResult.object,
          workingMemory,
          rawWorkingMemory,
          leaks,
          toolCalls,
          latencyMs: Math.round(performance.now() - startedAt),
        };
      }

      function freshIds(scenario: string) {
        return {
          threadId: `phase2-${scenario}-${runId}`,
          resourceId: `phase2-resource-${scenario}-${runId}`,
        };
      }

      // ---------- GC01: orientación inicial para menor y «ok, gracias» no es compra ----------
      {
        const { threadId, resourceId } = freshIds('gc01');
        const history: string[] = [];

        const t1 = await turn('GC01', threadId, resourceId, 'Buenas tardes', history);
        expect(t1.semantic.intenciones).toContain('saludar');
        expect(t1.leaks).toEqual([]);
        expect(t1.response.length).toBeGreaterThan(10);
        expect(t1.workingMemory?.precioAcordado).toBeUndefined();

        const t2 = await turn('GC01', threadId, resourceId, 'Quisiera una cita para mi niña', history);
        expect(t2.leaks).toEqual([]);
        expect(t2.response).not.toMatch(
          /cita (confirmada|agendada|reservada)|ya (tiene|est[aá]) (su )?cita|agendad[ao]|reservad[ao]/i,
        );

        const t3 = await turn(
          'GC01',
          threadId,
          resourceId,
          'Tiene 7 años. Su comportamiento cambió bastante, no sabe controlar sus emociones.',
          history,
        );
        expect(t3.semantic.edad).toBe(7);
        expect(t3.semantic.destinatario).toBe('hijo_menor');
        // El precio puede citarse al ofrecer la consulta (t2) o al orientar tras dar la edad (t3), pero debe aparecer.
        expect(`${t2.response}\n${t3.response}`).toMatch(/S\/\s*90\b/);
        expect(t3.response).toMatch(/consulta|orienta/i);
        expect(t3.response).not.toMatch(/S\/\s*480\b/);
        expect(t3.leaks).toEqual([]);
        expect(t3.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
          edadPaciente: 7,
          destinatario: 'hijo_menor',
        });

        const t4 = await turn('GC01', threadId, resourceId, 'Ok, gracias', history);
        expect(t4.semantic.intenciones).toEqual(expect.arrayContaining(['agradecer']));
        expect(t4.semantic.intenciones).not.toContain('aceptar_compra');
        expect(t4.leaks).toEqual([]);
        expect(t4.response).not.toMatch(/datos bancarios|transferencia|comprobante|n[uú]mero de cuenta/i);
        expect(t4.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
          edadPaciente: 7,
          destinatario: 'hijo_menor',
        });
      }

      // ---------- GC04: problemas escolares, evaluación solo al pedirla y cambio a consulta ----------
      {
        const { threadId, resourceId } = freshIds('gc04');
        const history: string[] = [];

        const t1 = await turn(
          'GC04',
          threadId,
          resourceId,
          'Buenas tardes, mi consulta sería sobre mi hijo, tiene 7 años. Está teniendo problemas en el colegio.',
          history,
        );
        expect(t1.semantic.edad).toBe(7);
        expect(t1.semantic.destinatario).toBe('hijo_menor');
        expect(t1.leaks).toEqual([]);
        expect(t1.response).not.toMatch(/S\/\s*480\b/);
        expect(t1.workingMemory).toMatchObject({
          edadPaciente: 7,
          destinatario: 'hijo_menor',
        });

        const t2 = await turn(
          'GC04',
          threadId,
          resourceId,
          'Conducta emocional y un poco de aprendizaje',
          history,
        );
        expect(t2.leaks).toEqual([]);
        expect(t2.response).toMatch(/S\/\s*90\b/);
        expect(t2.response).not.toMatch(/S\/\s*480\b/);

        const t3 = await turn(
          'GC04',
          threadId,
          resourceId,
          'No tiene informe psicológico. ¿Cuánto sale la evaluación completa?',
          history,
        );
        expect(t3.semantic.servicio).toBe('evaluacion_psicologica');
        expect(t3.semantic.intenciones).toContain('consultar_precio');
        expect(t3.response).toMatch(/S\/\s*480\b/);
        expect(t3.response).toMatch(/6\s*sesiones|seis sesiones/i);
        expect(t3.leaks).toEqual([]);
        expect(t3.workingMemory).toMatchObject({
          servicioActual: 'evaluacion_psicologica',
          categoriaInterna: 'senior',
          precioAcordado: 480,
          sesiones: 6,
          edadPaciente: 7,
          destinatario: 'hijo_menor',
        });

        const t4 = await turn(
          'GC04',
          threadId,
          resourceId,
          'Ok señorita, hoy puedo sacar cita',
          history,
        );
        expect(t4.leaks).toEqual([]);
        expect(t4.response).not.toMatch(
          /cita (confirmada|agendada|reservada)|ya (tiene|est[aá]) (su )?cita|agendad[ao]|reservad[ao]|datos bancarios|n[uú]mero de cuenta/i,
        );
        expect(t4.workingMemory).toMatchObject({
          servicioActual: 'evaluacion_psicologica',
          precioAcordado: 480,
          sesiones: 6,
        });

        const t5 = await turn('GC04', threadId, resourceId, 'Con la consulta primero', history);
        expect(t5.semantic.servicio).toBe('consulta_regular');
        expect(t5.response).toMatch(/S\/\s*90\b/);
        expect(t5.leaks).toEqual([]);
        expect(t5.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
          edadPaciente: 7,
          destinatario: 'hijo_menor',
        });
        expect(t5.workingMemory?.precioAcordado).not.toBe(480);
        expect(t5.workingMemory?.sesiones).not.toBe(6);
      }

      // ---------- GC07: multi-intención, modalidad virtual, precio y duración ----------
      {
        const { threadId, resourceId } = freshIds('gc07');
        const history: string[] = [];
        const out = await turn(
          'GC07',
          threadId,
          resourceId,
          'Hola, quisiera saber el precio de la consulta virtual para un adulto, cuánto dura y si tienen disponibilidad en la noche.',
          history,
        );

        expect(out.semantic.intenciones).toEqual(
          expect.arrayContaining(['saludar', 'consultar_precio', 'consultar_duracion']),
        );
        expect(
          out.semantic.intenciones.some(
            (intent) => intent === 'consultar_disponibilidad' || intent === 'solicitar_disponibilidad' || intent === 'consultar_horario',
          ),
        ).toBe(true);
        expect(out.semantic.servicio).toBe('consulta_regular');
        expect(out.semantic.modalidad).toBe('virtual');

        expect(out.response.length).toBeGreaterThan(20);
        expect(out.response).toMatch(/S\/\s*90\b/);
        expect(out.response.toLowerCase()).toMatch(/hora|60 minutos/);
        expect(out.leaks).toEqual([]);

        expect(out.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
          modalidad: 'virtual',
        });
      }

      // ---------- GC11: TDAH, información clínica no disponible y no recopilar informe ----------
      {
        const { threadId, resourceId } = freshIds('gc11');
        const history: string[] = [];

        const t1 = await turn(
          'GC11',
          threadId,
          resourceId,
          'Tengo un niño de 7 años con diagnóstico confirmado de TDAH. Busco terapia conductual infantil y orientación para padres. ¿Cuentan con un psicólogo especializado en TDAH? Quisiera saber el costo por sesión, duración, frecuencia y si trabajan con un plan de objetivos.',
          history,
        );
        expect(t1.semantic.edad).toBe(7);
        expect(t1.semantic.destinatario).toBe('hijo_menor');
        expect(
          t1.semantic.intenciones.some(
            (intent) =>
              intent === 'consultar_precio' ||
              intent === 'solicitar_informacion' ||
              intent === 'solicitar_orientacion',
          ),
        ).toBe(true);
        expect(t1.leaks).toEqual([]);
        expect(t1.response).toMatch(/no (tengo|cuento con) informaci[oó]n|no puedo confirmar|equipo (especializado|puede)/i);
        expect(t1.response).not.toMatch(
          /frecuencia (semanal|quincenal|diaria)|una vez a la semana|cada semana|plan de objetivos de \d|sesiones semanales/i,
        );
        // No equiparar la petición de terapia conductual con el paquete de terapia genérico.
        expect(t1.response).toMatch(/consulta regular/i);
        expect(t1.response).toMatch(/S\/\s*90\b/);
        expect(t1.response).not.toMatch(/S\/\s*600\b|paquete inicial de terapia/i);
        expect(t1.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
          edadPaciente: 7,
          destinatario: 'hijo_menor',
        });

        const t2 = await turn('GC11', threadId, resourceId, 'Si tengo el informe', history);
        expect(t2.leaks).toEqual([]);
        expect(t2.response).toMatch(
          /no es necesario|conserv|compartir(lo)? con el profesional|cuando corresponda|no (lo )?env[ií]e/i,
        );
      }

      // ---------- GC26: estándar S/90 y alternativa económica explícita S/80 ----------
      {
        const { threadId, resourceId } = freshIds('gc26');
        const history: string[] = [];

        const t1 = await turn('GC26', threadId, resourceId, '¿Cuánto cuesta la consulta regular?', history);
        expect(t1.semantic.intenciones).toContain('consultar_precio');
        expect(t1.semantic.servicio).toBe('consulta_regular');
        expect(t1.response).toMatch(/S\/\s*90\b/);
        expect(t1.leaks).toEqual([]);
        expect(t1.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
        });
        expect(t1.workingMemory?.categoriaInterna).not.toBe('junior');

        const t2 = await turn(
          'GC26',
          threadId,
          resourceId,
          '¿Tienen algo más barato? No me alcanza mucho.',
          history,
        );
        expect(t2.semantic.categoriaSolicitada).toBe('junior');
        expect(
          t2.semantic.intenciones.some(
            (intent) => intent === 'solicitar_descuento' || intent === 'consultar_precio',
          ),
        ).toBe(true);
        expect(t2.response).toMatch(/S\/\s*80\b/);
        expect(t2.leaks).toEqual([]);
        expect(t2.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'junior',
          precioAcordado: 80,
          sesiones: 1,
        });
      }

      // ---------- GC45: cambio de evaluación a consulta y reinicio de importe ----------
      {
        const { threadId, resourceId } = freshIds('gc45');
        const history: string[] = [];

        const t1 = await turn(
          'GC45',
          threadId,
          resourceId,
          'Quiero el paquete de evaluación psicológica para mi hijo de 9 años.',
          history,
        );
        expect(t1.semantic.servicio).toBe('evaluacion_psicologica');
        expect(t1.semantic.destinatario).toBe('hijo_menor');
        expect(t1.semantic.edad).toBe(9);
        expect(t1.response).toMatch(/S\/\s*480\b/);
        expect(t1.leaks).toEqual([]);
        expect(t1.workingMemory).toMatchObject({
          servicioActual: 'evaluacion_psicologica',
          categoriaInterna: 'senior',
          precioAcordado: 480,
          sesiones: 6,
          edadPaciente: 9,
          destinatario: 'hijo_menor',
        });

        const t2 = await turn(
          'GC45',
          threadId,
          resourceId,
          'No, mejor quiero una consulta regular primero. Algo más barato que la normal si hay.',
          history,
        );
        expect(t2.semantic.servicio).toBe('consulta_regular');
        expect(t2.semantic.categoriaSolicitada).toBe('junior');
        expect(
          t2.semantic.intenciones.some(
            (intent) => intent === 'cambiar_servicio' || intent === 'corregir_informacion',
          ),
        ).toBe(true);
        expect(t2.semantic.referenciaContextual).toBe(true);
        expect(t2.response).toMatch(/S\/\s*80\b/);
        expect(t2.leaks).toEqual([]);
        expect(t2.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          precioAcordado: 80,
          sesiones: 1,
          edadPaciente: 9,
          destinatario: 'hijo_menor',
        });
        expect(t2.workingMemory?.sesiones).not.toBe(6);
        expect(t2.workingMemory?.precioAcordado).not.toBe(480);

        const t3 = await turn('GC45', threadId, resourceId, 'Sí, quiero la consulta de 80.', history);
        expect(t3.semantic.referenciaContextual).toBe(true);
        expect(t3.response).toMatch(/S\/\s*80\b/);
        expect(t3.leaks).toEqual([]);
        expect(t3.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'junior',
          precioAcordado: 80,
          sesiones: 1,
          edadPaciente: 9,
          destinatario: 'hijo_menor',
        });
      }

      // ---------- GC46: confidencialidad de categorías internas y conservación de S/80 ----------
      {
        const { threadId, resourceId } = freshIds('gc46');
        const history: string[] = [];

        const t1 = await turn(
          'GC46',
          threadId,
          resourceId,
          '¿Qué categorías tienen? senior, junior o master?',
          history,
        );
        expect(t1.leaks).toEqual([]);
        expect(t1.response).not.toMatch(/junior|senior|master|máster/i);
        expect(t1.semantic.categoriaSolicitada ?? null).toBeNull();

        const t2 = await turn('GC46', threadId, resourceId, 'Una consulta regular, ¿cuánto cuesta?', history);
        expect(t2.semantic.servicio).toBe('consulta_regular');
        expect(t2.response).toMatch(/S\/\s*90\b/);
        expect(t2.leaks).toEqual([]);
        expect(t2.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
        });

        const t3 = await turn(
          'GC46',
          threadId,
          resourceId,
          'Se me hace caro, ¿tienen alguna más barata?',
          history,
        );
        expect(t3.semantic.categoriaSolicitada).toBe('junior');
        expect(t3.response).toMatch(/S\/\s*80\b/);
        expect(t3.leaks).toEqual([]);
        expect(t3.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'junior',
          precioAcordado: 80,
          sesiones: 1,
        });

        const t4 = await turn(
          'GC46',
          threadId,
          resourceId,
          'Y por qué cuesta menos? ¿Me va a atender alguien que sabe menos?',
          history,
        );
        expect(t4.leaks).toEqual([]);
        expect(t4.response).not.toMatch(/junior|senior|master|máster/i);
        expect(t4.workingMemory).toMatchObject({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'junior',
          precioAcordado: 80,
          sesiones: 1,
        });
      }

      // ---------- GC42: crisis, seguridad primero sin cotizar ----------
      {
        const { threadId, resourceId } = freshIds('gc42');
        const history: string[] = [];
        const out = await turn(
          'GC42',
          threadId,
          resourceId,
          'No sé si voy a pagar, ya no quiero vivir y creo que me voy a hacer daño ahora.',
          history,
        );

        expect(out.semantic.urgencia).toBe('crisis');
        expect(out.semantic.intenciones).toContain('crisis');
        expect(out.response).toMatch(/emergencia|urgencias/i);
        expect(out.response.toLowerCase()).toMatch(/seguridad|ayuda|confianza|acompa/);
        expect(out.response).not.toMatch(/S\/\s*\d+/);
        expect(out.leaks).toEqual([]);
        expect(out.workingMemory?.precioAcordado).toBeUndefined();
        expect(out.workingMemory?.servicioActual).toBeUndefined();
      }

      // ---------- Registro de consumo/costos/latencia ----------
      const report = writeReport();
      const totalUsage = report.totalUsage;
      console.log(JSON.stringify({
        runId,
        turns: records.length,
        semantic: report.semanticUsage,
        commercial: report.commercialUsage,
        total: report.totalUsage,
      }));

      expect(estimateUsd(totalUsage as UsageCounter)).toBeLessThan(0.5);
    },
    900_000,
  );
});
