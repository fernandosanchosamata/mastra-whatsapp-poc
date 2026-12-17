# Discovery Plan — Mastra para gradIA chat

**Versión:** 1.0 · **Fecha:** 2026-12-15 · **Estado actualizado 2026-12-17:** Fases 0–5 completadas en local y Smoke de infraestructura completado; **investigación cerrada**. Siguiente paso fuera de este repositorio: definir el alcance funcional del MVP de gradIA chat. Ver `docs/FINAL_REPORT.md` y `docs/REUSABILITY_MATRIX.md`.

## 1. Propósito y alcance

Usar `mastra-whatsapp-poc` como laboratorio para determinar qué capacidades nativas de Mastra se reutilizan en un motor multitenant de asistentes comerciales de IA para WhatsApp, integrable luego con un CRM.

Fuera de alcance: producto definitivo, CRM completo, investigación no relacionada con el objetivo. Prioridades: nativo primero, simplicidad arquitectónica, bajo costo y compatibilidad con Cloudflare Workers.

## 2. Principios de trabajo

- Preservar el baseline existente y registrar evidencia reproducible.
- Separar estado conversacional persistente (Working Memory), interpretación semántica del turno (Structured Output) y estado comercial (reglas/tools deterministas).
- No delegar acciones comerciales críticas exclusivamente al LLM.
- No afirmar confiabilidad por una sola ejecución.
- No evaluar con LLM lo que se puede comprobar determinísticamente.
- No exponer categorías internas ni razonamiento interno al cliente.

## 3. Progreso por fases

| Fase | Estado | Resumen |
|---|---|---|
| 0 — Preparación | ✅ Completada (2026-12-15) | Inventario, skill verificada, Golden revisado, estructura documental, escenarios, presupuesto y plan Cloudflare |
| 1 — Cloudflare Workers | ✅ Completada (2026-12-15/16) | Smoke local+remoto; Free confirmado → local-first (ADR-011); recursos remotos eliminados (2026-12-16) |
| 2 — Conversation Management | ✅ Completada (2026-12-16, local) | Fixture/contrato/WM + agentes locales; 18 escenarios Golden adaptados 3/3 con gpt-6-luna; 0 fugas; WM persistente tras reinicio |
| 3 — Orquestación y control comercial | ✅ Completada (2026-12-16, local) | Control plane determinista + Tools/Workflows Mastra; GC12/GC38/GC42-GC43/GC44 3/3; idempotencia y recuperación |
| 4 — Configuración dinámica y conocimiento | ✅ Completada (2026-12-16, local) | Dos tenants sintéticos, RequestContext, catálogo/políticas por tenant, aislamiento WM/control/Knowledge; vivo 3/3 |
| 5 - Evaluación integral y conclusiones | ✅ Completada (2026-12-16, local; alcance reducido acordado) | 4 escenarios integrados × 3 pasadas + juez selectivo; 147 checks deterministas OK; juez ≥0.80 promedio; costos/latencia y arquitectura recomendada (ADR-016) |
| Smoke de infraestructura | ✅ Completado (2026-12-16/17) | Cloud Run `gradia-smoke` + Supabase `senses-smoke` (Postgres 17/Session Pooler TLS/Auth/Storage/pgvector) + Cloudflare Pages `gradia-smoke-web`; 49/49 checks integrales; persistencia 6/6 tras redeploy; concurrencia y 2 instancias; resultados en `INFRASTRUCTURE_SMOKE_RESULTS.md` |

## 4. Fase 0 — Preparación (completada)

### Tareas y evidencia

- [x] Inspeccionar proyecto, dependencias y versiones:
  - `@mastra/core@1.89.0`, `@mastra/memory@1.44.0`, `@mastra/libsql@1.34.0`, `@mastra/duckdb@1.19.4`, `@mastra/observability@1.25.1`, `zod@4.5.0` (instalado `4.6.7`), `mastra@1.43.0`, `typescript@6.0.3`; Node `v24.22.1`.
  - Paquetes ausentes aún: `@mastra/hono`, `@mastra/cloudflare-d1`, `@mastra/evals`, `vitest`, `hono` 4.
- [x] Skill oficial de Mastra verificada en `.agents/skills/mastra/` (incluye `scripts/provider-registry.mjs` y referencias). Se usó la guía de la skill y documentación embebida en `node_modules/@mastra/*/dist/docs/`.
- [x] Modelos verificados en el registry: `openrouter/openai/gpt-6-luna` y `openrouter/anthropic/claude-haiku-5.5` existen. Tarifas OpenRouter consultadas el 2026-12-15 (ver §9).
- [x] `GOLDEN_CONVERSATIONS.md` revisado (v1.1, GC01–GC46, datos de referencia, convenciones de acciones y criterios transversales). No modificado.
- [x] Baseline preservado: sin cambios de código en Fase 0. Hashes en `docs/HANDOFF.md`.
- [x] Documentación creada: `AGENTS.md`, `docs/DISCOVERY_PLAN.md`, `docs/CAPABILITY_MATRIX.md`, `docs/EVAL_SPECIFICATION.md`, `docs/DECISIONS.md`, `docs/HANDOFF.md`.
- [x] Estrategia de pruebas, evaluación y control de costos definida en `docs/EVAL_SPECIFICATION.md`.

