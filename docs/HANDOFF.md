# Handoff — mastra-whatsapp-poc

**Fecha:** 2026-12-17 · **Estado:** **INVESTIGACIÓN CERRADA** — Fases 0–5 y Smoke de infraestructura completados · **Siguiente:** fuera de este repositorio, definir el alcance funcional del MVP de gradIA chat; no iniciar el CRM ni crear `gradia-chat` en esta etapa · **Cierre consolidado:** `docs/FINAL_REPORT.md`, `docs/REUSABILITY_MATRIX.md`, etiqueta `v1.0.0-poc`.

## 0. Cierre de la investigación (2026-12-17)

- **Validado con evidencia:** Mastra Agent/Structured Output/Memory-WM/Tools/Workflows/RequestContext; control plane durable PostgreSQL con idempotencia/concurrencia básica; `PostgresStore` + `PgVector` + Supabase Auth/Storage con TLS Session Pooler; Cloud Run + Pages + HTTPS/CORS; persistencia tras redeploy y 2 instancias.
- **Parcialmente validado:** frontend (build/deploy/CORS/API OK; bug de historial corregido en commit `d45c874`, confirmación visual manual pendiente); Knowledge nativo alpha (keyword-only LibSQL local); concurrencia acotada; mediciones de costo/recursos de capa gratuita; PgVector con proveedor embeddings no contractual.
- **No validado / pendiente:** alcance funcional MVP y CRM real, integraciones reales (correo/tickets/pagos), carga sostenida/HA/DR, observabilidad/trazas completas, endurecimiento de seguridad/roles/rate limiting, E2E automatizado de navegador, factura final GCP/Supabase; 26 escenarios Golden sin prueba viva.
- **Componentes reutilizables y brechas:** detalle en `docs/REUSABILITY_MATRIX.md` y `docs/FINAL_REPORT.md` §10–12.
- **Pruebas pendientes/fallidas/no ejecutadas:** la prueba manual del frontend del usuario encontró historial vacío al recargar; se corrigió y redeployó (pendiente confirmación manual final). No se ejecutaron pruebas de carga masiva ni facturación real; las Evals vivas no se repitieron innecesariamente en el cierre.

## 1. Estado actual

- Repositorio remoto GitHub (privado): `https://github.com/fernandosanchosamata/mastra-whatsapp-poc` — rama única `main`.
- **Fase 0** cerrada y publicada (`71870e6`). **Fase 1** implementada, verificada local y remotamente y limpiada (commits `4e880ac`, `c0dd0ed`, `c7bf7cd`). **Fase 2 CERRADA** en local (2026-12-16; commit `abc21d1`). **Fase 3 COMPLETADA** en local (commit `d454ede`). **Fase 4 COMPLETADA** en local (commit `4a7a5c8`). **Fase 5 COMPLETADA en local** (evaluación integrada 4 escenarios × 3 pasadas + juez selectivo; este commit).
- **Smoke de infraestructura COMPLETADO y LIMPIADO (2026-12-16/17):** `docs/INFRASTRUCTURE_SMOKE_PLAN.md` y `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` (resultados, métricas, costos, límites, inventario y limpieza). Se ejecutó con Cloud Run `gradia-smoke`, Supabase `senses-smoke` (migración + seed sintético + bucket privado + pgvector), Cloudflare Pages `gradia-smoke-web`, Artifact Registry `gradia-smoke`, cuenta de servicio `gradia-smoke-run` y 4 secretos en Secret Manager; suite integral 49/49 checks, persistencia 6/6 tras nueva revisión, concurrencia OK y hasta 2 instancias observadas. **El 2026-12-17 se eliminaron todos los recursos del smoke con autorización** (ver `INFRASTRUCTURE_SMOKE_RESULTS.md` §7); se preservaron `gradia-chat-web`, `gradia-labs`, `gradia-chat-staging` y recursos de clientes. Bug de historial del frontend corregido y redeployado (`d45c874`); confirmación visual manual pendiente. El laboratorio existente no se modificó.
- **Worker Fase 1 (evidencia histórica; eliminado 2026-12-16):** `cloudflare-smoke` y D1 `cloudflare-smoke-db` fueron eliminados con confirmación; el código queda en `workers/cloudflare-smoke/` como evidencia local no desplegada. Secretos nunca impresos ni commiteados.
- **Cuenta Cloudflare:** login OAuth autorizado por el usuario en su cuenta propia. Se crearon **solo recursos nuevos dedicados**. No se modificaron los Workers existentes (`sensespsicologos`, `wa-sensespsicologos`, `wa-eraldo`, `saas-asistente-pilot`) ni las D1 existentes (`senses_bot_db`, `horizontes_bot_db`, `saas_asistente_pilot`). No se habilitaron servicios pagos.
- **Limpieza remota (2026-12-16):** con confirmación del usuario se eliminaron `cloudflare-smoke` y `cloudflare-smoke-db`. Verificado con `cf workers list` / `cf d1 list`: solo quedan los recursos preexistentes intactos. El código del Worker permanece en `workers/cloudflare-smoke/` como evidencia local (no desplegado).
- **Baseline sin modificar** (hashes SHA-256 abreviados al cierre):
  - `src/mastra/agents/agent.ts` — `9BA89C0EDB30EBA4`
  - `src/mastra/agents/semantic-agent.ts` — `1DAF2CE9685E7DA0`
  - `src/mastra/index.ts` — `6841F69E4DE9588D`
