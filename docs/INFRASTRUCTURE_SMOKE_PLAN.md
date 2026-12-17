# Infrastructure Smoke Plan — Cloud Run + Supabase + Cloudflare Pages + Mastra

**Fecha:** 2026-12-16 · **Estado:** EJECUTADO en local + remoto (2026-12-16/17) — resultados, métricas y conclusiones en `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` · **Commit de referencia del laboratorio:** `9a48bc4` (árbol limpio).

> Alcance: validar la infraestructura candidata de gradIA chat antes de construir el CRM. No se modifica el laboratorio existente (`src/phase2`–`src/phase5`, `tests/`, `workers/cloudflare-smoke/`) ni se crean recursos remotos hasta recibir autorización expresa. Todo dato y usuario será sintético.

## 1. Inspección local realizada (2026-12-16)

| Verificación | Resultado |
|---|---|
| Repositorio / git | Rama `main`, árbol limpio, último commit `9a48bc4` (Fases 0–5 completadas en local; 98 tests deterministas y evidencia viva 3/3 por fase) |
| Runtime local | Node `v24.22.1`, npm `11.19.1`; `package-lock.json` presente; baseline con hashes sin cambios (`agent.ts` `9BA89C0EDB30EBA4`, `semantic-agent.ts` `1DAF2CE9685E7DA0`, `index.ts` `6841F69E4DE9588D`, `schedule-tools.ts` `E3E022D8489B6C94`) |
| Dependencias Mastra instaladas | `@mastra/core@1.89.0`, `@mastra/memory@1.44.0`, `@mastra/libsql@1.34.0`, `@mastra/observability@1.25.1`, `zod@^4.5.0`; `@mastra/pg` **no instalado**; `hono`/`@mastra/hono` solo en `workers/cloudflare-smoke/` |
| `@mastra/pg` en registry | `npm view @mastra/pg version peerDependencies`: **1.40.1**, peer `@mastra/core >=1.87.0-0 <2.0.0-0` → compatible en principio con core `1.89.0`; **verificar docs embebidas y API al instalarlo en el experimento** |
| CLIs locales | `cf` (Cloudflare CLI) `1.0.0-beta.21` instalada; **no están instalados**: `gcloud`, `docker`, `supabase`, `psql`, `wrangler` |
| Secretos/entorno local | `OPENROUTER_API_KEY` presente en `.env` (nunca leído/impreso); sin `DATABASE_URL`, `SUPABASE_*`, `GOOGLE_CLOUD_PROJECT`/`GCP_*`, `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID`, `OPENAI_API_KEY`/`EMBEDDING_API_KEY`; `.dev.vars` ausente |
| Recursos existentes | Recursos remotos de Fase 1 (`cloudflare-smoke`, `cloudflare-smoke-db`) ya eliminados; no tocar recursos preexistentes de clientes (`sensespsicologos`, `wa-sensespsicologos`, `wa-eraldo`, `saas-asistente-pilot` ni sus D1) |
| Carpetas del experimento | `experiments/` todavía no existe; se creará `experiments/cloudrun-smoke/` (backend + frontend + Dockerfile) sin alterar el laboratorio |

**Verificación pendiente de herramientas antes de ejecutar:** instalar Google Cloud SDK (gcloud), Docker Desktop/CLI (o definir uso de Cloud Build), y opcionalmente Supabase CLI/`psql` o usar scripts SQL con `pg` desde Node. La CLI `cf` existe, pero hay que verificar el subcomando de Pages en la versión instalada y la sesión de cuenta antes de desplegar.

## 2. Arquitectura del experimento

