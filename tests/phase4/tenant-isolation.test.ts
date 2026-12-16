import { mkdirSync, rmSync } from 'node:fs';
import { RequestContext } from '@mastra/core/request-context';
import { LibSQLStore } from '@mastra/libsql';
import { Memory } from '@mastra/memory';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { workingMemorySchema } from '../../src/phase2';
import {
  ControlPlane,
  SimulatedEmailTransport,
  createPhase3Tools,
} from '../../src/phase3';
import {
  TENANT_CONFIGS,
  createPhase4Agents,
  createTenantKnowledge,
  findInternalReferenceLeaks,
  getTenantCommercialInstructions,
  getTenantConfig,
  requireTenantId,
  resolvePhase4CommercialInstructions,
  seedDefaultTenantKnowledge,
  tenantMemoryIds,
  tenantScope,
} from '../../src/phase4';
import { getPublicPriceSummary, quote, resolveQuote } from '../../src/phase2';

const stamp = Date.now();
const knowledgeDbPath = `.phase4/knowledge-test-${stamp}.db`;
const memoryDbPath = `.phase4/memory-test-${stamp}.db`;
const knowledge = createTenantKnowledge({ storageUrl: `file:${knowledgeDbPath}` }).knowledge;

afterAll(() => {
  for (const base of [knowledgeDbPath, memoryDbPath]) {
    for (const file of [base, `${base}-wal`, `${base}-shm`]) {
      try {
        rmSync(file, { force: true });
      } catch {
        // limpieza best-effort de archivos temporales ignorados
      }
    }
  }
});

beforeAll(async () => {
  mkdirSync('.phase4', { recursive: true });
  await seedDefaultTenantKnowledge(knowledge);
});

