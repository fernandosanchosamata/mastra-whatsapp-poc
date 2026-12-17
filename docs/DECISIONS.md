# Decisiones arquitectónicas (ADR) — Mastra para gradIA chat

Registro de decisiones del laboratorio. Cada nueva decisión debe incluir contexto, decisión, consecuencias y estado; si se revierte, mantener el historial.

## ADR-001 — Preservar el baseline existente durante la investigación

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** El repositorio ya contiene un agente comercial, un Semantic Interpreter, Memoria con Working Memory Zod, tools de ejemplo (workspace/schedule/web) y storage local con observabilidad DuckDB. Hay cambios sin commitear previos a esta investigación.
- **Decisión:** No refactorizar, borrar ni sobrescribir el baseline en Fase 0. Cualquier evolución se hace de forma incremental y trazable, documentando cambios. Las tools ajenas al negocio (schedule/workspace) se consideran baseline a preservar.
- **Consecuencias:** El proyecto local actual sigue siendo la referencia; el Worker de Cloudflare se construirá como entrypoint/paquete aislado sin importar dependencias locales incompatibles.

## ADR-002 — Capacidades nativas primero

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Objetivo de determinar qué reutilizar de Mastra sin construir un producto propio prematuro.
- **Decisión:** Usar Working Memory con Zod para slot filling y Structured Output para interpretación semántica antes de considerar extractores o motores propios. Investigar Memory Extractors/Observational Memory solo si las pruebas muestran brechas.
- **Consecuencias:** Menor mantenimiento y costo; cualquier componente propio debe justificarse con evidencia en `CAPABILITY_MATRIX.md`.

## ADR-003 — Separar estado conversacional, interpretación del turno y estado comercial

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Persistir intenciones inferidas en Working Memory provoca estados desactualizados (hallazgo previo) y mezclar interpretación con estado de negocio dificulta validación determinista.
- **Decisión:** Tres responsabilidades separadas:
  1. **Estado conversacional persistente** en Working Memory (datos vigentes: servicio, categoría interna, precio, edad, preferencias, antecedentes).
  2. **Interpretación semántica del turno** mediante Structured Output Zod (intenciones múltiples, referencias, correcciones, ambigüedades) efímera por turno.
  3. **Estado comercial y reglas críticas** en capa determinista (catálogo, transiciones, tools/workflows, tickets, pagos, crisis).
- **Consecuencias:** Más claridad y verificabilidad; requiere orquestación explícita entre intérprete, agente y reglas; costos de 2+ llamadas por turno.

## ADR-004 — No persistir intenciones del turno en Working Memory

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Las intenciones son interpretación del mensaje actual y cambian por turno; conservarlas como estado persistente genera datos obsoletos.
- **Decisión:** El schema de Working Memory contiene solo estado conversacional vigente; las intenciones viven en la salida estructurada del turno.
- **Consecuencias:** Posible pérdida de contexto si no se diseña bien el contrato; se recomienda incluir referencias/ambigüedades en la salida del intérprete sin escribirlas en WM.

## ADR-005 — Evaluación determinista primero y juez LLM selectivo

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Presupuesto limitado (USD 8) y necesidad de evidencia objetiva; no evaluar con LLM lo comprobable con código.
- **Decisión:** Assertions deterministas para estado, precios, esquemas, reglas, tools y confidencialidad de categorías; juez `openrouter/anthropic/claude-haiku-5.5` solo para calidad semántica/empatía/naturalidad en subconjunto de turnos. Capacidades críticas se repiten 3 veces. Fallos bloqueantes separados de scores de calidad.
- **Consecuencias:** Menor costo, resultados reproducibles; el juez no puede "compensar" fallos bloqueantes. Detalle en `EVAL_SPECIFICATION.md`.

## ADR-006 — Cloudflare Workers vía Hono adapter + `cf` + D1 como vía principal

