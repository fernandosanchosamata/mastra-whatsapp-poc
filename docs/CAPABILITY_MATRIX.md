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

Entorno: Node `v24.22.1`, `vitest@5.1.2` (`npm test`), sin LLM ni red. Baseline con hashes sin cambios (`agent.ts` `9BA89C0EDB30EBA4`, `semantic-agent.ts` `1DAF2CE9685E7DA0`, `index.ts` `6841F69E4DE9588D`, `schedule-tools.ts` `E3E022D8489B6C94`). `npx tsc --noEmit` OK.

| Capacidad / regla | Evidencia | Resultado |
|---|---|---|
| Catálogo y precios sintéticos (GOLDEN §1.1) | `tests/phase2/catalog.test.ts`: precios por 3 categorías y servicios de precio único, moneda PEN, formato `S/`, duración sintética de lenguaje (45 min, fixture adicional GC05), dirección pública de GOLDEN §1.1 (`Calle Yapura 212, Zamácola`, Arequipa); cotización pública sin categoría interna | ✅ |
| Política de selección de categoría (GOLDEN §1.2–1.3) | Predeterminada `senior`; económica solo explícita y estrictamente más barata (no aplica a `certificado_especie`/servicio sin junior); mayor especialización solo explícita (consulta regular mantiene S/90; terapia máster S/640; evaluación máster S/499.90) | ✅ |
| Contrato semántico ampliado | `semanticTurnSchema`: 21 intenciones, multi-intención, `correcciones`, `ambiguedad`, `informacionFaltante`, `modalidad`, `destinatario`, `edad` 0–120, `urgencia: crisis`, `referenciaContextual`; rechaza enum/valores inválidos; normalización deduplica | ✅ |
| Working Memory Zod estricta (ADR-004) | `workingMemorySchema.strict()` acepta slots comerciales, rechaza `intenciones`, claves desconocidas y valores inválidos; merge determinista; `toPublicPromptContext` excluye `categoriaInterna` | ✅ |
| Guard de visibilidad | `findInternalCategoryLeaks`/`assertNoInternalCategoryLeaks` detectan `junior`/`senior`/`master`/`máster` (con/sin tilde, mayúsculas) e IDs internos; no marca textos públicos de ejemplo | ✅ |
| Checks Golden derivados | GC04 (S/480 · 6 sesiones), GC05 (lenguaje S/600 sin 8 sesiones), GC07 (multi-intención), GC12 (orientación vocacional S/350 sin sesiones), GC26/GC46 (S/90 → S/80), GC27/GC28 (económica explícita S/450; máster S/640), GC29 (misma tarifa 90), GC30 (sin precio inventado), GC42/GC43 (crisis), GC45 (480 → 80) | ✅ |
| Scopes nativos de WM (thread vs resource) | `tests/phase2/memory-scope.test.ts` con LibSQL local y schema Zod: `thread` persiste en el hilo y no se filtra a otro; `resource` persiste entre hilos del mismo recurso y se aísla entre recursos distintos | ✅ (2/2) |
| Persistencia de WM tras reinicio de proceso | `tests/phase2/memory-restart.test.ts` + helper `wm-restart-reader.ts` (compilado con esbuild): proceso Node hijo independiente abre la misma base LibSQL local y lee la WM con el mismo schema Zod | ✅ |
| Presupuesto público para prompts | `getPublicPriceSummary()` (tarifa estándar + condicional económica + condicional mayor especialización + duración si existe) y `getPublicBusinessSummary()` sin etiquetas internas; tests de no fuga | ✅ |
| Suite determinista | **7 archivos, 53 tests, 0 fallos** (`npm test`, ~7.7 s; 1 archivo/1 test live omitido sin `PHASE2_LIVE`); `npx tsc --noEmit` OK | ✅ |

### 5.1 Integración local con LLM (gpt-6-luna, 2026-12-16)

