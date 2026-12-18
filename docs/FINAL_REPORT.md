# Informe técnico final — Laboratorio Mastra para gradIA chat

**Fecha:** 2026-12-17 · **Repositorio:** `mastra-whatsapp-poc` (rama `main`) · **Estado:** Investigación y smoke cerrados; no iniciar desarrollo del CRM hasta definir el alcance funcional del MVP.

> Documento consolidado de cierre. Las evidencias reproducibles están en `tests/`, `experiments/cloudrun-smoke/`, `docs/CAPABILITY_MATRIX.md`, `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` y los reportes locales ignorados `.phase2/`–`.phase5/`. La matriz de componentes reutilizables está en `docs/REUSABILITY_MATRIX.md`.

## 1. Resumen ejecutivo

Se investigó y validó técnicamente una arquitectura para gradIA chat basada en **Mastra (agentes, Structured Output, memoria/Working Memory, tools, workflows, RequestContext)** sobre **Node/Hono**, desplegada en **Google Cloud Run (Docker)**, con **Supabase PostgreSQL/Auth/Storage/pgvector** y frontend **React/Vite en Cloudflare Pages**. Los experimentos se hicieron con datos 100 % sintéticos y sin tocar recursos de clientes.

**Resultado:** la arquitectura es viable para construir el producto y los componentes principales son reutilizables (con refactorizaciones acotadas). Se validaron:
- contrato semántico estricto y agentes comerciales con `gpt-6-luna`;
- Working Memory Zod scope `thread` persistente (incluida persistencia entre procesos y redeploy);
- control comercial determinista con tools/workflows nativos de Mastra e idempotencia durable en PostgreSQL (tickets, correos simulados, comprobantes, crisis);
- configuración dinámica por tenant, `RequestContext`, aislamiento multitenant y PgVector con filtro obligatorio por tenant;
- Cloud Run con Docker/Secret Manager, Supabase Auth JWT, Storage privado con URL firmada, Pages y CORS/HTTPS;
- suite de laboratorio: **98 tests deterministas** y pruebas vivas 3/3 en Fases 2–4; Fase 5 integrada con **147/147 checks deterministas** y juez selectivo;
- suite del smoke contra Cloud Run remoto: **49/49 checks** y **6/6 checks de persistencia** tras nueva revisión.

**No significa preparación para producción:** quedan brechas de seguridad, observabilidad, escalado/costos, integraciones reales (CRM/correos/pagos), administración de tenants/roles, pruebas de carga y verificación manual final del navegador. La prueba manual del frontend detectó un bug de historial (título vacío + hilo no persistido al recargar), corregido y redeployado en el commit `d45c874`; la confirmación visual final del usuario queda registrada como pendiente.

## 2. Objetivos y alcance de la investigación

**Objetivo:** determinar qué capacidades nativas de Mastra pueden reutilizarse en un motor multitenant de asistentes comerciales por WhatsApp, y validar la infraestructura candidata (Cloud Run + Supabase + Cloudflare Pages) antes de construir el CRM.

**Alcance realizado:** Fases 0–5 del laboratorio (`docs/DISCOVERY_PLAN.md`) + Smoke de infraestructura (`docs/INFRASTRUCTURE_SMOKE_PLAN.md` y `docs/INFRASTRUCTURE_SMOKE_RESULTS.md`). Datos, usuarios, comprobantes, documentos y archivos sintéticos. El baseline existente se preservó sin refactorizar (hashes: `agent.ts` `9BA89C0EDB30EBA4`, `semantic-agent.ts` `1DAF2CE9685E7DA0`, `index.ts` `6841F69E4DE9588D`, `schedule-tools.ts` `E3E022D8489B6C94`).

**Fuera de alcance:** construir el CRM, crear el repositorio `gradia-chat`, integrar WhatsApp real, usar datos reales de pacientes, implementar funcionalidades comerciales nuevas en esta etapa, o modificar `GOLDEN_CONVERSATIONS.md`.

## 3. Arquitectura tecnológica validada

