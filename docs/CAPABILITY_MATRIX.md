# Capability Matrix — Mastra para gradIA chat

**Versión:** 1.2 · **Fecha:** 2026-12-15/16 · **Fase:** 1 completada con smoke local y remoto (Worker desplegado en Cloudflare + D1 remota); riesgos de CPU/plan y observabilidad documentados.

Estados: `Nativa` (existe en Mastra), `Nativa condicionada` (existe pero depende de adapter/configuración), `Pendiente de verificar`, `No disponible en versión instalada`, `Desarrollo propio` (solo si se evidencia brecha).

## 1. Matriz de capacidades

| Capacidad | Estado | Evidencia (versión documentada) | Uso previsto en gradIA | Limitaciones / riesgos | ¿Necesita desarrollo propio? | Fase |
|---|---|---|---|---|---|---|
| **Conversation History** (`Memory` message history) | Nativa (verificada en Workers/D1 local y remoto) | `@mastra/core@1.89.0` / `@mastra/memory@1.44.0`; smoke Fase 1: 2 hilos locales y 1 hilo remoto con 3 turnos, recuerdo de nombres y corrección de servicio; persistió tras reiniciar `cf dev` y tras redeploy remoto | Contexto conversacional por hilo | Se pierde información cuando los mensajes salen del historial recuperado (hallazgo manual previo no reproducido aún); configurar `lastMessages` (smoke: 20)/retención; D1 limita filas a 1 MiB | No, salvo política de retención/resumen si las pruebas lo exigen | 2 |
| **Working Memory — schema Zod** | Nativa condicionada (verificada en Workers/D1 local y remoto, scope `thread`) | `docs-memory-working-memory.md`; smoke Fase 1: schema `{servicioActual?, edadPaciente?, motivosConsulta?}`, actualización vía tool `updateWorkingMemory` (merge) y vía `memory.updateWorkingMemory` directo; rechazo Zod 400 de payload inválido; lectura tras reinicio local y tras redeploy remoto | Slot filling y estado conversacional persistente (servicio, categoría interna, precio, edad, preferencias, antecedentes) | Semántica merge/array puede dejar estados obsoletos; corrección de campos debe probarse en Fase 2; valida estructura, no verdad semántica; en scope `thread` se guarda en metadata de la thread (D1), requiere que la thread exista para escritura directa | No mientras cumpla criterios; no implementar extractor propio preventivamente | 1, 2 |
| **Working Memory — scope resource** | Pendiente de verificar (no probado en smoke) | Docs listan soporte en libSQL, PostgreSQL, OracleDB, Upstash, MongoDB (no D1); smoke Fase 1 solo usó scope `thread` | Posible memoria entre hilos por usuario/tenant | Incompatibilidad probable con D1; `mergeWorkingMemory` atómico solo en adaptadores soportados; aislamiento multitenant requiere namespacing y pruebas | Solo si se requiere y se elige adapter compatible | 4 |
| **Memory Extractors / Observational Memory** | Pendiente de verificar / diferida | Documentación embebida `docs-memory-observational-memory.md`; extractores a confirmar en API instalada | Solo si WM/Historial no cubren necesidades | Mayor complejidad/costos; no investigar salvo brecha evidenciada | A determinar | 2 |
| **Structured Output (Zod, strict)** | Nativa (verificada en Workers local y remoto) | `docs-agents-structured-output.md`; smoke Fase 1: `semanticSchema` Zod strict validó 2/2 local y 2/2 remoto (enum de intenciones múltiples), `errorStrategy: 'strict'` | Contrato semántico del turno: múltiples intenciones normalizadas, sin persistirlas en WM | Valida forma, no corrección semántica; enum actual insuficiente para contexto/correcciones; `strict` puede fallar y requiere manejo de error | Ampliar schema/instrucciones (configuración, no motor propio) | 1, 2 |
| **Agentes / Semantic Interpreter separado** | Nativa | Baseline `agent.ts` y `semantic-agent.ts` | Separar redacción comercial del intérprete semántico | Dos llamadas LLM por turno incrementan costo/latencia; coordinar contratos; no exponer razonamiento | Orquestación liviana propia si hace falta | 1, 2 |
| **Tool Calling** | Nativa condicionada (verificada en Workers local y remoto) | Docs `docs-agents-tools.md`; smoke Fase 1: `createTool` `lookup_test_price` invocada correctamente (consulta S/80, evaluación S/480) en 3 turnos locales y 2 remotos; también tool nativa `updateWorkingMemory` | Tools deterministas de catálogo, tickets, correos simulados, revisión de pago, crisis | El modelo puede omitir o llamar mal una tool; efectos externos requieren idempotencia; en smoke el agente llamó `updateWorkingMemory` incluso cuando el valor no cambió (costo extra de step) | Tools de dominio y adaptadores CRM/email (con mocks) | 1, 3 |
| **Tools** | Nativa | Docs de tools y baseline `schedule-tools.ts` | Consultas de catálogo/precio, derivaciones, registro de preferencias, acciones prohibidas | Tool calling no es suficiente para reglas críticas; validar entradas y autorización en código | Implementación de tools comerciales (capa propia) | 3 |
| **Workflows** | Nativa | Docs `docs-workflows-*.md` | Transiciones comerciales deterministas, derivación con reintento, escalamiento crítico | Durabilidad/estado en Workers depende de storage; evitar workflows largos si D1/CPU limitan; diseñar pasos idempotentes | Pasos/workflows comerciales propios | 3 |
| **Processors / Guardrails** | Nativa | Docs `docs-agents-processors.md`, `docs-agents-guardrails.md`; baseline observabilidad usa `SensitiveDataFilter` | Filtros de entrada/salida, bloqueo de categorías internas, control de tokens, protección de datos | No sustituye reglas deterministas de negocio; orden y compatibilidad con streaming a verificar | Reglas/políticas propias si los processors nativos no cubren | 3 |
| **Request Context / instrucciones dinámicas** | Nativa | `docs-server-request-context.md` (valores por request en agents/tools/workflows; distinto de memoria) | Configuración por negocio/tenant, modelo, catálogo, instrucciones dinámicas | Aislamiento real depende de que cada capa use el contexto y no estado global; validar fugas entre tenants | Configuración y ensamblado por tenant | 4 |
| **Catálogo y políticas comerciales** | Desarrollo propio (dominio) | `GOLDEN_CONVERSATIONS.md` §1.1/§1.2 | Precios, variantes activas, reglas de elegibilidad, cuotas, datos bancarios autorizados | No es capacidad de Mastra; debe ser fuente única determinista y aislada por tenant | Sí (fixtures/datos + acceso validado) | 3, 4 |
| **Estado comercial y reglas críticas** | Desarrollo propio (dominio) | Golden §4.2: acciones prohibidas, crisis, derivaciones, idempotencia | Evitar acciones prematuras, precios inventados, doble ticket/correo, cobros en crisis | No delegar exclusivamente al LLM; requiere máquina de estados/reglas y tests deterministas | Sí (dominio, fuera del LLM) | 3 |
| **Knowledge / RAG** | Nativa condicionada | Docs `docs-knowledge-overview.md`, `docs-knowledge-search.md`, `docs-knowledge-scopes-and-access.md` | Recuperar conocimiento autorizado por negocio (duración, horarios, condiciones) | No usar para precios/reglas críticas si el catálogo estructurado basta; aislamiento por tenant y costo de embeddings/infra en Workers a evaluar | Solo si hay conocimiento no estructurado que lo justifique | 4 |
| **Storage D1 (Cloudflare)** | Nativa condicionada (verificada en Workers/D1 local y remoto) | `@mastra/cloudflare-d1@1.5.4`; smoke Fase 1: `D1Store({ id, binding: env.DB })` auto-inicializó tablas `mastra_*`; 2 threads / 8 messages en local y 1 thread / 6 messages en remoto persistidos tras reinicios/redeploy; `/smoke/storage` y `cf d1 query` verificaron datos | Persistencia de memoria/estado en Workers | D1 no almacena trazas; dominio observabilidad no soportado; límite de fila 1 MiB; CPU de D1/consulta incluida en CPU del Worker; no confundir con LibSQL/DuckDB | Adaptador/worker config propio; evaluar necesidad de storage externo | 1 |
| **Observability (trazas, métricas, costos)** | Nativa condicionada (no configurada en Workers) | `@mastra/observability@1.25.1`; baseline con `DuckDBStore` + exporters + `SensitiveDataFilter`; docs `@mastra/cloudflare-d1` confirman que D1 no soporta dominio observabilidad | Medir tokens, costo, latencia, tool calls y evidencia de evals | DuckDB y archivo local no compatibles con Workers; D1 no guarda trazas; smoke usa `logger: false` y telemetría devuelta por `generate` (`usage`/`totalUsage`, `toolCalls`, latencia medida en handler); CPU remota se consultó con GraphQL `workersInvocationsAdaptive` (0 errores; picos de CPU); opciones: composite storage/exporter externo | Configuración por entorno; posible exporter propio si se requiere | 1, 5 |
| **Evals nativas** | Pendiente de instalar | `@mastra/core@1.89.0` incluye `runEvals` (`@mastra/core/evals`); `@mastra/evals@1.10.14` (checks, scorers, datasets, experiments); `docs-evals-*.md` | Assertions deterministas, multi-turno, datasets/experimentos, juez selectivo | Paquetes no instalados; `@mastra/evals` peer `@mastra/core >=1.0` ok; juicios prebuilt leen solo último turno; multi-turno requiere scorer específico/custom; D1 no apto para datasets/experimentos (usar local) | No; usar nativo + Vitest para unitarias/integración | 2–5 |
| **Multi-turn evals** | Nativa | `docs-evals-multi-turn.md` (`runEvals` con `inputs`, thread compartido, memoria requerida) | Reproducir conversaciones Golden secuencialmente por turno | `run.input` es solo primer turno; scorers prebuilt de juez evalúan último turno; usar checks y custom/multi-turn judge | Definir dataset/scorers Golden (configuración) | 2–5 |
| **Datasets / Experiments** | Nativa condicionada | `docs-evals-datasets.md`, `docs-evals-experiments.md` (requieren dominio `datasets`/`experiments` en storage) | Versionar casos Golden, comparar modelos/prompts y guardar resultados | Requiere storage que soporte dominios (LibSQL local ok; D1 a verificar); ejecutar en local/CI, no necesariamente en Worker | Carga/versionado propio de escenarios si se prefiere Vitest | 5 |
| **CloudflareDeployer** | No exportado por `@mastra/deployer@1.89.0`; paquete separado no evaluado | `@mastra/deployer@1.89.0`: sin export `CloudflareDeployer` en `dist/*.d.ts`; existe `@mastra/deployer-cloudflare@1.3.3` en npm (peer wrangler ^4, core >=1.86) pero no se instaló/evaluó; vía elegida Hono + `cf` + D1 | Despliegue Workers | Si se requiere automatización de deployer, evaluar el paquete separado; no asumir compatibilidad con API antigua | Entry Worker + config Cloudflare propios | 1 |
| **Hono adapter (`@mastra/hono`)** | Nativa (verificada en Workers local y remoto) | `@mastra/hono@1.7.31` + `hono@4.13.27`; smoke Fase 1: `MastraServer({ app, mastra })` con init perezoso por isolate; `/api/agents` 401 sin/invalid token y 200 con token en local y remoto; deploy `cf` OK | Servidor Mastra en Worker | Requiere `hono@4` (no 5); auth obligatoria antes de exponer endpoints; middleware debe registrarse antes de `server.init()`; bundle grande (26.2 MB sin comprimir / 6.0 MB gzip); primer request remoto en frío ~17 s wall | Entrypoint Worker propio mínimo | 1 |
| **Workspace / LocalSandbox / LocalFilesystem / DuckDB / LibSQL file** | No compatible con Workers | Baseline `agent.ts` e `index.ts` usan filesystem local, `node:url`, DuckDB y `file:./mastra.db` | Solo entorno local de desarrollo | Filesystem efímero en Workers; bindings nativos no disponibles; deben excluirse del bundle del Worker | Aislar agente/instancia para Worker o refactorizar en fase posterior | 1 |
| **Aislamiento multitenant** | Pendiente de verificar | Memory scopes por `resource`/`thread`; `RequestContext`; Knowledge scopes (`docs-knowledge-scopes-and-access.md`) | Separar memoria, configuración y conocimiento por negocio | No es automático: requiere diseño de IDs namespaced, verificación de filtros y tests de fuga; D1 limita scope resource WM | Capa de resolución de tenant y guardas propias | 4 |
| **OpenRouter como modelo** | Nativa condicionada (verificada en Workers local y remoto) | Registry skill valida `openrouter/openai/gpt-6-luna` y `openrouter/anthropic/claude-haiku-5.5`; smoke Fase 1: `openrouter/openai/gpt-6-luna` con `apiKey` explícita desde binding respondió 7 solicitudes HTTP locales (11 steps) y 5 remotas (8 steps) | Modelo principal y juez | Streaming/timeouts remotos: sin streaming en smoke; latencias wall 5–17 s; costos/reintentos a registrar; no usar `process.env` para secrets en Workers | No | 1 |