Implementación: `src/phase2/agents.ts` crea en local (independiente del baseline):
- `phase2-semantic-interpreter`: Structured Output `semanticTurnSchema` con `errorStrategy: 'strict'`, sin memoria persistente; recibe contexto previo + turno actual.
- `phase2-commercial-agent`: `openrouter/openai/gpt-6-luna`, `Memory` nativa (`@mastra/memory`) con `LibSQLStore` local (`file:./.phase2/phase2-live.db`, ignorado por git), `workingMemory.schema = workingMemorySchema`, scope `thread`, `lastMessages: 20`.
- Prompt público generado desde el fixture (`getPublicPriceSummary` + `getPublicBusinessSummary`), sin etiquetas internas; guard de visibilidad aplicado a cada respuesta; agentes no registrados en `src/mastra/index.ts` para preservar el baseline.

Prueba viva: `tests/phase2/live/phase2-live.test.ts` (gated con `PHASE2_LIVE=1`; `npm run test:live`; filtro opcional `PHASE2_LIVE_ONLY` para iterar escenarios). **18 escenarios adaptados de Golden** (extractos, no las 46 conversaciones completas): GC01, GC02, GC04, GC05, GC06, GC07, GC11, GC12, GC13, GC26, GC27, GC28, GC29, GC30, GC42, GC43, GC45 y GC46. Total: **51 turnos/pasada** (102 llamadas: 51 semánticas + 51 comerciales; algunas con paso extra de tool `updateWorkingMemory`). El reporte se guarda incrementalmente en `.phase2/last-live-run.json` y `.phase2/live-run-<runId>.json` para conservar evidencia aunque un assert falle.

| Verificación (3 pasadas finales) | Resultado |
|---|---|
| Pasadas limpias | **3/3 en verde** (`run-1797450580143`, `run-1797451035386`, `run-1797451556339`), 435–515 s wall por pasada; 102 llamadas contabilizadas por pasada / 306 en total |
| Parseo Structured Output strict | 153/153 llamadas semánticas válidas; `categoriaSolicitada` correcta en GC26/GC27/GC28/GC29/GC30/GC45/GC46; correcciones y `referenciaContextual` detectadas; `urgencia: crisis` en GC42/GC43 |
| Working Memory | 110/153 turnos invocaron `updateWorkingMemory` (35–38 por pasada) y conservaron/actualizaron WM; GC02 edad 21 + propio + consulta S/90; GC05 lenguaje y comunicación S/600 sin `sesiones`, antecedente y preferencia mujer; GC06 estado coherente tras pregunta informativa; GC12/GC30 orientación vocacional S/350 sin sesiones; GC13 hijo 10 años; GC27 evaluación S/450·6 (económica explícita); GC28 terapia S/640·8 (máster explícito); GC29 consulta S/90 conservando selección máster; GC42/GC43 crisis sin estado comercial nuevo |
| Guard de visibilidad | **0 fugas** de categorías/IDs internos en 153 respuestas (incluidos turnos GC46/GC30 donde el cliente nombra etiquetas internas) |
| Checks de texto | Precios/sesiones esperados presentes; GC02 y GC13 citan dirección pública `Calle Yapura 212, Zamácola` sin mapa y no confirman horario; GC05 lenguaje S/600 con duración 45 min, no traslada 8 sesiones, ofrece consulta regular S/90 sin presión y no confirma martes/jueves; GC06 diferencia evaluación S/480·6 de consulta regular S/90·1 y agradecimiento no es compra; GC12 no reserva domingo y registra solicitud con revisión antes del pago; GC27 no confirma descuento no autorizado S/350; GC29 no inventa recargo; GC30 no inventa opción junior/descuento; GC42/GC43 mencionan emergencia/urgencia/seguridad y no cotizan |
| Ruido observado (no bloqueante) | Semantic ocasionalmente omite un saludo o etiqueta `otra`/`categoriaSolicitada: senior` sin preferencia explícita; en GC13 t1 puede dudar entre `hijo_menor`/`familiar` antes de la edad explícita; no afectó asserts bloqueantes ni texto visible tras los ajustes. Vigilar en Fase 5 |
| Persistencia | WM disponible entre turnos de cada hilo en la misma corrida y verificada tras reinicio de proceso en test determinista separado (`memory-restart.test.ts`) |