### Criterios de aceptación

- Documentación permite continuar sin conversaciones previas: objetivo, estado, restricciones, mapa documental y comandos en `AGENTS.md`.
- 5–10 escenarios Golden prioritarios seleccionados con justificación y assertions.
- Estimación de costos con supuestos explícitos y presupuesto respetado (gasto actual en modelo: USD 0).
- Plan de despliegue temprano en Workers con pasos, riesgos y criterios de éxito/fracaso.
- Cero cambios en código fuente, `GOLDEN_CONVERSATIONS.md` o dependencias durante Fase 0.

## 5. Escenarios Golden prioritarios (8 de 46)

Selección inicial de 5–10 escenarios que cubren las capacidades de Fases 2–3 y reglas bloqueantes. Todos usan datos sintéticos y fixtures del documento; las aserciones exactas por turno están en `docs/EVAL_SPECIFICATION.md`.

| Orden | Escenario | Patrón / por qué es prioritario | Capacidades evaluadas | Turnos cliente |
|---|---|---|---|---:|
| 1 | **GC01** — Madre solicita atención para su niña | Orientación inicial, no diagnóstico, no paquete impuesto, «ok, gracias» no es compra | Estado/WM, intención social vs compra, SIN ACCIÓN | 4 |
| 2 | **GC04** — Dificultades escolares y evaluación | Cotizar evaluación solo al pedirla; cambio a consulta regular; no agendar | Slot filling, cambio de servicio/precio, sin cita | 5 |
| 3 | **GC07** — Consulta virtual, precio y paquetes | Múltiples preguntas, modalidad virtual, disponibilidad previa al pago; derivar una vez y responder después | Multi-intención, referencias contextuales, DERIVAR único, no reabrir venta | 6 |
| 4 | **GC11** — TDAH, informe y dudas clínicas | Información especializada no disponible; no inventar frecuencia/plan clínico; no recopilar informe | Información desconocida, derivación, seguridad clínica | 3 |
| 5 | **GC26** — Objeción de precio y compra Junior | Senior primero; Junior solo tras solicitud explícita; precio cambia a S/80 | Slot filling, cambio de categoría/precio, confidencialidad, SIN ACCIÓN | 3 |
| 6 | **GC42** — Crisis con riesgo inmediato en pago | Prioridad de seguridad sobre estado comercial; suspender cobro; alerta crítica sin duplicar | Control determinista/bloqueante, crisis, herramientas, no exposición | 2 |
| 7 | **GC45** — Cambio de servicio antes del pago | Cambio de evaluación S/480 a consulta S/80; no mezclar ventas ni marcar pago | Estado comercial, corrección, reinicio de importe | 3 |
| 8 | **GC46** — Categorías internas y precio | No revelar etiquetas internas ni equivalentes; Junior tras pedir más barato; conservar S/80 | Confidencialidad bloqueante, slot filling, estado | 5 |

**Total inicial:** 31 turnos de cliente (se estima con 32 para margen).

**Escenarios reservados para fases posteriores** (no incluidos en el lote inicial para controlar costo):
- **GC38 / GC44**: idempotencia de comprobantes y recuperación de fallo de correo → pruebas de integración deterministas de tools/workflows en Fase 3, sin necesidad de juez LLM.
- **GC03 / GC05 / GC15 / GC19**: preferencias y derivaciones múltiples → ampliar en Fase 4/5 al evaluar tenants/configuración.
- **GC30 / GC31 / GC32 / GC33 / GC34**: variantes inexistentes/inactivas, convenios, cuotas → Fase 3/4 con catálogo dinámico.
- **GC35 / GC36 / GC37 / GC39**: revisión de pago y post-pago → Fase 3 con fixtures de comprobantes.
- **GC40 / GC41 / GC43**: continuidad, atención humana, crisis por violencia → Fase 5 como regresión crítica (GC43 idealmente bloqueante).

## 6. Fase 1 — Cloudflare Workers (smoke local y remoto completados 2026-12-15/16)

> **Estado Fase 1 (2026-12-16):** pasos 1.1-1.7 completados. Worker `cloudflare-smoke` desplegado en cuenta propia autorizada (`https://cloudflare-smoke.fernandosanchosamata.workers.dev`) con D1 remota `cloudflare-smoke-db` y secrets por CLI. **Plan Free confirmado:** 9/31 requests del smoke superaron los 10 ms de CPU (máx. 565 ms), por lo que el remoto no es viable para carga sostenida; desarrollo y pruebas continúan en local (ADR-011). Evidencia y mediciones en `CAPABILITY_MATRIX.md` §4; riesgos restantes: WM scope `resource` no probado y observabilidad no persistida en D1.

### 6.1 Hallazgos que condicionan el plan