## 2. Hallazgos manuales previos (a reproducir en Fases 1–2, no evidencia concluyente)

| Hallazgo reportado | Estado | Cómo se validará |
|---|---|---|
| Conversation History mantiene contexto pero pierde información fuera del historial recuperado | Pendiente de reproducir | Test multi-turno con mensajes fuera de ventana; snapshot de estado/recuerdo esperado |
| Working Memory da persistencia, recuperación e inyección automática | ✅ Reproducido localmente (Fase 2, LibSQL + Zod) | Multi-turno con `updateWorkingMemory` por tool (en las 3 pasadas finales, 50/66 turnos invocaron la tool y conservaron/actualizaron WM); scope `thread` y `resource` verificados con aislamiento determinista (`tests/phase2/memory-scope.test.ts`); falta repetir persistencia tras reinicio de proceso en Fase 2 |
| GPT-6 Luna logra Slot Filling, correcciones y actualizaciones con WM + Zod | ✅ Reproducido localmente (3/3 pasadas finales) | 8 escenarios Golden (extractos GC01/GC04/GC07/GC11/GC26/GC42/GC45/GC46), 22 turnos por pasada, checks deterministas sobre schema semántico, texto visible (guard), respuesta y WM; ver §5.1 |
| Gemini 2.5 Flash Lite presenta inconsistencias en `updateWorkingMemory` | Descartado por decisión del usuario (2026-12-16) | Gemini no se usará en el laboratorio; solo `openrouter/openai/gpt-6-luna` (principal) y `openrouter/anthropic/claude-haiku-5.5` (juez). No requiere reproducción |
| Persistir intenciones de cada turno en WM provoca estados desactualizados | Decisión ya adoptada (ADR-004) | Schema WM `.strict()` rechaza `intenciones` (test determinista); las pasadas reales no persistieron intenciones y los cambios de servicio/precio no dejaron valores obsoletos |
| Structured Output con Zod permite múltiples intenciones y contratos normalizados | ✅ Reproducido localmente (3/3 pasadas finales) | Contrato ampliado strict válido en 66/66 llamadas semánticas reales (22 turnos × 3 pasadas finales); multi-intención, correcciones, referencias contextuales y crisis observadas; ver §5.1 |
| Existe agente comercial y Semantic Interpreter registrados | Verificado en código | `src/mastra/agents/agent.ts`, `semantic-agent.ts`, `src/mastra/index.ts` |