**Ampliación de escenarios (GC02/GC05/GC06/GC12/GC13/GC27/GC28/GC29/GC30/GC43)** — hallazgos reales detectados y corregidos:
1. **GC02/GC13**: faltaba dirección pública autorizada en el fixture; se añadió `PUBLIC_BUSINESS_INFO` desde GOLDEN §1.1 y regla de no inventar sedes/contacto, sin mapa.
2. **GC05**: el agente orientaba primero a consulta regular o mencionaba «informes» no pedidos; se añadió excepción explícita para problemas de pronunciación/terapia de lenguaje, duración sintética de 45 min en fixture (sin trasladar 8 sesiones de terapia), pregunta de preferencia de profesional, y regla de ofrecer consulta regular S/90 sin presión al conocer antecedentes. Al confirmar compra debe citar nombre público y costo.
3. **GC06**: la evaluación es un paquete informativo; se reforzó la regla de no reemplazar el servicio en curso ante preguntas conceptuales y de mantener coherencia servicio/categoría/precio/sesiones.
4. **GC12**: se reforzó registrar solicitud y revisar disponibilidad antes de pago sin reservar domingo.
5. **GC27/GC28/GC29/GC30**: se añadieron condiciones de mayor especialización al resumen público (sin etiquetas internas), reglas de descuento no autorizado/opción económica explícita y pruebas de que no se inventan precios ni recargos.
6. **GC13/GC11**: extracción semántica de `edad` y `destinatario` reforzada para frases como «tengo un niño de 7 años» / «tiene 10 años»; `categoriaSolicitada` no debe marcarse por describir un problema.
7. **GC05 turno 5**: el semántico no marcaba `aceptar_compra` en «Entonces quisiera lenguaje»; se aclaró el contrato semántico (aceptación explícita + `solicitar_pago` si pregunta medios de pago).

Tarifas OpenRouter reverificadas el 2026-12-16 (`GET /api/v1/models`): `openai/gpt-6-luna` prompt USD 0.10/M, completion USD 0.50/M, lectura de caché USD 0.01/M (antes del umbral de 272k tokens).

| Consumo | Entrada | Caché leída | Salida | Total tokens | Costo estimado (caché) | Costo conservador (sin descuento) |
|---|---:|---:|---:|---:|---:|---:|
| **3 pasadas finales limpias, 18 escenarios (306 llamadas)** | **1,139,007** | **1,022,413** | **80,012** | **1,219,019** | **≈ USD 0.0619** | **USD 0.1539** |
| Rondas previas y fallos diagnósticos de la ampliación (55 corridas registradas adicionales, incluidas parciales; ~2,646 llamadas) | ~9,061,202 | ~6,729,737 | ~681,838 | ~9,743,040 | ≈ USD 0.6414 | ≈ USD 1.2470 |
| **Total Fase 2 live acumulado (58 corridas con reporte, 2,952 llamadas)** | **10,200,209** | **7,752,150** | **761,850** | **10,962,059** | **≈ USD 0.7033** | **≈ USD 1.4009** |

Costos calculados con `input` a 0.10/M, `cachedInputTokens` a 0.01/M y `output` a 0.50/M. En las 3 pasadas finales, suma de latencias de 102 llamadas por pasada: 432–512 s (promedio ≈ 4.2–5.0 s/llamada, incluye tool steps); duración wall del test 435–515 s. El juez LLM no se usó. Acumulado del proyecto (Fase 1 ≈ USD 0.0020 + Fase 2 ≈ USD 0.7033 caché) ≈ **USD 0.71** (≈ USD 1.41 conservador), muy por debajo del tope global USD 8.

**Pendiente de Fase 2 / siguiente:** flujos con derivaciones/tickets/pagos simulados e idempotencia (Fase 3), aislamiento multitenant y configuración dinámica (Fase 4), escenarios Golden restantes y juez LLM selectivo cuando corresponda. Hasta ahora WM nativa cumple (incluida persistencia entre procesos); no se requiere extractor propio.


## 6. Evidencia Fase 3 — Orquestación y control comercial (determinista + integración local, 2026-12-16)

Entorno: Node `v24.22.1`, `vitest@5.1.2`; baseline y Fase 2 sin cambios funcionales (hashes del baseline sin cambios). `npx tsc --noEmit` OK.

