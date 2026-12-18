# AGENTS.md — mastra-whatsapp-poc

## Objetivo

Este repositorio es un **laboratorio técnico** para determinar qué capacidades nativas de Mastra pueden reutilizarse en un motor multitenant de asistentes comerciales de IA para WhatsApp, integrado posteriormente con un CRM (proyecto gradIA chat).

No es todavía el producto definitivo. Solo se implementa lo necesario para reproducir y evaluar capacidades de Mastra con evidencia reproducible.

## Estado actual

- **INVESTIGACIÓN CERRADA (2026-12-17):** Fases 0–5 completadas en local y **Smoke de infraestructura completado** (Cloud Run + Supabase + Cloudflare Pages). El repositorio queda como **laboratorio técnico congelado**; no iniciar el desarrollo del CRM ni crear `gradia-chat` en esta etapa. Próximo paso fuera de este repo: definir el alcance funcional del MVP de gradIA chat. Cierre consolidado en `docs/FINAL_REPORT.md`; reutilización en `docs/REUSABILITY_MATRIX.md`; etiqueta propuesta/creada `v1.0.0-poc`.
- **Fase 1:** Worker aislado en `workers/cloudflare-smoke/` con Hono + `@mastra/hono` + `cf` + D1; smoke local+remoto verificado (auth 401/200, OpenRouter, historial, Structured Output Zod, WM Zod scope `thread` con persistencia, tool calling), startup remoto 194–262 ms, 0 errores. Evidencia en `docs/CAPABILITY_MATRIX.md` §4. **Recursos remotos eliminados (2026-12-16)** con confirmación: `cloudflare-smoke` y `cloudflare-smoke-db`; solo quedan los recursos preexistentes intactos.
- **Plan Free confirmado (2026-12-16):** el remoto no es viable para carga sostenida (9/31 requests > 10 ms de CPU; máx. 565 ms). Desarrollo y pruebas en local (`cf dev` + D1 local / Node). Producción requerirá Workers Paid (autorización expresa) u otro runtime.
- **Fase 2 (completada en local; evidencia en `docs/HANDOFF.md` §6 y `docs/CAPABILITY_MATRIX.md` §5):** `src/phase2/` con fixture de catálogo/políticas (incluye dirección pública de GOLDEN §1.1 y duración sintética de lenguaje 45 min), guard de visibilidad, contrato semántico ampliado, WM Zod estricta y agentes locales (`agents.ts`: intérprete strict + agente comercial con Memory/LibSQL scope `thread`). Tests deterministas `vitest@5.1.2` en `tests/phase2/` (7 archivos / 53 tests en verde, sin costo; incluye persistencia de WM tras reinicio de proceso con LibSQL + proceso Node hijo). Prueba viva `tests/phase2/live/phase2-live.test.ts` (gated `PHASE2_LIVE=1`, `npm run test:live`, filtro opcional `PHASE2_LIVE_ONLY`): 18 escenarios Golden adaptados (GC01/GC02/GC04/GC05/GC06/GC07/GC11/GC12/GC13/GC26/GC27/GC28/GC29/GC30/GC42/GC43/GC45/GC46), 51 turnos, 3/3 pasadas finales limpias, 0 fugas internas; gasto Fase 2 live acumulado ~ USD 0.7033 con caché (~ USD 1.4009 conservador). Detalle en `docs/HANDOFF.md` §6 y `docs/CAPABILITY_MATRIX.md` §5.
- **Fase 3 (completada en local; evidencia en `docs/HANDOFF.md` §6.1 y `docs/CAPABILITY_MATRIX.md` §6):** `src/phase3/` con plano de control determinista (`control-plane.ts`), workflows Mastra (`workflows.ts`), tools Mastra (`tools.ts` con `requestContext`) y agentes locales Fase 3 (`agents.ts`). 34 tests deterministas de Fase 3 (3 repeticiones de checks críticos) y prueba viva `PHASE3_LIVE=1` (GC12/GC38/GC42-GC43/GC44, 3/3 pasadas, 0 fugas). Costo Fase 3 ≈ USD 0.0215 con caché (≈ USD 0.0563 conservador).
- **Fase 4 (completada en local; evidencia en `docs/HANDOFF.md` §6.2 y `docs/CAPABILITY_MATRIX.md` §7):** `src/phase4/` con configuración por tenant (`tenants.ts`: catálogo/precios/duración/dirección/políticas/conocimiento para `tenant-senses-test` y `tenant-demo-b`), RequestContext fail-closed e instrucciones dinámicas (`agents.ts`), Knowledge nativo alpha con scopes `tenant:$tenantId` (`knowledge.ts`), namespacing de IDs de memoria/control, guard de referencias internas (`guards.ts`). Tests deterministas totales: **10 archivos / 98 tests** (11 de Fase 4: configuración/RequestContext + aislamiento 3×3) y prueba viva gated `PHASE4_LIVE=1` (`npm run test:phase4:live`): 2 tenants con el mismo threadId externo, 6 turnos, **3/3 pasadas limpias** (`run-1797455339811`, `run-1797455397584`, `run-1797455452562`), 0 fugas; costo Fase 4 ≈ USD 0.0327 con caché (≈ USD 0.1313 conservador). Brechas: Knowledge alpha/keyword-only con LibSQL local; adapter durable real del control plane y resolución de tenant por middleware de servidor pendientes.
- **Smoke de infraestructura COMPLETADO (2026-12-16/17):** `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` + `experiments/cloudrun-smoke/` — Cloud Run `gradia-smoke` (1 vCPU/512MiB/min0/max2/conc5/120s), Supabase `senses-smoke` (PostgreSQL 17 Session Pooler 5432 TLS, Auth, Storage privado, pgvector con `openai/text-embedding-3-small` vía OpenRouter) y Cloudflare Pages `gradia-smoke-web`. Migración+RLS aplicada con Supabase CLI; seed sintético; suite integral 49/49 checks contra remoto; persistencia tras nueva revisión 6/6; concurrencia y 2 instancias observadas; métricas en `docs/INFRASTRUCTURE_SMOKE_RESULTS.md`. El laboratorio existente (98 tests) no se modificó.
- El baseline existente se conserva sin refactorizar (hashes sin cambios).

