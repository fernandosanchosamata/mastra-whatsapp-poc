# Cloud Run + Supabase + Cloudflare Pages + Mastra — Smoke

Experimento independiente del laboratorio (`src/phase2`–`src/phase5` no se modifican). Datos y usuarios 100 % sintéticos.

## Estructura

```text
experiments/cloudrun-smoke/
  backend/            Hono + Mastra + PostgresStore/PgVector + control plane durable
    .env.example      variables requeridas (copiar a .env, ignorado por Git)
    scripts/seed.ts   usuarios sintéticos, membresías, pgvector y Storage privado
    Dockerfile        imagen para Cloud Run
  frontend/           React + Vite + Supabase Auth (Cloudflare Pages)
  supabase/           config.jsonc + migraciones versionadas (tablas, RLS, pgvector, Storage)
```

## Configuración local

1. Completar `backend/.env` y `frontend/.env` (no commitear; ambos ignorados). Los `.env.example` documentan todas las variables.
   - Supabase: usar **Publishable Key** (`sb_publishable_...`) y **Secret Key** (`sb_secret_...`), nunca claves legacy.
   - `DATABASE_URL`: **Session Pooler puerto 5432** con `sslmode=require`; el backend valida el certificado (`rejectUnauthorized: true`, CA opcional por `DATABASE_SSL_CA`/`DATABASE_SSL_CA_PATH`).
   - `PG_POOL_MAX=4` + `PG_VECTOR_POOL_MAX=1` (máximo 5 conexiones por instancia por defecto).
2. Aplicar migraciones versionadas con Supabase CLI (requiere `supabase login` / `supabase link` con tu cuenta; no se ejecuta automáticamente):
   ```powershell
   cd experiments/cloudrun-smoke
   supabase link --project-ref <project-ref>
   supabase db push
   ```
   Para entorno local con Supabase CLI (Docker Desktop iniciado):
   ```powershell
   supabase start
   supabase db reset
   ```
3. Backend:
   ```powershell
   cd backend
   npm install
   npm run typecheck
   npm test
   npm run dev        # http://localhost:8080 (requiere .env y Postgres)
   npm run seed       # crea smoke-a@example.com / smoke-b@example.com + conocimiento + Storage
   ```
4. Frontend:
   ```powershell
   cd frontend
   npm install
   npm run dev        # http://localhost:5173
   npm run build
   ```

## Seguridad implementada

- `tenantId` se resuelve desde el usuario autenticado (Supabase Auth `getUser` con Publishable Key) + tabla `smoke_tenant_members`; nunca desde el body/query/header.
- Hilos/Working Memory usan IDs namespaced `tenant:<id>:thread:...` / `resource:user:<userId>`; el backend valida propiedad del hilo (`smoke_thread_owners`) además de RLS.
- RLS versionada en tablas `smoke_*` + Storage privado; el backend usa conexión privilegiada y **siempre filtra por tenant** (no confía solo en RLS).
- `smoke_thread_owners`, casos, tickets, correos y comprobantes en PostgreSQL con restricciones únicas y bloqueo transaccional por hilo (idempotencia durable / concurrencia).
- Guard de salida para categorías internas y referencias internas de Knowledge/tenant.
- Bucket `gradia-smoke-private` privado; descarga por URL firmada corta tras validar tenant.
- `api.auto_expose_new_tables=false`; RLS de tablas propias y Storage; el backend no depende de grants del Data API.

## Despliegue reproducible (requiere autorización, credenciales y billing cuando aplique)

**Versiones verificadas:** Node 24.22.1 / npm 11.19.1; Docker Desktop 4.103.0 (CLI 29.10.2); Google Cloud SDK 596.0.0; Supabase CLI 3.6.0; `@mastra/core 1.89.0`, `@mastra/memory 1.44.0`, `@mastra/pg 1.40.1`, `@mastra/hono 1.7.31`; React 19/Vite 8.

1. **Supabase** (`senses-smoke` o proyecto propio dedicado):
   ```powershell
   cd experiments/cloudrun-smoke
   supabase login                       # o SUPABASE_ACCESS_TOKEN
   supabase link --project-ref <PROJECT_REF>
   # Alternativa usada en el smoke (sin link interactivo):
   $dbUrl = (Get-Content backend\.env | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1) -replace '^DATABASE_URL=',''
   supabase db push --remote=$dbUrl --dry-run --yes   # revisar migración pendiente
   supabase db push --remote=$dbUrl --yes             # aplicar migración+RLS+Storage+pgvector
   cd backend && npm run check:remote                 # solo lectura: tablas/extensions/bucket
   npm run seed                                       # usuarios sintéticos/membresías/archivos/vector
   ```
   Requisitos del `.env`: claves nuevas `sb_publishable_...`/`sb_secret_...`, `DATABASE_URL` de **Session Pooler 5432**, CA `prod-ca-2021.crt` (`DATABASE_SSL_CA_PATH=./certs/prod-ca-2021.crt`), `OPENROUTER_API_KEY`, y `EMBEDDINGS_API_KEY` + `EMBEDDINGS_BASE_URL=https://openrouter.ai/api/v1` para `openai/text-embedding-3-small`. No usar claves legacy ni `sslmode=disable`.