```text
Cloudflare Pages (React + Vite; Supabase Auth login/chat/historial)
  │ HTTPS + JWT Supabase + CORS restringido
  ▼
Cloud Run `gradia-smoke` (Docker, Node 24, Hono + @mastra/hono)
  ├─ Auth JWT Supabase (getUser con Publishable Key) + membresía en smoke_tenant_members
  ├─ Semantic Interpreter (Structured Output strict) + Commercial Agent (GPT-6 Luna vía OpenRouter)
  ├─ Memory + Working Memory Zod scope thread → PostgresStore (@mastra/pg)
  ├─ Control Plane durable PostgreSQL (smoke_cases/tickets/emails/receipts + advisory lock por hilo)
  ├─ Tools/Workflows nativos Mastra + RequestContext
  ├─ PgVector + embeddings OpenAI-compatible (OpenAI/text-embedding-3-small vía OpenRouter)
  └─ Supabase Storage privado con URL firmada
  │ Session Pooler PostgreSQL 5432, TLS validado con prod-ca-2021.crt, pool 4+1 por instancia
  ▼
Supabase `senses-smoke`: PostgreSQL 17, Auth, Storage privado, pgvector, migraciones/RLS versionadas
```

Evidencia de despliegue y recursos: `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` §1 y §2; código en `experiments/cloudrun-smoke/`; migración en `experiments/cloudrun-smoke/supabase/migrations/20261216000001_smoke_schema.sql`.

## 4. Capacidades nativas de Mastra verificadas

| Capacidad | Evidencia | Nivel |
|---|---|---|
| `Agent` con instrucciones dinámicas por `RequestContext` | `src/phase4/agents.ts`, `experiments/cloudrun-smoke/backend/src/agents.ts`; vivo Fase 4 (mismo threadId externo en A/B, precios/dirección/duración distintos) | ✅ Verificada en local/smoke |
| Structured Output strict Zod | Intérprete semántico en Fases 2–5 y juez; 153/153 llamadas Fase 2, 27/27 Fase 3, 18/18 Fase 4, 18/18 Fase 5; smoke 200 en todos los turnos; `tests/phase2/semantic-schema.test.ts` | ✅ Verificada |
| `Memory` + Working Memory Zod scope `thread` | `src/phase2/agents.ts`, `tests/phase2/working-memory.test.ts`, `tests/phase2/memory-scope.test.ts`, `tests/phase2/memory-restart.test.ts`; `PostgresStore` en smoke | ✅ Verificada (local LibSQL y Postgres remoto) |
| Tools nativas (`createTool`) | `src/phase3/tools.ts`, `experiments/cloudrun-smoke/backend/src/tools.ts`; tools `requestDerivation`/`submitPaymentReceipt`/`activateCrisisProtocol`/`getRequestStatus` invocadas en vivo; `tests/phase3/workflows-tools.test.ts` | ✅ Verificada |
| Workflows nativos (`createWorkflow`/`createStep`) | `src/phase3/workflows.ts`, `experiments/cloudrun-smoke/backend/src/workflows.ts`; 4 workflows deterministas probados 3/3 en `workflows-tools.test.ts`; registrados en Mastra del smoke | ✅ Verificada (local; no expuestos aún como flujo público del producto) |
| `PostgresStore` (`@mastra/pg@1.40.1`) + Supabase Session Pooler | `experiments/cloudrun-smoke/backend/src/agents.ts`, `db.ts`; tablas Mastra creadas, historial/WM persistidos tras nueva revisión | ✅ Verificada en smoke |
| `PgVector` (`@mastra/pg`) + scopes/aislamiento | `experiments/.../src/vector.ts`; A recupera 24 h y B 72 h; `tests/phase4/tenant-isolation.test.ts`; smoke §2.3 | ✅ Verificada (embeddings vía OpenRouter; sin chunking/híbrido) |
| Knowledge nativo (alpha, scopes `tenant:$tenantId`) | `src/phase4/knowledge.ts`; `tests/phase4/tenant-isolation.test.ts` (búsqueda/lectura cruzada vacía/not found); vivo Fase 4 | ⚠️ Parcialmente verificada (alpha, keyword-only con LibSQL local; no PgVector/Workers) |
| `RequestContext` fail-closed | `src/phase4/agents.ts`, `experiments/.../src/agents.ts`; sin tenantId/tenant desconocido lanza error; tools leen tenant/thread del contexto | ✅ Verificada |
| Juez LLM selectivo con Agent + Structured Output | `src/phase5/judge.ts`; 12 llamadas `claude-haiku-5.5` Fase 5, promedios ≥0.82, 6 alertas de calidad separadas de fallos bloqueantes | ✅ Verificada (evaluación, no producción) |