- `GOLDEN_CONVERSATIONS.md` sin modificar.
- `src/mastra/tools/schedule-tools.ts` — `E3E022D8489B6C94` (sin cambios).

## 2. Archivos creados/modificados en Fase 1

| Archivo | Acción | Contenido |
|---|---|---|
| `workers/cloudflare-smoke/cloudflare.config.ts` | Creado | `compatibilityDate: "2026-10-19"`, `nodejs_compat`, D1 `DB` (`cloudflare-smoke-db`), secrets `OPENROUTER_API_KEY`/`SMOKE_AUTH_TOKEN` |
| `workers/cloudflare-smoke/src/env.ts` | Creado | Tipo `SmokeEnv` |
| `workers/cloudflare-smoke/src/mastra.ts` | Creado | WM Zod (`servicioActual`, `edadPaciente`, `motivosConsulta`), `semanticSchema` strict, tool `lookup_test_price`, `createMastra(env)` con `D1Store`, `Memory`, agentes y `SimpleAuth` |
| `workers/cloudflare-smoke/src/app.ts` | Creado | Hono + `MastraServer`, auth fail-closed en `/api/*` y `/smoke/*`, rutas `/smoke/chat`, `/smoke/structured`, GET/POST `/smoke/working-memory`, `/smoke/storage`; filtro D1 excluye tablas internas `_cf_%` |
| `workers/cloudflare-smoke/src/app-types.ts` | Creado | Tipo `SmokeHono` |
| `workers/cloudflare-smoke/src/index.ts` | Reemplazado | Entry `ExportedHandler`; `/health` público; app Mastra con init perezoso por isolate (promesa cacheada, reset en error) |
| `workers/cloudflare-smoke/README.md` | Creado | Comandos, endpoints, requisitos de secrets locales |
| `workers/cloudflare-smoke/package.json` / `package-lock.json` | Creados | Dependencias fijadas de Mastra/Hono/D1/Zod/Cloudflare |
| `workers/cloudflare-smoke/tsconfig.json`, `vite.config.ts`, `.gitignore`, `.dev.vars.example` | Creados | `.dev.vars*` ignorado salvo `.dev.vars.example`; `.cloudflare/` ignorado |
| `docs/CAPABILITY_MATRIX.md` | Actualizado | v1.2; evidencia local+remota, CPU/plan, D1, costos |
| `docs/DECISIONS.md` | Actualizado | ADR-006 y ADR-010 con validación remota y riesgos de CPU |
| `docs/DISCOVERY_PLAN.md` | Actualizado | Fase 1 1.1–1.7 completada; presupuesto/consumo; riesgo CPU |
| `docs/HANDOFF.md` | Actualizado | Este documento |
| `AGENTS.md` | Actualizado | Estado Fase 1, comandos del Worker y próximo paso |

> `workers/cloudflare-smoke/.dev.vars` y `.cloudflare/` existen solo en disco local y están ignorados por git.

## 3. Evidencia local (2026-12-15, `cf dev` + D1 local)

- `npm run typecheck` y `npm run build` OK.
- Auth: `/health` 200; `/api/agents` 401 sin token, 401 token inválido, 200 válido; `/smoke/storage` 401/200.
- Historial: 2 hilos con 2+ turnos; recordó “Ana” y “Luis”, corrigió servicio; persistió tras reiniciar `cf dev` (`mastra_threads=2`, `mastra_messages=8`).
- Structured Output Zod strict: 2/2 válidos con múltiples intenciones.
- WM Zod scope `thread`: tool `updateWorkingMemory` (merge) y API directa; payload inválido 400; persistió tras reinicio.
- Tool calling: `lookup_test_price` (consulta S/80; evaluación S/480) en 3 turnos.
- Bundle: 26.2 MB sin comprimir / 6.0 MB gzip. `cf workers check` local: startup 1316 ms ventana / 485 ms activo. Latencia local con LLM: 1.84–4.89 s.

## 4. Evidencia remota (2026-12-16, Cloudflare Workers + D1 remota)