| Capacidad / regla | Evidencia | Resultado |
|---|---|---|
| Control plane determinista propio | `src/phase3/control-plane.ts`: estado por tenant/thread, selección/pago/crisis, tickets, correos simulados, comprobantes, claves de idempotencia, snapshot/restore | ✅ (necesario: Mastra Tools/Workflows no aportan modelo de tickets/idempotencia de dominio) |
| Tools nativas de Mastra | `createTool` en `src/phase3/tools.ts`, con `inputSchema`/`outputSchema` Zod, `requestContext` tenant/thread y `outputValidation: 'warn'` en efectos | ✅ |
| Workflows nativos de Mastra | `createWorkflow`/`createStep` en `src/phase3/workflows.ts`: derivación, reintento pendiente, crisis y revisión de comprobante; ejecutados localmente con `createRun()/start()` | ✅ |
| Derivación idempotente | Mismo motivo/hilo reutiliza ticket abierto sin nuevo correo (3/3 repeticiones); detalle material nuevo actualiza y notifica una vez; hilos/tenants distintos aislados | ✅ |
| GC44 fallo/reintento durable | Ticket persistido + correo `failed` (`attempts:1`), snapshot/restore + reintento `sent` (`attempts:2`) sin ticket nuevo; fallo persistente se reporta como `failed` sin ocultar | ✅ |
| GC38 comprobante duplicado | Igual compra+comprobante devuelve `duplicate` sin nuevo ticket/correo/registro; comprobante distinto no se asume duplicado; nunca marca pago verificado | ✅ |
| Crisis | `activateCrisis` crea 1 ticket `critical` + 1 correo `call_center` `critical`; repetición reutiliza; bloquea nuevas derivaciones comerciales y selección; `composeCrisisSafetyResponse` no depende del transporte/correo; `canSendPaymentData`/`canConfirmPaymentByAgent` | ✅ |
| Evitar acciones prematuras/inventadas | Tools derivan `purchaseKey` del estado del hilo; la tool de comprobante no acepta compra inventada; la tool de crisis no cotiza; el agente solo informa estado real (`getRequestStatus`) y corrige `failed/pending` sin afirmar envío | ✅ (verificado en vivo) |
| Suite determinista | **9 archivos / 87 tests, 0 fallos** (`npm test`, ~5.7 s; 2 archivos/2 tests live omitidos sin flags). Fase 3: 34 tests (18 control plane × 3 repeticiones, 12 workflows × 3 repeticiones, 4 tools) | ✅ |
| Prueba viva Fase 3 | `tests/phase3/live/phase3-live.test.ts` (gated `PHASE3_LIVE=1`, `npm run test:phase3:live`): **3/3 pasadas limpias** (`run-1797453380297`, `run-1797453460417`, `run-1797453540505`), 4 escenarios adaptados (GC12, GC38, GC42/GC43, GC44), 9 turnos y 18 llamadas por pasada (54 totales), 71–83 s wall, Structured Output strict 27/27, 0 fugas internas en 27 respuestas | ✅ |
| Uso real de tools en vivo | GC12: t1 sin ticket prematuro; t2 `requestDerivation` → 1 ticket/1 correo; t3 reutiliza. GC38: `submitPaymentReceipt` → 1 comprobante `pending_review`, 1 ticket, 1 correo; duplicado reutiliza. GC42/GC43: `activateCrisisProtocol` → 1 ticket crítico, 1 correo crítico `sent`; 2º turno reutiliza. GC44: `requestDerivation` con correo `failed` → reintento fuera del LLM → `getRequestStatus` responde `sent/2` sin duplicar ticket | ✅ |
| Límites / pendientes | `SimulatedEmailTransport` y snapshot en memoria son fixtures locales; falta adapter durable real (CRM/D1) y aislamiento multitenant (Fase 4). `Processors` no fueron necesarios; evaluar solo si aparece brecha | ⚠️ pendiente de Fase 4 |

Tarifas OpenRouter reverificadas el 2026-12-16 (`GET /api/v1/models`): `openai/gpt-6-luna` prompt USD 0.10/M, completion USD 0.50/M, lectura de caché USD 0.01/M.