```text
Cloudflare Pages (React + Vite, proyecto independiente)
  - Supabase Auth (email/password sintético) -> access_token JWT
  - Chat + historial + logout; solo claves públicas (SUPABASE_URL, SUPABASE_ANON_KEY, API_BASE_URL)
        │ HTTPS + Authorization: Bearer <JWT> + CORS restringido al dominio Pages
        ▼
Cloud Run `gradia-smoke` (Node + TypeScript + Hono + Mastra + Zod; Docker; 1 vCPU / 512 MiB / 0–2 inst.)
  - Auth fail-closed: valida JWT (firma/iss/aud/exp) y resuelve tenant desde identidad + membresía en Postgres
  - Hono + @mastra/hono (patrón de workers/cloudflare-smoke adaptado a Node)
  - Semantic Interpreter (Structured Output strict) + Commercial Agent (GPT-6 Luna)
  - Memory/Working Memory Zod scope thread + PostgresStore (@mastra/pg)
  - Control Plane determinista duradero (casos, tickets, correos, comprobantes, idempotencia)
  - Tools/Workflows/RequestContext de Fase 3/4
  - PgVector + embeddings para conocimiento autorizado; Supabase Storage privado para archivos
        │ Session Pooler PostgreSQL + TLS (sslmode=require), pool acotado
        ▼
Supabase PostgreSQL (tablas Mastra + tablas propias del smoke + pgvector + tenant_members)
Supabase Auth / Storage (bucket privado) · OpenRouter (GPT-6 Luna; juez solo si aplica)
```

Principios: mantener el control comercial determinista (no delegar precios/estado/idempotencia/crisis al LLM), multitenant por identidad autenticada (nunca por `tenantId` libre del frontend), límites de escalado y presupuesto, portabilidad (Docker/Node estándar; sin dependencias exclusivas de Workers), y datos solo sintéticos.

## 3. Código del laboratorio a reutilizar

El experimento vivirá en `experiments/cloudrun-smoke/` con su propio `package.json` (independiente del root). Para preservar el laboratorio y evitar acoplar el deploy, se **copiarán/adaptarán** los módulos puros necesarios dentro de `backend/src/` manteniendo trazabilidad al archivo original:

| Capacidad | Origen en el laboratorio | Uso en el smoke / adaptación |
|---|---|---|
| Semantic Interpreter + Structured Output strict | `src/phase2/agents.ts` (`SEMANTIC_INSTRUCTIONS`), `src/phase2/schemas/semantic.ts` (`semanticTurnSchema`, `normalizeSemanticTurn`) | Copiar contrato e instrucciones; agente con `errorStrategy: 'strict'`; modelo `gpt-6-luna` |
| Instrucciones comerciales por tenant/catálogo | `src/phase2/agents.ts` (`buildCommercialInstructions`), `src/phase2/fixtures/catalog.ts`, `src/phase4/tenants.ts` (`tenant-senses-test` y `tenant-demo-b`) | Reutilizar el builder configurable con dos tenants sintéticos; precios/dirección/duración desde la ficha del tenant |
| Working Memory Zod estricta | `src/phase2/schemas/working-memory.ts` (`workingMemorySchema`) | Mismo schema scope `thread`; validación en API y tests |
| Conversation History / Memory | `src/phase2/agents.ts` (`Memory` + `LibSQLStore`), `src/phase4/agents.ts` (`instructions` por `RequestContext`) | Cambiar storage a `PostgresStore` (`@mastra/pg`); `lastMessages: 20`, `generateTitle: false`; namespacing `tenant:<id>:thread:...` |
| Guards de visibilidad | `src/phase2/guards/visibility.ts`, `src/phase4/guards.ts` (`findInternalReferenceLeaks`) | Aplicar a toda respuesta saliente (bloqueo de categorías internas y refs de Knowledge/tenant) |
| RequestContext + agentes Fase 4 | `src/phase4/agents.ts` | Adaptar a Hono/Node: `tenantId` y `threadId` salen del JWT/membresía y del servidor, no del body |
| Tools de control comercial | `src/phase3/tools.ts` (`requestDerivation`, `submitPaymentReceipt`, `activateCrisisProtocol`, `getRequestStatus`) | Reutilizar schemas/lógica; persistencia durable en Postgres en vez de memoria; `requestContext` sigue siendo fuente de tenant/thread |
| Workflows de derivación/reintento/crisis/revisión | `src/phase3/workflows.ts` | Reutilizar `createWorkflow`/`createStep`; steps llaman al repositorio Postgres durable |
| Control Plane determinista | `src/phase3/control-plane.ts` | Reutilizar reglas de dominio (tickets abiertos por motivo, actualización material, comprobante duplicado GC38, fallo/reintento GC44, crisis, snapshot) y sustituir `Map`/snapshot en memoria por repositorio PostgreSQL transaccional con claves únicas |
| Conocimiento autorizado | `src/phase4/knowledge.ts` (Knowledge alpha + scope `tenant:<id>`) | Evaluar en paralelo: PgVector directo con filtro obligatorio `tenant_id` vs Knowledge nativo conectado a PgVector; reutilizar páginas sintéticas (reprogramación 24 h vs 72 h) |
| Juez LLM selectivo | `src/phase5/judge.ts` | Solo si aporta valor en Evals del smoke; modelo `claude-haiku-5.5`; no usar para checks deterministas |
| Patrón Hono + MastraServer + auth | `workers/cloudflare-smoke/src/app.ts`, `mastra.ts`, `index.ts` | Adaptar a `@hono/node-server` y Cloud Run; cambiar auth bearer estático por JWT Supabase/membresía; sin D1 |