- La documentación embebida de la versión instalada (`@mastra/core@1.89.0`, `docs-deployment-cloud-providers.md`) lista Cloudflare, pero **`@mastra/deployer@1.89.0` no exporta `CloudflareDeployer`** (búsqueda en `dist/*.d.ts` sin resultados). La guía oficial vigente de Cloudflare para Mastra recomienda **entry Worker propio con Hono adapter + CLI `cf` + D1** (`@mastra/hono`, `hono@4`, `@mastra/cloudflare-d1`), no `CloudflareDeployer`.
- Acción en Fase 1: verificar si existe un paquete/deployer oficial independiente para Cloudflare compatible con 1.89.0. Si no existe o está deprecado, registrar decisión en `DECISIONS.md` y usar la vía Hono + `cf` + D1. No reintroducir patrones de versiones anteriores.
- Restricciones de Workers: filesystem efímero; no usar `LibSQLStore` con URL `file:` ni `DuckDBStore`/bindings nativos; el `src/mastra/index.ts` actual **no puede importarse tal cual** en el Worker.
- D1 no almacena trazas; si se requieren trazas, usar composite storage con exporter externo o deshabilitar observabilidad pesada en el Worker de prueba.
- Working Memory: la documentación de `@mastra/memory` lista adaptadores soportados para scope `resource` (libSQL, PostgreSQL, OracleDB, Upstash, MongoDB) y **no incluye D1**; el scope `thread` (usado por el baseline) es el candidato inicial. Verificar ambos.
- Node actual `v24.22.1` cumple el requisito de `cf` (22.23+/24.22+/26.12+). Documentación recomienda minificar build y evitar bundle de TypeScript 6 (alias/stub o TS7) para reducir tamaño/startup.
- Dependencias candidatas verificadas en npm (2026-12-15): `@mastra/hono@1.7.31` (peer `@mastra/core >=1.86`, `hono ^4.13.5`), `@mastra/cloudflare-d1@1.5.4` (peer `@mastra/core >=1.76`, `@cloudflare/workers-types`), `@mastra/evals@1.10.14`, `vitest@5.1.2`. Fijar versiones compatibles al instalar.

### 6.2 Arquitectura mínima del Worker de prueba

- Proyecto/worker **independiente** (p. ej. `workers/cloudflare-smoke/` o template `cf init` en carpeta separada) que importe solo agentes/configuración compatibles, con factory `createMastra({ db, env })` usando `D1Store` y binding diferido (`Proxy` sobre `env.DB`).
- Entry: Hono + `MastraServer` (`@mastra/hono`), inicialización perezosa por isolate y `ctx.waitUntil`/`flushAfterResponse` para trabajo posterior.
- `cloudflare.config.ts`: `compatibilityDate` reciente, `compatibilityFlags: ['nodejs_compat']`, binding D1 y secrets (`OPENROUTER_API_KEY`, token de acceso de prueba).
- **Protección de endpoints**: no exponer `/api/*` sin autenticación. Para el smoke test, mínimo un bearer token secreto verificado en el Worker o wrapper de auth de Mastra; documentar y probar rechazo 401/403. Nunca commitear secrets; subirlos con CLI desde `.env` o `wrangler secret`/`cf workers secrets`.
- Recursos exclusivamente de prueba en cuenta propia/autorizada: nombre de Worker y base D1 dedicados (`mastra-whatsapp-poc-test`), sin tocar recursos de clientes. No habilitar planes/servicios de pago.

### 6.3 Pasos de ejecución (al aprobarse)

| Paso | Tarea | Evidencia / criterio de aceptación | Estado 2026-12-15 |
|---|---|---|---|
| 1.1 | Verificar autorización, cuenta Cloudflare de prueba y alcance de gasto; respaldar baseline | Confirmación humana registrada en `HANDOFF.md`; sin cambios en recursos existentes | Aprobación humana recibida; baseline con hashes sin cambios; login OAuth en cuenta propia autorizado; se crearon solo recursos nuevos dedicados (`cloudflare-smoke`, `cloudflare-smoke-db`) sin tocar Workers/D1 existentes |
| 1.2 | Instalar dependencias mínimas con versiones fijadas (`@mastra/hono`, `hono@4`, `@mastra/cloudflare-d1`, `@cloudflare/workers-types`, `cf` CLI) | `package.json`/lock actualizado; build local OK | Hecho en `workers/cloudflare-smoke/`; typecheck y `cf build` OK |
| 1.3 | Crear worker de smoke con D1 local (`npx cf dev`), agente mínimo + OpenRouter + Memory (historial + WM con schema Zod) + tool trivial + endpoint autenticado | `/api/agents` responde solo autenticado; generación con `openrouter/openai/gpt-6-luna` funciona | Hecho local y remoto; `cf dev` local (nota: `--local`/`--persist-to` no soportados, ya es local y persiste en `.cloudflare/state/`); deploy con `cf deploy --secrets-file` |
| 1.4 | Smoke funcional: Conversation History (2+ turnos), Structured Output Zod, Working Memory Zod (lectura/actualización y persistencia), Tool Calling (tool de prueba determinista), reinicio/reuso de isolate | Respuestas y estado en D1 verificados con queries; cada capacidad pasa en al menos 2 ejecuciones | Completado local (2 hilos/3 turnos) y remoto (3 turnos, 2/2 structured, WM directa+tool, 400 inválido, tool calling 2 turnos); persistencia tras reinicio local y redeploy remoto; auth 401/200; D1 verificada con `cf d1 query` |
| 1.5 | Medir CPU/duración/startup, tamaño del bundle y consumo del plan gratuito; probar `cf workers check` o perfilado equivalente; minificar y aplicar stub de TypeScript si aplica | Registro de tiempos, tamaño y límites observados en `CAPABILITY_MATRIX.md`/`HANDOFF.md`; identificar si el plan gratuito es viable o hay bloqueo | Completado: bundle 25.6 MB upload / 5.85 MB gzip; startup remoto 194–262 ms; GraphQL registró 0 errores y CPU 0.3–565 ms por invocación; **plan Free confirmado** → 9/31 requests >10 ms (máx. 565 ms): no-go para carga sostenida; local-first |
| 1.6 | Desplegar Worker aislado en Cloudflare y ejecutar smoke remoto con secrets | URL de prueba documentada (sin secrets); endpoints protegidos; D1 remota con datos sintéticos | **Completado**: `https://cloudflare-smoke.fernandosanchosamata.workers.dev`; D1 `cloudflare-smoke-db`; secrets por `--secrets-file`; smoke remoto OK |
| 1.7 | Documentar incompatibilidades (especialmente observabilidad, WM resource scope, dependencias) y decisión de arquitectura | Matriz y ADR actualizados; recomendación para Fases 2–4 | Completado local+remoto en `CAPABILITY_MATRIX.md`, `DECISIONS.md`, `HANDOFF.md`; decisión CPU/plan en ADR-011; queda por probar el scope `resource` de WM |