## Restricciones críticas

1. **Mastra cambia de API frecuentemente.** Antes de escribir código, cargar la skill `mastra` y leer la documentación embebida de la versión instalada en `node_modules/@mastra/<paquete>/dist/docs/` (empezar por `SKILL.md`). No escribir APIs de memoria. Seguir avisos de deprecación.
2. Registrar agentes, tools, workflows y scorers en `src/mastra/index.ts`. Usar los scripts `dev` y `build` de `package.json`; no ejecutar `mastra dev`/`mastra build` directamente.
3. **Priorizar funcionalidades nativas de Mastra** antes de desarrollar componentes propios. Desarrollar código propio solo para brechas evidenciadas.
4. **Compatibilidad con Cloudflare Workers** y bajo costo son requisitos de arquitectura. No asumir que algo que funciona en Node.js funciona en Workers.
5. **No construir el producto definitivo ni un CRM completo.** No investigar funcionalidades que no aporten directamente al objetivo.
6. **No habilitar servicios de pago ni desplegar sobre recursos existentes de clientes sin autorización.** Proteger endpoints de prueba y gestionar API keys por secrets (`.env` local, nunca commitear ni imprimir valores).
7. **No modificar `GOLDEN_CONVERSATIONS.md` sin autorización.** Es la fuente principal de escenarios y expectativas comerciales.
8. **Datos solo sintéticos** en pruebas y evals. No usar correos reales, teléfonos, documentos ni ejecutar operaciones contra producción. No evaluar con agendas reales ni reservar citas.
9. **Presupuesto de evals:** USD 8 inicial; máximo propuesto USD 10 sujeto a autorización. Estimar antes de cada lote, registrar tokens/costos/latencia y detenerse al alcanzar el límite.
10. **Principios de dominio:**
    - Separar estado conversacional persistente, interpretación semántica del turno y estado comercial.
    - No persistir intenciones inferidas de cada turno en Working Memory.
    - No confundir validación estructural (Zod) con corrección semántica.
    - No delegar acciones comerciales críticas exclusivamente al LLM.
    - No considerar confiable una capacidad por una sola ejecución exitosa.
    - No exponer categorías internas (Junior/Senior/Máster), identificadores internos ni razonamiento interno al cliente.
11. **Preservar el baseline:** `src/mastra/agents/agent.ts`, `src/mastra/agents/semantic-agent.ts`, `src/mastra/index.ts` y `src/mastra/tools/schedule-tools.ts` contienen implementaciones previas (incluidos workspace/schedule tools ajenos al caso comercial). No eliminar ni sobrescribir sin evaluar impacto.

## Arquitectura actual (baseline)