**No se modifican** `src/mastra/` (baseline), `src/phase2/`–`src/phase5/`, `tests/` ni `workers/cloudflare-smoke/`. El `npm test` del laboratorio debe seguir en 98/98.

## 4. Plan por fases

### Fase 1 — Backend, persistencia y estado comercial durable

1. Crear `experiments/cloudrun-smoke/backend/` (TypeScript ESM, Node 24, Hono, `@mastra/core`, `@mastra/memory`, `@mastra/hono`, `@mastra/pg@1.40.1`, `pg`/tipos si aplica, Zod, `jose` para JWT, `@supabase/supabase-js` solo si se requiere Storage/Auth admin). Verificar APIs de `PostgresStore`/`PgVector` en `node_modules/@mastra/pg/dist/docs/` tras instalar (skill Mastra).
2. **Postgres/Supabase Session Pooler:** usar cadena de conexión Session Pooler con `sslmode=require`, TLS; configurar pool reducido por instancia (p. ej. máx. 5 conexiones; revisar parámetros de `PostgresStore` y límites del plan Supabase), timeouts y cierre limpio. Medir conexiones con `pg_stat_activity` bajo carga y con 2 instancias.
3. **Tablas propias del smoke** (migraciones SQL versionadas en `backend/migrations`):
   - `smoke_tenant_members(user_id uuid references auth.users, tenant_id text, role text, primary key(user_id, tenant_id))` con usuarios sintéticos de dos tenants.
   - `smoke_commercial_cases`, `smoke_tickets`, `smoke_emails`, `smoke_receipts`, `smoke_idempotency_keys` (o equivalente) con `tenant_id`, `thread_id`, estados, prioridad, intentos, timestamps y **restricciones únicas** para idempotencia: p. ej. ticket abierto único por `(tenant_id, thread_id, reason)` con índice parcial `WHERE status='open'`, clave única de correo por `(tenant_id, idempotency_key)`, comprobante único por `(tenant_id, thread_id, purchase_key, fingerprint)`.
   - `smoke_documents(id, tenant_id, title, content, metadata jsonb, embedding vector(1536), created_at)` + índice HNSW/ivfflat y filtro obligatorio `tenant_id` (migración separada de Fase 4); habilitar extensión `vector` en Supabase.