describe('Fase 4 — configuración dinámica por tenant', () => {
  it('catálogo, precios, dirección y duración provienen de la ficha de cada tenant', () => {
    const a = getTenantConfig('tenant-senses-test');
    const b = getTenantConfig('tenant-demo-b');

    expect(a.catalog.tenantId).toBe('tenant-senses-test');
    expect(b.catalog.tenantId).toBe('tenant-demo-b');
    expect(quote('consulta_regular', 'senior', a.catalog).price).toBe(90);
    expect(quote('consulta_regular', 'senior', b.catalog).price).toBe(120);
    expect(quote('consulta_regular', 'junior', b.catalog).price).toBe(100);
    expect(quote('orientacion_vocacional', 'senior', a.catalog).price).toBe(350);
    expect(quote('orientacion_vocacional', 'senior', b.catalog).price).toBe(300);
    expect(quote('lenguaje_comunicacion', 'senior', b.catalog)).toMatchObject({ price: 650 });
    expect(a.businessInfo).toMatchObject({ address: 'Calle Yapura 212, Zamácola', city: 'Arequipa' });
    expect(b.businessInfo).toMatchObject({ address: 'Av. Los Prueba 456, Distrito Demo', city: 'Lima' });
    expect(a.consultationDurationMinutes).toBe(60);
    expect(b.consultationDurationMinutes).toBe(50);

    const summaryA = getPublicPriceSummary(a.catalog).join('\n');
    const summaryB = getPublicPriceSummary(b.catalog).join('\n');
    expect(summaryA).toContain('- Consulta o sesión regular: S/90 · 1 sesión');
    expect(summaryA).toContain('- Orientación vocacional: S/350');
    expect(summaryA).toContain('- Informe psicológico terapéutico: S/60');
    expect(summaryB).toContain('- Consulta o sesión regular: S/120 · 1 sesión');
    expect(summaryB).toContain('- Orientación vocacional: S/300');
    expect(summaryB).toContain('- Lenguaje y comunicación: S/650');
    expect(summaryB).not.toContain('Informe psicológico');
    expect(() => resolveQuote('informe_psicologico', 'senior', b.catalog)).toThrow(/inactivo/);

    const promptA = getTenantCommercialInstructions('tenant-senses-test');
    const promptB = getTenantCommercialInstructions('tenant-demo-b');
    expect(promptA).toContain('Senses Psicólogos');
    expect(promptA).toContain('S/90');
    expect(promptA).toContain('una hora');
    expect(promptA).toContain('Calle Yapura 212, Zamácola, Arequipa');
    expect(promptA).toContain('La orientación comercial por este chat no tiene costo.');
    expect(promptB).toContain('Demo B Psicología');
    expect(promptB).toContain('S/120');
    expect(promptB).toContain('50 minutos');
    expect(promptB).toContain('Av. Los Prueba 456, Distrito Demo, Lima');
    expect(promptB).toContain('S/650');
    expect(promptB).toContain('La orientación comercial por este chat es gratuita y no reserva citas.');
    expect(promptB).not.toContain('Calle Yapura');
    expect(promptB).not.toContain('S/90');
    expect(promptA).not.toContain('Av. Los Prueba');
    expect(promptA).not.toContain('S/120');
  });

  it('RequestContext resuelve instrucciones dinámicas por tenant y falla cerrado', () => {
    const ctxA = new RequestContext<{ tenantId: string }>();
    ctxA.set('tenantId', 'tenant-senses-test');
    const instructionsA = resolvePhase4CommercialInstructions(ctxA);
    expect(instructionsA).toContain('Senses Psicólogos');
    expect(instructionsA).toContain('S/90');
    expect(instructionsA).toContain('Calle Yapura 212, Zamácola');
    expect(instructionsA).toContain('CONOCIMIENTO AUTORIZADO DEL NEGOCIO (Mastra Knowledge)');

    const ctxB = new RequestContext<{ tenantId: string }>();
    ctxB.set('tenantId', 'tenant-demo-b');
    const instructionsB = resolvePhase4CommercialInstructions(ctxB);
    expect(instructionsB).toContain('Demo B Psicología');
    expect(instructionsB).toContain('S/120');
    expect(instructionsB).toContain('Av. Los Prueba 456, Distrito Demo');
    expect(instructionsB).not.toContain('Calle Yapura');
    expect(instructionsB).not.toContain('S/90');

    expect(requireTenantId(ctxA)).toBe('tenant-senses-test');
    expect(requireTenantId(ctxB)).toBe('tenant-demo-b');
    expect(() => requireTenantId(undefined)).toThrow(/tenantId/);
    expect(() => requireTenantId(new RequestContext<{ tenantId: string }>())).toThrow(/tenantId/);
    const unknownCtx = new RequestContext<{ tenantId: string }>();
    unknownCtx.set('tenantId', 'tenant-desconocido');
    expect(() => resolvePhase4CommercialInstructions(unknownCtx)).toThrow(/desconocido/i);
    expect(() => getTenantConfig('tenant-desconocido')).toThrow(/desconocido/i);
    const internalLeaks = findInternalReferenceLeaks(
      'Respuesta normal con [Política](tenant:tenant-demo-b#politicas/reprogramacion).',
    );
    expect(internalLeaks.length).toBeGreaterThan(0);
    expect(internalLeaks.join(' ')).toContain('tenant:tenant-demo-b#politicas/reprogramacion');
    expect(findInternalReferenceLeaks('Las reprogramaciones requieren 24 horas de anticipación.')).toEqual([]);

    // El agente Fase 4 se construye con instrucciones como función (resueltas por run).
    const controlPlane = new ControlPlane();
    const agents = createPhase4Agents({
      apiKey: 'test-key-no-network',
      controlPlane,
      emailTransport: new SimulatedEmailTransport(),
      storageUrl: `file:${memoryDbPath}`,
    });
    expect(agents.commercialAgent).toBeTruthy();
    expect(agents.semanticAgent).toBeTruthy();
    expect(Object.keys(TENANT_CONFIGS)).toEqual(['tenant-senses-test', 'tenant-demo-b']);
  });
});