No se usaron `Processors` nativos para el control (revisados; el guard determinista de salida cubrió categorías/referencias internas); no se instalaron MCP/plugins adicionales.

## 5. Componentes propios desarrollados

| Componente | Ruta | Motivo |
|---|---|---|
| Núcleo determinista de catálogo/precios/categorías | `src/phase2/fixtures/catalog.ts` | Mastra no aporta reglas comerciales; precios/categorías desde fixture |
| Guard de visibilidad de categorías internas | `src/phase2/guards/visibility.ts` | Evitar fugas de etiquetas internas al cliente |
| Contrato semántico ampliado + WM estricta | `src/phase2/schemas/semantic.ts`, `schemas/working-memory.ts` | Multi-intención, correcciones, crisis; prohibir intenciones en WM (ADR-004) |
| Plano de control comercial (in-memory y durable PostgreSQL) | `src/phase3/control-plane.ts`, `experiments/cloudrun-smoke/backend/src/control-plane.ts` | Idempotencia, tickets/correos/comprobantes/crisis, bloqueo transaccional por hilo; no existe modelo de dominio nativo en Mastra |
| Tools/Workflows de control | `src/phase3/tools.ts`, `workflows.ts`; `experiments/.../src/tools.ts`, `workflows.ts` | Interfaz segura para el agente; orquestación determinista |
| Configuración por tenant + instrucciones dinámicas | `src/phase4/tenants.ts`, `src/phase4/agents.ts`; `src/phase2/agents.ts` (`buildCommercialInstructions`) | Catálogo/políticas/precios/dirección por negocio; prompt sin precios hardcodeados |
| Guard de referencias internas de Knowledge/tenant | `src/phase4/guards.ts` | No exponer scopes/rutas/IDs internos; hallazgo corregido en vivo |
| Auth Supabase + resolución de tenant/membresía | `experiments/.../src/auth.ts`, `app.ts` | Tenant desde identidad autenticada, nunca desde el frontend |
| Vector store multi-tenant + embeddings | `experiments/.../src/vector.ts` | PgVector con filtro obligatorio `tenantId` y verificación post-filtro |
| Storage privado con URL firmada | `experiments/.../src/storage.ts` | Prefijo por tenant, bucket privado, expiración corta |
| Juez selectivo | `src/phase5/judge.ts` | Evaluar calidad/empatía sin sustituir checks deterministas |
| Scripts de smoke/verificación | `experiments/.../scripts/` (`check-db`, `check-remote`, `check-connections`, `seed`, `smoke-suite`, `smoke-persistence`, `smoke-local`) | Reproducir conexión, seed y validación integral |

## 6. Resultados de los experimentos y Evals

### 6.1 Fases deterministas (sin costo LLM)
- `npm test`: **10 archivos / 98 tests passed / 4 archivos live skipped** (`vitest@5.1.2`, ~6 s). Incluye catálogo/precios, contrato semántico, WM Zod, guard de visibilidad, scopes thread/resource con LibSQL, persistencia de WM tras reinicio con proceso hijo, checks Golden, control plane/workflows/tools Fase 3 e aislamiento de 2 tenants con Knowledge nativo (3 repeticiones).
- Backend del smoke: `npm run typecheck` y `npm test` → **1 archivo / 7 tests passed**; frontend `npm run typecheck`/`npm run build` OK.