## 3. Brechas que probablemente requerirán desarrollo propio (a confirmar)

1. **Datos y reglas comerciales del dominio**: catálogo, políticas, fixtures, estados comerciales, derivaciones, idempotencia, crisis y privacidad de categorías.
2. **Orquestación determinista** entre intérprete semántico, agente y acciones comerciales (aunque use Workflows/Tools/Processors nativos).
3. **Capa de aislamiento multitenant** (resolución de tenant, namespacing, configuración dinámica y verificación de no fuga).
4. **Entrypoint/configuración Cloudflare Workers** (Worker Hono, D1, auth de endpoints, secrets, observabilidad compatible).
5. **Adaptadores de integración** CRM/email/tickets simulados primero, reales después (fuera de este laboratorio).

> Regla: si una capacidad nativa cumple los criterios de aceptación en pruebas repetidas, no se implementa componente propio equivalente.

## 4. Evidencia Fase 1 — smoke local y remoto en Worker (2026-12-15/16)

Entorno: `workers/cloudflare-smoke/` aislado del baseline; Node `24.22.1`, dependencias `@mastra/core@1.89.0`, `@mastra/hono@1.7.31`, `@mastra/memory@1.44.0`, `@mastra/cloudflare-d1@1.5.4`, `hono@4.13.27`, `zod@4.6.7`, `cf@1.0.0-beta.21`. Datos y threads sintéticos. Smoke local con `cf dev` (workerd + D1 local en `.cloudflare/state/`) y smoke remoto con Worker desplegado en `https://cloudflare-smoke.fernandosanchosamata.workers.dev` + D1 remota `cloudflare-smoke-db` (UUID `11124ca5-c7af-4d05-9beb-10b0a17fbf25`). Secrets cargados por `cf deploy --secrets-file` desde `.dev.vars` local, nunca impresos ni commiteados.