- **Fecha:** 2026-12-15/16 · **Estado:** Aceptada; smoke local y remoto completados (paso 1.6)
- **Contexto:** `@mastra/deployer@1.89.0` no exporta `CloudflareDeployer`; existe `@mastra/deployer-cloudflare@1.3.3` en npm (peer wrangler ^4, core >=1.86), pero no se instaló ni evaluó. La guía oficial vigente para Cloudflare usa entry Worker con Hono adapter (`@mastra/hono`), CLI `cf`, flag `nodejs_compat` y `@mastra/cloudflare-d1`. El baseline usa DuckDB, LibSQL file, workspace local y `node:url`, incompatibles con Workers.
- **Decisión:** Construir un Worker aislado (`workers/cloudflare-smoke/`) con Hono adapter + `cf` + D1, sin importar `src/mastra/index.ts` actual. Excluir DuckDB/filesystem local/LibSQL file del bundle. Proteger endpoints con autenticación y secrets. Recursos solo de prueba, sin planes de pago. No se evaluó `@mastra/deployer-cloudflare` porque el entry Worker propio permite control directo de auth/rutas y ya era la vía recomendada; queda como alternativa si se requiere automatizar el despliegue.
- **Evidencia Fase 1 local (2026-12-15):** `npm run typecheck` y `cf build` OK; `cf dev` con D1 auto-inicializado; `/api/agents` protegido (401/200); historial, Structured Output Zod strict, WM Zod scope `thread` con persistencia tras reinicio y tool calling verificados; bundle 26.2 MB sin comprimir / 6.0 MB gzip; `cf workers check` local startup 1316 ms ventana / 485 ms activo.
- **Evidencia Fase 1 remota (2026-12-16):** Worker desplegado en `https://cloudflare-smoke.fernandosanchosamata.workers.dev` con D1 `cloudflare-smoke-db` y secrets por `cf deploy --secrets-file`; upload 25,627.99 KiB / gzip 5,850.11 KiB; Worker Startup Time 194 ms (primer deploy) / 262 ms (redeploy); auth 401/200; historial (3 turnos), Structured Output (2/2), WM Zod + persistencia tras redeploy y tool calling (2 turnos) OK; `cf d1 query` mostró 1 thread / 6 messages / 0 resources; GraphQL `workersInvocationsAdaptive`: 0 errores y CPU ~2.3–565 ms por invocación (picos), P99 ~152.7 ms.
- **Consecuencias / riesgos:** Duplicación mínima de configuración del agente para el Worker; D1 no soporta observabilidad (se usa `logger: false` y métricas devueltas por `generate`); Working Memory `thread` funciona en D1, scope `resource` no probado; bundle grande y **CPU por invocación con picos > 10 ms**: el plan efectivo no quedó expuesto por la CLI, por lo que no se asume que el plan Free (10 ms CPU/request, startup 1 s) sea viable para carga sostenida; si se requiere Workers Paid, solicitar autorización expresa. Alternativas: optimizar imports/bundle, separar rutas o evaluar otro runtime/storage.

## ADR-007 — Modelos fijados y verificados en registry

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** Los IDs de modelos cambian; la skill exige verificarlos con `provider-registry.mjs` antes de usarlos. El usuario definió principal y juez.
- **Decisión:** Usar `openrouter/openai/gpt-6-luna` como modelo principal y `openrouter/anthropic/claude-haiku-5.5` como juez, verificados en registry el 2026-12-15. Registrar costo/latencia por ejecución; recalcular tarifas antes de lotes. **Actualización 2026-12-16:** el usuario descartó Gemini para el laboratorio; no se usará `gemini-2.5-flash-lite` ni comparaciones con ese modelo.
- **Consecuencias:** Si un modelo cambia de disponibilidad/precio, actualizar esta decisión y las estimaciones. Tarifas de gpt-6-luna reverificadas el 2026-12-16 vía API pública de OpenRouter: 0.10/0.50/0.01 USD por millón (entrada/salida/caché lectura).