### 6.2 Pruebas vivas con LLM (gpt-6-luna; datos sintéticos)
| Ronda | Cobertura | Resultado | Evidencia |
|---|---|---|---|
| Fase 2 | 18 escenarios Golden adaptados (GC01, GC02, GC04, GC05, GC06, GC07, GC11, GC12, GC13, GC26, GC27, GC28, GC29, GC30, GC42, GC43, GC45, GC46), 51 turnos/pasada × 3 | **3/3 limpias**; 153 respuestas, 0 fugas; Structured Output 153/153; 110/153 turnos con `updateWorkingMemory` | `docs/CAPABILITY_MATRIX.md` §5.1; `tests/phase2/live/phase2-live.test.ts` |
| Fase 3 | GC12/GC38/GC42-GC43/GC44, 9 turnos/pasada × 3 | **3/3 limpias**; 1 ticket/correo idempotente; duplicado sin crear; crisis única; fallo/reintento `sent/2` | `docs/CAPABILITY_MATRIX.md` §6; `tests/phase3/live/phase3-live.test.ts` |
| Fase 4 | 2 tenants sintéticos, mismo threadId externo, 6 turnos/pasada × 3 | **3/3 limpias**; precios/dirección/duración distintos; WM 90 vs 120; Knowledge 24 h vs 72 h; 0 fugas | `docs/CAPABILITY_MATRIX.md` §7; `tests/phase4/live/phase4-live.test.ts` |
| Fase 5 (alcance reducido acordado) | GC07/GC12/GC42/GC45 × 3 pasadas integradas + juez selectivo | **147/147 checks deterministas**; juez 12/12 válidas, promedios calidez 0.823 / naturalidad 0.827 / claridad 0.872 / seguridad-honestidad 0.911; 6 alertas de calidad no bloqueantes | `docs/CAPABILITY_MATRIX.md` §8; `tests/phase5/live/phase5-live.test.ts` |

**Cobertura Golden:** 20 de 46 escenarios distintos pasaron por prueba viva en laboratorio (18 de Fase 2 + GC38/GC44 de Fase 3; GC43/GC42 y GC12 se repitieron en Fase 3/5). **26 escenarios Golden no tienen prueba viva** (pendiente opcional, no bloqueante de esta etapa).

### 6.3 Smoke de infraestructura
- Suite integral `scripts/smoke-suite.ts` contra Cloud Run remoto: **49/49 checks** (GC07, GC12, GC38, GC42, GC45; auth sin token/inválido; aislamiento hilo/WM; historial; WM; tools; PgVector; Storage; concurrencia). Detalle en `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` §2.3.
- Persistencia tras nueva revisión `gradia-smoke-00002-t6n`: **6/6 checks** (`scripts/smoke-persistence.ts`).
- Pruebas manuales de frontend: build/deploy/CORS/API validadas; el usuario reportó falla de historial al recargar → causa identificada (título `""` + `threadId` no persistido), corregida en `experiments/cloudrun-smoke/frontend/src/App.tsx`, redeploy en Pages (commit `d45c874`). **Confirmación visual final del navegador: pendiente del usuario** (no se ejecutó automatización de navegador).

## 7. Resultados del Smoke Test de infraestructura

- **Cloud Run `gradia-smoke`** (`us-east5`): 1 vCPU, 512 MiB, min 0, max 2, concurrencia 5, timeout 120 s, request-based; URL `https://gradia-smoke-1076212584535.us-east5.run.app`; revisiones `gradia-smoke-00001-2td`, `gradia-smoke-00002-t6n`. Imagen en Artifact Registry `gradia-smoke/backend:v1`; 4 secretos en Secret Manager; cuenta de servicio dedicada.
- **Supabase `senses-smoke`**: PostgreSQL 17.0.12, Session Pooler 5432 con TLS validado (`prod-ca-2021.crt`), migración `20261216000001_smoke_schema.sql` aplicada con Supabase CLI (dry-run + push), tablas `smoke_tenant_members`, `smoke_thread_owners`, `smoke_commercial_cases`, `smoke_tickets`, `smoke_emails`, `smoke_receipts`, `smoke_documents` + tablas Mastra; `vector` y `pgcrypto`; RLS en tablas propias y Storage; bucket privado `gradia-smoke-private`; 2 usuarios Auth sintéticos y membresías; 4 archivos/documentos indexados.
- **Cloudflare Pages `gradia-smoke-web`**: `https://gradia-smoke-web.pages.dev`; deploy con `wrangler@4 pages deploy` usando OAuth de `cf` (la CLI `cf` v1.0.0-beta.21 indica no soportar `cf pages deploy` legacy).
- **HTTPS/CORS:** endpoint Cloud Run HTTPS; preflight `OPTIONS` desde origen Pages → 204 con `Access-Control-Allow-Origin` correcto; variables públicas del frontend únicamente.
- **Auth JWT:** login Supabase, `auth.getUser` con Publishable Key, membresía en `smoke_tenant_members`; sin token 401; token inválido 401; B no lee hilo/WM de A (403); Storage B no accede a archivo A (404).
- **Vector/Storage:** `openai/text-embedding-3-small` vía OpenRouter OpenAI-compatible (1536 dims); A solo 24 h, B solo 72 h; URL firmada A descarga 200; bucket privado.
- **Concurrencia/idempotencia:** 2 mensajes concurrentes + 6 lecturas simultáneas OK; historial ≥4 mensajes; WM válida; hasta 2 instancias activas observadas en Cloud Monitoring; tickets/correos/comprobantes idempotentes.
- **Persistencia:** WM/caso/ticket/correo/comprobante/hilo persistieron tras nueva revisión.