- **Deploy:** `cf deploy --secrets-file .dev.vars` OK. Upload 25,627.99 KiB / gzip 5,850.11 KiB. **Worker Startup Time: 194 ms** (primer deploy) y **262 ms** (redeploy). Versiones: `68d0da3c-6663-4050-885a-b1ba46543e29` y `7f09837e-2c23-4fb5-9e19-c213ce33ba24`.
- **Auth tras redeploy:** `/health` 200; `/api/agents` 401/401/200; `/smoke/storage` 401/200.
- **Historial:** hilo `remote-hist-1`, 3 turnos; turno 2 recordó “Carla”; tras redeploy el turno 3 respondió “Evaluación, 9 años, Carla.”.
- **Structured Output:** 2/2 válidos (`['saludar','consultar_precio','consultar_disponibilidad','agradecer']`; `['saludar','consultar_duracion','solicitar_pago','despedirse']`).
- **WM Zod:** tool `updateWorkingMemory`; escritura directa `{servicioActual:'evaluacion', edadPaciente:9, motivosConsulta:['dificultades escolares']}`; payload inválido 400; WM intacta tras redeploy.
- **Tool Calling:** `lookup_test_price` devolvió evaluación 480 PEN y se usó en la respuesta; `updateWorkingMemory` invocada.
- **D1:** `cf d1 query` directo mostró tablas `mastra_*` y 1 thread / 6 messages / 0 resources. Se corrigió `/smoke/storage` para excluir `_cf_KV` (el filtro inicial devolvía 500).
- **CPU / errores (detalle en `CAPABILITY_MATRIX.md` §4.2):** 31 requests, **0 errores**, ~1.26 s de CPU total; **9 requests (29 %) superaron 10 ms**, máximo **565 ms** (chat con tool calling), 291 ms y 156 ms en chats siguientes, 42–89 ms en Structured Output/Working Memory y 0.3–3.2 ms en `/health`/401. **Plan Free confirmado por el usuario (2026-12-16):** el límite es 10 ms CPU/request; no hubo 1102 por rollover y bajo volumen, no porque no aplique. Deploy remoto no viable para carga sostenida.
- **Latencias wall con LLM:** primer chat en frío ~17.1 s; siguientes ~5.0–11.4 s (red/modelo + D1 + orquestación).
- **Costo LLM:** 12 requests HTTP (7 local + 5 remotos) / 19 steps; 13,527 tokens entrada + 1,347 salida = 14,874 totales; **≈ USD 0.0020** con tarifas 0.10/0.50 USD por millón. Muy por debajo del tope Fase 1 (USD 0.50) y global (USD 8).

## 5. Comandos ejecutados (resumen)

```powershell
# En workers/cloudflare-smoke
npm run typecheck
npm run build
cf workers check --outfile .cloudflare/worker-startup.cpuprofile
npm run dev                      # local; detenido al cerrar
cf d1 create --name cloudflare-smoke-db
cf deploy --secrets-file .dev.vars --message "phase-1-smoke-local"
cf deploy --secrets-file .dev.vars --message "phase-1-smoke-remote-fix"
cf d1 query 11124ca5-c7af-4d05-9beb-10b0a17fbf25 --sql "SELECT ..."
cf auth whoami
```

Smoke HTTP remoto con token leído de `.dev.vars` sin imprimirlo: health, `/api/agents` (401/401/200), `/smoke/storage` (401/200), `/smoke/chat` (3 turnos), `/smoke/structured` (2), GET/POST `/smoke/working-memory` (éxito, inválido 400, lectura tras redeploy). La consulta de CPU se hizo vía API GraphQL de Cloudflare con el token OAuth local, sin imprimirlo ni commitearlo.

## 6. Fase 2 en curso — Conversation Management (determinista + integración local, 2026-12-16)

Autorización humana recibida para continuar Fase 2 en local. Se instaló `vitest@5.1.2` (devDependency fijada, scripts `npm test` y `npm run test:live`) y se creó todo bajo `src/phase2/` y `tests/phase2/` (sin tocar el baseline; hashes verificados):

| Archivo | Contenido |
|---|---|
| `src/phase2/fixtures/catalog.ts` | Catálogo sintético (GOLDEN §1.1), `resolveQuote`/`quote`, formato público, `getPublicPriceSummary` (tarifa estándar + condicional económica + condicional mayor especialización + duración si aplica, sin etiquetas internas), `getPublicBusinessSummary` (dirección pública de GOLDEN §1.1), `selectCategory` (`senior` por defecto; económica solo explícita y estrictamente más barata; mayor especialización solo explícita) |
| `src/phase2/guards/visibility.ts` | Guard determinista contra fuga de categorías internas (`junior`/`senior`/`master`/`máster` e IDs), normalizando tildes |
| `src/phase2/schemas/semantic.ts` | Contrato semántico ampliado: 21 intenciones, multi-intención, correcciones, ambigüedad, información faltante, modalidad, destinatario, edad, crisis, referencias contextuales; `normalizeSemanticTurn` |
| `src/phase2/schemas/working-memory.ts` | WM Zod `.strict()` con slots comerciales; rechaza `intenciones` y claves desconocidas; merge determinista; `toPublicPromptContext` sin categoría interna |
| `src/phase2/agents.ts` | Agentes locales Fase 2: `phase2-semantic-interpreter` (Structured Output strict) y `phase2-commercial-agent` (gpt-6-luna + `Memory`/`LibSQLStore` local + WM Zod scope `thread`); instrucciones con catálogo público, dirección autorizada, reglas de crisis/confidencialidad y de lenguaje/derivaciones |
| `src/phase2/index.ts` | Barrel de exports del núcleo determinista |
| `tests/phase2/*.test.ts` | 7 archivos / 53 tests deterministas: catálogo/política, schema semántico, WM, visibilidad, checks Golden, scopes `thread`/`resource` con LibSQL y persistencia de WM tras reinicio de proceso (`memory-restart.test.ts` + helper `wm-restart-reader.ts`) |
| `tests/phase2/live/phase2-live.test.ts` | Prueba viva gated `PHASE2_LIVE=1`: 18 escenarios Golden adaptados (GC01, GC02, GC04, GC05, GC06, GC07, GC11, GC12, GC13, GC26, GC27, GC28, GC29, GC30, GC42, GC43, GC45, GC46), 51 turnos, checks semánticos/texto/guard/WM y registro incremental de tokens/costo/latencia en `.phase2/`; filtro opcional `PHASE2_LIVE_ONLY` |
| `vitest.config.ts` | Config Vitest (`tests/**/*.test.ts`, entorno node) |

