-- Smoke Cloud Run + Supabase + Cloudflare Pages + Mastra
-- Migración inicial: tablas propias del smoke, pgvector, RLS y Storage privado.
-- Aplicar con Supabase CLI (`supabase db push` / `supabase migration up`).
-- Las tablas de Mastra (mastra_threads/messages/resources/etc.) las crea PostgresStore
-- en tiempo de inicialización; esta migración no las define manualmente.

set search_path = public, extensions;

create extension if not exists pgcrypto;
create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- Membresías de usuarios sintéticos a tenants (fuente de verdad para resolver
-- tenant desde el JWT/identidad autenticada en el backend).
-- ---------------------------------------------------------------------------
create table if not exists public.smoke_tenant_members (
  user_id uuid not null references auth.users (id) on delete cascade,
  tenant_id text not null,
  role text not null default 'member' check (role in ('member', 'admin')),
  status text not null default 'active' check (status in ('active', 'disabled')),
  created_at timestamptz not null default now(),
  primary key (user_id, tenant_id)
);

-- Propietario de cada hilo namespaced (defensa adicional; el backend también valida)
create table if not exists public.smoke_thread_owners (
  tenant_id text not null,
  thread_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (tenant_id, thread_id)
);

-- ---------------------------------------------------------------------------
-- Estado comercial durable e idempotente (reemplaza Map/snapshot en memoria)
-- ---------------------------------------------------------------------------
create table if not exists public.smoke_commercial_cases (
  tenant_id text not null,
  thread_id text not null,
  selection jsonb,
  payment_status text not null default 'not_started'
    check (payment_status in ('not_started', 'receipt_pending_review', 'confirmed_by_team')),
  crisis_active boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, thread_id)
);

create table if not exists public.smoke_tickets (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  thread_id text not null,
  reason text not null check (reason in (
    'disponibilidad_antes_pago',
    'informacion_especializada',
    'atencion_humana',
    'solicitud_descuento',
    'servicio_no_encontrado',
    'gestion_cita_existente',
    'preferencia',
    'revision_pago',
    'crisis'
  )),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'closed')),
  detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Un solo ticket abierto por (tenant, hilo, motivo): base de idempotencia.
create unique index if not exists smoke_tickets_open_unique
  on public.smoke_tickets (tenant_id, thread_id, reason)
  where status = 'open';

create index if not exists smoke_tickets_thread_idx
  on public.smoke_tickets (tenant_id, thread_id, created_at);

create table if not exists public.smoke_emails (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  thread_id text not null,
  ticket_id uuid not null references public.smoke_tickets (id) on delete cascade,
  recipient text not null check (recipient in ('equipo', 'equipo_especializado', 'call_center')),
  priority text not null default 'normal' check (priority in ('normal', 'high', 'critical')),
  subject text not null,
  idempotency_key text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, idempotency_key)
);

create index if not exists smoke_emails_pending_idx
  on public.smoke_emails (status, created_at)
  where status in ('pending', 'failed');

create table if not exists public.smoke_receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  thread_id text not null,
  purchase_key text not null,
  fingerprint text not null,
  status text not null default 'pending_review' check (status in ('pending_review')),
  ticket_id uuid not null references public.smoke_tickets (id) on delete restrict,
  email_id uuid references public.smoke_emails (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, thread_id, purchase_key, fingerprint)
);

create index if not exists smoke_receipts_thread_idx
  on public.smoke_receipts (tenant_id, thread_id, created_at);

-- ---------------------------------------------------------------------------
-- Conocimiento autorizado + pgvector (filtro obligatorio por tenant en backend;
-- RLS como defensa en profundidad para acceso directo vía Data API).
-- ---------------------------------------------------------------------------
create table if not exists public.smoke_documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null,
  slug text not null,
  title text not null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  embedding vector(1536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug)
);

create index if not exists smoke_documents_tenant_idx
  on public.smoke_documents (tenant_id);

create index if not exists smoke_documents_embedding_hnsw
  on public.smoke_documents using hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- RLS: el backend usa conexión privilegiada (postgres) y SIEMPRE filtra por
-- tenant; RLS es defensa adicional para anon/authenticated vía Data API.
-- ---------------------------------------------------------------------------
create or replace function public.smoke_user_tenants()
returns setof text
language sql
stable
security definer
set search_path = public
as $$
  select tm.tenant_id
  from public.smoke_tenant_members tm
  where tm.user_id = auth.uid()
    and tm.status = 'active';
$$;

revoke all on function public.smoke_user_tenants() from public;
grant execute on function public.smoke_user_tenants() to authenticated;

alter table public.smoke_tenant_members enable row level security;
alter table public.smoke_thread_owners enable row level security;
alter table public.smoke_commercial_cases enable row level security;
alter table public.smoke_tickets enable row level security;
alter table public.smoke_emails enable row level security;
alter table public.smoke_receipts enable row level security;
alter table public.smoke_documents enable row level security;

-- Denegar por defecto a roles del Data API; el backend no depende de estos grants.
revoke all on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

grant select on public.smoke_tenant_members to authenticated;
grant select on public.smoke_thread_owners to authenticated;
grant select on public.smoke_documents to authenticated;

drop policy if exists smoke_tenant_members_select_own on public.smoke_tenant_members;
create policy smoke_tenant_members_select_own
  on public.smoke_tenant_members
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists smoke_thread_owners_select_own on public.smoke_thread_owners;
create policy smoke_thread_owners_select_own
  on public.smoke_thread_owners
  for select
  to authenticated
  using (user_id = auth.uid() and tenant_id in (select public.smoke_user_tenants()));

drop policy if exists smoke_documents_select_tenant on public.smoke_documents;
create policy smoke_documents_select_tenant
  on public.smoke_documents
  for select
  to authenticated
  using (tenant_id in (select public.smoke_user_tenants()));

-- ---------------------------------------------------------------------------
-- Storage privado (bucket no público); la descarga se entrega por URL firmada
-- desde el backend tras validar JWT + membresía + tenant.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'gradia-smoke-private',
  'gradia-smoke-private',
  false,
  1048576,
  array['text/plain', 'application/json', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists smoke_storage_read_own_tenant on storage.objects;
create policy smoke_storage_read_own_tenant
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'gradia-smoke-private'
    and (storage.foldername(name))[1] in (select public.smoke_user_tenants())
  );