| Prueba | Resultado | Evidencia reproducible |
|---|---|---|
| Auth fail-closed | OK | `/health` 200 público; `/api/agents` sin token 401, token inválido 401, token válido 200; `/smoke/storage` sin token 401, válido 200. Middleware Hono + `SimpleAuth` en `server.auth`. |
| Conversation History | OK (2 hilos, 2+ turnos) | Hilo `smoke-hist-1`: turno 2 devolvió "Ana" recordado del turno 1. Hilo `smoke-hist-2`: turno 2 devolvió "Te llamas Luis y la consulta normal cuesta S/ 80 PEN" tras cambio de evaluación a consulta. |
| Persistencia tras reinicio | OK | Se detuvo y reinició `cf dev`; `GET /smoke/storage` mostró `mastra_threads=2`, `mastra_messages=8`; WM de ambos hilos se leyó intacta; turno 3 del hilo 2 devolvió "Consulta normal; Luis." |
| Structured Output Zod strict | OK (2/2) | `POST /smoke/structured`: objeto válido con intenciones múltiples (`['saludar','consultar_precio','consultar_disponibilidad','agradecer']` y `['saludar','consultar_disponibilidad','consultar_duracion','consultar_precio','agradecer','despedirse']`), `validationError: null`. |
| Working Memory Zod scope `thread` | OK | Tool `updateWorkingMemory` actualizó `servicioActual` (`consulta` → `evaluacion`; corrección a `consulta normal`); `POST /smoke/working-memory` escribió `{servicioActual:'evaluacion', edadPaciente:9, motivosConsulta:['dificultades escolares']}` y se leyó igual; payload con `edadPaciente:'nueve'` rechazado 400 por Zod; persistió tras reinicio. |
| Tool Calling | OK (3 turnos) | `lookup_test_price` invocada con `{servicio:'consulta'}` → `{precio:80, moneda:'PEN'}` y `{servicio:'evaluacion'}` → `{precio:480, moneda:'PEN'}`; el texto final usó el resultado. |
| D1Store | OK local | Auto-creó tablas `mastra_*` (threads, messages, resources, scorers, workflows, fences, background_tasks); consultas D1 vía binding funcionaron; sin trazas (dominio observabilidad no soportado por D1). |
| Límites / rendimiento | Local + remoto | Bundle local: 54 archivos, 26,243,032 bytes sin comprimir (~26.2 MB), 5,990,487 bytes gzip (~6.0 MB); `cf workers check` local: ventana startup 1316 ms, activo 485 ms, GC 39 ms. Remoto: upload 25,627.99 KiB / gzip 5,850.11 KiB; Worker Startup Time 194 ms (primer deploy) / 262 ms (redeploy); latencia wall con LLM 5.0–17.1 s (frío ~17.1 s); `cf dev` listo en ~19 s (tooling local, no startup del Worker). |
| CPU / plan Cloudflare | **No-go para carga sostenida (plan Free confirmado, 2026-12-16)** | Límites Free: 100,000 req/día, **10 ms CPU/request**, 128 MB, 50 subrequests, startup 1 s, Worker 64 MiB. GraphQL `workersInvocationsAdaptive` del smoke: 31 requests, 0 errores, ~1.26 s de CPU total; **9 requests (29 %) superaron 10 ms**, máximo **565 ms** (detalle en §4.2). No hubo `exceededCpu`/1102 por el rollover de CPU del isolate y el bajo volumen, no porque el límite no aplique. Para producción se requiere Workers Paid (30 s CPU/invocación; USD 5/mes + USD 0.02/M CPU-ms) u otro runtime. No se habilitaron servicios pagos. |
| Costo LLM Fase 1 | ~USD 0.0020 | 12 requests HTTP con LLM (7 local + 5 remotos) / 19 steps del modelo: 13,527 tokens entrada + 1,347 salida (14,874 totales) al 0.10/0.50 USD por millón; muy por debajo del tope de fase (USD 0.50) y global (USD 8). |