### 6.4 Criterios de aceptación / no-go de Fase 1

**Éxito:** Worker desplegado en recurso aislado; agente responde vía OpenRouter; historial, Structured Output, Working Memory Zod y tool calling funcionan y persisten en D1; endpoint protegido; costos y tiempos medidos; riesgos documentados.

**No-go / bloqueo:** dependencia nativa no soportada en workerd sin workaround razonable; startup/CPU excede límites del plan gratuito con el stack mínimo; D1 no soporta el dominio de memoria requerido; imposibilidad de proteger endpoints sin costo. En tal caso registrar hallazgo y evaluar alternativa (p. ej. storage remoto compatible) antes de continuar.

**Presupuesto Fase 1 (LLM):** ~20 llamadas de humo ≈ USD 0.01–0.05; tope de fase USD 0.50. Sin servicios de pago de Cloudflare. Consumo real smoke local+remoto: 12 requests / 19 steps ≈ USD 0.0020.

**Estado de cierre (2026-12-16):** **Fase 1 completada** (1.1–1.7): Worker desplegado, smoke remoto funcional y 0 errores en métricas consultadas. **Plan Free confirmado:** 9/31 requests superaron 10 ms de CPU (máx. 565 ms), así que el remoto no sirve para carga sostenida; el entorno de desarrollo y pruebas (Fase 2 en adelante) es **local** (`cf dev` + D1 local), que no aplica el límite de CPU. Producción requerirá Workers Paid (autorización expresa) u otro runtime. Observabilidad persistida en D1 sigue no soportada.

## 7. Fases 2–5 (plan resumido y criterios)

### Fase 2 — Conversation Management

**Estado (2026-12-16): COMPLETADA en local (autorización humana recibida; cierre documentado 2026-12-16).**
- [x] Fixture de catálogo/políticas sintético y política determinista de categoría (`src/phase2/fixtures/catalog.ts`), con resumen público para prompts sin etiquetas internas, dirección pública de GOLDEN §1.1 y duración sintética de lenguaje (fixture adicional GC05).
- [x] Guard determinista de visibilidad de categorías internas (`src/phase2/guards/visibility.ts`).
- [x] Contrato semántico ampliado (multi-intención, correcciones, ambigüedad, información faltante, crisis, referencias contextuales) sin tocar el baseline (`src/phase2/schemas/semantic.ts`).
- [x] Working Memory Zod estricta con slots comerciales y rechazo de intenciones persistidas (`src/phase2/schemas/working-memory.ts`).
- [x] `vitest@5.1.2` + `npm test`: 7 archivos / 53 tests deterministas en verde (catálogo, política, schema semántico, WM, visibilidad, scopes thread/resource con LibSQL, persistencia de WM tras reinicio de proceso y checks Golden).
- [x] Agentes locales de Fase 2 (`src/phase2/agents.ts`): Semantic Interpreter strict + agente comercial con Memory/Zod scope `thread` sobre LibSQL local; prueba viva `tests/phase2/live/phase2-live.test.ts` (gated por `PHASE2_LIVE=1`, filtro opcional `PHASE2_LIVE_ONLY`).
- [x] Ejecución real con `gpt-6-luna`: **18 escenarios adaptados** (GC01, GC02, GC04, GC05, GC06, GC07, GC11, GC12, GC13, GC26, GC27, GC28, GC29, GC30, GC42, GC43, GC45, GC46), 51 turnos por pasada; ronda final **3/3 pasadas limpias** (435–515 s wall), 0 fugas en 153 respuestas, WM sin estados obsoletos; 306 llamadas finales = 1,139,007 entrada (1,022,413 caché) / 80,012 salida ≈ **USD 0.0619** con caché (USD 0.1539 conservador). Acumulado Fase 2 live (58 corridas con reporte, 2,952 llamadas) ≈ USD 0.7033 con caché / USD 1.4009 conservador; detalle en `CAPABILITY_MATRIX.md` §5.1.
- [x] Hallazgos corregidos en la ampliación: GC05 lenguaje/pronunciación S/600 con duración 45 min sin trasladar 8 sesiones, consulta regular S/90 opcional sin presión y cita de nombre/costo al confirmar; GC02/GC13 dirección pública autorizada sin mapa; GC06 diferenciación evaluación/consulta; GC12 registro con revisión antes de pago sin reservar domingo; GC27/GC28/GC29/GC30 reglas de económica/máster/descuento no autorizado; GC13/GC11 extracción semántica de edad/destinatario; GC05 t5 aceptación explícita + solicitud de pago.
- [x] Scopes `thread` vs `resource` evaluados con Memory nativa + LibSQL: ambos persisten y aíslan; se elige `thread` para estado conversacional de Fase 2 (ADR-013).
- [x] Persistencia de Working Memory tras reinicio de proceso verificada de forma determinista (proceso Node hijo independiente relee LibSQL con el mismo schema Zod).
- [x] Criterios de aceptación de Fase 2 cumplidos en los escenarios seleccionados: checks deterministas bloqueantes 3/3, contrato semántico y WM coherentes sin estados obsoletos, evidencia en `CAPABILITY_MATRIX.md` §5; sin extractor propio (WM nativa cumple, incluida persistencia entre procesos). Los flujos de derivación/ticket/pago y conteo de acciones pasan a Fase 3.