| Archivo | Rol actual | Notas para Workers |
|---|---|---|
| `src/mastra/index.ts` | Instancia `Mastra` con `LibSQLStore` (`file:./mastra.db` o Turso), observabilidad `DuckDBStore`, exporters y `SensitiveDataFilter` | Depende de almacenamiento local/nativo (DuckDB, archivo LibSQL); **no es compatible** con Workers tal cual. |
| `src/mastra/agents/agent.ts` | Agente comercial Senses Psicólogos, modelo `openrouter/openai/gpt-6-luna`, `Memory` con Working Memory (scope `thread`, schema Zod), workspace local, tools de schedule/web/ask_user, signals | Incluye `LocalFilesystem`/`LocalSandbox`/`node:url`; debe aislarse del entrypoint de Workers. |
| `src/mastra/agents/semantic-agent.ts` | Semantic Interpreter con Structured Output Zod (`semanticSchema`, enum de intenciones) y `errorStrategy: 'strict'` | Baseline del contrato semántico; ampliar intenciones en fases posteriores. |
| `src/mastra/tools/schedule-tools.ts` | Tools de ejemplo del template | Baseline ajeno al negocio; no borrar. |

Estado final del laboratorio: `src/phase2/`–`src/phase5/` (núcleo determinista, control plane/tools/workflows, tenants/RequestContext/Knowledge, juez selectivo), `tests/phase2/`–`tests/phase5/` (98 tests deterministas + pruebas vivas gated), `experiments/cloudrun-smoke/` (backend Hono+Mastra con PostgresStore/PgVector, frontend React+Vite, migraciones Supabase, Dockerfile y scripts de smoke). `src/mastra/` permanece como baseline sin refactorizar. No se instaló `@mastra/evals`; `runEvals` está disponible en `@mastra/core/evals` para una fase posterior.

## Mapa documental y cuándo consultar/actualizar cada archivo

| Archivo | Contenido | Consultar cuándo | Actualizar cuándo |
|---|---|---|---|
| `GOLDEN_CONVERSATIONS.md` | 46 conversaciones Golden (GC01–GC46), reglas comerciales, criterios transversales | Antes de diseñar tests/evals o evaluar comportamiento comercial | Solo con autorización explícita |
| `docs/DISCOVERY_PLAN.md` | Fases 0–5, tareas, criterios de aceptación, escenarios prioritarios, plan Cloudflare y presupuesto | Al iniciar cualquier tarea o fase | Al cerrar una tarea/fase o cambiar el plan |
| `docs/CAPABILITY_MATRIX.md` | Capacidades nativas, limitaciones, evidencias y necesidad de desarrollo propio | Antes de proponer código propio o elegir un mecanismo nativo | Cada vez que una prueba genere evidencia nueva |
| `docs/EVAL_SPECIFICATION.md` | Metodología de evaluación, assertions deterministas, uso de juez LLM, aislamiento y control de costos | Antes de escribir tests o evals | Si cambia la metodología o se agregan escenarios/criterios |
| `docs/DECISIONS.md` | Decisiones arquitectónicas (ADR) y justificaciones | Antes de tomar decisiones de arquitectura | Al tomar/revertir una decisión relevante |
| `docs/HANDOFF.md` | Estado actual, archivos modificados, comandos, resultados, bloqueos y próximos pasos | Al retomar el trabajo | Al finalizar cada sesión de trabajo |
| `docs/FINAL_REPORT.md` | Informe técnico consolidado de cierre (12 secciones): alcance, arquitectura, capacidades, resultados, costos, riesgos, brechas y recomendaciones | Al retomar el proyecto o iniciar el MVP de gradIA chat | Al cerrar la investigación o cambiar conclusiones de alto nivel |
| `docs/REUSABILITY_MATRIX.md` | Inventario de componentes con ruta, dependencias, pruebas, evidencia, acoplamientos, cambios necesarios y clasificación | Antes de migrar/reutilizar un componente en `gradia-chat` | Al cambiar la clasificación o el estado de un componente |
| `docs/INFRASTRUCTURE_SMOKE_PLAN.md` / `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` | Plan y resultados del smoke Cloud Run + Supabase + Cloudflare Pages; recursos remotos e inventario | Antes de operar/mantener/eliminar recursos del smoke | Al modificar recursos, costos o repetir el smoke |
| `tests/phase2/`–`tests/phase5/` y `experiments/cloudrun-smoke/` | Referencia funcional y de regresión; `GOLDEN_CONVERSATIONS.md` no se modifica | Al planificar el MVP o migrar componentes | Solo con autorización y manteniendo regresiones |

## Flujo de trabajo para agentes de programación

