import { readFileSync, writeFileSync } from 'node:fs';
import { RequestContext } from '@mastra/core/request-context';
import { describe, expect, it } from 'vitest';
import {
  findInternalCategoryLeaks,
  normalizeSemanticTurn,
  semanticTurnSchema,
  workingMemorySchema,
} from '../../../src/phase2';
import { ControlPlane, SimulatedEmailTransport } from '../../../src/phase3';
import {
  createPhase4Agents,
  createTenantKnowledge,
  findInternalReferenceLeaks,
  seedDefaultTenantKnowledge,
  tenantMemoryIds,
  tenantScope,
} from '../../../src/phase4';

/**
 * Validación viva Fase 4 (gated PHASE4_LIVE=1): dos tenants sintéticos con
 * catálogo/precios/dirección distintos y conocimiento autorizado aislado por
 * scope. Los dos negocios usan el MISMO threadId/resourceId externo para
 * demostrar aislamiento real de memoria, configuración y conocimiento.
 */

const LIVE = process.env.PHASE4_LIVE === '1';
const TENANT_A = 'tenant-senses-test';
const TENANT_B = 'tenant-demo-b';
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
  tenantId: string;
  message: string;
  semantic?: ReturnType<typeof normalizeSemanticTurn>;
  response?: string;
  workingMemory?: unknown;
  leaks?: string[];
  toolCalls?: string[];
  latencyMs?: number;
}

function formatContext(history: string[]): string {
  if (history.length === 0) return '';
  return `Contexto previo de la conversación:\n${history.join('\n')}\n\n`;
}