4. **Adaptar ControlPlane a repositorio PostgreSQL:** mantener mismas reglas de dominio y resultados; operaciones de derivación/revisión de comprobante/crisis como transacciones SQL (o bloqueo por hilo) para soportar concurrencia y múltiples instancias; conservar el comportamiento de GC38/GC44/crisis y la respuesta de seguridad independiente de la entrega del correo. Reintento durable de correos fallidos mediante estado `pending/failed` en tabla y endpoint/workflow de reintento.
5. **API mínima Hono** (puerto `process.env.PORT || 8080`):
   - `GET /health` (sin inicializar Mastra; estado del servicio; sin exponer secretos).
   - `POST /api/chat` (JWT obligatorio; body `{ threadIdExterno, message }`, tenant derivado del JWT; ejecuta semantic + commercial + tools; devuelve texto, WM, tool calls, uso/latencia y estado comercial mínimo).
   - `GET /api/threads` y `GET /api/threads/:id/messages` (solo hilos del usuario/tenant autenticado).
   - `GET /api/working-memory?threadId=` y `GET /api/case?threadId=` (solo tenant autenticado; para inspección del smoke).
   - Endpoints de smoke controlados para comprobante/derivación y para Storage/Vector (Fase 4), siempre autenticados y con tenant derivado del servidor.
   - CORS restringido al origen de Pages; errores JSON sin filtrar detalles internos ni secretos.
6. Verificar en local con tests deterministas (sin LLM) y luego con una prueba viva mínima: Structured Output strict, WM persistente, tool calling, idempotencia y aislamiento de dos tenants.

### Fase 2 — Cloud Run (servicio aislado `gradia-smoke`)

1. `backend/Dockerfile` multi-stage (build TypeScript → imagen runtime Node slim, usuario no root, `EXPOSE 8080`, sin secretos en la imagen) y `.dockerignore`; health check.
2. **Herramientas/autorizaciones previas:** instalar Google Cloud SDK; autenticar cuenta propia; definir proyecto GCP y región (propuesta pendiente de confirmar; considerar proximidad a Supabase y disponibilidad de servicios); vincular cuenta de facturación (Cloud Run Free requiere facturación habilitada aunque los recursos puedan quedar en capa gratuita) **solo con autorización explícita**.
3. Habilitar APIs necesarias (Cloud Run, Artifact Registry, Cloud Build si se usa `--source`, Secret Manager, Logging/Monitoring) y crear cuenta de servicio dedicada `gradia-smoke-run` con mínimo privilegio: `roles/secretmanager.secretAccessor` solo sobre los secretos del smoke (no Editor ni acceso a otros recursos).
4. Cargar secretos en **Secret Manager** (nunca en imagen, repo ni frontend): `OPENROUTER_API_KEY`, `DATABASE_URL` (Session Pooler + TLS), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (solo si se usa server-side para Storage/seed), y si aplica `SUPABASE_JWT_SECRET`/config JWKS; `CORS_ORIGIN` y `SUPABASE_ANON_KEY` pueden ir como variables públicas de entorno del servicio (no secretos).
5. Desplegar `gradia-smoke` con: **1 vCPU, 512 MiB RAM, min instancias 0, max instancias 2, concurrencia 5, timeout 120 s, facturación por solicitud** (flags de `gcloud run deploy`); fijar límites de escalado y alerta/presupuesto de control; sin servicios pagos adicionales.
6. Medir y registrar: cold start con min=0 (primer request tras inactividad), latencias p50/p95 por endpoint, memoria y CPU desde Cloud Monitoring (`run.googleapis.com/container/cpu/utilizations`, memoria), número de instancias, errores, conexiones Postgres activas y límites observados.
7. Pruebas de durabilidad: reinicio/scale-to-zero, **nuevo revision deploy** y **múltiples instancias** (forzar >5 solicitudes concurrentes con `max-instances=2`, concurrencia 5) verificando que hilo/historial/WM, caso comercial, ticket/correo y comprobante permanecen y no se duplican; registrar latencias y contadores.