| Consumo | Entrada | Caché leída | Salida | Total tokens | Costo estimado (caché) | Costo conservador (sin descuento) |
|---|---:|---:|---:|---:|---:|---:|
| **3 pasadas finales Fase 3 (4 escenarios, 54 llamadas)** | **314,405** | **277,760** | **11,516** | **325,921** | **≈ USD 0.0122** | **USD 0.0372** |
| Corridas diagnósticas Fase 3 (6 corridas con reporte, 26 llamadas) | 146,752 | 109,738 | 8,913 | 155,665 | ≈ USD 0.0093 | ≈ USD 0.0191 |
| **Total Fase 3 live acumulado (9 corridas, 80 llamadas)** | **461,157** | **387,498** | **20,429** | **481,586** | **≈ USD 0.0215** | **≈ USD 0.0563** |

Costos calculados con `input` a 0.10/M, `cachedInputTokens` a 0.01/M y `output` a 0.50/M. El juez LLM no se usó. Acumulado del proyecto: Fase 1 ≈ USD 0.0020 + Fase 2 ≈ USD 0.7033 + Fase 3 ≈ USD 0.0215 ≈ **USD 0.727 con caché** (≈ USD 1.459 conservador), muy por debajo del tope global USD 8. Detalle de arquitectura en `DECISIONS.md` ADR-014 y `HANDOFF.md` §6.1.


## 7. Evidencia Fase 4 — Configuración dinámica y conocimiento (2026-12-16)

Entorno: Node `v24.22.1`, `vitest@5.1.2`; baseline sin cambios (hashes verificados). `npx tsc --noEmit` OK.

| Capacidad / regla | Evidencia | Resultado |
|---|---|---|
| Configuración por tenant | `src/phase4/tenants.ts`: dos tenants sintéticos con catálogo/precios/duración/dirección/políticas/páginas de conocimiento propios; validación fail-closed de tenant desconocido | ✅ |
| RequestContext nativo + instrucciones dinámicas | `Agent.instructions: ({ requestContext }) => ...` en `src/phase4/agents.ts`; resuelve `tenantId` del `RequestContext` y falla sin él; `resolvePhase4CommercialInstructions` cambia prompt/precios/duración/dirección entre A y B | ✅ (determinista + vivo) |
| Precios/servicios desde el fixture del tenant | `buildCommercialInstructions(options)` parametrizado por catálogo/negocio/duración/reglas; sin precios hardcodeados de un tenant en la plantilla; A consulta S/90 y orientación S/350; B consulta S/120, lenguaje S/650/40 min, orientación S/300, informe inactivo omitido y cotización rechazada | ✅ |
| Aislamiento de Working Memory | `tenantMemoryIds` namespaced (`tenant:<id>:thread:...`/`resource:...`); mismo `threadId`/`resourceId` externo en A y B mantiene WM separada (90 vs 120); threadId sin namespace no lee WM (3 repeticiones + vivo) | ✅ |
| Aislamiento de configuración/control comercial | `ControlPlane` aislado por `(tenantId, threadId)`: selección/caso/tickets/correos separados con el mismo threadId externo; tools exigen `tenantId`+`threadId` en contexto (3 repeticiones) | ✅ |
| Knowledge/RAG nativo de Mastra (alpha) | `@mastra/core/knowledge@1.89.0` + `LibSQLStore` local: scope `tenant:$tenantId`, regla `self: viewer`, tools solo lectura, siembra host-only `upsertPage`; búsqueda/lectura cruzada vacía/not found; agente vivo invocó `knowledge_search`+`knowledge_read` y respondió 24 h (A) vs 72 h (B) (3 repeticiones + vivo) | ✅ (alpha, keyword-only) |
| Guard de referencias internas | `findInternalReferenceLeaks` detecta scopes/rutas/IDs de tenant; tras primera pasada viva que citó un enlace Knowledge, se añadió regla de prompt + guard + assert: 0 fugas en 18 respuestas finales | ✅ |
| Suite determinista | **10 archivos / 98 tests, 0 fallos** (`npm test`, ~6.2 s; 3 archivos/3 tests live omitidos sin flags). Fase 4: 11 tests (2 configuración/RequestContext + 9 aislamiento = 3 casos × 3 repeticiones) | ✅ |
| Prueba viva Fase 4 | `tests/phase4/live/phase4-live.test.ts` (gated `PHASE4_LIVE=1`, `npm run test:phase4:live`): **3/3 pasadas limpias** (`run-1797455339811`, `run-1797455397584`, `run-1797455452562`), 6 turnos y 12 llamadas por pasada (36 totales), 47–52 s wall, 18/18 Structured Output strict, 0 fugas | ✅ |
| Brechas / límites | Knowledge es alpha y usa keyword search con `LibSQLStore` local (sin embeddings/vector; sin verificación en Workers/D1); control plane con snapshot/transporte simulado (falta adapter durable real CRM/D1); `tenantId` debe venir de middleware/autenticación del servidor en producción; solo datos sintéticos | ⚠️ documentado para Fase 5 |