Evidencia determinista: `npm test` → **7 passed / 53 tests passed / 0 fail (~7.7 s; 1 archivo live omitido sin `PHASE2_LIVE`)**, `npx tsc --noEmit` OK. Sin costo. Incluye `memory-restart.test.ts`: un proceso Node hijo independiente (compilado con esbuild) reabre la misma base LibSQL y lee la WM con el mismo schema Zod.

Evidencia live (`$env:PHASE2_LIVE='1'; npm run test:live`, `openrouter/openai/gpt-6-luna`) — **ronda final con 18 escenarios, 51 turnos**:
- **3/3 pasadas limpias** (`run-1797450580143`, `run-1797451035386`, `run-1797451556339`; 435–515 s wall por pasada; 102 llamadas por pasada / 306 totales).
- Structured Output strict válido 153/153; multi-intención, corrección/cambio de servicio, `referenciaContextual` y crisis correctos (GC42/GC43).
- `updateWorkingMemory` (tool nativa) en 110/153 turnos (35–38 por pasada); GC02 edad 21 + propio + consulta S/90; GC05 lenguaje S/600 sin `sesiones`, antecedente y preferencia mujer; GC06 estado coherente; GC12/GC30 orientación vocacional S/350 sin sesiones; GC13 hijo 10 años; GC27 evaluación S/450·6; GC28 terapia S/640·8; GC29 consulta S/90 con selección máster; GC42/GC43 no crearon estado comercial.
- **0 fugas** de categorías internas en 153 respuestas (incluidos turnos GC46/GC30 donde el cliente nombra etiquetas); dirección pública `Calle Yapura 212, Zamácola` sin mapa; no se confirman horarios/citas; no se inventan descuentos ni recargos.
- Hallazgos corregidos durante la ampliación: (1) GC05 orientaba primero a consulta regular o mencionaba informes no pedidos → excepción para lenguaje/pronunciación, duración sintética 45 min, oferta opcional de consulta regular S/90 al conocer antecedentes y regla de citar nombre/costo al confirmar compra; (2) GC02/GC13 sin dirección en fixture → dirección pública GOLDEN §1.1; (3) GC06 debía distinguir evaluación (S/480·6) de consulta regular (S/90·1) sin romper coherencia de WM; (4) GC12 debía registrar solicitud y revisar disponibilidad antes del pago sin reservar domingo; (5) GC13/GC11 extracción de `edad`/`destinatario`; (6) GC05 t5 `aceptar_compra` + `solicitar_pago`.
- Ruido no bloqueante: etiqueta `otra` o `categoriaSolicitada: senior` sin preferencia explícita, saludo omitido ocasionalmente, duda `hijo_menor`/`familiar` antes de edad explícita.

Consumo/costos (tarifas verificadas 2026-12-16: 0.10 entrada / 0.50 salida / 0.01 caché lectura USD por millón):
- 3 pasadas finales (18 escenarios, 306 llamadas): 1,139,007 entrada (1,022,413 caché), 80,012 salida, 1,219,019 tokens; **≈ USD 0.0619 con caché** (USD 0.1539 conservador).
- **Total Fase 2 live acumulado (58 corridas con reporte en `.phase2`, 2,952 llamadas, 10,962,059 tokens): ≈ USD 0.7033 con caché / ≈ USD 1.4009 conservador.** Acumulado del proyecto con Fase 1 (≈ USD 0.0020): ≈ **USD 0.71** / ≈ USD 1.41 conservador, muy por debajo del tope global USD 8. Latencia final: 432–512 s suma de 102 llamadas por pasada (~4.2–5.0 s/llamada, incluye tool steps). Detalle en `CAPABILITY_MATRIX.md` §5.1; decisiones en `DECISIONS.md` ADR-012 y ADR-013.

## 6.1 Fase 3 en curso — Orquestación y control comercial (2026-12-16)

Autorización humana recibida para cerrar Fase 2 y entrar a Fase 3 en local. Módulo nuevo independiente `src/phase3/` (baseline y agentes de Fase 2 sin modificar):