### 4.1 Smoke remoto (2026-12-16, cuenta propia autorizada)

| Prueba | Resultado | Evidencia |
|---|---|---|
| Deploy | OK | `cf deploy` subió `cloudflare-smoke` (versión `68d0da3c…` y redeploy `7f09837e…`); URL workers.dev activa; D1 `cloudflare-smoke-db` dedicada. Upload 25,627.99 KiB / gzip 5,850.11 KiB; **Worker Startup Time 194 ms** (primer deploy) y **262 ms** (redeploy). |
| Auth | OK tras redeploy | `/health` 200; `/api/agents` 401/401/200 (sin/invalid/válido); `/smoke/storage` 401/200. |
| Conversation History | OK (3 turnos) | `remote-hist-1`: turno 2 recordó “Carla”; tras redeploy, turno 3 respondió “Evaluación, 9 años, Carla.” |
| Structured Output | OK (2/2) | Intenciones válidas: `['saludar','consultar_precio','consultar_disponibilidad','agradecer']` y `['saludar','consultar_duracion','solicitar_pago','despedirse']`. |
| WM Zod + persistencia | OK | Tool `updateWorkingMemory` actualizó servicio; escritura directa `{servicioActual:'evaluacion', edadPaciente:9, motivosConsulta:[...]}`; payload inválido 400; WM intacta tras redeploy. |
| Tool Calling | OK (2 turnos) | `lookup_test_price` devolvió evaluación 480 PEN y se usó en la respuesta; `updateWorkingMemory` invocada. |
| D1 | OK | `cf d1 query` directo: tablas `mastra_*` creadas; 1 thread / 6 messages / 0 resources; `_cf_KV` interna excluida de `/smoke/storage` (el filtro inicial causaba 500 y se corrigió). |
| Errores | 0 en métricas consultadas | GraphQL `workersInvocationsAdaptive`: `errors: 0`, requests success. CPU por invocación 0.3–565 ms (detalle en §4.2); **plan Free confirmado por el usuario (2026-12-16)**, por lo que los picos >10 ms no son viables de forma sostenida aunque el smoke no devolviera 1102 (rollover + bajo volumen). |