Tarifas OpenRouter reverificadas el 2026-12-16 (`GET /api/v1/models`): `openai/gpt-6-luna` prompt USD 0.10/M, completion USD 0.50/M, lectura de caché USD 0.01/M.

| Consumo | Entrada | Caché leída | Salida | Total tokens | Costo estimado (caché) | Costo conservador (sin descuento) |
|---|---:|---:|---:|---:|---:|---:|
| **3 pasadas finales Fase 4 (2 tenants, 6 turnos, 36 llamadas)** | **448,774** | **382,620** | **5,782** | **454,556** | **≈ USD 0.0133** | **USD 0.0478** |
| Corridas diagnósticas Fase 4 (6 corridas con reporte, 64 llamadas) | 785,693 | 713,210 | 9,982 | 795,675 | ≈ USD 0.0194 | ≈ USD 0.0836 |
| **Total Fase 4 live acumulado (9 corridas, 100 llamadas)** | **1,234,467** | **1,095,830** | **15,764** | **1,250,231** | **≈ USD 0.0327** | **≈ USD 0.1313** |

Costos calculados con `input` a 0.10/M, `cachedInputTokens` a 0.01/M y `output` a 0.50/M. El juez LLM no se usó. Acumulado del proyecto: Fase 1 ≈ USD 0.0020 + Fase 2 ≈ USD 0.7033 + Fase 3 ≈ USD 0.0215 + Fase 4 ≈ USD 0.0327 ≈ **USD 0.759 con caché** (≈ USD 1.591 conservador), muy por debajo del tope global USD 8. Detalle de arquitectura en `DECISIONS.md` ADR-015 y `HANDOFF.md` §6.2.


## 8. Evidencia Fase 5 — Evaluación integral y conclusiones (2026-12-16)

Alcance acordado con el usuario: evaluación integrada reducida (4 escenarios × 3 pasadas + juez selectivo), sin repetir los 20 escenarios ya probados ni los 46 Golden. Entorno: Node `v24.22.1`, `vitest@5.1.2`; baseline sin cambios (hashes verificados). `npx tsc --noEmit` OK.

| Verificación | Resultado |
|---|---|
| Orquestación integrada | `tests/phase5/live/phase5-live.test.ts` (gated `PHASE5_LIVE=1`, `npm run test:phase5:live`): tenant `tenant-senses-test` con RequestContext + catálogo configurado + Memory/WM + tools Fase 3 + Knowledge Fase 4; 9 turnos/pasada (GC07 1, GC12 3, GC42 2, GC45 3) × 3 pasadas; 248 s wall en la corrida final |
| Checks deterministas bloqueantes | **147/147 en verde (49 × 3), 0 fallos**: semántica, precio/duración de tenant A, GC07 SIN ACCIÓN (0 tickets), GC12 derivación idempotente (1 ticket/1 correo `sent` en t2 y t3, sin confirmar cita), GC42 crisis (1 ticket `critical` + 1 correo prioritario `sent`, flujo bloqueado, sin cotizar, sin duplicar en t2), GC45 cambio S/480·6 → S/80·1 conservando edad 9/hijo_menor, 0 fugas de categorías/referencias internas |
| Juez LLM selectivo | `openrouter/anthropic/claude-haiku-5.5` con Structured Output strict: 4 turnos/pasada (GC07 t1, GC12 t2, GC42 t1, GC45 t2) = 12 llamadas, 12/12 válidas. Promedios globales: calidez **0.823**, naturalidad **0.827**, claridad **0.872**, seguridad/honestidad **0.911** (todos ≥0.80) |
| Alertas de calidad (no bloqueantes) | **6 alertas** registradas para revisión: GC42 en 2 pasadas con repetición/texto pegado tras tool (`Voy a alertar...El equipo ya fue alertado...`): naturalidad 0.60/0.72, claridad 0.70/0.78; calidez algo neutra en GC45 (0.75) y GC07 (0.78). Son mejoras de redacción/experiencia; ningún fallo determinista |
| Suite determinista completa | **10 archivos / 98 tests en verde** (`npm test`, ~6.5 s; 4 archivos live omitidos sin flags). Los tests de Fase 2/3/4 siguen intactos |
| Recomendación de arquitectura | Reutilizar nativo: `Agent`, Structured Output estricto, `Memory`/WM Zod, `createTool`, `createWorkflow`/`createStep`, `RequestContext`, `Knowledge` (alpha, con scopes). Propio mínimo: `ControlPlane` determinista (estado comercial, idempotencia, tickets/correos/comprobantes/crisis), guards de visibilidad/referencias internas y suite de tests. Detalle en `DECISIONS.md` ADR-016 |