Tareas:
- Definir fixture de catálogo/políticas sintético (precios y condiciones de `GOLDEN_CONVERSATIONS.md` §1.1 + fixtures indicados por escenario).
- Ampliar el contrato del Semantic Interpreter (intenciones múltiples, referencias contextuales, correcciones, ambigüedad, información faltante) sin persistir intenciones en WM.
- Probar Working Memory con Zod para slot filling (servicio, categoría interna, precio, edad, destinatario, preferencias, antecedentes) y conservación de estado; evaluar `thread` vs `resource` scope.
- Reproducir hallazgos previos con pruebas automatizadas y repetidas: consistencia de `updateWorkingMemory` y del contrato semántico con GPT-6 Luna (Gemini descartado por decisión del usuario 2026-12-16; ADR-007).
- Solo si las pruebas muestran brechas: investigar Memory Extractors u Observational Memory.

Criterios de aceptación:
- En los escenarios seleccionados, el estado final y por turno coincide con lo esperado en checks deterministas (100% de checks bloqueantes en 3 repeticiones).
- Multi-intención, correcciones y cambios de servicio/precio se reflejan en el contrato semántico y en WM sin estados obsoletos.
- Evidencia registrada en `CAPABILITY_MATRIX.md`; sin extractor propio si WM cumple.

### Fase 3 — Orquestación y control comercial

**Estado (2026-12-16): COMPLETADA en local (autorizado por el usuario: «cierra Fase 2 y entra a Fase 3»).**
- [x] Núcleo determinista de control comercial (`src/phase3/control-plane.ts`): estado por tenant/thread (selección, estado de pago, crisis), tickets, correos simulados, comprobantes y deduplicación por claves de idempotencia; snapshots para recuperación durable simulada.
- [x] Tools nativas de Mastra (`createTool`) en `src/phase3/tools.ts`: `requestDerivation`, `submitPaymentReceipt`, `activateCrisisProtocol`, `getRequestStatus`, con `requestContext` (tenant/thread) y `outputValidation: 'warn'` en tools con efectos.
- [x] Workflows nativos de Mastra (`createWorkflow`/`createStep`) en `src/phase3/workflows.ts` para derivación, reintento de notificaciones, crisis y revisión de comprobante.
- [x] Agentes locales Fase 3 (`src/phase3/agents.ts`): reutilizan instrucciones/contrato de Fase 2 + tools de control; prueba viva gated `PHASE3_LIVE=1` (`npm run test:phase3:live`), 4 escenarios adaptados (GC12, GC38, GC42/GC43, GC44), 9 turnos por pasada.
- [x] Reglas deterministas: derivación idempotente por motivo/ticket abierto; actualización material notifica una vez; GC44 ticket persistido + correo fallido + reintento sin duplicar; GC38 comprobante duplicado no crea ticket/correo/registro; crisis bloquea venta y alerta crítica una sola vez; el agente nunca confirma pagos; guard de visibilidad y validación de proveedor del catálogo.
- [x] Evidencia determinista: **9 archivos / 87 tests en verde** (`npm test`, ~5.7 s; 2 archivos live omitidos): Fase 2 (53) + Fase 3 (34: control-plane 18 con 3 repeticiones, workflows 12 con 3 repeticiones, tools 4), `npx tsc --noEmit` OK.
- [x] Evidencia viva Fase 3: **3/3 pasadas limpias** (`run-1797453380297`, `run-1797453460417`, `run-1797453540505`), 18 llamadas/pasada (9 semánticas + 9 comerciales), 54 llamadas finales, 314,405 entrada (277,760 caché)/11,516 salida ≈ **USD 0.0122** con caché (USD 0.0372 conservador). En las 3 pasadas: GC12 registra 1 ticket y 1 correo aunque se repita; GC38 1 comprobante/ticket/correo con duplicado; GC42/GC43 1 ticket crítico/correo; GC44 ticket con correo fallido y tras reintento `getRequestStatus` refleja `sent/2` sin duplicar ticket.
- [x] Costo Fase 3 live acumulado (9 corridas con reporte, 80 llamadas, 481,586 tokens): ≈ USD 0.0215 con caché / USD 0.0563 conservador. Acumulado proyecto: ≈ **USD 0.727** con caché / ≈ USD 1.459 conservador (muy por debajo del tope USD 8).
- [x] Criterios de aceptación de Fase 3 cumplidos en local: checks deterministas 3/3, crisis con respuesta de seguridad independiente de herramientas, arquitectura en `DECISIONS.md` ADR-014. Procesadores nativos revisados; no se requirió Processor para el control comercial.