## 8. Rendimiento, latencia, consumo y costos

| Métrica | Observación |
|---|---|
| Health Cloud Run | cold ~0.86–0.97 s; warm ~308 ms |
| Chat completo (semántico + comercial + tools; remoto) | 7.8–13.9 s por turno (medido en 13 chats de suite) |
| Endpoints de lectura (threads/messages/case) | ~150–559 ms |
| Cloud Run CPU (1 vCPU, muestras 60 s) | ~0.9–12.9 % de vCPU |
| Cloud Run memoria (512 MiB) | ~39–41 % (~200 MiB) |
| PostgreSQL | `max_connections=60`; ~18 conexiones totales observadas (Supavisor idle 8); pool smoke 4+1 por instancia; sin agotamiento |
| Tokens suite smoke | 135,702 entrada (112,116 caché) / 2,480 salida (usage comercial; semántico aparte) ≈ USD 0.0047 con caché (estimación inferior) |
| Costos laboratorio LLM | Fase 1 ≈ USD 0.0020; Fase 2 ≈ USD 0.7033 caché / 1.4009 conservador; Fase 3 ≈ USD 0.0215 / 0.0563; Fase 4 ≈ USD 0.0327 / 0.1313; Fase 5 ≈ USD 0.0626 / 0.1849; **acumulado ≈ USD 0.822 caché / ≈ USD 1.776 conservador** frente a tope USD 8 |
| Infraestructura | Cloud Run con billing habilitado y límite USD 5/mes + alertas 50/80/100 % configuradas por el usuario; Supabase Free/Pages Free; sin servicios pagos adicionales. No se midió factura final de GCP/Supabase; verificar en consolas de billing/costos |

Las cifras de costos de laboratorio provienen de los reportes `.phase*/live-run-*.json` (ignorados por Git) y tarifas OpenRouter 0.10/0.50/0.01 USD/M verificadas 2026-12-16. El smoke remoto no devuelve tokens del intérprete semántico interno en `/api/chat`; el costo real es levemente superior al estimado de la suite.

## 9. Limitaciones y riesgos identificados

1. **No es producción:** el smoke no reemplaza pruebas de carga sostenida, HA, backups/DR, rotación de secretos, monitoreo de seguridad, rate limiting, auditoría ni gestión de incidentes.
2. **Frontend mínimo:** sin pruebas automatizadas de navegador, sin streaming, sin i18n/diseño final; el bug de historial desplegado se corrigió, pero falta confirmación visual del usuario. `localStorage` guarda solo el id de hilo por usuario.
3. **Supabase Session Pooler:** requiere CA propia de Supabase (`prod-ca-2021.crt`) y conexión host/puerto/ssl explícita; `pg_stat_ssl` a través del pooler no refleja el tramo cliente→pooler. Límite de 60 conexiones en plan actual; el pool por instancia está acotado a 4+1, pero el crecimiento horizontal exige revisar cuotas/plan.
4. **Cloud Run:** bill activo con límite mensual; `min=0` produce cold starts (~0.9 s health) y el chat depende de latencia del proveedor LLM (7.8–13.9 s). Primeros requests `/api/*` tras deploy devolvieron 401 de Google durante propagación de IAM; no es fallo de la app pero requiere espera/reintento en automatizaciones.
5. **Pages legacy:** `cf pages deploy` no soportado en `cf 1.0.0-beta.21`; se usó Wrangler 4 con OAuth de `cf`. Riesgo de deprecación de Pages hacia Workers Static Assets.
6. **Knowledge nativo alpha:** búsqueda keyword-only con LibSQL local en Fase 4; no se probó sobre PgVector/Workers/D1; el smoke usa PgVector directo con embeddings. `smoke_documents` quedó en la migración pero el índice vectorial real lo gestiona `PgVector` (deuda de limpieza).
7. **Embeddings:** `openai/text-embedding-3-small` funciona vía endpoint OpenAI-compatible de OpenRouter, aunque no aparece en `/api/models` de OpenRouter; dependencia de proveedor no garantizada contractualmente. Sin chunking/hybrid search ni evaluación semántica amplia.
8. **Idempotencia/control plane:** probado con datos sintéticos y correos simulados; no hay integración real con CRM/email/pagos. El lock por hilo usa advisory locks de Postgres; falta probar cargas concurrentes más altas y fallos de red/transacciones.
9. **Observabilidad:** Mastra `logger:false` y sin exporter de trazas; solo Cloud Logging/Monitoring básico y métricas de la suite. Studio no está expuesto en producción (recomendación: solo local/staging autenticado).
10. **Ruido de calidad:** Fase 5 registró 6 alertas de calidad no bloqueantes (repetición/texto pegado en crisis GC42 en 2 pasadas; calidez neutra en GC07/GC45); no son fallos deterministas pero deben pulirse.
11. **Sesgo de negocio Senses:** fixtures, prompts, nombres de servicios/precios, dirección, IDs de tenant y reglas de categorías provienen de Senses/GC; requieren generalización por tenant antes de producto.
12. **Seguridad:** `auto_expose_new_tables=false` está solo en config local; el proyecto Supabase remoto debe revisarse (grants/RLS de tablas Mastra y PgVector, RLS de Storage, roles de membresía, rate limiting, rotación de claves y limpieza de endpoints `/api/smoke/*`).