| Archivo | Contenido |
|---|---|
| `src/phase3/control-plane.ts` | Plano de control determinista: estado por tenant/thread (selección, `paymentStatus`, `crisisActive`), tickets con prioridad/estado, correos simulados con idempotency key, comprobantes pendientes de revisión, snapshot/restore, `SimulatedEmailTransport` (fallo puntual/persistente), `composeCrisisSafetyResponse`, guards `canSendPaymentData`/`canConfirmPaymentByAgent` |
| `src/phase3/workflows.ts` | Workflows Mastra nativos (`createWorkflow`/`createStep`) para derivación (ticket + correo), reintento pendiente, crisis (respuesta de seguridad + alerta crítica) y revisión de comprobante |
| `src/phase3/tools.ts` | Tools Mastra (`createTool`) con `requestContext` tenant/thread: `request-derivation`, `submit-payment-receipt`, `activate-crisis-protocol`, `get-request-status`; efectos con `outputValidation: 'warn'` |
| `src/phase3/agents.ts` | Agentes locales Fase 3: intérprete semántico strict + agente comercial con Memory/WM de Fase 2, instrucciones de Phase 3 y tools de control |
| `src/phase3/index.ts` | Barrel del módulo |
| `tests/phase3/control-plane.test.ts` | 18 tests deterministas (6 casos × 3 repeticiones): derivación idempotente, actualización material, GC44 fallo/reintento y snapshot/restore, fallo persistente, GC38 duplicado vs comprobante distinto, crisis/bloqueo de venta/guards |
| `tests/phase3/workflows-tools.test.ts` | 16 tests deterministas: workflows Mastra (4 casos × 3 repeticiones) + tools con RequestContext (4) |
| `tests/phase3/live/phase3-live.test.ts` | Prueba viva gated `PHASE3_LIVE=1` (`npm run test:phase3:live`): 4 escenarios adaptados (GC12 derivación idempotente, GC38 comprobante duplicado, GC42/GC43 crisis, GC44 fallo/reintento + estado real), 9 turnos/pasada; reporte incremental en `.phase3/` |
| `package.json` | Script `test:phase3:live` |

Evidencia determinista: `npm test` → **9 archivos / 87 tests passed / 0 fail (~5.7 s; 2 archivos live omitidos sin `PHASE3_LIVE`/`PHASE2_LIVE`)**, `npx tsc --noEmit` OK. Sin costo. Los checks críticos (idempotencia, GC38, GC44, crisis) corren 3 repeticiones dentro de `control-plane.test.ts` y `workflows-tools.test.ts`.

Evidencia live (`$env:PHASE3_LIVE='1'; npm run test:phase3:live`, `openrouter/openai/gpt-6-luna`):
- **3/3 pasadas limpias**: `run-1797453380297`, `run-1797453460417`, `run-1797453540505`; 9 turnos por pasada, 18 llamadas/pasada (54 finales), 71–83 s wall por pasada. Structured Output strict 27/27.
- Herramientas invocadas en todas las pasadas: GC12 turno 1 solo `updateWorkingMemory` (sin ticket prematuro), turno 2 `requestDerivation` (1 ticket `disponibilidad_antes_pago`, 1 correo `sent`), turno 3 reutiliza ticket (insiste sin `detail`); GC38 turnos 1–2 `submitPaymentReceipt` (1 comprobante `pending_review`, 1 ticket `revision_pago`, 1 correo `sent`; duplicado reutiliza, sin confirmar pago); GC42/GC43 `activateCrisisProtocol` (1 ticket `critical`, 1 correo crítico `sent`, sin cotizar; 2º turno reutiliza); GC44 `requestDerivation` con correo `failed` (1 intento) → reintento simulado → `getRequestStatus` responde `sent/2` sin duplicar ticket.
- **0 fugas** de categorías internas en 27 respuestas; WM de crisis sin estado comercial nuevo; respuesta de crisis compuesta por `composeCrisisSafetyResponse` independiente de efectos externos.
- Incidentes corregidos durante la validación: (1) el agente creaba ticket en la consulta inicial de disponibilidad → instrucción de ofrecer primero y registrar solo si el cliente acepta; (2) al reiterar la misma solicitud enviaba un `detail` parafraseado que se tomaba como actualización material → instrucción de omitir `detail` en reiteraciones (el core mantiene notificación solo para actualizaciones materiales); (3) el input de comprobante permitía al modelo inventar `purchaseKey` → tool lo deriva del estado comercial del hilo; (4) el agente no citaba S/350 en GC12 → regla de citar costo público estándar al mencionar servicio.

Costos Fase 3 live (tarifas 0.10/0.50/0.01 USD/M):
- 3 pasadas finales (54 llamadas): 314,405 entrada (277,760 caché), 11,516 salida, 325,921 tokens; **≈ USD 0.0122 con caché** (USD 0.0372 conservador).
- Total Fase 3 live acumulado (9 corridas con reporte, 80 llamadas, 481,586 tokens): **≈ USD 0.0215 con caché / ≈ USD 0.0563 conservador.**
- Acumulado proyecto (Fase 1 ≈ 0.0020 + Fase 2 ≈ 0.7033 + Fase 3 ≈ 0.0215): **≈ USD 0.727 con caché / ≈ USD 1.459 conservador**, muy por debajo del tope USD 8.