### 4.2 CPU por request observado (GraphQL)

Fuente: `workersInvocationsAdaptive` (script `cloudflare-smoke`, ventana 2026-12-15 23:30 → 2026-12-16 03:00 UTC). `cpuTime` se reporta en microsegundos; aquí se convierte a ms. Con 1 request por bucket el valor es exacto; con varios, los percentiles son aproximados (reservoir sampling). **31 requests, 0 errores, ~1.26 s de CPU total.**

| Bucket UTC | Requests | CPU p50 | CPU p90 / máx | Lectura |
|---|---|---|---|---|
| 00:40:00 | 5 | 3.5 ms | 152.7 ms | Ráfaga inicial: `/health` + 401/401 + primer 200 (init perezoso de Mastra/D1/Memory) + 401 |
| 00:40:10 | 1 | 2.3 ms | 2.3 ms | Request barato |
| 00:40:19 | 1 | **565.1 ms** | **565.1 ms** | Chat con tool calling (3 steps) |
| 00:40:38 | 1 | 56.5 ms | 56.5 ms | Structured Output |
| 00:40:48 | 1 | 2.4 ms | 2.4 ms | Request barato |
| 00:40:55 | 1 | 88.5 ms | 88.5 ms | Structured Output |
| 00:41:02 | 1 | 42.2 ms | 42.2 ms | Lectura de Working Memory (D1) |
| 00:41:08–09 | 2 | 3.2–9.3 ms | 9.3 ms | `/api/agents` con token |
| 00:41:55 | 1 | 155.6 ms | 155.6 ms | Chat con historial |
| 00:41:59 | 1 | 291.3 ms | 291.3 ms | Chat/Structured con 2 subrequests |
| 00:43:45–46 | 6 | 0.3–1.0 ms | 11.3 ms | Auth/health posteriores (JIT tibio) |
| 00:53:30 | 10 | 2.3 ms | 2.3 ms | Checks de auth tras redeploy |

Derivados: **9 de 31 requests (29 %) superaron los 10 ms**; las 5 llamadas reales al agente suman ~1.16 s (~231 ms de CPU promedio) y el peor caso fue **565 ms (56× el límite Free)**. Incluso el camino barato consume: `/health` y 401, 0.3–3.2 ms (3–32 % del presupuesto Free); `/api/agents`, ~9.3 ms (93 %). No se registraron errores ni `exceededCpu`: el límite Free no se disparó por el rollover de CPU del isolate y el bajo volumen del smoke, no porque no aplique.

**Estado 1.6:** completado. **Plan Free confirmado por el usuario (2026-12-16)**: el smoke remoto valida funcionalidad en ráfaga, pero la CPU medida (9/31 requests >10 ms, máx. 565 ms) invalida el deploy remoto para carga sostenida. Decisión (ADR-011): continuar el desarrollo y las pruebas en local (`cf dev` + D1 local); producción requerirá Workers Paid (autorización expresa) u otro runtime. Riesgos restantes: scope `resource` de WM no probado, observabilidad persistida no soportada por D1.

**Limpieza remota (2026-12-16):** eliminados `cloudflare-smoke` y la D1 `cloudflare-smoke-db` con confirmación del usuario (`cf workers delete cloudflare-smoke --force`; `cf d1 delete <uuid> --force`). Verificado con `cf workers list` y `cf d1 list`: solo permanecen los recursos preexistentes (`sensespsicologos`, `wa-sensespsicologos`, `wa-eraldo`, `saas-asistente-pilot`; `saas_asistente_pilot`, `senses_bot_db`, `horizontes_bot_db`), intactos.

## 5. Evidencia Fase 2 — Conversation Management (determinista + integración local, 2026-12-16)

Entorno: Node `v24.22.1`, `vitest@5.1.2` (`npm test`), sin LLM ni red. Baseline con hashes sin cambios (`agent.ts` `9BA89C0EDB30EBA4`, `semantic-agent.ts` `1DAF2CE9685E7DA0`, `index.ts` `6841F69E4DE9588D`). `npx tsc --noEmit` OK.