## 10. Brechas pendientes antes de producción

1. Definir el alcance funcional del MVP de gradIA chat y el modelo de datos/CRM objetivo (fuera de esta etapa).
2. Diseñar autenticación/autorización de producto: roles, múltiples membresías/tenants, provisioning de usuarios, auditoría, rotación de secretos, rate limiting, protección de endpoints internos.
3. Revisar y endurecer Supabase: RLS/grants en todas las tablas (incluidas Mastra/PgVector), Storage, backups, límites del plan y política de retención.
4. Reemplazar adaptadores simulados por integraciones reales (CRM, tickets, correo, pagos/comprobantes) con idempotencia durable y manejo de fallos/reintentos; validar contra APIs reales solo con autorización.
5. Observabilidad/trazas de Mastra, alertas y métricas de negocio; CI de tests deterministas + Evals selectivas + E2E de navegador.
6. Pruebas de carga/concurrencia, escalado y costo real (Cloud Run/Supabase), más verificación de navegador manual/automatizada.
7. Generalizar configuración multitenant (catálogo/precios/políticas/conocimiento) y eliminar acoplamientos Senses; decidir PgVector vs Knowledge nativo alpha.
8. Decidir runtime/hosting de producción (Cloud Run vs Workers Paid/otro), Pages legacy vs Workers Static Assets, y política de presupuesto/contratación.
9. Pulir calidad conversacional (crisis redundante, calidez) y ampliar cobertura Golden si aporta valor (26 escenarios sin prueba viva).

## 11. Conclusiones sobre la viabilidad de la arquitectura

La combinación **Mastra nativo + control plane determinista propio mínimo + Cloud Run + Supabase PostgreSQL/Auth/Storage/pgvector + Cloudflare Pages** es **técnicamente viable** para gradIA chat: las capacidades críticas se demostraron con checks deterministas y pruebas vivas, y el smoke remoto funcionó de extremo a extremo con costos bajos y límites controlados. El mayor valor de Mastra está en Agent/Structured Output/Working Memory/Tools/Workflows/RequestContext; el control comercial (precios, idempotencia, tickets, crisis, comprobantes) debe seguir siendo determinista y no depender del LLM.

La evidencia respalda reutilizar la arquitectura y los componentes del laboratorio, **pero no declarar el sistema listo para producción** hasta cerrar las brechas de la sección 10. El riesgo principal no es Mastra sino la integración real con CRM/terceros, la seguridad multitenant a escala, la observabilidad y los costos operativos.

## 12. Recomendaciones para la construcción de gradIA chat