0. **Trabajar únicamente en la rama `main`.** No crear ramas de trabajo ni features; hacer commits y push directamente a `main` en el repositorio remoto `origin`.
1. Leer `AGENTS.md`, `docs/HANDOFF.md`, `docs/DISCOVERY_PLAN.md` y `docs/DECISIONS.md`; consultar `docs/CAPABILITY_MATRIX.md` y `docs/EVAL_SPECIFICATION.md` según la tarea.
2. Verificar en `docs/HANDOFF.md` qué fase está autorizada. La Fase 2 requiere autorización humana tras cerrar Fase 1 y decidir el riesgo de CPU/plan de Workers.
3. Cargar la skill `mastra` y verificar las APIs en la documentación embebida de la versión instalada antes de codificar.
4. Implementar tareas de la fase autorizada, preservando el baseline y manteniendo cambios pequeños y trazables.
5. Ejecutar pruebas deterministas primero; estimar y registrar costos antes de cualquier ejecución con LLM.
6. Actualizar `CAPABILITY_MATRIX.md` con evidencia reproducible, `DECISIONS.md` si corresponde, `DISCOVERY_PLAN.md` con progreso y `HANDOFF.md` al finalizar.

## Comandos

```powershell
npm test             # Vitest determinista (tests/**/*.test.ts; live omitido)
$env:PHASE2_LIVE='1'; npm run test:live   # integración Fase 2 con LLM real (OpenRouter, cuesta tokens)
$env:PHASE3_LIVE='1'; npm run test:phase3:live   # integración Fase 3 con LLM real + tools simuladas (cuesta tokens)
$env:PHASE4_LIVE='1'; npm run test:phase4:live   # integración Fase 4 multitenant con LLM + Knowledge (cuesta tokens)
$env:PHASE5_LIVE='1'; npm run test:phase5:live   # evaluación integral Fase 5 (4 escenarios x 3 + juez selectivo; cuesta tokens)
npm run dev          # Mastra Studio local del baseline (http://localhost:4111)
npm run build        # build de Mastra
# Smoke de infraestructura (experimento independiente):
cd experiments/cloudrun-smoke/backend
npm run typecheck && npm test      # 7 tests deterministas locales
npm run check:remote               # solo lectura contra Supabase (requiere .env)
npm run seed                       # seed sintético (autorización previa en remoto)
npm run smoke-suite                # suite integral contra backend desplegado (SMOKE_API_URL)
npm run smoke-persistence          # persistencia tras redeploy (SMOKE_RUN_PREFIX)
# Worker aislado Fase 1:
cd workers/cloudflare-smoke
npm run typecheck    # cf workers types && tsc
npm run build        # cf build
npm run dev          # cf dev local (http://localhost:5173)
# Evals con juez LLM se agregarán en fases posteriores.
```

Entorno verificado (2026-12-16): Node `v24.22.1`, npm `11.19.1`, Vitest `5.1.2`. `package.json` declara `node >=22.13.0`; la CLI `cf` de Cloudflare requiere Node 22.23+, 24.22+ o 26.12+ (el entorno actual cumple).

## Modelos

Verificados en el registry de la skill (2026-12-15) como `openrouter/openai/gpt-6-luna` (principal) y `openrouter/anthropic/claude-haiku-5.5` (juez). Tarifas reverificadas vía API pública de OpenRouter el 2026-12-16 para gpt-6-luna: USD 0.10/M tokens de entrada, USD 0.50/M de salida y USD 0.01/M de lectura de caché; reverificar antes de ejecutar lotes. **Gemini descartado por decisión del usuario (2026-12-16): no se usará en el laboratorio** (ADR-007).

## Próximo paso

**Investigación cerrada (2026-12-17).** No comenzar el desarrollo del CRM ni crear `gradia-chat` todavía. Revisar `docs/FINAL_REPORT.md` y `docs/REUSABILITY_MATRIX.md`; el siguiente paso es definir el alcance funcional del MVP de gradIA chat y, luego, migrar los componentes clasificados como reutilizables/adaptables resolviendo las brechas de `FINAL_REPORT.md` §10 (seguridad multitenant/RLS, integraciones reales CRM/email/pagos, observabilidad, carga/escalado, generalización Senses, E2E de navegador). Los recursos remotos del smoke fueron eliminados el 2026-12-17 con autorización (Cloud Run `gradia-smoke`, Artifact Registry, Secret Manager, cuenta de servicio, Pages `gradia-smoke-web`, Supabase `senses-smoke`); se preservaron `gradia-chat-web`, `gradia-labs`, `gradia-chat-staging` y recursos de clientes. No recrear recursos remotos ni modificar los existentes sin autorización. No usar Gemini. Ver `docs/HANDOFF.md` §6–9, `docs/DISCOVERY_PLAN.md` §7 y `docs/DECISIONS.md` ADR-007/011/012/013/014/015/016/017/018.