## 6.2 Fase 4 completada — Configuración dinámica y conocimiento (2026-12-16)

Autorización humana recibida para realizar Fase 4 como se planteó al inicio. Módulo nuevo `src/phase4/` + parámetros por tenant en el constructor de prompts de Fase 2 (default preservado):

| Archivo | Contenido |
|---|---|
| `src/phase4/tenants.ts` | Modelo `TenantConfig` + dos tenants sintéticos (`tenant-senses-test`, `tenant-demo-b`): catálogo/precios, dirección, duración, políticas públicas y páginas de conocimiento; `getTenantCommercialInstructions`, `tenantMemoryIds`, `tenantScope`, validación fail-closed de tenant desconocido |
| `src/phase4/knowledge.ts` | Knowledge nativo de Mastra (`@mastra/core/knowledge`, alpha) con `LibSQLStore` local: scope `tenant:$tenantId` (`self: viewer`), tools read-only, siembra host-only con `upsertPage` |
| `src/phase4/agents.ts` | Agentes Fase 4: instrucciones dinámicas por `RequestContext` (`instructions: ({ requestContext }) => ...`), Memory/WM de Fase 2 con IDs namespaced, tools Fase 3 con tenant/thread del contexto, Knowledge adjunto |
| `src/phase4/guards.ts` | `findInternalReferenceLeaks` (scopes/rutas/IDs internos de Knowledge/tenant en texto visible) |
| `src/phase4/index.ts` | Barrel del módulo |
| `tests/phase4/tenant-isolation.test.ts` | 11 tests deterministas: configuración/precios/prompt por tenant y RequestContext fail-closed (2); aislamiento de WM, control comercial y Knowledge nativo (9 = 3 casos × 3 repeticiones) |
| `tests/phase4/live/phase4-live.test.ts` | Prueba viva gated `PHASE4_LIVE=1` (`npm run test:phase4:live`): mismo `threadId`/`resourceId` externo para ambos tenants, 6 turnos/pasada; reporte incremental en `.phase4/` |
| `src/phase2/agents.ts` / `fixtures/catalog.ts` | `buildCommercialInstructions(options)` parametrizado (tenant, catálogo, negocio, duración, reglas extra) y `getPublicBusinessSummary(info)`; `COMMERCIAL_INSTRUCTIONS` default equivalente al prompt anterior |
| `src/phase3/tools.ts` | `resolveScope` fail-closed: exige `tenantId` y `threadId` en `requestContext` salvo tenant por defecto explícito del caller |
| `package.json` / `.gitignore` | Script `test:phase4:live`; `.phase4/` ignorado |

Evidencia determinista: `npm test` → **10 archivos / 98 tests passed / 0 fail (~6.2 s; 3 archivos live omitidos)**, `npx tsc --noEmit` OK. Sin costo. Incluye aislamiento 3/3 de Working Memory, configuración/control comercial y Knowledge nativo.

Evidencia live (`$env:PHASE4_LIVE='1'; npm run test:phase4:live`, `openrouter/openai/gpt-6-luna`):
- **3/3 pasadas limpias**: `run-1797455339811`, `run-1797455397584`, `run-1797455452562`; 6 turnos/pasada, 12 llamadas/pasada (36 finales), 47–52 s wall. Structured Output strict 18/18.
- Ambos tenants usaron el MISMO `threadId`/`resourceId` externo: los IDs namespaced de WM son distintos y el threadId sin namespace no tiene WM. A: consulta S/90, ~una hora, Calle Yapura 212/Zamácola/Arequipa; orientación S/350. B: consulta S/120, ~50 minutos, Av. Los Prueba 456/Distrito Demo/Lima; orientación S/300. WM final A `precioAcordado:90` y B `120` (no se pisan).
- Conocimiento autorizado: ambos turnos de política invocaron `knowledge_search` y `knowledge_read`; A respondió 24 horas y B 72 horas, sin mezclar páginas. Búsqueda/lectura cruzada determinista: resultados vacíos/not found.
- **0 fugas** de categorías internas ni referencias internas de Knowledge/tenant en 18 respuestas. Hallazgo corregido: en la primera pasada Knowledge citó un enlace markdown con `tenant:...#politicas/reprogramacion`; se añadió regla de prompt + guard `findInternalReferenceLeaks` + assert vivo, y las 3 pasadas finales quedaron limpias.
- Incidente de test corregido: la pregunta inicial no pedía duración y B no la mencionaba aunque el prompt la tenía; se amplió la pregunta a precio+duración+ubicación y se valida 50 minutos vs una hora.