2. **Backend local:** `cd backend; npm install; npm run typecheck; npm test; npm run dev` (puerto 8080; requiere `.env` y Postgres accesible). Verificación DB: `npm run check:db`, `npm run check:connections`.
3. **Docker + Artifact Registry + Cloud Run** (proyecto `gradia-smoke`, región `us-east5`; nombres reemplazables):
   ```powershell
   cd experiments/cloudrun-smoke/backend
   gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --project gradia-smoke
   gcloud artifacts repositories create gradia-smoke --repository-format=docker --location=us-east5 --project gradia-smoke
   gcloud auth configure-docker us-east5-docker.pkg.dev
   docker build -t us-east5-docker.pkg.dev/gradia-smoke/gradia-smoke/backend:v1 .
   docker push us-east5-docker.pkg.dev/gradia-smoke/gradia-smoke/backend:v1
   # Crear cuenta de servicio gradia-smoke-run, secretos (openrouter-api-key, embeddings-api-key, database-url, supabase-secret-key) y permisos secretAccessor/artifactregistry.reader.
   # Env vars públicas no secretas (archivo YAML para evitar problemas con comas): NODE_ENV=production, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_STORAGE_BUCKET=gradia-smoke-private,
   # OPENROUTER_MODEL=openrouter/openai/gpt-6-luna, EMBEDDINGS_BASE_URL=https://openrouter.ai/api/v1, EMBEDDINGS_MODEL=openai/text-embedding-3-small,
   # EMBEDDINGS_DIMENSIONS=1536, PG_POOL_MAX=4, PG_VECTOR_POOL_MAX=1, DATABASE_SSL_CA_PATH=./certs/prod-ca-2021.crt, CORS_ORIGINS=http://localhost:5173,https://gradia-smoke-web.pages.dev
   gcloud run deploy gradia-smoke \
     --image us-east5-docker.pkg.dev/gradia-smoke/gradia-smoke/backend:v1 \
     --region us-east5 --platform managed --allow-unauthenticated \
     --service-account gradia-smoke-run@gradia-smoke.iam.gserviceaccount.com \
     --cpu 1 --memory 512Mi --min-instances 0 --max-instances 2 --concurrency 5 --timeout 120 --port 8080 \
     --env-vars-file cloudrun-env.yaml \
     --set-secrets OPENROUTER_API_KEY=openrouter-api-key:latest,EMBEDDINGS_API_KEY=embeddings-api-key:latest,DATABASE_URL=database-url:latest,SUPABASE_SECRET_KEY=supabase-secret-key:latest \
     --project gradia-smoke
   ```
4. **Frontend + Pages:**
   ```powershell
   cd experiments/cloudrun-smoke/frontend
   npm install
   # Variables públicas: VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, VITE_API_BASE_URL=https://<cloud-run-url>
   npm run typecheck && npm run build
   cf pages create --name gradia-smoke-web --production-branch main
   # La CLI cf 1.0.0-beta.21 indica no soportar Pages deploy legacy; se usó Wrangler con el OAuth de cf:
   $cfg = Get-Content "$env:APPDATA\xdg.config\cloudflare\config\default.json" -Raw | ConvertFrom-Json
   $env:CLOUDFLARE_API_TOKEN = $cfg.oauth_token
   npx --yes wrangler@4 pages deploy dist --project-name gradia-smoke-web --branch main --commit-dirty=true
   ```
5. **Verificación integral contra Cloud Run:**
   ```powershell
   cd experiments/cloudrun-smoke/backend
   $env:SMOKE_API_URL='https://<cloud-run-url>'; $env:SMOKE_RUN_PREFIX='suite-cierre'
   npx tsx scripts/smoke-suite.ts
   $env:SMOKE_RUN_PREFIX='suite-cierre'; npx tsx scripts/smoke-persistence.ts
   ```
   No commitear `.env`, tokens ni secretos. El certificado `certs/prod-ca-2021.crt` es público y se versiona; los secretos viven en Secret Manager/`.env` local.

## Límites y recomendaciones operativas

- **Cloud Run:** 1 vCPU / 512 MiB / min 0 / max 2 / concurrencia 5 / timeout 120 s / request-based; límite de consumo USD 5/mes y alertas 50/80/100 % configurados por el usuario; no habilitar servicios pagos adicionales sin autorización.
- **Supabase:** Free; Session Pooler 5432 + TLS validado con CA; pool 4+1 por instancia; `max_connections=60`; proyecto dedicado solo con datos sintéticos. No borrar ni cambiar configuraciones remotas sin autorización.
- **Cloudflare Pages:** proyecto independiente `gradia-smoke-web`; solo variables públicas en frontend; `cf pages deploy` legacy no soportado (usar Wrangler o evaluar Workers Static Assets a futuro).
- **Embeddings:** `openai/text-embedding-3-small` (1536 dims) vía endpoint OpenAI-compatible de OpenRouter (`EMBEDDINGS_BASE_URL=https://openrouter.ai/api/v1`); si falta la key, búsqueda vectorial devuelve 503 y no se indexa.
- **Debug/Studio:** Studio local del laboratorio con `npm run dev` en la raíz; el backend del smoke no expone Studio UI. Para producción usar logs/métricas/trazas y, si se requiere Studio, solo en entorno interno autenticado.
