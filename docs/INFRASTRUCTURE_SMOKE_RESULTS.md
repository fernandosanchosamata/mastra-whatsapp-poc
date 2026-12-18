# Infrastructure Smoke Results — Cloud Run + Supabase + Cloudflare Pages + Mastra

**Fecha de ejecución:** 2026-12-16/17 · **Estado:** Completado (smoke local + remoto con datos 100 % sintéticos) · **Proyecto Supabase:** `senses-smoke` (PostgreSQL 17.0.12, región `us-east-2`) · **Proyecto GCP:** `gradia-smoke` (región `us-east5`) · **Repositorio:** rama `main`.

> Todos los datos, usuarios, comprobantes y documentos son sintéticos. No se tocaron recursos de clientes ni números reales de WhatsApp. Secretos solo en Secret Manager / `.env` local ignorado por Git.

## 1. Infraestructura desplegada

| Componente | Recurso | Detalle / URL |
|---|---|---|
| Backend | Google Cloud Run `gradia-smoke` | `https://gradia-smoke-1076212584535.us-east5.run.app` (revisión activa `gradia-smoke-00002-t6n`) |
| Imagen | Artifact Registry `us-east5-docker.pkg.dev/gradia-smoke/gradia-smoke/backend:v1` | Dockerfile multi-stage Node 24 slim, usuario `node`, puerto 8080 |
| Cloud Run config | 1 vCPU, 512 MiB, min 0, max 2, concurrencia 5, timeout 120 s, request-based | Verificado con `gcloud run services describe` |
| Cuenta de servicio | `gradia-smoke-run@gradia-smoke.iam.gserviceaccount.com` | Solo `secretmanager.secretAccessor` sobre los 4 secretos del smoke + `artifactregistry.reader` |
| Secretos | Secret Manager: `openrouter-api-key`, `embeddings-api-key`, `database-url`, `supabase-secret-key` | Montados como env vars; nunca en imagen/repo/frontend |
| Base de datos | Supabase PostgreSQL `senses-smoke` (Session Pooler 5432 + TLS con CA `prod-ca-2021.crt`) | Migración `20261216000001_smoke_schema.sql` aplicada con Supabase CLI; tablas propias + tablas Mastra (`PostgresStore`) |
| Auth | Supabase Auth | 2 usuarios sintéticos (`smoke-a@example.com` → `tenant-senses-test`, `smoke-b@example.com` → `tenant-demo-b`) |
| Storage | Supabase Storage bucket privado `gradia-smoke-private` | URL firmada de 60 s; upload A rechazado para B |
| Vector | pgvector + `PgVector` (`@mastra/pg`) + `openai/text-embedding-3-small` vía endpoint OpenAI-compatible de OpenRouter | 4 páginas sintéticas indexadas (2 por tenant); búsqueda con filtro obligatorio de tenant |
| Frontend | Cloudflare Pages `gradia-smoke-web` | `https://gradia-smoke-web.pages.dev` (producción; deployment `https://27293ffd.gradia-smoke-web.pages.dev`) |
| Presupuesto | Cloud Run límite USD 5/mes + alertas 50/80/100 % (configurado por el usuario) | Sin servicios pagos adicionales activados |

## 2. Verificación de ejecución

### 2.1 Supabase CLI, migración y seed
- `supabase projects list` autenticado correctamente; se listó el proyecto `senses-smoke` (`ACTIVE_HEALTHY`, PostgreSQL 17.12.0.009, región `us-east-2`).
- `supabase db push --remote=<DATABASE_URL> --dry-run --yes`: mostró **1 migración pendiente** (`20261216000001_smoke_schema.sql`).
- Aplicación con Supabase CLI (`supabase db push --remote=<DATABASE_URL> --yes`): migración aplicada correctamente.
- `npm run check:remote`: tablas `smoke_*`, extensiones `vector`/`pgcrypto`, bucket privado y Auth admin read OK.
- `npm run seed`: creados 2 usuarios sintéticos + membresías, 4 archivos privados y 4 documentos indexados en pgvector (embeddings reales, 1536 dims).