## ADR-008 — Aislamiento multitenant como requisito de diseño (solución pendiente en Fase 4)

- **Fecha:** 2026-12-15 · **Estado:** Propuesta
- **Contexto:** El motor será multitenant (memoria, configuración, catálogo y conocimiento por negocio), y Working Memory `resource` no figura soportado en D1.
- **Decisión:** Exigir que todo acceso a memoria/configuración/conocimiento incluya identificador de tenant y namespacing de thread/resource; evaluar en Fase 4 Request Context, scopes de Memory/Knowledge y pruebas de fuga entre dos tenants sintéticos. No cerrar el diseño de aislamiento antes de esos resultados.
- **Consecuencias:** Puede requerirse capa propia de resolución de tenant/guardas; D1 podría limitar memoria resource-scoped y obligar a otra estrategia de storage.

## ADR-009 — Puertas de fase y autorización humana

- **Fecha:** 2026-12-15 · **Estado:** Aceptada
- **Contexto:** El encargo pide ejecutar únicamente Fase 0 y presentar el plan para revisión antes de Fase 1; no habilitar servicios de pago ni recursos de clientes sin autorización.
- **Decisión:** Detenerse al finalizar Fase 0. No instalar dependencias, modificar código ni desplegar hasta recibir aprobación explícita de la Fase 1 y autorización de recursos Cloudflare de prueba.
- **Consecuencias:** El progreso queda documentado en `HANDOFF.md` para que otro agente retome tras la aprobación.

## ADR-010 — Smoke Worker: inicialización perezosa por isolate, secrets por binding y auth en dos capas

- **Fecha:** 2026-12-15/16 · **Estado:** Aceptada (local y remoto)
- **Contexto:** El Worker recibe `env` por request (bindings D1/secrets) y `process.env` no es fuente fiable de secrets; inicializar Mastra en top-level con un `env` fijo impide usar bindings correctamente y agranda el costo de startup. El plan exige proteger todos los endpoints.
- **Decisión:**
  1. `createApp(env)` crea `D1Store`/`Memory`/agentes/`Mastra`/`MastraServer` y se cachea como promesa por isolate en `src/index.ts` (se resetea si falla); `/health` se atiende antes sin inicializar Mastra.
  2. El modelo usa `OpenAICompatibleConfig` con `apiKey: env.OPENROUTER_API_KEY` explícita (no `process.env`).
  3. Auth fail-closed: middleware Hono con comparación en tiempo constante para `Authorization: Bearer <SMOKE_AUTH_TOKEN>` en `/api/*` y `/smoke/*` (503 si falta secret, 401 si token inválido) **más** `SimpleAuth` en `server.auth` de Mastra. Middleware registrado antes de `server.init()`.
  4. `logger: false` y sin DuckDB/observabilidad pesada; uso de `usage`/`totalUsage`/`toolCalls`/`toolResults` de `generate` y tiempos medidos en handler.
- **Consecuencias:** Funciona en workerd local y en Cloudflare Workers con D1 remota; la inicialización ocurre en el primer request autenticado (no en `/health`), lo que se observó como primer request remoto en frío de ~17 s wall (incluye startup, init de D1 y llamada al modelo). Los siguientes requests con LLM tardaron ~5–11 s wall. La telemetría de CPU mostró picos altos (>10 ms) y 0 errores; si se requiere streaming/observabilidad, revisar `ctx.waitUntil`, storage composite/exporter y límites/plan.

## ADR-011 — Plan Free confirmado: desarrollo y pruebas en local; remoto no viable para carga sostenida