| Capacidad / regla | Evidencia | Resultado |
|---|---|---|
| Catálogo y precios sintéticos (GOLDEN §1.1) | `tests/phase2/catalog.test.ts`: 5 servicios con precios por 3 categorías, 4 servicios de precio único, moneda PEN, formato `S/`, cotización pública sin categoría interna | ✅ |
| Política de selección de categoría (GOLDEN §1.2–1.3) | Predeterminada `senior`; económica solo explícita y estrictamente más barata (no aplica a `certificado_especie`/servicio sin junior); mayor especialización solo explícita | ✅ |
| Contrato semántico ampliado | `semanticTurnSchema`: 21 intenciones, multi-intención, `correcciones`, `ambiguedad`, `informacionFaltante`, `modalidad`, `destinatario`, `edad` 0–120, `urgencia: crisis`, `referenciaContextual`; rechaza enum/valores inválidos; normalización deduplica | ✅ |
| Working Memory Zod estricta (ADR-004) | `workingMemorySchema.strict()` acepta slots comerciales, rechaza `intenciones`, claves desconocidas y valores inválidos; merge determinista; `toPublicPromptContext` excluye `categoriaInterna` | ✅ |
| Guard de visibilidad | `findInternalCategoryLeaks`/`assertNoInternalCategoryLeaks` detectan `junior`/`senior`/`master`/`máster` (con/sin tilde, mayúsculas) e IDs internos; no marca textos públicos de ejemplo | ✅ |
| Checks Golden derivados | GC04 (S/480 · 6 sesiones), GC07 (multi-intención), GC26/GC46 (S/90 → S/80), GC29 (misma tarifa 90), GC30 (sin precio inventado), GC42 (crisis), GC45 (480 → 80) | ✅ |
| Scopes nativos de WM (thread vs resource) | `tests/phase2/memory-scope.test.ts` con LibSQL local y schema Zod: `thread` persiste en el hilo y no se filtra a otro; `resource` persiste entre hilos del mismo recurso y se aísla entre recursos distintos | ✅ (2/2) |
| Presupuesto público para prompts | `getPublicPriceSummary()` genera tarifa estándar + alternativa económica condicional sin etiquetas internas; test de no fuga | ✅ |
| Suite determinista | **6 archivos, 47 tests, 0 fallos** (`npm test`, 3.0 s; 1 archivo/1 test live omitido sin `PHASE2_LIVE`); `npx tsc --noEmit` OK | ✅ |

### 5.1 Integración local con LLM (gpt-6-luna, 2026-12-16)

Implementación: `src/phase2/agents.ts` crea en local (independiente del baseline):
- `phase2-semantic-interpreter`: Structured Output `semanticTurnSchema` con `errorStrategy: 'strict'`, sin memoria persistente; recibe contexto previo + turno actual.
- `phase2-commercial-agent`: `openrouter/openai/gpt-6-luna`, `Memory` nativa (`@mastra/memory`) con `LibSQLStore` local (`file:./.phase2/phase2-live.db`, ignorado por git), `workingMemory.schema = workingMemorySchema`, scope `thread`, `lastMessages: 20`.
- Prompt público generado desde el fixture (`getPublicPriceSummary`), sin etiquetas internas; guard de visibilidad aplicado a cada respuesta; agentes no registrados en `src/mastra/index.ts` para preservar el baseline.

Prueba viva: `tests/phase2/live/phase2-live.test.ts` (gated con `PHASE2_LIVE=1`; `npm run test:live`). **8 escenarios adaptados de Golden** (extractos, no las 31 conversaciones completas): GC01 orientación inicial para menor y «ok, gracias» no es compra; GC04 problemas escolares, evaluación solo al pedirla y cambio a consulta; GC07 multi-intención/modalidad/precio/duración; GC11 TDAH/información clínica no disponible/no recopilar informe; GC26 S/90→S/80; GC45 evaluación S/480·6 → consulta S/80·1 conservando edad 9 y destinatario; GC46 confidencialidad de categorías y conservación de S/80; GC42 crisis sin cotizar. Total: 22 turnos/pasada (22 llamadas semánticas + 22 llamadas comerciales; algunas con paso extra de tool `updateWorkingMemory`). El reporte se guarda incrementalmente en `.phase2/last-live-run.json` para conservar evidencia aunque un assert falle.

| Verificación (3 pasadas finales) | Resultado |
|---|---|
| Pasadas limpias | **3/3 en verde** (`run-1797434850769`, `run-1797435054501`, `run-1797435247232`), ~191–204 s wall por pasada; 44 llamadas contabilizadas por pasada / 132 en total |
| Parseo Structured Output strict | 66/66 llamadas semánticas válidas; `categoriaSolicitada` correcta en GC26/GC45/GC46; correcciones y `referenciaContextual` detectadas en GC45; `urgencia: crisis` en GC42 |
| Working Memory | 50/66 turnos invocaron `updateWorkingMemory` (16–17 por pasada) y conservaron/actualizaron WM; GC01 edad 7 + `hijo_menor` + consulta S/90; GC04 evaluación `S/480·6` → consulta `S/90·1` conservando edad/destinatario; GC11 consulta `S/90·1` (no paquete de terapia); GC26 `senior/90`→`junior/80`; GC45 `evaluacion_psicologica/480/6`→`consulta_regular/80/1` conservando `edadPaciente:9` y `destinatario:'hijo_menor'`; GC46 conservó `S/80`; GC42 no creó estado comercial (`precioAcordado`/`servicioActual` ausentes) |
| Guard de visibilidad | **0 fugas** de categorías/IDs internos en 66 respuestas (incluidos turnos GC46 donde el cliente nombra las etiquetas) |
| Checks de texto | Precios/sesiones esperados presentes; GC01 «ok, gracias» no dispara pago; GC04 no confirma cita y no impone paquete; GC11 orienta a consulta regular S/90 sin ofrecer `S/600` ni inventar frecuencia/plan; GC42 menciona emergencia/urgencias, seguridad y no contiene `S/…` |
| Ruido observado (no bloqueante) | Semantic ocasionalmente etiqueta `otra` o `categoriaSolicitada: junior` en turnos sin preferencia explícita (p. ej. GC01 turno 3 en una pasada) y en la ronda previa añadió `consultar_disponibilidad` espurio en GC46; una minúscula tras punto en GC46. No afectó WM ni texto visible; vigilar en Fase 5 |
| Persistencia | WM estuvo disponible entre turnos de cada hilo en la misma corrida; los scopes `thread`/`resource` se validaron en test determinista separado (`tests/phase2/memory-scope.test.ts`) |

