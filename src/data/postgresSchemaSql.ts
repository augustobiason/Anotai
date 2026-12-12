export const POSTGRES_SCHEMA_SQL = `-- =============================================================================
-- ANOTAÍ — Esquema Relacional PostgreSQL (Referência Portável v1.1)
-- Compatível com Cloud SQL for PostgreSQL e Supabase PostgreSQL.
-- Inclui suporte a histórico de versões, sincronização local-first,
-- classificação epistêmica (Política Avaré) e criptografia cliente-side.
-- =============================================================================

create extension if not exists "pgcrypto";

-- 1. Conta individual e metadados públicos do cofre criptográfico
create table if not exists public.users (
  uid text primary key,
  email text not null unique,
  display_name text,
  theme_preference text not null default 'system'
    check (theme_preference in ('light', 'dark', 'system')),
  dashboard_config jsonb not null default '{}'::jsonb,
  vault_salt text,
  vault_wrapped_dek_master text,
  vault_wrapped_dek_recovery text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Áreas da vida
create table if not exists public.areas (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  name text not null,
  description text not null default '',
  icon text not null default 'folder',
  sort_order integer not null default 0,
  archived boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Objetivos (Etapa 2)
create table if not exists public.objectives (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  area_id uuid references public.areas(id) on delete set null,
  title text not null,
  purpose text not null default '',
  horizon text,
  status text not null default 'em_desenvolvimento'
    check (status in ('em_desenvolvimento', 'aguardando', 'pausado', 'concluido', 'arquivado')),
  progress_pct smallint not null default 0 check (progress_pct between 0 and 100),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 4. Projetos (simples, complexos e iniciativas contínuas)
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  slug text,
  name text not null,
  purpose text not null default '',
  mode text not null default 'simples'
    check (mode in ('simples', 'complexo', 'continuo')),
  status text not null default 'em_desenvolvimento'
    check (status in ('em_desenvolvimento', 'aguardando', 'pausado', 'concluido', 'arquivado')),
  next_action text not null default '',
  fronts jsonb not null default '[]'::jsonb,
  is_featured boolean not null default false,
  requires_epistemic_tag boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 5. Associação N:N entre projetos e áreas
create table if not exists public.project_areas (
  project_id uuid not null references public.projects(id) on delete cascade,
  area_id uuid not null references public.areas(id) on delete cascade,
  primary key (project_id, area_id)
);

-- 6. Núcleo unificado de registros (Entrada, Ação, Ideia, Nota, Referência, Decisão, Oportunidade, Compromisso)
create table if not exists public.records (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  record_type text not null default 'entrada'
    check (record_type in (
      'entrada', 'acao', 'ideia', 'nota',
      'referencia', 'decisao', 'oportunidade', 'compromisso'
    )),
  title text not null,
  content text not null default '',
  project_id uuid references public.projects(id) on delete set null,
  front_name text,
  status text not null default 'ativo'
    check (status in ('ativo', 'concluido', 'aguardando', 'arquivado')),
  epistemic_type text not null default 'nao_definido'
    check (epistemic_type in (
      'nao_definido', 'fato', 'interpretacao', 'opiniao', 'hipotese', 'proposta'
    )),
  privacy_level text not null default 'pessoal'
    check (privacy_level in ('pessoal', 'restrito', 'sensivel')),
  is_encrypted boolean not null default false,
  encrypted_payload jsonb,
  is_flexible boolean not null default true,
  scheduled_date date,
  due_date date,
  source_url text not null default '',
  source_label text not null default '',
  metadata_json jsonb not null default '{}'::jsonb,
  version integer not null default 1,
  device_id text,
  archived_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_records_user_type on public.records(user_uid, record_type);
create index if not exists idx_records_project on public.records(project_id);
create index if not exists idx_records_updated on public.records(user_uid, updated_at desc);

-- 7. Associação N:N entre registros e áreas
create table if not exists public.record_areas (
  record_id uuid not null references public.records(id) on delete cascade,
  area_id uuid not null references public.areas(id) on delete cascade,
  primary key (record_id, area_id)
);

-- 8. Etiquetas categorizadas
create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  label text not null,
  dimension text not null default 'assunto'
    check (dimension in ('assunto', 'natureza', 'situacao', 'importancia', 'origem')),
  unique (user_uid, label)
);

create table if not exists public.record_tags (
  record_id uuid not null references public.records(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (record_id, tag_id)
);

-- 9. Relacionamentos N:N entre quaisquer registros
create table if not exists public.record_links (
  source_id uuid not null references public.records(id) on delete cascade,
  target_id uuid not null references public.records(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (source_id, target_id),
  check (source_id <> target_id)
);

-- 10. Histórico imutável de versões e conflitos de sincronização
create table if not exists public.record_versions (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.records(id) on delete cascade,
  version integer not null,
  reason text not null default '',
  is_conflict boolean not null default false,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);

-- 11. Regras locais determinísticas de classificação
create table if not exists public.auto_rules (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  name text not null,
  keywords jsonb not null default '[]'::jsonb,
  enabled boolean not null default true,
  suggest_area_id uuid references public.areas(id) on delete set null,
  suggest_project_id uuid references public.projects(id) on delete set null,
  suggest_front_name text,
  suggest_record_type text,
  suggest_epistemic_type text,
  suggest_tags jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

-- 12. Hábitos e revisões (Etapas 2 e 6)
create table if not exists public.habits (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  area_id uuid references public.areas(id) on delete set null,
  name text not null,
  cadence_label text not null default 'Flexível',
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  habit_id uuid not null references public.habits(id) on delete cascade,
  logged_date date not null,
  note text not null default '',
  unique (habit_id, logged_date)
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  user_uid text not null references public.users(uid) on delete cascade,
  period_type text not null check (period_type in ('semanal', 'mensal')),
  period_start date not null,
  period_end date not null,
  summary_json jsonb not null default '{}'::jsonb,
  reflection text not null default '',
  created_at timestamptz not null default now()
);
`;