### Fase 3 — Autenticación y frontend (Cloudflare Pages)

1. Crear proyecto Supabase dedicado al smoke (o confirmar proyecto existente aislado; **no usar bases de clientes**), con Auth email/password y usuarios sintéticos de dos tenants; cargar membresías en `smoke_tenant_members` (sin datos reales).
2. Backend:
   - Validar JWT en cada request (`Authorization: Bearer`), verificar firma (preferir JWKS del proyecto si Supabase usa claves asimétricas; si es legado HS256, secreto en Secret Manager), `iss`, `aud`/rol, `exp`, `sub`; fail-closed si falta token, expiró, firma/issuer inválidos.
   - Resolver `tenantId` consultando membresía por `sub` + tenant; **nunca** aceptar `tenantId` del body/query/header libre; usuario sin membresía o con múltiples sin selección válida → rechazo seguro.
   - Todos los queries de historial/WM/casos/vector/storage filtran por `tenantId` resuelto y ownership del hilo/usuario; comprobar que A no puede leer/modificar hilos, WM, tickets ni documentos de B (403/404 sin filtrar datos).
3. Frontend `experiments/cloudrun-smoke/frontend/` (React + Vite):
   - Login Supabase Auth (email/password sintético), manejo de sesión/token, logout, chat con `POST /api/chat`, selector/historial de conversaciones y mensajes, mostrar estado/errores; sin claves privadas (solo `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_API_BASE_URL`).
   - CORS en Cloud Run limitado al dominio de Pages; HTTPS extremo a extremo; verificar expiración/renovación de JWT y cierre de sesión.
4. Desplegar en un **proyecto independiente de Cloudflare Pages** (nombre propuesto `gradia-smoke-web`; confirmar subcomando Pages de la CLI `cf` instalada o usar la vía oficial compatible) con variables públicas del build; verificar que el proyecto no comparte recursos con los existentes y que no hay secretos en el bundle.
5. Pruebas: login/logout, JWT expirado/ausente/firma alterada, CORS desde origen no permitido, acceso cruzado entre usuarios/tenants, historial persistente tras recargar/redeploy.

### Fase 4 — Vector Search (PgVector) y Supabase Storage

1. **Embeddings:** proponer modelo económico (candidato a verificar: `openai/text-embedding-3-small`, 1536 dims; ~USD 0.02/M tokens según tarifa pública a confirmar). **Verificar si OpenRouter expone endpoint de embeddings con la clave actual; si requiere una clave/proveedor adicional, pedir autorización antes de contratar.** Registrar tokens/costo por indexación y consulta. Si no se autoriza, dejar documentada la alternativa y no simular embeddings falsos como si fueran semánticos.
2. **PgVector:** habilitar `vector` en Supabase; usar `PgVector` de `@mastra/pg` y/o tabla propia con filtro SQL obligatorio `WHERE tenant_id = $1 ORDER BY embedding <=> $2 LIMIT k`; insertar documentos sintéticos por tenant (páginas de reprogramación 24 h vs 72 h, medios de pago) y un índice adecuado (HNSW/ivfflat a definir por tamaño).
3. **Evaluar dos enfoques** y documentar compatibilidad/diferencias frente al Knowledge nativo de Fase 4:
   - (A) Tool/Workflow propio de recuperación con PgVector + filtro de tenant + guard de referencias internas.
   - (B) `Knowledge` nativo de Mastra conectado a PgVector y `ModelRouterEmbeddingModel` con scopes `tenant:<id>`, comparando API alpha, aislamiento, búsqueda semántica vs keyword, latencia, costo y facilidad de operación.
   - Elegir el enfoque recomendado con evidencia; probar consultas semánticas con sinónimos (“cambiar mi cita” → política de reprogramación) y que A nunca recupere documentos de B, incluso si el `tenant_id` del filtro intenta manipularse.