- **Fecha:** 2026-12-16 · **Estado:** Aceptada
- **Contexto:** El usuario confirmó que la cuenta Cloudflare está en **Workers Free** (10 ms de CPU por request). La medición con GraphQL `workersInvocationsAdaptive` sobre el smoke remoto mostró 31 requests, 9 (29 %) por encima de 10 ms y un máximo de **565 ms** (chat con tool calling), además de 291 ms y 156 ms en chats siguientes, 42–89 ms en Structured Output/Working Memory y 0.3–3.2 ms en `/health`/401. No hubo errores 1102 por el rollover de CPU del isolate y el bajo volumen, no porque el límite no aplique.
- **Decisión:**
  1. El Worker remoto queda como **evidencia de despliegue**, no como entorno de pruebas ni de producción; no enviarle carga sostenida.
  2. Continuar el desarrollo y las pruebas (incluida Fase 2) **en local**: `cf dev` (workerd) + D1 local en `.cloudflare/state/`, que no aplica el límite de CPU. Para lógica pura de Mastra puede usarse también el entorno Node del baseline.
  3. No optimizar el bundle de forma preventiva; si se retoma el deploy, medir primero y decidir con evidencia.
  4. Producción requerirá **Workers Paid** (USD 5/mes; 30 s CPU por invocación por defecto; USD 0.02 por millón de CPU-ms adicionales) u otro runtime. No habilitar servicios pagos sin autorización expresa.
- **Consecuencias:** El plan Free deja de ser un bloqueo para investigar (local reproduce workerd + D1), pero **no se puede prometer un deploy gratuito** ni validar límites de plataforma en local. Queda pendiente decidir el entorno de producción al cerrar Fase 5. Limpieza opcional de recursos remotos (`cloudflare-smoke`, `cloudflare-smoke-db`) solo con confirmación.

## ADR-012 — Fase 2: núcleo determinista propio mínimo, contrato semántico ampliado y WM estricta

- **Fecha:** 2026-12-16 · **Estado:** Aceptada (implementada y verificada localmente 2026-12-16)
- **Contexto:** Fase 2 requiere demostrar estado conversacional persistente, interpretación semántica multi-intención y slot filling, sin delegar reglas comerciales críticas al LLM y sin tocar el baseline. En local no aplica el límite de CPU de Workers Free.
- **Decisión:**
  1. **Fixture de catálogo/políticas sintético** en `src/phase2/fixtures/catalog.ts` con precios/sesiones de `GOLDEN_CONVERSATIONS.md` §1.1 y política determinista `selectCategory`: predeterminada `senior`; opción económica solo ante solicitud explícita y si es estrictamente más barata; mayor especialización solo ante solicitud explícita. La cotización pública excluye la categoría interna.
  2. **Guard determinista de visibilidad** (`src/phase2/guards/visibility.ts`) que detecta términos/identificadores internos (con normalización de tildes) en mensajes salientes; se aplicará como chequeo bloqueante en tests/evals.
  3. **Contrato semántico ampliado e independiente** (`src/phase2/schemas/semantic.ts`) con multi-intención, correcciones, ambigüedad, información faltante, modalidad, destinatario, crisis y referencias contextuales; se interpreta por turno y **no se persiste**. El `semanticSchema` y el `semanticAgent` del baseline permanecen sin cambios.
  4. **Working Memory Zod estricta** (`src/phase2/schemas/working-memory.ts`) con slots comerciales (servicio, categoría interna, precio, sesiones, edad, destinatario, modalidad, preferencia, antecedentes); `.strict()` rechaza `intenciones` u otras claves (ADR-004). Merge determinista propio para tests y contexto público sin categoría interna.
  5. **Tests deterministas primero** con `vitest` (devDependency fijada `5.1.2`, script `npm test`), sin llamadas LLM. Las pruebas con modelo/juez se harán después, con estimación y registro de costos por lote.