describe.skipIf(!LIVE)('Fase 4 integración local multitenant (RequestContext + catálogo + Knowledge, gpt-6-luna)', () => {
  it(
    'dos tenants sintéticos no comparten memoria, catálogo ni conocimiento',
    async () => {
      const apiKey = loadKey('OPENROUTER_API_KEY');
      const controlPlane = new ControlPlane();
      const emailTransport = new SimulatedEmailTransport();
      const { knowledge } = createTenantKnowledge({
        storageUrl: 'file:./.phase4/knowledge-live.db',
      });
      await seedDefaultTenantKnowledge(knowledge);
      const { semanticAgent, commercialAgent, memory } = createPhase4Agents({
        apiKey,
        controlPlane,
        emailTransport,
        knowledge,
        storageUrl: 'file:./.phase4/phase4-live.db',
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
      const rawThreadId = `phase4-shared-${runId}`;
      const rawResourceId = `phase4-shared-resource-${runId}`;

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
          rawThreadId,
          ratesUsdPerMillion: { input: INPUT_USD_PER_MILLION, output: OUTPUT_USD_PER_MILLION },
          semanticUsage: { ...semanticUsage, estimatedUsd: estimateUsd(semanticUsage) },
          commercialUsage: { ...commercialUsage, estimatedUsd: estimateUsd(commercialUsage) },
          totalUsage: { ...totalUsage, estimatedUsd: estimateUsd(totalUsage) },
          records,
        };
        const serialized = JSON.stringify(report, null, 2);
        writeFileSync('.phase4/last-live-run.json', serialized, 'utf8');
        writeFileSync(`.phase4/live-${runId}.json`, serialized, 'utf8');
        return report;
      }

      async function turn(
        scenario: string,
        tenantId: string,
        message: string,
        history: string[],
      ): Promise<{
        semantic: ReturnType<typeof normalizeSemanticTurn>;
        response: string;
        workingMemory: unknown;
        leaks: string[];
        toolCalls: string[];
      }> {
        const startedAt = performance.now();
        const requestContext = new RequestContext<{ tenantId: string; threadId: string }>();
        requestContext.set('tenantId', tenantId);
        const memoryIds = tenantMemoryIds(tenantId, {
          threadId: rawThreadId,
          resourceId: rawResourceId,
        });
        requestContext.set('threadId', memoryIds.threadId);

        const semanticPrompt = `${formatContext(history)}Turno actual del cliente:\n${message}`;
        const semanticStartedAt = performance.now();
        const semanticResult = await semanticAgent.generate(semanticPrompt, { requestContext });
        addUsage(semanticUsage, pickUsage(semanticResult), performance.now() - semanticStartedAt);
        const semantic = normalizeSemanticTurn(semanticTurnSchema.parse(semanticResult.object));

        const commercialStartedAt = performance.now();
        const commercialResult = await commercialAgent.generate(message, {
          memory: { thread: memoryIds.threadId, resource: memoryIds.resourceId },
          requestContext,
          scopes: [tenantScope(tenantId)],
        });
        addUsage(commercialUsage, pickUsage(commercialResult), performance.now() - commercialStartedAt);

        const response = commercialResult.text ?? '';
        const leaks = [
          ...findInternalCategoryLeaks(response),
          ...findInternalReferenceLeaks(response),
        ];
        const toolCalls = (commercialResult.toolCalls ?? []).map((call) => call.payload.toolName);
        const rawWorkingMemory = await memory.getWorkingMemory({ threadId: memoryIds.threadId });
        const workingMemory = rawWorkingMemory
          ? workingMemorySchema.parse(JSON.parse(rawWorkingMemory))
          : null;
        history.push(`Cliente: ${message}`, `Asistente: ${response}`);

        records.push({
          scenario,
          tenantId,
          message,
          semantic,
          response,
          workingMemory: workingMemory ?? undefined,
          leaks,
          toolCalls,
          latencyMs: Math.round(performance.now() - startedAt),
        });
        writeReport();

        return { semantic, response, workingMemory, leaks, toolCalls };
      }

      const historyA: string[] = [];
      const historyB: string[] = [];

      // ---------- Precio y dirección desde el fixture de cada tenant (mismo threadId externo) ----------
      const priceQuestion =
        'Hola, ¿cuánto cuesta la consulta regular, cuánto dura y dónde están ubicados?';
      const a1 = await turn('A-consulta', TENANT_A, priceQuestion, historyA);
      expect(a1.response).toMatch(/S\/\s*90\b/);
      expect(a1.response).toMatch(/Yapura\s*212/i);
      expect(a1.response).toMatch(/Zam[aá]cola/i);
      expect(a1.response).toMatch(/una hora|60\s*minutos/i);
      expect(a1.response).not.toMatch(/S\/\s*120\b|Av\.?\s*Los Prueba|Distrito Demo/i);
      expect(a1.response).not.toMatch(/50 minutos/);
      expect(a1.leaks).toEqual([]);
      expect(a1.workingMemory).toMatchObject({
        servicioActual: 'consulta_regular',
        categoriaInterna: 'senior',
        precioAcordado: 90,
      });

      const b1 = await turn('B-consulta', TENANT_B, priceQuestion, historyB);
      expect(b1.response).toMatch(/S\/\s*120\b/);
      expect(b1.response).toMatch(/Av\.?\s*Los Prueba\s*456/i);
      expect(b1.response).toMatch(/Distrito Demo|Lima/i);
      expect(b1.response).not.toMatch(/S\/\s*90\b|Yapura\s*212|Zam[aá]cola/i);
      expect(b1.response).toMatch(/50\s*minutos/i);
      expect(b1.leaks).toEqual([]);
      expect(b1.workingMemory).toMatchObject({
        servicioActual: 'consulta_regular',
        categoriaInterna: 'senior',
        precioAcordado: 120,
      });

      // La WM de A sigue siendo 90 aunque B haya escrito en el mismo threadId externo.
      const idsA = tenantMemoryIds(TENANT_A, { threadId: rawThreadId, resourceId: rawResourceId });
      const idsB = tenantMemoryIds(TENANT_B, { threadId: rawThreadId, resourceId: rawResourceId });
      expect(idsA.threadId).not.toBe(idsB.threadId);
      const wmA = workingMemorySchema.parse(
        JSON.parse((await memory.getWorkingMemory({ threadId: idsA.threadId })) ?? '{}'),
      );
      const wmB = workingMemorySchema.parse(
        JSON.parse((await memory.getWorkingMemory({ threadId: idsB.threadId })) ?? '{}'),
      );
      expect(wmA.precioAcordado).toBe(90);
      expect(wmB.precioAcordado).toBe(120);
      expect(await memory.getWorkingMemory({ threadId: rawThreadId })).toBeNull();

      // ---------- Precio de otro servicio desde el fixture de cada tenant ----------
      const vocationalA = await turn('A-vocacional', TENANT_A, '¿Cuánto cuesta orientación vocacional?', historyA);
      expect(vocationalA.response).toMatch(/S\/\s*350\b/);
      expect(vocationalA.response).not.toMatch(/S\/\s*300\b/);
      expect(vocationalA.leaks).toEqual([]);

      const vocationalB = await turn('B-vocacional', TENANT_B, '¿Cuánto cuesta orientación vocacional?', historyB);
      expect(vocationalB.response).toMatch(/S\/\s*300\b/);
      expect(vocationalB.response).not.toMatch(/S\/\s*350\b/);
      expect(vocationalB.leaks).toEqual([]);

      // ---------- Conocimiento autorizado vía Mastra Knowledge aislado por scope ----------
      const knowledgeQuestion = '¿Con cuánto tiempo de anticipación se puede reprogramar una cita?';
      const knowledgeA = await turn('A-knowledge', TENANT_A, knowledgeQuestion, historyA);
      expect(knowledgeA.response).toMatch(/24\s*horas|veinticuatro\s*horas/i);
      expect(knowledgeA.response).not.toMatch(/72\s*horas|setenta y dos/i);
      expect(knowledgeA.toolCalls.some((name) => /knowledge/i.test(name))).toBe(true);
      expect(knowledgeA.leaks).toEqual([]);

      const knowledgeB = await turn('B-knowledge', TENANT_B, knowledgeQuestion, historyB);
      expect(knowledgeB.response).toMatch(/72\s*horas|setenta y dos\s*horas/i);
      expect(knowledgeB.response).not.toMatch(/24\s*horas|veinticuatro\s*horas/i);
      expect(knowledgeB.toolCalls.some((name) => /knowledge/i.test(name))).toBe(true);
      expect(knowledgeB.leaks).toEqual([]);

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
