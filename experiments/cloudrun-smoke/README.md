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

## Despliegue (requiere autorización y credenciales)

- **Cloud Run:** `gradia-smoke`, 1 vCPU / 512 MiB / min 0 / max 2 / concurrencia 5 / timeout 120 s / request-based; secretos desde Secret Manager. Ver `docs/INFRASTRUCTURE_SMOKE_PLAN.md`.
- **Cloudflare Pages:** proyecto independiente `gradia-smoke-web`; solo variables públicas `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_BASE_URL`.
- **Embeddings:** modelo propuesto `openai/text-embedding-3-small` (1536 dims) mediante `EMBEDDINGS_API_KEY`; si no se configura, la búsqueda vectorial devuelve 503 y no se indexa.