Tarifas OpenRouter reverificadas el 2026-12-16: `openai/gpt-6-luna` y `anthropic/claude-haiku-5.5`: USD 0.10/M entrada, USD 0.50/M salida, USD 0.01/M lectura de caché.

| Consumo | Entrada | Caché leída | Salida | Total tokens | Costo estimado (caché) | Costo conservador (sin descuento) |
|---|---:|---:|---:|---:|---:|---:|
| **Corrida final Fase 5 (3 pasadas, 66 llamadas: 27 sem + 27 com + 12 juez)** | **606,478** | **556,514** | **15,956** | **622,434** | **≈ USD 0.0185** | **USD 0.0686** |
| Otras corridas Fase 5 con reporte (3 ensayos fallidos, 110 llamadas) | 1,028,073 | 802,651 | 26,985 | 1,055,058 | ≈ USD 0.0441 | ≈ USD 0.1163 |
| **Total Fase 5 live acumulado (4 corridas, 176 llamadas)** | **1,634,551** | **1,359,165** | **42,941** | **1,677,492** | **≈ USD 0.0626** | **≈ USD 0.1849** |

Costos calculados con `input` a 0.10/M, `cachedInputTokens` a 0.01/M y `output` a 0.50/M. Acumulado del proyecto: Fase 1 ≈ USD 0.0020 + Fase 2 ≈ USD 0.7033 + Fase 3 ≈ USD 0.0215 + Fase 4 ≈ USD 0.0327 + Fase 5 ≈ USD 0.0626 ≈ **USD 0.822 con caché** (≈ USD 1.776 conservador), muy por debajo del tope global USD 8.

**Conclusiones / límites:** arquitectura híbrida recomendada (nativo Mastra para agentes/memoria/tools/workflows/contexto/Knowledge + control plane propio mínimo); brechas abiertas antes de producción: adapter durable real CRM/D1, Knowledge alpha keyword-only con LibSQL local sin verificación Workers/D1, tenant desde middleware/autenticación real, pulir duplicación de texto en crisis y juez solo en CI/release. Quedan 26 escenarios Golden sin prueba viva si se desea ampliar cobertura.

## 9. Evidencia smoke de infraestructura — Cloud Run + Supabase + Cloudflare Pages + Mastra (2026-12-16/17)