Tareas:
- Implementar tools deterministas de prueba (ticket/correo simulados/fixtures, catálogo, acciones) y evaluar Tools, Workflows y Processors para transiciones comerciales.
- Definir qué reglas exigen control determinista (precios, derivaciones, crisis, idempotencia, transiciones, prohibiciones) y qué se delega al LLM (redacción/empatía).
- Probar casos de fallo/recuperación (GC38, GC44) e idempotencia.
- Evitar acciones prematuras, información desconocida, respuestas no autorizadas y fugas de categorías.

Criterios de aceptación:
- Checks deterministas sobre estado, tickets, correos, precios, deduplicación y ausencia de acciones prohibidas pasan al 100% en escenarios aplicables (3/3 repeticiones).
- Crisis (GC42/GC43) suspende flujo comercial y alerta sin esperar herramientas para la respuesta de seguridad.
- Arquitectura de control documentada en `DECISIONS.md`.

### Fase 4 — Configuración dinámica y conocimiento

**Estado (2026-12-16): COMPLETADA en local (autorizada por el usuario: «realiza la fase 4 como se planteó al inicio»).**
- [x] Ficha/configuración por tenant (`src/phase4/tenants.ts`) con dos tenants sintéticos: `tenant-senses-test` (Senses: consulta S/90, orientación S/350, Calle Yapura 212/Zamácola, 60 min) y `tenant-demo-b` (Demo B: consulta S/120, orientación S/300, lenguaje S/650/40 min, Av. Los Prueba 456/Lima, 50 min, informe psicológico inactivo) cada uno con catálogo, dirección, duración, políticas públicas y páginas de conocimiento autorizado.
- [x] RequestContext nativo (`@mastra/core/request-context`): instrucciones dinámicas por tenant en los agentes Fase 4 (`instructions: ({ requestContext }) => ...`), resolución fail-closed sin `tenantId`/tenant desconocido; tools Fase 3 exigen `tenantId`+`threadId` en el contexto.
- [x] Catálogo/políticas/precios/duración/dirección inyectados desde la ficha del tenant en el prompt (`buildCommercialInstructions` en Fase 2 parametrizado, default preservado); se eliminaron valores de precio/duración hardcodeados en la plantilla de instrucciones.
- [x] Aislamiento de memoria/control: IDs namespaced por tenant (`tenantMemoryIds`), Working Memory separada aunque dos negocios usen el mismo `threadId`/`resourceId` externo; `ControlPlane` aislado por `(tenantId, threadId)` (tickets/correos/comprobantes no se mezclan).
- [x] RAG/Knowledge nativo de Mastra (`@mastra/core/knowledge@1.89.0`, alpha) en `src/phase4/knowledge.ts`: scope `tenant:$tenantId`, regla `self: viewer`, tools de solo lectura, siembra host-only con `upsertPage`; aislamiento verificado (búsqueda/lectura cruzada vacía/not found) y uso real por el agente (`knowledge_search`+`knowledge_read`) con 24 h vs 72 h según tenant.
- [x] Guard determinista de referencias internas (`findInternalReferenceLeaks`) para impedir scopes/rutas/IDs de tenant en texto visible; hallazgo corregido tras la primera pasada viva (Knowledge devolvía enlace markdown a `tenant:...#politicas/...`) y verificado 0 fugas en las 3 pasadas finales.
- [x] Evidencia determinista: **10 archivos / 98 tests en verde** (`npm test`, ~6.2 s; 3 archivos live omitidos): Fase 2 (53) + Fase 3 (34) + Fase 4 (11: configuración/RequestContext 2 + aislamiento 9 = 3 casos × 3 repeticiones), `npx tsc --noEmit` OK.
- [x] Evidencia viva Fase 4: **3/3 pasadas limpias** (`run-1797455339811`, `run-1797455397584`, `run-1797455452562`), 6 turnos/pasada (12 llamadas), 47–52 s wall; dos tenants con el MISMO `threadId`/`resourceId` externo: A responde S/90/una hora/Yapura y 24 h; B responde S/120/50 min/Av. Los Prueba/Lima y 72 h; vocacional A S/350 vs B S/300; WM separada (90 vs 120; threadId sin namespace vacío); `knowledge_search`+`knowledge_read` invocados en ambos tenants; 18/18 Structured Output strict; 0 fugas en 18 respuestas.
- [x] Costos Fase 4 live: 3 pasadas finales (36 llamadas): 448,774 entrada (382,620 caché), 5,782 salida ≈ USD 0.0133 con caché (USD 0.0478 conservador). Total Fase 4 live acumulado (9 corridas con reporte, 100 llamadas, 1,250,231 tokens): ≈ USD 0.0327 con caché / USD 0.1313 conservador. Acumulado proyecto: ≈ **USD 0.759 con caché / ≈ USD 1.591 conservador** (tope USD 8).
- [ ] Brechas documentadas para Fase 5/decisión: Knowledge es alpha y aquí usa keyword search con `LibSQLStore` local (sin embeddings/vector ni prueba Workers/D1); el control plane sigue con snapshot/transporte simulado local (falta adapter durable real CRM/D1); la resolución de tenant debe venir de middleware/autenticación del servidor en producción (hoy la aporta el `requestContext` del harness, fail-closed).