- **Consecuencias:** El núcleo comercial de Fase 2 es reproducible sin costo ni red. Se implementaron además dos agentes locales en `src/phase2/agents.ts` (intérprete semántico strict sin memoria + agente comercial con `Memory` nativa sobre `LibSQLStore` local y WM Zod scope `thread`), sin modificar el baseline ni registrarlos en `src/mastra/index.ts`. La prueba viva `tests/phase2/live/phase2-live.test.ts` (gated `PHASE2_LIVE=1`) pasó 3/3 en 5 escenarios Golden adaptados: 0 fugas internas, WM actualizada por tool y sin estados obsoletos; costo ≈ USD 0.0147 (caché) / USD 0.0287 (conservador) incluyendo un ensayo inicial. No se requiere extractor propio.

## ADR-013 — Working Memory scope `thread` para estado conversacional de Fase 2; `resource` evaluado

- **Fecha:** 2026-12-16 · **Estado:** Aceptada
- **Contexto:** Fase 2 pedía evaluar `thread` vs `resource` scope. Con `LibSQLStore` local y `workingMemorySchema`, se probaron ambos scopes de forma determinista (`tests/phase2/memory-scope.test.ts`): `thread` persiste en el hilo y no se filtra a otro hilo; `resource` persiste entre hilos del mismo recurso y se aísla entre recursos distintos (2/2 OK). En el Worker con D1 el scope `thread` ya estaba verificado; `resource` no figura soportado para D1.
- **Decisión:** Usar `scope: 'thread'` para el estado conversacional/slots comerciales de Fase 2 (una conversación = una venta en curso; evita arrastrar selección/precio entre conversaciones y mantiene compatibilidad con D1/Worker local). El scope `resource` queda disponible como opción nativa en LibSQL para datos de perfil estables a futuro (p. ej. preferencias del cliente), a evaluar en Fase 4 junto con el aislamiento multitenant.
- **Consecuencias:** El estado comercial se aísla por `threadId` + namespacing de tenant; no se comparte entre conversaciones. Si en Fase 4 se decide recordar preferencias entre hilos, se necesitará storage compatible con `mastra_resources` (LibSQL/Postgres/etc.) o un diseño separado para Workers/D1.


## ADR-014 — Fase 3: plano de control comercial determinista + Tools/Workflows nativos de Mastra

- **Fecha:** 2026-12-16 · **Estado:** Aceptada (implementada y verificada localmente 2026-12-16)
- **Contexto:** Fase 3 exige control determinista de efectos externos (tickets, correos simulados, comprobantes, crisis), idempotencia (GC38/GC44), bloqueo de acciones prohibidas y honestidad ante fallos, sin delegar estas reglas al LLM. Mastra ofrece `createTool`/`createWorkflow`/`createStep` para exponer y orquestar acciones, pero no un modelo de dominio de tickets/idempotencia/reintentos para este caso.
- **Decisión:**
  1. Crear un **plano de control determinista propio** en `src/phase3/control-plane.ts` como única fuente de verdad del estado comercial por `(tenantId, threadId)`: selección/precio, `paymentStatus`, `crisisActive`, tickets, correos simulados, comprobantes y claves de idempotencia. El LLM solo decide cuándo invocar una tool y redacta; nunca confirma pagos ni inventa efectos.
  2. Usar **Tools nativas de Mastra** (`createTool`) como interfaz segura para el agente (`requestDerivation`, `submitPaymentReceipt`, `activateCrisisProtocol`, `getRequestStatus`), con schemas Zod, `requestContext` tenant/thread, `outputValidation: 'warn'` en tools con efectos y sin aceptar datos inventados (p. ej. `purchaseKey` se deriva del estado del hilo).
  3. Usar **Workflows nativos de Mastra** (`createWorkflow`/`createStep`) para la orquestación determinista de derivación, reintento de notificaciones, crisis y revisión de comprobante; los steps delegan en el plano de control para mantener una sola implementación de idempotencia.
  4. Reglas de control: ticket abierto por `(tenant, thread, motivo)` se reutiliza; solo un `detail` material nuevo genera una notificación adicional; GC44 persiste ticket y deja correo `failed`/pendiente para reintento (verificado también vía snapshot/restore); GC38 deduplica por `(tenant, thread, purchaseKey, fingerprint)`; crisis crea un único ticket `critical` + correo prioritario, bloquea nuevas acciones comerciales y su respuesta de seguridad se compone sin depender del correo/tool.
  5. `SimulatedEmailTransport` y los snapshots en memoria son fixtures de laboratorio; no se envían correos reales ni se toca producción. No se usaron `Processors` porque no hubo brecha de filtrado/transformación evidenciada.