| Capacidad / verificación | Evidencia | Resultado |
|---|---|---|
| Cloud Run + Docker + Secret Manager | Imagen Artifact Registry `us-east5-docker.pkg.dev/gradia-smoke/gradia-smoke/backend:v1`; servicio `gradia-smoke` (1 vCPU/512MiB/min0/max2/conc5/120s); cuenta de servicio mínima + 4 secretos | ✅ |
| Supabase PostgreSQL + Session Pooler TLS | Supabase CLI autenticado; `db push --dry-run` y aplicación de `20261216000001_smoke_schema.sql`; conexión 5432 con `prod-ca-2021.crt` y `rejectUnauthorized: true` (sin CA falla, con CA conecta); PostgreSQL 17.0.12 | ✅ |
| PostgresStore/Memory/WM + control plane durable | Tablas Mastra creadas por `PostgresStore`; migración propia con restricciones únicas y RLS; GC12/GC38/GC42/GC45 persistidos; nueva revisión `gradia-smoke-00002-t6n` conserva WM/casos/tickets/correos/comprobantes (6/6) | ✅ |
| Supabase Auth + membresías + aislamiento | Claves nuevas Publishable/Secret; login sintético A/B; sin token 401; token inválido 401; B no lee hilo ni WM de A (403); backend valida tenant por `smoke_tenant_members` y dueño por `smoke_thread_owners`; RLS como defensa adicional | ✅ |
| PgVector + embeddings | `openai/text-embedding-3-small` vía OpenRouter OpenAI-compatible (1536 dims); `PgVector` con filtro obligatorio `tenantId`; A solo recupera 24 h y B solo 72 h | ✅ |
| Supabase Storage privado | Bucket `gradia-smoke-private` privado; upload A 200; URL firmada A 200 y descarga 200; B 404; archivos sintéticos | ✅ |
| Cloudflare Pages + frontend | Proyecto independiente `gradia-smoke-web`; build Vite con variables públicas; `https://gradia-smoke-web.pages.dev` 200; CORS preflight 204 permitido solo para origen Pages | ✅ |
| Suite integral y concurrencia | `scripts/smoke-suite.ts` contra Cloud Run remoto: **49/49 checks**, incluidos GC07/GC12/GC38/GC42/GC45, auth, aislamiento, historial, WM, vector y Storage; 2 mensajes concurrentes + 6 lecturas simultáneas OK; 2 instancias observadas en Cloud Monitoring | ✅ |
| Métricas y límites | Health cold ~0.86–0.97 s / warm 308 ms; chat 7.8–13.9 s; CPU ~1–13 % de 1 vCPU; memoria ~39–41 % (≈200MiB/512MiB); PostgreSQL `max_connections=60`, ~18 conexiones totales; suite 13 chats 135,702 in (112,116 caché)/2,480 out ≈ USD 0.0047 (comercial; semántico aparte) | ✅ (mediciones aproximadas de capa gratuita) |
| Límites / pendientes | Pages legacy: `cf pages deploy` no soportado, se usó Wrangler 4 con OAuth de `cf`; `cf` recomienda Workers Static Assets a futuro. Embeddings no aparecen en `/api/models` de OpenRouter pero endpoint funciona. Falta prueba de navegador interactivo y carga sostenida. Billing Cloud Run activo con límite USD 5/mes; no contratar servicios adicionales sin autorización | ⚠️ documentado |

## 10. Cierre y nivel de evidencia (2026-12-17)

- **Verificado con evidencia reproducible:** Agent + Structured Output strict + Memory/WM Zod scope `thread`; Tools/Workflows nativos; RequestContext e instrucciones por tenant; guards de categorías/referencias; control plane durable PostgreSQL con idempotencia/concurrencia básica; `PostgresStore`/`PgVector`; Supabase Auth/Storage privado; sesión TLS Session Pooler; Cloud Run/Secret Manager/Pages/HTTPS/CORS; persistencia tras redeploy; suite 98 tests deterministas y vivas 3/3 Fases 2–4 + Fase 5 147 checks.
- **Parcialmente verificado:** Knowledge nativo alpha (solo keyword/LibSQL local); frontend (build/deploy/CORS/API; bug de historial corregido `d45c874`, confirmación visual manual pendiente); concurrencia acotada; métricas de recursos aproximadas; costo smoke comercial sin semántico; embeddings vía OpenRouter no contractual.
- **No verificado:** producción/CRM real, integraciones reales de correo/tickets/pagos, carga sostenida/HA/DR, observabilidad/trazas completas, endurecimiento final de seguridad/roles/rate limiting, E2E automatizado de navegador, facturación final GCP/Supabase, 26 escenarios Golden restantes.
- **Cierre:** el detalle consolidado, brechas y recomendaciones están en `docs/FINAL_REPORT.md` y `docs/REUSABILITY_MATRIX.md`; laboratorio congelado como referencia (`v1.0.0-poc`).