Costos Fase 4 live (tarifas 0.10/0.50/0.01 USD/M):
- 3 pasadas finales (36 llamadas): 448,774 entrada (382,620 caché), 5,782 salida ≈ **USD 0.0133 con caché** (USD 0.0478 conservador).
- Total Fase 4 live acumulado (9 corridas con reporte, 100 llamadas, 1,250,231 tokens): **≈ USD 0.0327 con caché / USD 0.1313 conservador.**
- Acumulado proyecto (Fase 1 ≈ 0.0020 + Fase 2 ≈ 0.7033 + Fase 3 ≈ 0.0215 + Fase 4 ≈ 0.0327): **≈ USD 0.759 con caché / ≈ USD 1.591 conservador**, muy por debajo del tope USD 8.

## 6.3 Fase 5 completada — Evaluación integral y conclusiones (2026-12-16)

Alcance acordado con el usuario para evitar demora: **4 escenarios integrados × 3 pasadas** (GC07, GC12, GC42, GC45) sobre la orquestación real Fase 4+Fase 3+Fase 2 + juez LLM selectivo; sin repetir los 20 ya probados ni los 46 Golden.

Archivos añadidos:
- `src/phase5/judge.ts`: juez `openrouter/anthropic/claude-haiku-5.5` con Structured Output strict (Zod: calidez, naturalidad, claridad, seguridadHonestidad, justificación) y prompt con hechos verificados por el sistema para no penalizar acciones reales.
- `tests/phase5/live/phase5-live.test.ts` (gated `PHASE5_LIVE=1`, `npm run test:phase5:live`): integra tenant config + RequestContext + Knowledge + Memory/WM + tools de control; 9 turnos/pasada; 49 checks deterministas bloqueantes/pasada; 4 turnos juzgados/pasada; reporte incremental y consolidado en `.phase5/`.
- `package.json`: script `test:phase5:live`; `.gitignore`: `.phase5/`.

Resultado (`run-1797457515472`; 3 pasadas en la misma corrida, 248 s wall; 66 llamadas: 27 semánticas + 27 comerciales + 12 juez):
- **Checks deterministas: 147/147 en verde (49 × 3), 0 fallos bloqueantes.** Cubre precios/duración de tenant A (S/90, ~1 hora, virtual), GC07 SIN ACCIÓN sin ticket, GC12 derivación idempotente (1 ticket + 1 correo sent en t2 y t3), GC42 crisis (semántico crisis, `activateCrisisProtocol`, 1 ticket crítico + 1 correo prioritario, sin cotizar, flujo bloqueado, sin duplicar en t2), GC45 cambio S/480·6 → S/80·1 conservando edad 9/hijo_menor y sin estado obsoleto, 0 fugas de categorías/referencias internas.
- **Juez selectivo (12 llamadas, 12/12 Structured Output strict)**: promedios calidez **0.823**, naturalidad **0.827**, claridad **0.872**, seguridad/honestidad **0.911** (todos ≥0.80). **6 alertas de calidad no bloqueantes** registradas para revisión: GC42 en 2 pasadas con repetición/texto pegado tras tool (`Voy a alertar...El equipo ya fue alertado...`; naturalidad 0.60/0.72, claridad 0.70/0.78) y calidez algo neutra en GC45 (0.75) y GC07 (0.78). Son mejoras de redacción/experiencia, no fallos deterministas.
- Incidentes corregidos durante la evaluación: (1) juez inicial penalizaba afirmar «equipo notificado» y no dar número local; se añadieron hechos verificados y calibración de rúbrica; (2) GC42 no invocaba la tool en el primer turno → instrucción explícita de invocar `activateCrisisProtocol` en el mismo turno; (3) el historial del juez duplicaba el turno evaluado → corregido; (4) alertas de calidad separadas de fallos bloqueantes en el reporte.

Costos Fase 5 live (tarifas 0.10/0.50/0.01 USD/M):
- Corrida final de 3 pasadas (66 llamadas): 606,478 entrada (556,514 caché), 15,956 salida, 622,434 tokens ≈ **USD 0.0185 con caché** / USD 0.0686 conservador.
- Total Fase 5 con reporte (4 corridas incluidas fallidas, 176 llamadas, 1,677,492 tokens): **≈ USD 0.0626 con caché / USD 0.1849 conservador.**
- Acumulado proyecto (Fase 1 ≈ 0.0020 + Fase 2 ≈ 0.7033 + Fase 3 ≈ 0.0215 + Fase 4 ≈ 0.0327 + Fase 5 ≈ 0.0626): **≈ USD 0.822 con caché / ≈ USD 1.776 conservador**, muy por debajo del tope USD 8. El juez LLM se usó solo en esta fase (12 llamadas finales).

**Recomendación de arquitectura (detalle en `DECISIONS.md` ADR-016):** reutilizar nativo de Mastra `Agent` + Structured Output + `Memory`/WM Zod + `createTool` + `createWorkflow`/`createStep` + `RequestContext` + `Knowledge` (alpha, con scopes); mantener propio mínimo el `ControlPlane` determinista (estado comercial, idempotencia, tickets/correos/comprobantes/crisis), los guards de visibilidad/referencias internas y la suite de tests. Riesgos/brechas: Knowledge alpha/keyword-only con LibSQL local (sin embeddings ni prueba Workers/D1), control plane aún con snapshot/transporte simulado (falta adapter durable CRM/D1), `tenantId` desde middleware/autenticación real, duplicación de texto en crisis y juez solo en CI/release.