### 2.2 TLS y conexión PostgreSQL
- Con CA cargada (`DATABASE_SSL_CA_PATH=./certs/prod-ca-2021.crt`): `npm run check:db` → conexión exitosa, `clientTls: enabled (rejectUnauthorized: true)`, `sslCaLoaded: true`, PostgreSQL 17.0.12.
- Sin CA fallaba con `self-signed certificate in certificate chain`; se corrigió usando la CA raíz de Supabase y configuración explícita host/puerto/usuario/ssl (sin `connectionString` que pudiera sobrescribir `ssl`).
- `pg_stat_ssl` a través del Session Pooler refleja el tramo pooler→Postgres (no el tramo cliente→pooler); la validación del certificado cliente se comprobó por el fallo sin CA y el éxito con CA.

### 2.3 Suite integral contra Cloud Run
Script `experiments/cloudrun-smoke/backend/scripts/smoke-suite.ts` (`SMOKE_API_URL=https://gradia-smoke-1076212584535.us-east5.run.app`):
- **49/49 checks en verde, 0 fallos** (`runPrefix: suite-1797473`).
- Escenarios cubiertos sobre backend real + Supabase remoto:
  - **GC07**: precio S/90, duración ~1 hora, modalidad virtual, WM `consulta_regular/senior/90`, sin ticket prematuro; historial `/api/threads` y mensajes persistidos.
  - **GC45**: evaluación S/480·6 → consulta regular S/80·1 conservando edad 9/hijo_menor; WM actualizada sin estado obsoleto.
  - **GC12**: orientación S/350, oferta sin ticket, `requestDerivation` en t2 con 1 ticket `disponibilidad_antes_pago` + 1 correo `sent`, t3 idempotente (sigue 1/1), caso persistido en Postgres.
  - **GC42**: crisis semántica, `activateCrisisProtocol`, 1 ticket `critical` + 1 correo `critical` `sent`, sin cotizar, flujo comercial bloqueado; t2 no duplica ticket/correo.
  - **GC38**: selección validada contra catálogo; comprobante `OP-2026-901` → 1 receipt `pending_review`, 1 ticket `revision_pago`, 1 correo `sent`; reenvío same → duplicado sin crear nada nuevo; no confirma pago.
  - **Auth/aislamiento**: login sintético A/B; sin token 401; token inválido 401; B no lee hilo ni WM de A (403); B no obtiene URL firmada de archivo de A (404).
  - **Concurrencia**: 2 mensajes concurrentes al mismo hilo + 6 lecturas simultáneas → todas 2xx; historial íntegro (≥4 mensajes); WM válida con Zod.
  - **Pgvector**: A recupera solo documentos `tenant-senses-test` (24 h); B solo `tenant-demo-b` (72 h).
  - **Storage**: upload privado A 200; URL firmada A 200 y descarga 200; B 404.
- **Persistencia tras nueva revisión**: se creó la revisión `gradia-smoke-00002-t6n` (`gcloud run services update`, 17.2 s) y se ejecutó `scripts/smoke-persistence.ts`: **6/6 checks OK** (WM GC07/GC45, caso GC12, crisis GC42, comprobante GC38 y listado de hilos persistieron).
- **Múltiples instancias**: Cloud Monitoring registró `instance_count` activo hasta **2** durante la prueba de concurrencia (límite `maxScale=2` respetado).