describe('Fase 4 — aislamiento multitenant (3 repeticiones)', () => {
  for (const rep of [1, 2, 3]) {
    it(`rep ${rep}: Working Memory aislada por tenant aunque se repita el threadId externo`, async () => {
      const storage = new LibSQLStore({ id: `phase4-memory-${rep}`, url: `file:${memoryDbPath}` });
      const memory = new Memory({
        storage,
        options: {
          lastMessages: false,
          generateTitle: false,
          workingMemory: {
            enabled: true,
            scope: 'thread',
            schema: workingMemorySchema,
          },
        },
      });
      const raw = { threadId: `shared-thread-${rep}`, resourceId: `shared-resource-${rep}` };
      const idsA = tenantMemoryIds('tenant-senses-test', raw);
      const idsB = tenantMemoryIds('tenant-demo-b', raw);
      expect(idsA.threadId).toBe(`tenant:tenant-senses-test:thread:${raw.threadId}`);
      expect(idsB.threadId).toBe(`tenant:tenant-demo-b:thread:${raw.threadId}`);
      expect(idsA.threadId).not.toBe(idsB.threadId);

      await memory.createThread({ threadId: idsA.threadId, resourceId: idsA.resourceId });
      await memory.createThread({ threadId: idsB.threadId, resourceId: idsB.resourceId });
      await memory.updateWorkingMemory({
        threadId: idsA.threadId,
        resourceId: idsA.resourceId,
        workingMemory: JSON.stringify({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 90,
          sesiones: 1,
        }),
      });
      await memory.updateWorkingMemory({
        threadId: idsB.threadId,
        resourceId: idsB.resourceId,
        workingMemory: JSON.stringify({
          servicioActual: 'consulta_regular',
          categoriaInterna: 'senior',
          precioAcordado: 120,
          sesiones: 1,
        }),
      });

      const wmA = await memory.getWorkingMemory({ threadId: idsA.threadId });
      const wmB = await memory.getWorkingMemory({ threadId: idsB.threadId });
      expect(workingMemorySchema.parse(JSON.parse(wmA ?? '{}'))).toMatchObject({ precioAcordado: 90 });
      expect(workingMemorySchema.parse(JSON.parse(wmB ?? '{}'))).toMatchObject({ precioAcordado: 120 });
      expect(wmA).not.toContain('120');
      expect(wmB).not.toContain('90');
      // El threadId externo sin namespace no puede leer la WM namespaced de ningún tenant.
      expect(await memory.getWorkingMemory({ threadId: raw.threadId })).toBeNull();
    });

    it(`rep ${rep}: catálogo, configuración y control comercial no se mezclan entre tenants`, async () => {
      const controlPlane = new ControlPlane();
      const transport = new SimulatedEmailTransport();
      const rawThread = `shared-control-${rep}`;
      const tenantA = 'tenant-senses-test';
      const tenantB = 'tenant-demo-b';

      controlPlane.setSelection(tenantA, rawThread, {
        serviceId: 'consulta_regular',
        internalCategory: 'senior',
        price: 90,
        sessions: 1,
        purchaseKey: `a-${rep}`,
      });
      controlPlane.setSelection(tenantB, rawThread, {
        serviceId: 'consulta_regular',
        internalCategory: 'senior',
        price: 120,
        sessions: 1,
        purchaseKey: `b-${rep}`,
      });

      const derivA = controlPlane.requestDerivation({
        tenantId: tenantA,
        threadId: rawThread,
        reason: 'disponibilidad_antes_pago',
        detail: `consulta A ${rep}`,
      });
      const derivB = controlPlane.requestDerivation({
        tenantId: tenantB,
        threadId: rawThread,
        reason: 'atencion_humana',
        detail: `consulta B ${rep}`,
      });
      expect(derivA.ticket.id).not.toBe(derivB.ticket.id);
      expect(controlPlane.getCase(tenantA, rawThread).selection).toMatchObject({ price: 90 });
      expect(controlPlane.getCase(tenantB, rawThread).selection).toMatchObject({ price: 120 });
      expect(controlPlane.getTickets({ tenantId: tenantA, threadId: rawThread })).toHaveLength(1);
      expect(controlPlane.getTickets({ tenantId: tenantB, threadId: rawThread })).toHaveLength(1);
      expect(controlPlane.getTickets({ tenantId: tenantA, threadId: rawThread })[0]).toMatchObject({
        reason: 'disponibilidad_antes_pago',
      });
      expect(controlPlane.getTickets({ tenantId: tenantB, threadId: rawThread })[0]).toMatchObject({
        reason: 'atencion_humana',
      });
      expect(controlPlane.getEmails({ tenantId: tenantA, threadId: rawThread })).toHaveLength(1);
      expect(controlPlane.getEmails({ tenantId: tenantB, threadId: rawThread })).toHaveLength(1);
      expect(controlPlane.getEmails({ tenantId: tenantA, threadId: rawThread })[0].ticketId).toBe(
        derivA.ticket.id,
      );
      expect(controlPlane.getEmails({ tenantId: tenantB, threadId: rawThread })[0].ticketId).toBe(
        derivB.ticket.id,
      );

      // Un tenant no puede operar con el tenantId de otro: los tools exigen ambos datos en contexto.
      const tools = createPhase3Tools({ controlPlane, transport });
      const ctxA = new RequestContext<{ tenantId: string; threadId: string }>();
      ctxA.set('tenantId', tenantA);
      ctxA.set('threadId', rawThread);
      const statusA = await tools.getRequestStatusTool.execute({}, { requestContext: ctxA } as never);
      expect(statusA.tickets).toHaveLength(1);
      expect(statusA.tickets[0].reason).toBe('disponibilidad_antes_pago');
      expect(statusA.tickets[0].ticketId).toBe(derivA.ticket.id);

      const ctxMissingTenant = new RequestContext<{ threadId: string }>();
      ctxMissingTenant.set('threadId', rawThread);
      await expect(
        tools.getRequestStatusTool.execute({}, { requestContext: ctxMissingTenant } as never),
      ).rejects.toThrow(/tenantId/);
    });

    it(`rep ${rep}: Knowledge nativo aísla contenido autorizado por scope de tenant`, async () => {
      const scopeA = tenantScope('tenant-senses-test');
      const scopeB = tenantScope('tenant-demo-b');
      expect(scopeA).toBe('tenant:tenant-senses-test');
      expect(scopeB).toBe('tenant:tenant-demo-b');

      const toolsA = knowledge.createTools({ write: false, principals: [scopeA] });
      const toolsB = knowledge.createTools({ write: false, principals: [scopeB] });

      const searchA = (await toolsA.knowledge_search!.execute(
        { query: 'reprogramación' },
        {} as never,
      )) as { results: Array<{ page: { ref: string; scope: string } }> };
      const searchB = (await toolsB.knowledge_search!.execute(
        { query: 'reprogramación' },
        {} as never,
      )) as { results: Array<{ page: { ref: string; scope: string } }> };

      expect(searchA.results).toHaveLength(1);
      expect(searchA.results[0].page.scope).toBe(scopeA);
      expect(searchA.results[0].page.ref).toContain('tenant-senses-test#');
      expect(searchB.results).toHaveLength(1);
      expect(searchB.results[0].page.scope).toBe(scopeB);
      expect(searchB.results[0].page.ref).toContain('tenant-demo-b#');

      const readA = (await toolsA.knowledge_read!.execute(
        { page: searchA.results[0].page.ref },
        {} as never,
      )) as { page: { body: string } };
      const readB = (await toolsB.knowledge_read!.execute(
        { page: searchB.results[0].page.ref },
        {} as never,
      )) as { page: { body: string } };
      expect(readA.page.body).toContain('24 horas');
      expect(readA.page.body).not.toContain('72 horas');
      expect(readB.page.body).toContain('72 horas');
      expect(readB.page.body).not.toContain('24 horas');

      // Búsqueda de un código exclusivo del otro tenant no devuelve páginas ajenas.
      const ownSearchA = (await toolsA.knowledge_search!.execute(
        { query: 'politicasenses24' },
        {} as never,
      )) as { results: unknown[] };
      const ownSearchB = (await toolsB.knowledge_search!.execute(
        { query: 'politicademob72' },
        {} as never,
      )) as { results: unknown[] };
      const crossSearchA = (await toolsA.knowledge_search!.execute(
        { query: 'politicademob72' },
        {} as never,
      )) as { results: unknown[] };
      const crossSearchB = (await toolsB.knowledge_search!.execute(
        { query: 'politicasenses24' },
        {} as never,
      )) as { results: unknown[] };
      expect(ownSearchA.results).toHaveLength(1);
      expect(ownSearchB.results).toHaveLength(1);
      expect(crossSearchA.results).toEqual([]);
      expect(crossSearchB.results).toEqual([]);

      // Lectura directa de un ref de otro tenant no expone el cuerpo (falla como no encontrada).
      await expect(
        toolsA.knowledge_read!.execute({ page: searchB.results[0].page.ref }, {} as never),
      ).rejects.toThrow(/not found/i);
      await expect(
        toolsB.knowledge_read!.execute({ page: searchA.results[0].page.ref }, {} as never),
      ).rejects.toThrow(/not found/i);
    });
  }
});