- **Consecuencias:** Tools y Workflows nativos son reutilizables para exponer acciones y orquestar steps; el plano de control propio es la brecha necesaria para idempotencia/estado comercial y deberá conectarse a un adapter durable real (CRM/D1) y aislamiento multitenant en Fase 4. Evidencia: 87 tests deterministas (34 de Fase 3, con 3 repeticiones de checks críticos) y 3/3 pasadas vivas de 4 escenarios (GC12/GC38/GC42-GC43/GC44), 0 fugas internas; costo Fase 3 ≈ USD 0.0215 con caché (≈ USD 0.0563 conservador).


## ADR-015 — Fase 4: configuración por tenant, RequestContext nativo y Knowledge con scopes aislados

- **Fecha:** 2026-12-16 · **Estado:** Aceptada (implementada y verificada localmente 2026-12-16)
- **Contexto:** Fase 4 pide configuración dinámica y conocimiento por negocio con aislamiento multitenant, sin hardcodear precios/servicios en el prompt y evaluando Knowledge/RAG nativo de Mastra solo para conocimiento autorizado.
- **Decisión:**
  1. **Ficha por tenant** en `src/phase4/tenants.ts` (catálogo/precios, dirección, duración, políticas públicas y páginas de conocimiento). El prompt comercial se construye desde esa ficha con `buildCommercialInstructions(options)`; `COMMERCIAL_INSTRUCTIONS` de Fase 2 conserva el comportamiento por defecto. El catálogo es la única fuente de precios; Knowledge solo aporta políticas/conocimiento autorizado, nunca tarifas.
  2. **RequestContext nativo** como fuente fail-closed de `tenantId`/`threadId`: las instrucciones del agente son función (`instructions: ({ requestContext }) => ...`), los tools Fase 3 leen tenant/thread del contexto y la resolución de tenant desconocido/ausente lanza error. En producción el `tenantId` lo fija middleware/autenticación del servidor, nunca el modelo ni el cliente.
  3. **Aislamiento por namespacing:** los IDs externos de conversación se transforman a `tenant:<id>:thread:...`/`resource:...` (Working Memory/Memory) y `ControlPlane` ya indexa por `(tenantId, threadId)`; mismo `threadId` externo en dos negocios no comparte WM, tickets, correos ni casos.
  4. **Knowledge nativo con scopes:** `@mastra/core/knowledge@1.89.0` (alpha) sobre `LibSQLStore` local, scope `tenant:$tenantId` con acceso `self: viewer`, tools solo lectura y siembra host-only (`upsertPage`); los scopes del run los pasa el servidor al agente (`scopes: [tenantScope(tenantId)]`). Sin embeddings/vector en esta fase (búsqueda keyword). Se añade guard `findInternalReferenceLeaks` para no exponer refs/scopes/IDs internos al cliente.
  5. **Procesadores:** no se usó un Processor nativo para el control; se revisó la API y se mantuvo el guard determinista como parte del pipeline de prueba/validación. Si en Fase 5 se requiere redacción automática en producción, evaluar un outputProcessor sobre la misma regla.
- **Consecuencias:** Dos tenants sintéticos no comparten memoria, catálogo, control comercial ni conocimiento (determinista 3/3 y vivo 3/3 con el mismo threadId externo; 0 fugas). Brechas documentadas: Knowledge alpha y keyword-only con LibSQL local sin verificar Workers/D1; control plane aún con snapshot/transporte simulado (falta adapter durable real CRM/D1); resolución del tenant depende del `requestContext` del servidor en producción. Evidencia: 98 tests deterministas (11 de Fase 4) y viva Fase 4 (36 llamadas finales; costo Fase 4 ≈ USD 0.0327 con caché / ≈ USD 0.1313 conservador).