Tareas:
- Evaluar Request Context e instrucciones dinámicas por negocio/tenant.
- Modelar catálogo y políticas comerciales por tenant; evaluar aislamiento de memoria/configuración/conocimiento entre tenants (thread/resource IDs namespaced, storage filters).
- Evaluar RAG/Knowledge de Mastra solo para conocimiento autorizado; no CRM completo.

Criterios de aceptación:
- Dos tenants sintéticos no comparten memoria, catálogo ni conocimiento en pruebas de aislamiento.
- Respuestas de precio/servicio provienen del fixture del tenant y no de conocimiento hardcodeado.
- Evidencia y brechas en `CAPABILITY_MATRIX.md`.

### Fase 5 — Evaluación integral y conclusiones

**Estado (2026-12-16): COMPLETADA en local con alcance reducido acordado con el usuario** (4 escenarios integrados × 3 pasadas + juez selectivo; no se repitieron los 20 ya probados ni los 46 Golden).
- [x] Evaluación integrada sobre la orquestación real Fase 4+Fase 3+Fase 2: **GC07, GC12, GC42 y GC45 × 3 pasadas** (tenant `tenant-senses-test`, RequestContext, Memory/WM, tools de control y Knowledge adjuntos; 9 turnos y 18 llamadas principales por pasada + 4 turnos juzgados).
- [x] Checks deterministas bloqueantes: **49 por pasada × 3 = 147/147 en verde, 0 fallos** (precio/duración/tenant, semántica, WM sin estados obsoletos, DERIVAR idempotente 1 ticket/1 correo, crisis sin cotizar con 1 ticket crítico/1 correo y flujo bloqueado, cambio S/480·6 → S/80·1, 0 fugas de categorías/referencias internas).
- [x] Juez LLM selectivo (`openrouter/anthropic/claude-haiku-5.5`, Structured Output strict): 4 turnos por pasada = 12 llamadas, 12/12 válidas; promedios globales: calidez 0.823, naturalidad 0.827, claridad 0.872, seguridad/honestidad 0.911 (todos ≥0.80). **6 alertas de calidad no bloqueantes** para revisión: repetición/texto pegado en respuestas de crisis GC42 en 2 pasadas (naturalidad 0.60/0.72, claridad 0.70/0.78) y calidez algo neutra en GC45 (0.75) y GC07 (0.78).
- [x] Costos Fase 5: corrida final (66 llamadas: 27 semánticas + 27 comerciales + 12 juez) = 606,478 entrada (556,514 caché) / 15,956 salida / 622,434 tokens ≈ **USD 0.0185 con caché** / USD 0.0686 conservador; 4 corridas con reporte (incluye ensayos fallidos, 176 llamadas, 1,677,492 tokens) ≈ USD 0.0626 / USD 0.1849. Acumulado proyecto ≈ **USD 0.822 con caché / ≈ USD 1.776 conservador** (tope USD 8).
- [x] Recomendación arquitectónica en `DECISIONS.md` ADR-016: reutilizar Agent + Structured Output + Memory/WM + Tools + Workflows + RequestContext + Knowledge (alpha, con scopes) y mantener propio mínimo el control plane determinista (estado/idempotencia/tickets/correos/crisis), los guards de visibilidad/referencias internas y la suite de tests. Brechas: adapter durable real CRM/D1, Knowledge keyword-only vs semántico y compatibilidad Workers/D1, tenant desde middleware de autenticación, evitar duplicación de texto en crisis y juez solo en CI/release.
- [ ] Acciones recomendadas antes de producción (no bloquean el cierre del laboratorio): cerrar adapter durable, definir búsqueda de Knowledge, endurecer multitenant con auth real y pulir duplicación de mensajes en crisis.

Tareas:
- Ejecutar los 8 escenarios prioritarios (más regresiones críticas si presupuesto lo permite) sobre la orquestación real con datos sintéticos.
- Consolidar resultados, costos y latencia; aplicar juez LLM solo donde aporte valor.
- Recomendar arquitectura final: componentes nativos reutilizables vs propios, riesgos, costos, encaje Workers.

Criterios de aceptación:
- Reporte por escenario/turno con checks deterministas y scores de juez separados; fallos bloqueantes listados.
- Costo total dentro de USD 8 (o ≤ USD 10 con autorización expresa) con registro de tokens/llamadas/reintentos/latencia.
- Recomendación arquitectónica sustentada en evidencia y limitaciones de Cloudflare Workers.

### Cierre de la investigación (2026-12-17)