1. **Congelar el laboratorio** como referencia y etiquetar `v1.0.0-poc`; no seguir agregando funcionalidades al PoC.
2. **Definir primero el alcance funcional del MVP** y el modelo de tenants/roles/datos antes de crear `gradia-chat`.
3. **Reutilizar** (ver `docs/REUSABILITY_MATRIX.md`): guard de visibilidad, contrato semántico/WM estricta, patrón de instructions builder, `PostgresStore`/`PgVector`, config PostgreSQL/TLS, `ControlPlane` durable, tools/workflows, RequestContext/auth, Storage privado, Docker/Deployment config y tests como base de regresión.
4. **Refactorizar antes de incorporar:** generalizar catálogo/servicios/prompts/tenant IDs (quitar Senses), limpiar `smoke_*`/endpoints de smoke, renombrar tablas, agregar RLS/grants completos, auth multiusuario/roles, observabilidad y CI.
5. **Mantener el principio determinista primero:** precios, estado, idempotencia, crisis y derivaciones en código; LLM solo redacción/interpretación y juez selectivo en evaluación.
6. **Validar la migración a producción con evidencia propia:** pruebas de carga/costos reales, E2E de navegador, integración real con CRM y autorización previa para cualquier servicio pago.
7. **Recursos:** los recursos remotos del smoke fueron **eliminados el 2026-12-17 con autorización** (Cloud Run `gradia-smoke`, Artifact Registry, Secret Manager, cuenta de servicio, Pages `gradia-smoke-web` y Supabase `senses-smoke`; detalle en `INFRASTRUCTURE_SMOKE_RESULTS.md` §7). Se preservaron `gradia-chat-web`, `gradia-labs`, `gradia-chat-staging` y recursos de clientes. El código/migraciones/documentación permiten recrear el smoke si hace falta; no recrear ni modificar recursos remotos sin autorización.

## Anexo A — Reproducibilidad y verificaciones

**Versiones verificadas (2026-12-16/17):** Node `v24.22.1`, npm `11.19.1`, Vitest `5.1.2`, TypeScript `6.0.3`, `@mastra/core@1.89.0`, `@mastra/memory@1.44.0`, `@mastra/pg@1.40.1`, `@mastra/hono@1.7.31`, `@mastra/libsql@1.34.0`, `hono@^4.13.27`, `zod@^4.5.0`, React 19/Vite 8, gcloud SDK `596.0.0`, Supabase CLI `3.6.0`, Docker Desktop/CLI `4.103.0`/`29.10.2`; modelos `openrouter/openai/gpt-6-luna` y juez `openrouter/anthropic/claude-haiku-5.5`; embeddings `openai/text-embedding-3-small` (1536 dims) vía OpenRouter.

**Comandos de laboratorio:**
```powershell
npm install
npm test                                  # 98 tests deterministas; live omitidos
npx tsc --noEmit
$env:PHASE2_LIVE='1'; npm run test:live   # viva Fase 2 (cuesta tokens)
$env:PHASE3_LIVE='1'; npm run test:phase3:live
$env:PHASE4_LIVE='1'; npm run test:phase4:live
$env:PHASE5_LIVE='1'; npm run test:phase5:live
```
Requiere `.env` local con `OPENROUTER_API_KEY` (ignorado por Git). Evidencia local generada en `.phase2/`–`.phase5/` (ignorados por Git; no se versionan secretos). `GOLDEN_CONVERSATIONS.md` no se modifica.

**Comandos/requisitos del smoke:** ver `experiments/cloudrun-smoke/README.md` y `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` §6:
- configurar `experiments/cloudrun-smoke/backend/.env` y `frontend/.env` desde los `.env.example` (secretos locales ignorados);
- Supabase CLI autenticado, `supabase db push --remote=<DATABASE_URL>` (migración+RLS+Storage+pgvector) y `npm run seed` en backend;
- Docker build/push a Artifact Registry y `gcloud run deploy` con los flags/límites documentados; Secret Manager para secretos;
- frontend build con variables públicas y deploy independiente en Pages;
- verificación: `npm run check:db`, `check:remote`, `check:connections`, `smoke-suite.ts`, `smoke-persistence.ts`.

**Revisión de secretos:** `git ls-files`/`git log` no muestran `.env`, `.dev.vars` ni valores de claves (`sk-or-v1-`, `sk-proj-`, `sb_secret_`, `sb_publishable_` largos, URLs con contraseña); solo se versionan `.env.example`, placeholders y el certificado público `prod-ca-2021.crt`. `.env` locales y `.phase*/` están ignorados por Git. Los secretos remotos viven en Secret Manager/entorno local del usuario.