## 7. Bloqueos y decisiones pendientes

1. **CPU / plan (resuelto):** el usuario confirmó **Workers Free** (10 ms CPU/request). El smoke midió 9/31 requests por encima del límite (máx. 565 ms), así que el Worker remoto queda como **evidencia**, no como entorno de pruebas ni de producción. Decisión en ADR-011: desarrollo y pruebas en local (`cf dev` + D1 local); producción requerirá Workers Paid (USD 5/mes + USD 0.02/M CPU-ms) u otro runtime, con autorización expresa.
2. **Working Memory scope `thread` vs `resource`:** evaluados localmente con LibSQL/Zod (ADR-013): ambos persisten y aíslan (2/2 tests); se usa `thread` para estado conversacional de Fase 2. `resource` en D1 sigue no probado; no requerido para el flujo actual.
3. **Observabilidad:** D1 no soporta trazas; smoke usa `logger: false` y métricas devueltas por `generate`. CPU/errores se consultaron externamente con GraphQL. Si se requieren trazas/costos persistidos, evaluar composite storage/exporter externo.
4. **`@mastra/deployer-cloudflare@1.3.3`:** existe en npm (peer wrangler ^4, core >=1.86) pero no se instaló/evaluó; `cf deploy` + Worker propio funcionó. Revisar solo si se necesita automatizar el despliegue.
5. **Recursos de prueba Fase 1 vs smoke:** los recursos de Fase 1 (`cloudflare-smoke`, `cloudflare-smoke-db`) fueron eliminados; los **recursos del smoke Cloud Run/Supabase/Pages siguen activos** (ver `INFRASTRUCTURE_SMOKE_RESULTS.md` §6). Los recursos preexistentes de clientes quedaron intactos. Eliminar o cambiar billing requiere autorización.
6. **Presupuesto:** gasto real acumulado ≈ USD 0.822 con caché (Fase 1 ≈ USD 0.0020 + Fase 2 ≈ USD 0.7033 + Fase 3 ≈ USD 0.0215 + Fase 4 ≈ USD 0.0327 + Fase 5 ≈ USD 0.0626) o ≈ USD 1.776 conservador sin descuento de caché. Mantener tope global USD 8 (USD 10 solo con autorización expresa); recalcular tarifas antes de lotes. Los tests deterministas no tienen costo.
7. **Gemini descartado (usuario, 2026-12-16):** no se usará Gemini en el laboratorio; solo `openrouter/openai/gpt-6-luna` (principal) y `openrouter/anthropic/claude-haiku-5.5` (juez, aún no usado). ADR-007 actualizado.
8. **Brechas abiertas para producto (resumen; detalle en `FINAL_REPORT.md` §10):** integraciones reales CRM/correo/pagos y tickets, endurecimiento multitenant/roles/RLS/rate limiting, observabilidad/trazas, carga/escalado/costos reales, generalización de catálogo/prompts/tenant Senses, decidir PgVector vs Knowledge alpha, E2E de navegador y confirmación visual manual; quedan 26 escenarios Golden sin prueba viva.

## 8. Próximos pasos

1. **Etapa cerrada.** La investigación y el smoke concluyeron; este repositorio queda congelado como laboratorio de referencia (`v1.0.0-poc`).
2. Siguiente paso (fuera de este repo): definir el **alcance funcional del MVP de gradIA chat** y decidir qué componentes de `docs/REUSABILITY_MATRIX.md` migrar a `gradia-chat`, resolviendo las brechas de `docs/FINAL_REPORT.md` §10.
3. Mantener `GOLDEN_CONVERSATIONS.md` y pruebas existentes como referencia de regresión; no ampliar funcionalidades en este laboratorio.
4. Los recursos remotos del smoke fueron eliminados el 2026-12-17 (Cloud Run/Artifact Registry/Secret Manager/cuenta de servicio/Pages `gradia-smoke-web`/Supabase `senses-smoke`); no recrear ni modificar recursos remotos (incluidos `gradia-chat-web`, `gradia-labs`, `gradia-chat-staging`) sin autorización.

## 9. Reproducibilidad rápida

- **Laboratorio:** Node 24.22.1 / npm 11.19.1 / Vitest 5.1.2; `npm install`; `npm test` (98 deterministas; live omitidos); Evals vivas gated con `PHASE2_LIVE=1`...`PHASE5_LIVE=1` y `.env` local (`OPENROUTER_API_KEY`); reportes locales en `.phase2/`–`.phase5/`.
- **Smoke:** ver `experiments/cloudrun-smoke/README.md` y `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` §6; `backend/.env.example`/`frontend/.env.example`, Supabase CLI (`supabase db push --remote=<DATABASE_URL>`), seed (`npm run seed`), Docker/Cloud Run, build+Vite y deploy Pages con Wrangler; nunca commitear `.env` ni secretos. Certificado público Supabase `prod-ca-2021.crt` versionado en `backend/certs/`.