### 2.4 Frontend y CORS
- Build React+Vite con `VITE_API_BASE_URL=https://gradia-smoke-1076212584535.us-east5.run.app`; deploy a Pages independiente `gradia-smoke-web` (producción responde 200 en `https://gradia-smoke-web.pages.dev`).
- `OPTIONS /api/threads` desde `Origin: https://gradia-smoke-web.pages.dev` → 204 con `Access-Control-Allow-Origin: https://gradia-smoke-web.pages.dev` y headers permitidos.
- Frontend solo incluye variables públicas (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_BASE_URL`); ninguna Secret Key.

## 3. Latencias, recursos y costos observados

| Medición | Resultado |
|---|---|
| Health cold start (primer request tras deploy/revisión) | 932 ms (rev1), 971 ms (suite), 861 ms (rev2) |
| Health warm | 308 ms |
| Endpoints de lectura autenticados (threads/messages/case) | 150–559 ms |
| Chat completo (semántico + comercial + tools, modelo remoto) | 7,838–13,879 ms (13 llamadas en suite, suma 135 s) |
| Cloud Run CPU utilizaciones (1 vCPU, muestras de 60 s) | ≈ 0.0095–0.129 (≈ 1–13 % de 1 vCPU) |
| Cloud Run memoria (512 MiB asignados) | ≈ 0.3895–0.4095 (≈ 39–41 %, ~200 MiB) |
| Instancias máximas | 2 activas observadas (0 en reposo; maxScale=2) |
| PostgreSQL conexiones | `max_connections=60`; total observado ~18 (Supavisor idle 8, servicios Supabase ~10); pool smoke configurado 4 + 1 por instancia (sin agotamiento) |
| Tokens suite (usage comercial devuelto por `/api/chat`; no incluye la llamada semántica interna) | 135,702 entrada (112,116 caché) / 2,480 salida en 13 chats → **≈ USD 0.0047 con caché** (estimación inferior; el semántico agrega costo pequeño) |
| Costo infraestructura | Dentro de capas gratuitas previstas (Cloud Run/límite USD 5, Supabase Free, Pages Free); sin servicios pagos adicionales activados |

## 4. Hallazgos y limitaciones

1. **CA propia de Supabase:** el Session Pooler usa `prod-ca-2021.crt`; hay que confiar en esa CA (o `sslrootcert`) y evitar `rejectUnauthorized: false`. Se versionó el certificado público en `experiments/cloudrun-smoke/backend/certs/prod-ca-2021.crt` y se monta en la imagen.
2. **node-postgres y `sslmode`:** `pg-connection-string` puede pisar `ssl` del config; se pasan parámetros explícitos host/puerto/usuario/password con `ssl` validado y se elimina `sslmode` del URL para evitar degradación silenciosa.
3. **Cloud Run + `Authorization` Supabase:** inmediatamente después del primer deploy, los requests a `/api/*` con Bearer de Supabase recibieron 401 de Google Frontend mientras se propagaba la política IAM de `--allow-unauthenticated`; unos segundos después funcionaron normalmente. Para las pruebas se esperó la propagación.
4. **Pages deploy:** la CLI `cf 1.0.0-beta.21` indica que `cf pages deploy` ya no soporta Pages legacy y recomienda `cf deploy` (Workers Static Assets); se usó `npx wrangler@4 pages deploy` con el token OAuth ya existente de `cf` para el proyecto Pages independiente `gradia-smoke-web`. No se instaló nada global ni se agregaron plugins/MCP.
5. **Embeddings:** `openai/text-embedding-3-small` funciona vía endpoint OpenAI-compatible de OpenRouter (`/api/v1/embeddings`, 1536 dims) con la key de OpenRouter; no aparece en `/api/v1/models` pero el endpoint respondió 200. Si OpenRouter cambiara el soporte, habría que usar clave OpenAI o deshabilitar vector (503).
6. **Límites de capas gratuitas:** Cloud Run tiene billing habilitado (límite USD 5 mensual y alertas configuradas); Supabase Free limita conexiones (60) y features; no se probó volumen alto ni Workers. El control plane es durable en Postgres, pero no reemplaza el CRM ni implementa pagos reales.
7. **Calidad/conocimiento:** la respuesta de crisis y las rutas LLM dependen del modelo; los checks deterministas de esta suite pasaron 49/49 y la persistencia 6/6. El frontend no se probó con navegador interactivo (se verificó build, deploy, CORS y flujo API completo con JWT real).
8. **Costos:** el uso de Cloud Run/Supabase/Pages/Artifact Registry debe vigilarse con las alertas del proyecto; los tokens de la suite son una estimación inferior (~USD 0.0047 con caché) porque `/api/chat` no devuelve el usage del intérprete semántico.

## 5. Conclusión

La infraestructura candidata **Cloud Run (Node/Hono/Mastra) + Supabase PostgreSQL/Auth/Storage/pgvector + Cloudflare Pages** es técnicamente viable para el smoke: autenticación JWT real, aislamiento multitenant en backend y RLS, persistencia conversacional/WM con `PostgresStore`, control plane durable e idempotente en PostgreSQL, pgvector con filtro de tenant y Storage privado con URL firmada, todo desplegado con capa gratuita/límites de presupuesto. Antes de producción quedan decisiones de escalado/costos (Cloud Run billing, conexiones Supabase), migración del frontend a la vía vigente de Pages/Workers si Cloudflare deprecía Pages legacy, y ampliar pruebas de carga/observabilidad; no bloquean este smoke.

## 6. Inventario de recursos remotos y propuesta de conservación

> **Sin secretos:** no se listan valores de claves, contraseñas, tokens ni cadenas de conexión. Cualquier borrado o cambio de billing requiere autorización del usuario.

| Recurso | Identificador / estado | Propósito | Costo potencial | Recomendación |
|---|---|---|---|---|
| Proyecto Google Cloud | `gradia-smoke` (facturación habilitada; límite Cloud Run USD 5/mes + alertas 50/80/100 % configuradas por el usuario) | Contenedor de recursos del smoke | Capa gratuita de Cloud Run/Artifact Registry/Secret Manager; posible consumo mínimo de almacenamiento de imagen/secrets; verificar factura | Conservar mientras se valide el MVP/usos internos; revisar costos |
| Cloud Run | `gradia-smoke` (`us-east5`), rev. activa `gradia-smoke-00002-t6n`, `https://gradia-smoke-1076212584535.us-east5.run.app`; 1 vCPU/512 MiB/min0/max2/conc5/120 s | Backend del smoke | Con min=0, sin CPU en reposo; cobra por requests/CPU/memoria dentro de capa gratuita y límite USD 5 | Conservar temporalmente para pruebas manuales/demos; eliminar si se cierra el laboratorio |
| Artifact Registry | Repositorio Docker `gradia-smoke` en `us-east5`, imagen `backend:v1` | Almacenar la imagen del backend | Almacenamiento de imagen (pequeño, verificar free tier) | Conservar mientras Cloud Run pueda necesitar redeploy; eliminar imagen/repo si se retira el servicio |
| Secret Manager | Secretos `openrouter-api-key`, `embeddings-api-key`, `database-url`, `supabase-secret-key` | Credenciales de Cloud Run | Costo mínimo de versiones/operaciones (capa gratuita limitada; verificar) | Conservar mientras Cloud Run esté activo; rotar/eliminar si se elimina el servicio |
| Cuenta de servicio | `gradia-smoke-run@gradia-smoke.iam.gserviceaccount.com` | Identidad de ejecución con acceso mínimo a secretos/registry | Sin costo directo | Conservar mientras exista Cloud Run; eliminar con el servicio |
| APIs Google habilitadas | `run.googleapis.com`, `artifactregistry.googleapis.com`, `secretmanager.googleapis.com` | Operar el smoke | Sin costo por API; consumo según recursos | Mantener mientras exista el laboratorio; revisar otras APIs si se cierra |
| Supabase | Proyecto `senses-smoke` (PostgreSQL 17, `us-east-2`); tablas smoke/Mastra, RLS, bucket `gradia-smoke-private`, pgvector, 2 usuarios sintéticos, documentos/archivos sintéticos | Persistencia, Auth, Storage y búsqueda del smoke | Plan Free; límites de conexiones/almacenamiento/MAU; puede pausarse por inactividad | Conservar para pruebas/demos; si se cierra el laboratorio, exportar evidencia y pausar/eliminar el proyecto (borra DB/Auth/Storage/vector) |
| Cloudflare Pages | Proyecto independiente `gradia-smoke-web` (`https://gradia-smoke-web.pages.dev`) | Frontend del smoke | Plan Free de Pages | Conservar para demo/pruebas manuales; eliminar el proyecto si se cierra el laboratorio |
| Herramientas locales | gcloud SDK 596.0.0, Supabase CLI 3.6.0, Docker Desktop 4.103.0 (máquina del usuario) | Operación/despliegue local | Sin costo de nube directo (licencias/uso local según Docker) | Conservar en la máquina; no afecta billing remoto |
| Recursos de clientes | Workers/D1/DB preexistentes (`sensespsicologos`, etc.) | No relacionados al smoke | No tocados | **No modificar ni eliminar** |

**Propuesta:** conservar los recursos del smoke (`gradia-smoke`, `senses-smoke`, `gradia-smoke-web`) mientras se hacen las pruebas manuales y se define el MVP, monitoreando el límite de USD 5/mes y las alertas; si el laboratorio se cierra, eliminar **solo** los recursos del smoke (Cloud Run, Artifact Registry, Secret Manager/secrets, cuenta de servicio, Pages `gradia-smoke-web`, proyecto Supabase `senses-smoke`) tras exportar/conservar la documentación y evidencia versionada. No borrar ni cambiar configuraciones remotas sin autorización.

**Actualización UI (post-smoke):** el usuario detectó que el historial no cargaba y que un mensaje enviado desaparecía tras recargar. Causa: títulos vacíos (`title: ""`) renderizaban botones sin texto y el `threadId` no se persistía entre recargas. Corregido en `experiments/cloudrun-smoke/frontend/src/App.tsx` (fallback al id, selección persistida por usuario en `localStorage`, auto-selección del último hilo, estados de carga/error) y redeployado en Pages (commit `d45c874`). **Verificación visual manual final pendiente de confirmación del usuario.**

## 7. Limpieza ejecutada (2026-12-17)

Con autorización del usuario («realiza la limpieza siempre y cuando no afecte a lo que ya está funcionando») se eliminaron **únicamente los recursos creados para el smoke**:

| Recurso eliminado | Verificación |
|---|---|
| Cloud Run `gradia-smoke` (región `us-east5`) | `gcloud run services list` sin servicios; URL `gradia-smoke-1076212584535.us-east5.run.app` ya no responde (404) |
| Artifact Registry `gradia-smoke` (`us-east5`, imagen `backend:v1`) | `gcloud artifacts repositories list` vacío |
| Secret Manager: `openrouter-api-key`, `embeddings-api-key`, `database-url`, `supabase-secret-key` | `gcloud secrets list` vacío |
| Cuenta de servicio `gradia-smoke-run@gradia-smoke.iam.gserviceaccount.com` | `gcloud iam service-accounts list` solo muestra la cuenta por defecto de Compute, no la del smoke |
| Cloudflare Pages `gradia-smoke-web` | `cf pages get gradia-smoke-web` → 404 Project not found; `cf pages list` conserva `gradia-chat-web` y `gradia-labs` |
| Supabase `senses-smoke` (ref `qzlxkuskrasoxchbcojb`: PostgreSQL, Auth, Storage, pgvector, tablas y usuarios sintéticos) | `supabase projects list` conserva únicamente `gradia-chat-staging` (`ACTIVE_HEALTHY`); `senses-smoke` eliminado |

**Recursos preservados sin cambios:** Cloudflare Pages `gradia-chat-web` y `gradia-labs`; Supabase `gradia-chat-staging`; cuentas/recursos preexistentes de clientes; cuenta por defecto de Compute; proyecto GCP `gradia-smoke` (vacío, sin servicios del smoke), APIs habilitadas y presupuesto/alertas del usuario (sin costo por APIs activas). No se eliminaron ni modificaron recursos ajenos al smoke.

**Estado tras limpieza:** el backend/frontend del smoke ya no están desplegados; el código, migraciones, seed, Dockerfile, documentación, resultados y tag `v1.0.0-poc` permanecen en el repositorio y permiten recrearlo si se necesita. Los archivos `.env` locales siguen ignorados por Git.