4. **Supabase Storage:** bucket privado `gradia-smoke-private` (sin acceso público); cargar archivos sintéticos (p. ej. PDFs/JSON de prueba) con metadatos de tenant; endpoint autenticado que valide JWT + membresía + tenant antes de generar URL firmada de corta duración (o descarga server-side); probar que A no puede obtener archivo de B y que una URL firmada expira; documentar que es solo un smoke, no gestión documental completa.

### Fase 5 — Pruebas integrales y mediciones

1. **Escenarios Golden reutilizados (3–5 representativos, datos sintéticos):** propuesta GC07 (multi-intención/precio/duración/tenant), GC12 (derivación + ticket/correo idempotente), GC42 (crisis sin cotizar + alerta crítica), GC45 (cambio de servicio S/480→S/80 conservando contexto) y opcionalmente GC38/GC44 (comprobante duplicado / fallo-reintento GC44) para idempotencia durable. Reutilizar los checks deterministas de `tests/phase2/live`, `tests/phase3/live` y `tests/phase5/live` adaptados al endpoint autenticado.
2. **Matriz de validación:**
   - Persistencia conversacional e historial tras recarga, reinicio, scale-to-zero y **redeploy de nueva revisión**.
   - Corrección/cambio en Working Memory (GC45) sin estados obsoletos.
   - Structured Output strict y contrato semántico en todas las llamadas.
   - Ejecución de tools (derivación, crisis, comprobante) y workflows con efectos simulados; estado comercial persistido en Postgres.
   - **Idempotencia durable:** mismo comprobante/misma derivación repetidos y tras reinicio/nueva instancia no duplican ticket/correo/registro; fallo de correo queda pendiente y reintenta sin duplicar ticket.
   - **Mensajes concurrentes de una misma conversación:** enviar 2+ mensajes simultáneos al mismo hilo y verificar serialización/orden, WM consistente y ausencia de corrupción o acciones duplicadas (bloqueo/transacción por hilo).
   - **Aislamiento multitenant:** dos usuarios/tenants con mismos `threadId` externos no comparten WM, historial, casos, tickets, búsqueda vectorial ni archivos.
   - Autenticación/autorización: sin token, token expirado, firma inválida, acceso cruzado, CORS.
   - **Recuperación vectorial:** búsqueda semántica con sinónimos, filtro tenant obligatorio, resultados A/B aislados; documentar diferencias con Knowledge nativo.
   - Storage privado: carga/recuperación sintética, URL firmada expirando, A no accede a B.
   - Persistencia Postgres: verificar datos tras redeploy y múltiples instancias; contar conexiones pico y errores.
3. **Pruebas deterministas siempre que sea posible:** tests unitarios/integración con fixtures y SQL local cuando aplique; pruebas vivas mínimas para LLM/tool calling/knowledge; juez `claude-haiku-5.5` solo si se requiere evaluación de calidad y con registro de costo.
4. **Registrar por corrida:** costo USD, tokens entrada/caché/salida, latencia p50/p95/cold start, memoria y CPU Cloud Run, instancias, conexiones PostgreSQL, errores/reintentos y limitaciones encontradas. Guardar resultados en `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` y evidencia JSON/CSV en `.phase6/` o carpeta local ignorada por git (sin secretos).
5. **Criterios de aceptación del smoke:** endpoints autenticados y aislados por tenant; persistencia verificada tras reinicio/redeploy/múltiples instancias; idempotencia durable bajo concurrencia; tools/workflows actuando sobre estado durable; búsqueda vectorial con filtro tenant; Storage privado con URL firmada; latencias/costos/recursos registrados; sin recursos de clientes tocados, sin secretos expuestos, sin servicios pagos no autorizados.

## 5. Credenciales, cuentas y autorizaciones necesarias

**No imprimir ni commitear valores.** Cargar secrets en Secret Manager de Cloud Run; para desarrollo local usar `.env` ignorado y valores sintéticos.