## ADR-016 — Conclusiones Fase 5: arquitectura híbrida recomendada (nativo Mastra + control plane propio mínimo)

- **Fecha:** 2026-12-16 · **Estado:** Aceptada (evaluación integrada completada en local)
- **Contexto:** Fase 5 evaluó la orquestación real (Fase 2+3+4) con alcance reducido acordado: GC07, GC12, GC42 y GC45 × 3 pasadas + juez selectivo `claude-haiku-5.5`. Los checks deterministas pasaron 147/147; el juez dio promedios ≥0.82 por criterio con 6 alertas de calidad no bloqueantes (repetición/texto pegado en crisis GC42 en 2 pasadas y calidez neutra en GC45/GC07).
- **Decisión / recomendación:**
  1. **Reutilizar capacidades nativas de Mastra:** `Agent` con instrucciones dinámicas por `RequestContext`, Structured Output strict para intérprete semántico y juez, `Memory` + Working Memory Zod scope `thread`, `createTool` para efectos simulados, `createWorkflow`/`createStep` para derivación/reintento/crisis/revisión de comprobante, `RequestContext` fail-closed por tenant y `Knowledge` con scopes `tenant:$tenantId` para conocimiento autorizado.
  2. **Mantener código propio mínimo donde Mastra no cubre el dominio:** `ControlPlane` determinista (estado comercial por tenant/thread, idempotencia, tickets/correos simulados, comprobantes, crisis, snapshot/restore), guards de visibilidad de categorías internas y de referencias internas de Knowledge/tenant, suites deterministas de Fase 2/3/4 y evaluación reproducible.
  3. **Juez LLM solo selectivo:** usarlo para calidad conversacional/empatía/honestidad en turnos elegidos y en CI/release, nunca para precios, estado, conteo de tickets/correos ni fugas literales; separar sus scores/alertas de los fallos bloqueantes.
  4. **Antes de producción (brechas):** adapter durable real del control plane (CRM/D1), decidir y probar Knowledge semántico/vectorial vs keyword-only y compatibilidad Workers/D1, resolver `tenantId` desde middleware/autenticación del servidor, pulir duplicación de texto en respuestas de crisis (procesador/prompt) y ampliar cobertura Golden solo si aporta valor (quedan 26 de 46 sin prueba viva).
- **Consecuencias:** la arquitectura recomendada combina Mastra nativo para el flujo conversacional/orquestación con un núcleo comercial determinista propio; el costo total del laboratorio queda ≈ USD 0.822 con caché (≈ USD 1.776 conservador) frente al tope USD 8, con evidencia reproducible para decidir implementación de producción.

## ADR-017 — Conclusiones smoke de infraestructura: Cloud Run + Supabase (Session Pooler TLS) + Cloudflare Pages + Mastra