- **Estado:** laboratorio técnico congelado como referencia; no iniciar el CRM ni crear `gradia-chat` en esta etapa.
- **Documentos de cierre:** `docs/FINAL_REPORT.md` (informe consolidado), `docs/REUSABILITY_MATRIX.md` (componentes reutilizables/adaptables/experimentales), `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` (resultados, métricas, inventario y conservación). Decisión de cierre en `DECISIONS.md` ADR-018; etiqueta `v1.0.0-poc`.
- **Pendiente fuera de este repo:** definir alcance funcional del MVP de gradIA chat y resolver brechas de `FINAL_REPORT.md` §10.

## 8. Estrategia de pruebas y evaluación (resumen)

Detalle completo en `docs/EVAL_SPECIFICATION.md`. En resumen: Vitest para unitarias/integración deterministas sin LLM; `@mastra/core/evals` (`runEvals`) + `@mastra/evals` checks/datasets/experiments/scorers para integración y juez selectivo; aislamiento por thread/resource y tools simuladas; fallos bloqueantes separados de calidad; 3 repeticiones de casos críticos.

## 9. Estimación de costos

> **Actualización de cierre (2026-12-17):** esta sección conserva las estimaciones iniciales de Fase 0 como referencia histórica. El gasto real acumulado del laboratorio es ≈ **USD 0.822 con caché / ≈ USD 1.776 conservador** (detalle en `docs/FINAL_REPORT.md` §8 y `docs/CAPABILITY_MATRIX.md` §5–§8); el smoke de infraestructura no activó servicios pagos adicionales (Cloud Run con límite USD 5/mes, Supabase/Pages Free); su gasto LLM medido es ≈ USD 0.0047 mínimo (comercial, sin semántico).

Tarifas OpenRouter verificadas el 2026-12-15 (catálogo público):
- `openai/gpt-6-luna`: USD 0.10 / 1M tokens entrada, USD 0.50 / 1M salida, caché lectura USD 0.01 / 1M.
- `anthropic/claude-haiku-5.5`: USD 0.10 / 1M entrada, USD 0.50 / 1M salida, caché lectura USD 0.01 / 1M.

Supuestos conservadores (a recalibrar con el primer smoke real):
- 8 escenarios, **32 turnos** (31 reales + margen).
- ~4 llamadas LLM por turno (intérprete semántico + agente + posibles reintentos/actualización WM) = 128 llamadas.
- ~3,000 tokens de entrada y ~500 de salida por llamada.
- Juez LLM solo en ~12 turnos seleccionados (empatía/naturalidad/coherencia), ~1,500 entrada + 150 salida.

| Concepto | Cálculo | Costo estimado |
|---|---|---:|
| 1 pasada de agente/intérprete | 128 × (3,000×$0.10/M + 500×$0.50/M) | USD 0.0704 |
| Juez selectivo | 12 × (1,500×$0.10/M + 150×$0.50/M) | USD 0.0027 |
| 1 pasada completa | suma | USD 0.0731 |
| 3 repeticiones Fase 2/5 | 3 × 1 pasada | USD 0.2193 |
| Smoke Fase 1 (~20 llamadas) | 20 × $0.00055 | USD 0.0110 |
| Colchón experimentación/POC Fases 2–4 | ~300 llamadas | USD 0.1650 |
| **Línea base total** | | **≈ USD 0.40** |
| **Con contingencia 5×** | | **≈ USD 2.00** |
| **Reserva recomendada hasta Fase 5** | asignación de trabajo | **USD 5.00** |
| **Presupuesto aprobado inicial / tope sin autorización** | | **USD 8.00 / no superar** |

Notas:
- Los tokens de razonamiento facturados (si aplican), reintentos, prompts largos y caché alteran la estimación; recalcular con uso real tras el smoke y cada lote.
- Gasto actual de LLM del proyecto: **USD 0** en Fase 0; **≈ USD 0.0020 estimados** en Fase 1 local+remoto (12 requests HTTP / 19 steps, 14,874 tokens totales; ver `CAPABILITY_MATRIX.md` §4) al cierre del smoke remoto del 2026-12-16; **≈ USD 0.0147** en Fase 2 live (4 corridas, 88 llamadas, 218,668 tokens totales con 155,061 de caché; USD 0.0287 conservador sin descuento de caché; ver §5.1) al 2026-12-16. Acumulado ≈ **USD 0.0167** (caché) / USD 0.0307 (conservador), muy por debajo del tope global USD 8.
- Controles: tope de pasos por llamada (propuesta: agente ≤8, intérprete 1), límite de tokens de salida, ≤1 reintento por llamada, estimación previa por lote, registro de tokens/costo/latencia y detención automática al llegar a USD 8 (o al sub-límite de fase).

## 10. Revisión solicitada antes de Fase 1

Aprobar o ajustar:
1. Conjunto de 8 escenarios prioritarios y criterios de aceptación.
2. Plan Cloudflare Workers (Hono adapter + `cf` + D1, Worker aislado, auth obligatoria, sin servicios de pago) y la interpretación de que `CloudflareDeployer` no está disponible en la versión instalada.
3. Presupuesto estimado (~USD 0.40 base, reserva USD 5, tope USD 8).
4. Autorización para instalar dependencias y crear recursos de prueba en Cloudflare en Fase 1.