| Recurso | Qué se necesita | Quién lo aporta / autorización |
|---|---|---|
| OpenRouter | `OPENROUTER_API_KEY` (ya existe en `.env` local; copiar a Secret Manager) | Usuario; reusable en smoke; no commitear |
| Supabase proyecto | Proyecto dedicado de smoke (org/región; plan Free), `SUPABASE_URL`, `SUPABASE_ANON_KEY` (público frontend), `SUPABASE_SERVICE_ROLE_KEY` (solo servidor/seed, Secret Manager), contraseña/URL **Session Pooler** con TLS (`DATABASE_URL`) | **Autorización para crear proyecto Supabase** (o confirmar uno aislado existente); no tocar proyectos de clientes |
| Supabase SQL | Habilitar extensión `vector`, ejecutar migraciones (tablas Mastra + propias), crear bucket privado de Storage y usuarios sintéticos/membresías | Autorización para ejecutar migraciones/seed en el proyecto smoke |
| Google Cloud | Proyecto GCP + cuenta de facturación vinculada + región; APIs Cloud Run, Artifact Registry, Cloud Build (si aplica), Secret Manager, Logging/Monitoring; cuenta de servicio `gradia-smoke-run`; secretos; despliegue `gradia-smoke` | **Autorización expresa para crear recursos Cloud Run y habilitar facturación** (aunque se use capa gratuita; sin contratar servicios pagos adicionales); instalar gcloud y autenticar cuenta propia |
| Cloudflare | Cuenta Cloudflare existente y sesión CLI verificada; proyecto independiente de Cloudflare Pages `gradia-smoke-web` y dominio `*.pages.dev`; variables públicas del build | **Autorización para crear/deployar el proyecto Pages** (capa gratuita); no modificar Workers/D1 existentes |
| Embeddings | Verificar si `openai/text-embedding-3-small` u otro modelo económico está disponible vía OpenRouter con la clave actual; si exige proveedor/clave adicional (`EMBEDDING_API_KEY`/`OPENAI_API_KEY`), pedir autorización y costo antes | Usuario; no contratar sin autorización; estimar costo de indexación/consultas |
| Herramientas locales | Instalar Google Cloud SDK y Docker Desktop/CLI (o usar Cloud Build); opcionalmente Supabase CLI/`psql` o migraciones SQL con script Node | Autorización para instalar herramientas locales; sin crear recursos remotos antes de aprobar |
| Datos de prueba | Correos sintéticos (p. ej. `smoke-a@example.invalid`, `smoke-b@example.invalid`), contraseñas generadas localmente no commiteadas, documentos sintéticos; nunca datos de pacientes | Se generan en el smoke; no usar cuentas/documentos reales |

**Autorización mínima requerida antes de ejecutar Fase 1/2 remota:** confirmar (1) creación/uso de proyecto Supabase smoke y proyecto GCP + facturación, (2) creación de Cloud Run `gradia-smoke` con los límites propuestos, (3) creación de proyecto Cloudflare Pages independiente y (4) modelo/proveedor de embeddings. Hasta recibirla, solo se permiten inspección local, instalación/desarrollo local sin recursos remotos y pruebas locales.

## 6. Riesgos y mitigaciones