- **Fecha:** 2026-12-16/17 · **Estado:** Aceptada (smoke ejecutado local + remoto)
- **Contexto:** Validar la infraestructura candidata de gradIA chat con una app mínima que reutiliza Semantic Interpreter, Structured Output, agente comercial, Memory/WM, tools/workflows, RequestContext y control plane, sobre Cloud Run + Supabase + Cloudflare Pages y datos sintéticos.
- **Decisión / hallazgos:**
  1. **Backend en Cloud Run** con Docker multi-stage, Node 24, Hono + `@mastra/hono`, `PostgresStore`/`PgVector` (`@mastra/pg@1.40.1`), Secret Manager y cuenta de servicio mínima. Configuración 1 vCPU/512MiB/min0/max2/conc5/120s verificada; presupuesto USD 5/mes con alertas configurado por el usuario.
  2. **Supabase:** usar Publishable/Secret Keys nuevas; `DATABASE_URL` de Session Pooler 5432 con TLS validado contra la CA pública `prod-ca-2021.crt` (versionada en el backend). Pasar parámetros explícitos a `pg` (host/puerto/usuario/password/ssl) en vez de `connectionString`, porque `pg-connection-string` puede sobrescribir `ssl` con `false` si el URL no trae `sslmode`. El backend filtra siempre por tenant y valida propiedad del hilo; RLS queda como defensa en profundidad. Migraciones/RLS/Storage/pgvector versionados y aplicados con Supabase CLI (`db push --remote=<DATABASE_URL>`); seed sintético con 2 usuarios/membresías/archivos/documentos.
  3. **Conocimiento:** `openai/text-embedding-3-small` (1536 dims) funciona vía endpoint OpenAI-compatible de OpenRouter (`/api/v1/embeddings`) con la key existente, aunque no figure en `/api/models`; se usa `PgVector` con filtro `tenantId` obligatorio y verificación post-filtro. Si falla el proveedor, la búsqueda queda deshabilitada (503) sin reemplazarse por datos falsos.
  4. **Cloudflare Pages:** proyecto independiente `gradia-smoke-web` creado con `cf pages create`; el deploy se hizo con `npx wrangler@4 pages deploy` usando el OAuth de `cf` porque `cf pages deploy` indica que Pages legacy ya no está soportado en esa CLI (recomienda `cf deploy`/Workers Static Assets para el futuro). CORS restringido al dominio Pages.
  5. **Resultado:** 49/49 checks integrales contra remoto y 6/6 checks de persistencia tras nueva revisión; concurrencia y hasta 2 instancias; latencias/costos/recursos registrados en `docs/INFRASTRUCTURE_SMOKE_RESULTS.md`. La infraestructura es viable para el smoke; antes de producción quedan decisiones de escalado/costos, prueba de navegador/carga, y eventual migración de Pages legacy a la vía vigente.
- **Consecuencias:** Se crearon únicamente recursos del smoke en `gradia-smoke`/`senses-smoke`/`gradia-smoke-web`; no se tocaron recursos de clientes ni se activaron servicios pagos adicionales. Cualquier nuevo recurso o ajuste de billing requiere autorización.

## ADR-018 — Cierre de la investigación y congelamiento del laboratorio (`v1.0.0-poc`)

- **Fecha:** 2026-12-17 · **Estado:** Aceptada (cierre técnico-documental)
- **Contexto:** Fases 0–5 y Smoke de infraestructura completados; el objetivo era determinar viabilidad técnica y componentes reutilizables, no construir el producto. El siguiente paso acordado es definir el alcance funcional del MVP de gradIA chat fuera de este repositorio.
- **Decisión:**
  1. **Congelar el laboratorio** `mastra-whatsapp-poc` como referencia técnica versionada; etiquetar `v1.0.0-poc` y no agregar nuevas funcionalidades comerciales en este repositorio.
  2. **No iniciar el CRM ni crear `gradia-chat`** en esta etapa; no refactorizar hacia la arquitectura definitiva aquí.
  3. Mantener la documentación de cierre como fuente de verdad: `docs/FINAL_REPORT.md` (informe consolidado), `docs/REUSABILITY_MATRIX.md` (clasificación de componentes), `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` (resultados/inventario del smoke) y documentos existentes actualizados.
  4. **No confundir viabilidad técnica con preparación para producción:** las brechas de `FINAL_REPORT.md` §10 deberán resolverse durante el desarrollo del producto; los recursos del smoke pueden conservarse temporalmente como laboratorio con límites de costo o eliminarse solo con autorización.
- **Consecuencias:** El repositorio queda listo para consulta/migración selectiva; cualquier trabajo posterior en `gradia-chat` debe partir del alcance funcional del MVP y de la matriz de reutilización, con pruebas E2E/carga/seguridad y autorización para servicios pagos.