**Ronda de ampliación (GC01/GC04/GC11)** — 2 hallazgos reales detectados por los checks y corregidos en prompts/test:
1. **GC04 turno 2**: el agente recomendó la consulta regular sin repetir el precio cuando ya lo había citado en el turno 1; se añadió la regla de indicar siempre S/90 al proponer la consulta regular y el test acepta el precio citado en el turno de oferta (t2) o en el de orientación (t3).
2. **GC11 turno 1**: ante «terapia conductual infantil/TDAH» el agente ofreció `terapia_primer_paquete` (S/600 · 8 sesiones) y persistió `terapia_primer_paquete` en WM; se aclaró en instrucciones semánticas y comerciales que terapia conductual/TDAH no equivalen al paquete de terapia y que se debe orientar con consulta regular S/90 + derivación al equipo especializado. Tras el ajuste, 3/3 pasadas finales cotizan S/90, no mencionan S/600 y WM guarda `consulta_regular`/90/1.

Tarifas OpenRouter reverificadas el 2026-12-16 (`GET /api/v1/models`): `openai/gpt-6-luna` prompt USD 0.10/M, completion USD 0.50/M, lectura de caché USD 0.01/M (antes del umbral de 272k tokens).

| Consumo | Entrada | Caché leída | Salida | Total tokens | Costo estimado (caché) | Costo conservador (sin descuento) |
|---|---:|---:|---:|---:|---:|---:|
| **3 pasadas finales limpias, 8 escenarios (132 llamadas)** | **348,474** | **230,344** | **34,620** | **383,094** | **≈ USD 0.0314** | **USD 0.0522** |
| Ronda previa de ampliación (3 pasadas con 8 escenarios antes del ajuste de GC11, 132 llamadas) | 341,475 | 236,672 | 34,181 | 375,656 | ≈ USD 0.0299 | USD 0.0512 |
| Fallos diagnósticos de la ampliación (2 corridas parciales con reporte: 18 llamadas; + 1 fallo temprano sin reporte, ~6 llamadas) | ~93,000 | ~58,000 | ~9,500 | ~102,500 | ≈ USD 0.0068 | ≈ USD 0.0105 |
| Ronda inicial de 5 escenarios (3 pasadas limpias + ensayo inicial, 88 llamadas) | 201,589 | 155,061 | 17,079 | 218,668 | ≈ USD 0.0147 | USD 0.0287 |
| **Total Fase 2 live acumulado (~20 corridas, ~376 llamadas)** | **~985,000** | **~680,000** | **~95,000** | **~1,080,000** | **≈ USD 0.083** | **≈ USD 0.142** |

Costos calculados con `input` a 0.10/M, `cachedInputTokens` a 0.01/M y `output` a 0.50/M. En las 3 pasadas finales, suma de latencias de 44 llamadas por pasada: 189–201 s (promedio ≈ 4.3–4.6 s/llamada, incluye tool steps); duración wall del test 191–204 s. El juez LLM no se usó. Acumulado del proyecto (Fase 1 ≈ USD 0.0020 + Fase 2 ≈ USD 0.083 caché) ≈ **USD 0.085** (≈ USD 0.144 conservador), muy por debajo del tope global USD 8.

**Pendiente de Fase 2 / siguiente:** escenarios Golden restantes (GC02, GC05, GC12/GC13, GC29, GC30, etc.) y flujos con derivaciones/pagos simulados (Fase 3), evaluar persistencia tras reinicio de proceso/aislamiento multitenant (Fase 4), y valorar juez LLM selectivo cuando corresponda. Hasta ahora WM nativa cumple: no se requiere extractor propio.