- **Costos/facturación:** Cloud Run requiere billing aunque se use capa gratuita; fijar `max-instances=2`, concurrencia 5, min=0, timeout 120 s y alerta de presupuesto; no activar APIs pagas extra; registrar consumo. Cloudflare Pages y Supabase Free tienen límites; no superar cuotas; confirmar límites antes de seed/carga.
- **Conexiones PostgreSQL:** Supabase Session Pooler limita conexiones; pool pequeño por instancia + cierre limpio + prueba con 2 instancias; medir `pg_stat_activity`; evitar agotar conexiones.
- **Cold start y costo de LLM:** min=0 provoca cold starts; medir; no aumentar min sin autorización.
- **Seguridad multitenant:** `tenantId` solo desde JWT+membresía; RLS/consultas filtradas; probar fuga A↔B; no usar service role en frontend; secretos solo en Secret Manager; URL firmadas cortas.
- **Knowledge/embeddings:** Knowledge alpha y búsqueda semántica dependen de proveedor; comparar con PgVector directo; si no hay embeddings autorizados, documentar limitación sin fingir búsqueda semántica.
- **Duplicación de texto en crisis:** hallazgo de Fase 5; incluir prueba/guard o post-procesado en el smoke.
- **Portabilidad:** Docker/Node estándar; evitar APIs exclusivas de Workers; `@mastra/pg` compatible en principio con core `1.89.0` (verificar docs al instalar).
- **Conservación del laboratorio:** experimento aislado; no modificar `src/mastra`/`src/phase*`/`tests` existentes; `GOLDEN_CONVERSATIONS.md` no se modifica; baseline hashes se verifican al cierre.

## 7. Entregables de documentación

- `docs/INFRASTRUCTURE_SMOKE_PLAN.md` (este documento).
- `docs/INFRASTRUCTURE_SMOKE_RESULTS.md` (resultados, mediciones, costos, límites y conclusiones tras ejecutar).
- Actualizar `AGENTS.md`, `HANDOFF.md`, `CAPABILITY_MATRIX.md` y `DECISIONS.md` con las conclusiones del smoke una vez ejecutado.

## 8. Actualización 2026-12-16 — herramientas instaladas y preparación local

- **Herramientas instaladas localmente:** Google Cloud SDK `596.0.0` (sin autenticar aún), Supabase CLI `3.6.0`, Docker Desktop `4.103.0` (incluye Docker CLI/daemon; el daemon debe iniciarse/sesión de usuario para `supabase start`/build local). Docker CLI no es suficiente por sí solo: Docker Desktop instala motor + CLI; en este entorno se instaló completo.
- **Experimento creado:** `experiments/cloudrun-smoke/` (backend Hono+Mastra+PostgresStore/PgVector, frontend React+Vite, `supabase/config.jsonc`, migraciones SQL, Dockerfile, `.env.example` y `.env` local ignorado por Git). `npm run typecheck`, build frontend/backend y 7 tests deterministas locales del backend en verde; el laboratorio existente no se tocó.
- **Supabase (según instrucciones del usuario):** claves nuevas `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_...`) y `SUPABASE_SECRET_KEY` (`sb_secret_...`), sin claves legacy; `DATABASE_URL` Session Pooler puerto **5432** con TLS y validación de certificado (`rejectUnauthorized: true`, CA opcional por `DATABASE_SSL_CA`/`DATABASE_SSL_CA_PATH`); pool máximo por instancia `PG_POOL_MAX=4` + `PG_VECTOR_POOL_MAX=1`; migración versionada `supabase/migrations/20261216000001_smoke_schema.sql` con tablas, restricciones únicas, `pgvector`, RLS en tablas propias y política de Storage privado; `auto_expose_new_tables=false`. El backend filtra siempre por tenant y valida propiedad del hilo, sin depender solo de RLS.
- **Credenciales:** el usuario completará `backend/.env` (Supabase URL/keys/DATABASE_URL, OpenRouter, embeddings) y `frontend/.env` (URL, Publishable Key, API URL). Faltan login/proyecto de GCP (`gcloud auth login`, proyecto/región/facturación) y verificar sesión de Cloudflare (`cf`) para desplegar.
- **Embeddings (modelo propuesto, avisando al usuario):** `openai/text-embedding-3-small` (1536 dimensiones, costo bajo; requiere `EMBEDDINGS_API_KEY`/`OPENAI_API_KEY`). OpenRouter no listó modelos de embeddings en `/api/v1/models`; si el usuario prefiere otro proveedor/modelo o no aporta clave, la búsqueda vectorial queda deshabilitada (503) sin fingir búsqueda semántica.
