-- Tools Digital · Lote 9 — sincronizar banco de dados com o projeto
--
-- OBJETIVO: o schema versionado passa a refletir tudo que o código usa
-- (src/services/neon.js, src/modules/*, src/main.js,
-- scripts/seed-tools.mjs). Inventário completo em docs/database.md.
--
-- COMO APLICAR (Carlos), nesta ordem, no SQL Editor do Neon (produção):
--   1. migrations/ai-operations.sql      (se ainda não rodou)
--   2. migrations/finance-upgrade.sql    (se ainda não rodou)
--   3. migrations/second-brain.sql       (se ainda não rodou; atenção:
--      ela faz CREATE POLICY sem DROP — se der erro de policy já
--      existente, pule e siga, este arquivo recria as policies)
--   4. migrations/sync-schema.sql        (este arquivo)
--   5. migrations/finance-goals-rls.sql  (pendente; redundante após o
--      passo 4, mas idempotente — rode para fechar a pendência)
--   6. migrations/deactivate-personal-catalog-links.sql (pendente)
--
-- PROPRIEDADES: idempotente e aditivo. CREATE TABLE IF NOT EXISTS +
-- ADD COLUMN IF NOT EXISTS + índices + RLS/policies recriadas no
-- padrão owner_id = auth.user_id(). NÃO apaga tabela/coluna/dado.
-- FKs só entram na criação de tabela nova: em tabela existente, FK
-- nova poderia falhar por linha órfã antiga; confira órfãos com as
-- consultas do fim antes de pensar em FK retroativa.
-- Índices únicos necessários aos upserts do app são criados em bloco
-- protegido: se houver duplicados antigos, o bloco avisa (NOTICE) e
-- segue — deduplique manualmente e rode de novo.
-- As policies antigas das tabelas abaixo são substituídas pelas
-- deste arquivo (é o ponto da sincronização); nenhuma outra tabela
-- é tocada.
--
-- RPCs — PENDENTE DE CONFERÊNCIA NO NEON REAL (não inventadas aqui):
-- o app chama current_module_access(), admin_list_users(),
-- admin_set_user_access(p_user_id,p_modules,p_active,p_role),
-- app_infrastructure_status() e family_invite_accept(p_token).
-- A tabela de acesso por trás delas não é referenciada no código,
-- então a definição não pode ser reconstruída sem risco. Para
-- versionar, rode no Neon e cole o resultado numa migration nova:
--   select p.proname, pg_get_functiondef(p.oid)
--     from pg_proc p join pg_namespace n on n.oid=p.pronamespace
--    where n.nspname='public' and p.proname in
--      ('current_module_access','admin_list_users',
--       'admin_set_user_access','app_infrastructure_status',
--       'family_invite_accept');
--
-- CONFERIR DEPOIS (sem exibir dados pessoais):
--   select table_name from information_schema.tables
--    where table_schema='public' order by 1;
--   select table_name,column_name,data_type
--     from information_schema.columns where table_schema='public'
--    order by 1,ordinal_position;
--   select tablename,policyname,cmd from pg_policies
--    where schemaname='public' order by 1,2;
--   select relname,relrowsecurity from pg_class
--    where relnamespace='public'::regnamespace and relkind='r'
--    order by 1;

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id text not null,
  display_name text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles add column if not exists id uuid default gen_random_uuid();
alter table public.profiles add column if not exists auth_user_id text;
alter table public.profiles add column if not exists display_name text not null default '';
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
alter table public.profiles add column if not exists updated_at timestamptz not null default now();

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  name text not null,
  slug text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.workspaces add column if not exists id uuid default gen_random_uuid();
alter table public.workspaces add column if not exists owner_id text;
alter table public.workspaces add column if not exists name text;
alter table public.workspaces add column if not exists slug text;
alter table public.workspaces add column if not exists created_at timestamptz not null default now();
alter table public.workspaces add column if not exists updated_at timestamptz not null default now();

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  name text not null,
  description text not null default '',
  status text not null default 'active',
  links jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.projects add column if not exists id uuid default gen_random_uuid();
alter table public.projects add column if not exists owner_id text;
alter table public.projects add column if not exists workspace_id uuid;
alter table public.projects add column if not exists name text;
alter table public.projects add column if not exists description text not null default '';
alter table public.projects add column if not exists status text not null default 'active';
alter table public.projects add column if not exists links jsonb not null default '[]'::jsonb;
alter table public.projects add column if not exists created_at timestamptz not null default now();
alter table public.projects add column if not exists updated_at timestamptz not null default now();

create table if not exists public.user_settings (
  owner_id text primary key,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.user_settings add column if not exists owner_id text;
alter table public.user_settings add column if not exists settings jsonb not null default '{}'::jsonb;
alter table public.user_settings add column if not exists created_at timestamptz not null default now();
alter table public.user_settings add column if not exists updated_at timestamptz not null default now();

create table if not exists public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  module text not null default '',
  action text not null default '',
  label text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.activity_logs add column if not exists id uuid default gen_random_uuid();
alter table public.activity_logs add column if not exists owner_id text;
alter table public.activity_logs add column if not exists module text not null default '';
alter table public.activity_logs add column if not exists action text not null default '';
alter table public.activity_logs add column if not exists label text not null default '';
alter table public.activity_logs add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.activity_logs add column if not exists created_at timestamptz not null default now();

create table if not exists public.flows (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  name text not null default 'Sem título',
  document jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.flows add column if not exists id uuid default gen_random_uuid();
alter table public.flows add column if not exists owner_id text;
alter table public.flows add column if not exists name text not null default 'Sem título';
alter table public.flows add column if not exists document jsonb not null default '{"nodes":[],"edges":[]}'::jsonb;
alter table public.flows add column if not exists created_at timestamptz not null default now();
alter table public.flows add column if not exists updated_at timestamptz not null default now();

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  title text not null default '',
  body text not null default '',
  type text not null default 'concept',
  properties jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  pinned boolean not null default false,
  favorite boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.notes add column if not exists id uuid default gen_random_uuid();
alter table public.notes add column if not exists owner_id text;
alter table public.notes add column if not exists title text not null default '';
alter table public.notes add column if not exists body text not null default '';
alter table public.notes add column if not exists type text not null default 'concept';
alter table public.notes add column if not exists properties jsonb not null default '{}'::jsonb;
alter table public.notes add column if not exists tags text[] not null default '{}';
alter table public.notes add column if not exists pinned boolean not null default false;
alter table public.notes add column if not exists favorite boolean not null default false;
alter table public.notes add column if not exists created_at timestamptz not null default now();
alter table public.notes add column if not exists updated_at timestamptz not null default now();

create table if not exists public.note_links (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  source_note_id uuid not null references public.notes(id) on delete cascade,
  target_note_id uuid not null references public.notes(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (source_note_id,target_note_id)
);
alter table public.note_links add column if not exists id uuid default gen_random_uuid();
alter table public.note_links add column if not exists owner_id text;
alter table public.note_links add column if not exists source_note_id uuid;
alter table public.note_links add column if not exists target_note_id uuid;
alter table public.note_links add column if not exists created_at timestamptz not null default now();

create table if not exists public.favorites (
  owner_id text not null,
  tool_id text not null,
  created_at timestamptz not null default now(),
  primary key (owner_id,tool_id)
);
alter table public.favorites add column if not exists owner_id text;
alter table public.favorites add column if not exists tool_id text;
alter table public.favorites add column if not exists created_at timestamptz not null default now();

create table if not exists public.tool_usage (
  owner_id text not null,
  tool_id text not null,
  access_count bigint not null default 0,
  last_accessed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_id,tool_id)
);
alter table public.tool_usage add column if not exists owner_id text;
alter table public.tool_usage add column if not exists tool_id text;
alter table public.tool_usage add column if not exists access_count bigint not null default 0;
alter table public.tool_usage add column if not exists last_accessed_at timestamptz;
alter table public.tool_usage add column if not exists created_at timestamptz not null default now();
alter table public.tool_usage add column if not exists updated_at timestamptz not null default now();

create table if not exists public.finance_families (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  name text not null default 'Família',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.finance_families add column if not exists id uuid default gen_random_uuid();
alter table public.finance_families add column if not exists owner_id text;
alter table public.finance_families add column if not exists name text not null default 'Família';
alter table public.finance_families add column if not exists created_at timestamptz not null default now();
alter table public.finance_families add column if not exists updated_at timestamptz not null default now();

create table if not exists public.finance_members (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  family_id uuid references public.finance_families(id) on delete cascade,
  name text not null,
  relationship text,
  linked_auth_user_id text,
  color_key text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.finance_members add column if not exists id uuid default gen_random_uuid();
alter table public.finance_members add column if not exists owner_id text;
alter table public.finance_members add column if not exists family_id uuid;
alter table public.finance_members add column if not exists name text;
alter table public.finance_members add column if not exists relationship text;
alter table public.finance_members add column if not exists linked_auth_user_id text;
alter table public.finance_members add column if not exists color_key text;
alter table public.finance_members add column if not exists active boolean not null default true;
alter table public.finance_members add column if not exists created_at timestamptz not null default now();
alter table public.finance_members add column if not exists updated_at timestamptz not null default now();

create table if not exists public.finance_entities (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  family_id uuid references public.finance_families(id) on delete set null,
  kind text not null default 'personal',
  name text not null,
  document text,
  is_default boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.finance_entities add column if not exists id uuid default gen_random_uuid();
alter table public.finance_entities add column if not exists owner_id text;
alter table public.finance_entities add column if not exists family_id uuid;
alter table public.finance_entities add column if not exists kind text not null default 'personal';
alter table public.finance_entities add column if not exists name text;
alter table public.finance_entities add column if not exists document text;
alter table public.finance_entities add column if not exists is_default boolean not null default false;
alter table public.finance_entities add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.finance_entities add column if not exists created_at timestamptz not null default now();
alter table public.finance_entities add column if not exists updated_at timestamptz not null default now();

create table if not exists public.finance_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  family_id uuid references public.finance_families(id) on delete set null,
  member_id uuid references public.finance_members(id) on delete set null,
  name text not null,
  account_type text not null default 'checking',
  ownership text not null default 'individual',
  opening_balance_cents bigint not null default 0,
  credit_limit_cents bigint not null default 0,
  closing_day smallint,
  due_day smallint,
  metadata jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.finance_accounts add column if not exists id uuid default gen_random_uuid();
alter table public.finance_accounts add column if not exists owner_id text;
alter table public.finance_accounts add column if not exists family_id uuid;
alter table public.finance_accounts add column if not exists member_id uuid;
alter table public.finance_accounts add column if not exists name text;
alter table public.finance_accounts add column if not exists account_type text not null default 'checking';
alter table public.finance_accounts add column if not exists ownership text not null default 'individual';
alter table public.finance_accounts add column if not exists opening_balance_cents bigint not null default 0;
alter table public.finance_accounts add column if not exists credit_limit_cents bigint not null default 0;
alter table public.finance_accounts add column if not exists closing_day smallint;
alter table public.finance_accounts add column if not exists due_day smallint;
alter table public.finance_accounts add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.finance_accounts add column if not exists active boolean not null default true;
alter table public.finance_accounts add column if not exists created_at timestamptz not null default now();
alter table public.finance_accounts add column if not exists updated_at timestamptz not null default now();

create table if not exists public.finance_invites (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  family_id uuid references public.finance_families(id) on delete cascade,
  member_id uuid references public.finance_members(id) on delete set null,
  email text not null,
  invited_name text,
  invited_relationship text,
  token text not null default replace(gen_random_uuid()::text,'-',''),
  status text not null default 'pending',
  expires_at timestamptz not null default (now()+interval '7 days'),
  accepted_by text,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.finance_invites add column if not exists id uuid default gen_random_uuid();
alter table public.finance_invites add column if not exists owner_id text;
alter table public.finance_invites add column if not exists family_id uuid;
alter table public.finance_invites add column if not exists member_id uuid;
alter table public.finance_invites add column if not exists email text;
alter table public.finance_invites add column if not exists invited_name text;
alter table public.finance_invites add column if not exists invited_relationship text;
alter table public.finance_invites add column if not exists token text not null default replace(gen_random_uuid()::text,'-','');
alter table public.finance_invites add column if not exists status text not null default 'pending';
alter table public.finance_invites add column if not exists expires_at timestamptz not null default (now()+interval '7 days');
alter table public.finance_invites add column if not exists accepted_by text;
alter table public.finance_invites add column if not exists accepted_at timestamptz;
alter table public.finance_invites add column if not exists created_at timestamptz not null default now();
alter table public.finance_invites add column if not exists updated_at timestamptz not null default now();

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  family_id uuid references public.finance_families(id) on delete set null,
  description text not null default '',
  category text not null default 'Geral',
  type text not null default 'out',
  amount_cents bigint not null default 0,
  occurred_on date not null default current_date,
  finance_scope text not null default 'personal',
  finance_entity_id uuid references public.finance_entities(id) on delete set null,
  counterparty text,
  finance_member_id uuid references public.finance_members(id) on delete set null,
  finance_account_id uuid references public.finance_accounts(id) on delete set null,
  personal_scope text not null default 'individual',
  status text not null default 'paid',
  recurrence text,
  due_on date,
  attachment_url text,
  split_group_id uuid,
  notes text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.transactions add column if not exists id uuid default gen_random_uuid();
alter table public.transactions add column if not exists owner_id text;
alter table public.transactions add column if not exists family_id uuid;
alter table public.transactions add column if not exists description text not null default '';
alter table public.transactions add column if not exists category text not null default 'Geral';
alter table public.transactions add column if not exists type text not null default 'out';
alter table public.transactions add column if not exists amount_cents bigint not null default 0;
alter table public.transactions add column if not exists occurred_on date not null default current_date;
alter table public.transactions add column if not exists finance_scope text not null default 'personal';
alter table public.transactions add column if not exists finance_entity_id uuid;
alter table public.transactions add column if not exists counterparty text;
alter table public.transactions add column if not exists finance_member_id uuid;
alter table public.transactions add column if not exists finance_account_id uuid;
alter table public.transactions add column if not exists personal_scope text not null default 'individual';
alter table public.transactions add column if not exists status text not null default 'paid';
alter table public.transactions add column if not exists recurrence text;
alter table public.transactions add column if not exists due_on date;
alter table public.transactions add column if not exists attachment_url text;
alter table public.transactions add column if not exists split_group_id uuid;
alter table public.transactions add column if not exists notes text;
alter table public.transactions add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.transactions add column if not exists created_at timestamptz not null default now();
alter table public.transactions add column if not exists updated_at timestamptz not null default now();

create table if not exists public.finance_goals (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  family_id uuid references public.finance_families(id) on delete set null,
  name text not null,
  target_cents bigint not null default 0,
  current_cents bigint not null default 0,
  deadline date,
  status text not null default 'active',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.finance_goals add column if not exists id uuid default gen_random_uuid();
alter table public.finance_goals add column if not exists owner_id text;
alter table public.finance_goals add column if not exists family_id uuid;
alter table public.finance_goals add column if not exists name text;
alter table public.finance_goals add column if not exists target_cents bigint not null default 0;
alter table public.finance_goals add column if not exists current_cents bigint not null default 0;
alter table public.finance_goals add column if not exists deadline date;
alter table public.finance_goals add column if not exists status text not null default 'active';
alter table public.finance_goals add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.finance_goals add column if not exists created_at timestamptz not null default now();
alter table public.finance_goals add column if not exists updated_at timestamptz not null default now();

create table if not exists public.tool_categories (
  id bigint generated by default as identity primary key,
  name text not null,
  slug text not null,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_categories add column if not exists id bigint generated by default as identity;
alter table public.tool_categories add column if not exists name text;
alter table public.tool_categories add column if not exists slug text;
alter table public.tool_categories add column if not exists position integer not null default 0;
alter table public.tool_categories add column if not exists created_at timestamptz not null default now();
alter table public.tool_categories add column if not exists updated_at timestamptz not null default now();
alter table public.tool_categories add column if not exists deleted_at timestamptz;

create table if not exists public.tool_catalog (
  id text primary key,
  owner_id text,
  name text not null,
  normalized_name text not null default '',
  category_id bigint references public.tool_categories(id) on delete set null,
  description text not null default '',
  kind text not null default 'catalog',
  launch_url text,
  login_url text,
  icon text,
  saas_cost numeric,
  currency text,
  billing_cycle text not null default 'none',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_catalog add column if not exists id text;
alter table public.tool_catalog add column if not exists owner_id text;
alter table public.tool_catalog add column if not exists name text;
alter table public.tool_catalog add column if not exists normalized_name text not null default '';
alter table public.tool_catalog add column if not exists category_id bigint;
alter table public.tool_catalog add column if not exists description text not null default '';
alter table public.tool_catalog add column if not exists kind text not null default 'catalog';
alter table public.tool_catalog add column if not exists launch_url text;
alter table public.tool_catalog add column if not exists login_url text;
alter table public.tool_catalog add column if not exists icon text;
alter table public.tool_catalog add column if not exists saas_cost numeric;
alter table public.tool_catalog add column if not exists currency text;
alter table public.tool_catalog add column if not exists billing_cycle text not null default 'none';
alter table public.tool_catalog add column if not exists created_at timestamptz not null default now();
alter table public.tool_catalog add column if not exists updated_at timestamptz not null default now();
alter table public.tool_catalog add column if not exists deleted_at timestamptz;

create table if not exists public.tool_tags (
  id bigint generated by default as identity primary key,
  name text not null,
  slug text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_tags add column if not exists id bigint generated by default as identity;
alter table public.tool_tags add column if not exists name text;
alter table public.tool_tags add column if not exists slug text;
alter table public.tool_tags add column if not exists created_at timestamptz not null default now();
alter table public.tool_tags add column if not exists updated_at timestamptz not null default now();
alter table public.tool_tags add column if not exists deleted_at timestamptz;

create table if not exists public.tool_tag_links (
  tool_id text not null references public.tool_catalog(id) on delete cascade,
  tag_id bigint not null references public.tool_tags(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (tool_id,tag_id)
);
alter table public.tool_tag_links add column if not exists tool_id text;
alter table public.tool_tag_links add column if not exists tag_id bigint;
alter table public.tool_tag_links add column if not exists created_at timestamptz not null default now();

create table if not exists public.tool_stacks (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_stacks add column if not exists id uuid default gen_random_uuid();
alter table public.tool_stacks add column if not exists owner_id text;
alter table public.tool_stacks add column if not exists name text;
alter table public.tool_stacks add column if not exists description text not null default '';
alter table public.tool_stacks add column if not exists created_at timestamptz not null default now();
alter table public.tool_stacks add column if not exists updated_at timestamptz not null default now();
alter table public.tool_stacks add column if not exists deleted_at timestamptz;

create table if not exists public.tool_stack_items (
  stack_id uuid not null references public.tool_stacks(id) on delete cascade,
  tool_id text not null,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (stack_id,tool_id)
);
alter table public.tool_stack_items add column if not exists stack_id uuid;
alter table public.tool_stack_items add column if not exists tool_id text;
alter table public.tool_stack_items add column if not exists position integer not null default 0;
alter table public.tool_stack_items add column if not exists created_at timestamptz not null default now();

create table if not exists public.tool_quick_links (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  tool_id text,
  label text not null,
  url text not null,
  type text not null default 'other',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_quick_links add column if not exists id uuid default gen_random_uuid();
alter table public.tool_quick_links add column if not exists owner_id text;
alter table public.tool_quick_links add column if not exists tool_id text;
alter table public.tool_quick_links add column if not exists label text;
alter table public.tool_quick_links add column if not exists url text;
alter table public.tool_quick_links add column if not exists type text not null default 'other';
alter table public.tool_quick_links add column if not exists created_at timestamptz not null default now();
alter table public.tool_quick_links add column if not exists updated_at timestamptz not null default now();
alter table public.tool_quick_links add column if not exists deleted_at timestamptz;

create table if not exists public.tool_checklist_templates (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  tool_id text,
  title text not null,
  description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_checklist_templates add column if not exists id uuid default gen_random_uuid();
alter table public.tool_checklist_templates add column if not exists owner_id text;
alter table public.tool_checklist_templates add column if not exists tool_id text;
alter table public.tool_checklist_templates add column if not exists title text;
alter table public.tool_checklist_templates add column if not exists description text not null default '';
alter table public.tool_checklist_templates add column if not exists created_at timestamptz not null default now();
alter table public.tool_checklist_templates add column if not exists updated_at timestamptz not null default now();
alter table public.tool_checklist_templates add column if not exists deleted_at timestamptz;

create table if not exists public.tool_checklist_items (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.tool_checklist_templates(id) on delete cascade,
  label text not null,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.tool_checklist_items add column if not exists id uuid default gen_random_uuid();
alter table public.tool_checklist_items add column if not exists template_id uuid;
alter table public.tool_checklist_items add column if not exists label text;
alter table public.tool_checklist_items add column if not exists position integer not null default 0;
alter table public.tool_checklist_items add column if not exists created_at timestamptz not null default now();
alter table public.tool_checklist_items add column if not exists updated_at timestamptz not null default now();

create table if not exists public.tool_checklist_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  template_id uuid not null references public.tool_checklist_templates(id) on delete cascade,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.tool_checklist_runs add column if not exists id uuid default gen_random_uuid();
alter table public.tool_checklist_runs add column if not exists owner_id text;
alter table public.tool_checklist_runs add column if not exists template_id uuid;
alter table public.tool_checklist_runs add column if not exists completed_at timestamptz;
alter table public.tool_checklist_runs add column if not exists created_at timestamptz not null default now();
alter table public.tool_checklist_runs add column if not exists updated_at timestamptz not null default now();

create table if not exists public.tool_checklist_run_items (
  run_id uuid not null references public.tool_checklist_runs(id) on delete cascade,
  item_id uuid not null references public.tool_checklist_items(id) on delete cascade,
  completed boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (run_id,item_id)
);
alter table public.tool_checklist_run_items add column if not exists run_id uuid;
alter table public.tool_checklist_run_items add column if not exists item_id uuid;
alter table public.tool_checklist_run_items add column if not exists completed boolean not null default false;
alter table public.tool_checklist_run_items add column if not exists completed_at timestamptz;
alter table public.tool_checklist_run_items add column if not exists created_at timestamptz not null default now();
alter table public.tool_checklist_run_items add column if not exists updated_at timestamptz not null default now();

create table if not exists public.tool_knowledge_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  tool_id text,
  title text not null,
  body text not null default '',
  error_code text,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_knowledge_entries add column if not exists id uuid default gen_random_uuid();
alter table public.tool_knowledge_entries add column if not exists owner_id text;
alter table public.tool_knowledge_entries add column if not exists tool_id text;
alter table public.tool_knowledge_entries add column if not exists title text;
alter table public.tool_knowledge_entries add column if not exists body text not null default '';
alter table public.tool_knowledge_entries add column if not exists error_code text;
alter table public.tool_knowledge_entries add column if not exists tags text[] not null default '{}';
alter table public.tool_knowledge_entries add column if not exists created_at timestamptz not null default now();
alter table public.tool_knowledge_entries add column if not exists updated_at timestamptz not null default now();
alter table public.tool_knowledge_entries add column if not exists deleted_at timestamptz;

create table if not exists public.tool_vault_items (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  ciphertext text not null,
  iv text not null,
  salt text not null,
  kdf text not null default 'PBKDF2-SHA256',
  kdf_iterations integer not null default 310000,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_vault_items add column if not exists id uuid default gen_random_uuid();
alter table public.tool_vault_items add column if not exists owner_id text;
alter table public.tool_vault_items add column if not exists ciphertext text;
alter table public.tool_vault_items add column if not exists iv text;
alter table public.tool_vault_items add column if not exists salt text;
alter table public.tool_vault_items add column if not exists kdf text not null default 'PBKDF2-SHA256';
alter table public.tool_vault_items add column if not exists kdf_iterations integer not null default 310000;
alter table public.tool_vault_items add column if not exists created_at timestamptz not null default now();
alter table public.tool_vault_items add column if not exists updated_at timestamptz not null default now();
alter table public.tool_vault_items add column if not exists deleted_at timestamptz;

create table if not exists public.tool_vault_audit (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  vault_item_id uuid references public.tool_vault_items(id) on delete set null,
  action text not null,
  created_at timestamptz not null default now()
);
alter table public.tool_vault_audit add column if not exists id uuid default gen_random_uuid();
alter table public.tool_vault_audit add column if not exists owner_id text;
alter table public.tool_vault_audit add column if not exists vault_item_id uuid;
alter table public.tool_vault_audit add column if not exists action text;
alter table public.tool_vault_audit add column if not exists created_at timestamptz not null default now();

create table if not exists public.tool_service_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  customer_name text not null,
  customer_contact text,
  equipment text not null default '',
  problem text not null default '',
  actions_performed text not null default '',
  status text not null default 'open',
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.tool_service_orders add column if not exists id uuid default gen_random_uuid();
alter table public.tool_service_orders add column if not exists owner_id text;
alter table public.tool_service_orders add column if not exists customer_name text;
alter table public.tool_service_orders add column if not exists customer_contact text;
alter table public.tool_service_orders add column if not exists equipment text not null default '';
alter table public.tool_service_orders add column if not exists problem text not null default '';
alter table public.tool_service_orders add column if not exists actions_performed text not null default '';
alter table public.tool_service_orders add column if not exists status text not null default 'open';
alter table public.tool_service_orders add column if not exists notes text not null default '';
alter table public.tool_service_orders add column if not exists created_at timestamptz not null default now();
alter table public.tool_service_orders add column if not exists updated_at timestamptz not null default now();
alter table public.tool_service_orders add column if not exists deleted_at timestamptz;

create table if not exists public.tool_service_order_items (
  id uuid primary key default gen_random_uuid(),
  service_order_id uuid not null references public.tool_service_orders(id) on delete cascade,
  description text not null,
  quantity numeric not null default 1,
  unit_price numeric not null default 0,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.tool_service_order_items add column if not exists id uuid default gen_random_uuid();
alter table public.tool_service_order_items add column if not exists service_order_id uuid;
alter table public.tool_service_order_items add column if not exists description text;
alter table public.tool_service_order_items add column if not exists quantity numeric not null default 1;
alter table public.tool_service_order_items add column if not exists unit_price numeric not null default 0;
alter table public.tool_service_order_items add column if not exists position integer not null default 0;
alter table public.tool_service_order_items add column if not exists created_at timestamptz not null default now();
alter table public.tool_service_order_items add column if not exists updated_at timestamptz not null default now();

create table if not exists public.ai_agents (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  name text not null,
  role text not null,
  status text not null default 'idle',
  autonomy text not null default 'manual',
  tools jsonb not null default '[]'::jsonb,
  config jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
alter table public.ai_agents add column if not exists id uuid default gen_random_uuid();
alter table public.ai_agents add column if not exists owner_id text;
alter table public.ai_agents add column if not exists workspace_id uuid;
alter table public.ai_agents add column if not exists name text;
alter table public.ai_agents add column if not exists role text;
alter table public.ai_agents add column if not exists status text not null default 'idle';
alter table public.ai_agents add column if not exists autonomy text not null default 'manual';
alter table public.ai_agents add column if not exists tools jsonb not null default '[]'::jsonb;
alter table public.ai_agents add column if not exists config jsonb not null default '{}'::jsonb;
alter table public.ai_agents add column if not exists active boolean not null default true;
alter table public.ai_agents add column if not exists created_at timestamptz not null default now();
alter table public.ai_agents add column if not exists updated_at timestamptz not null default now();
alter table public.ai_agents add column if not exists deleted_at timestamptz;

create table if not exists public.ai_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  title text not null,
  description text not null default '',
  assigned_agent_id uuid references public.ai_agents(id) on delete set null,
  status text not null default 'backlog',
  priority text not null default 'normal',
  input jsonb not null default '{}'::jsonb,
  output jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  deleted_at timestamptz
);
alter table public.ai_tasks add column if not exists id uuid default gen_random_uuid();
alter table public.ai_tasks add column if not exists owner_id text;
alter table public.ai_tasks add column if not exists workspace_id uuid;
alter table public.ai_tasks add column if not exists project_id uuid;
alter table public.ai_tasks add column if not exists title text;
alter table public.ai_tasks add column if not exists description text not null default '';
alter table public.ai_tasks add column if not exists assigned_agent_id uuid;
alter table public.ai_tasks add column if not exists status text not null default 'backlog';
alter table public.ai_tasks add column if not exists priority text not null default 'normal';
alter table public.ai_tasks add column if not exists input jsonb not null default '{}'::jsonb;
alter table public.ai_tasks add column if not exists output jsonb not null default '{}'::jsonb;
alter table public.ai_tasks add column if not exists created_at timestamptz not null default now();
alter table public.ai_tasks add column if not exists updated_at timestamptz not null default now();
alter table public.ai_tasks add column if not exists completed_at timestamptz;
alter table public.ai_tasks add column if not exists deleted_at timestamptz;

create table if not exists public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  task_id uuid not null references public.ai_tasks(id) on delete cascade,
  agent_id uuid references public.ai_agents(id) on delete set null,
  status text not null default 'queued',
  started_at timestamptz,
  finished_at timestamptz,
  tool_calls jsonb not null default '[]'::jsonb,
  tokens_in bigint not null default 0,
  tokens_out bigint not null default 0,
  cost_cents bigint not null default 0,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ai_runs add column if not exists id uuid default gen_random_uuid();
alter table public.ai_runs add column if not exists owner_id text;
alter table public.ai_runs add column if not exists task_id uuid;
alter table public.ai_runs add column if not exists agent_id uuid;
alter table public.ai_runs add column if not exists status text not null default 'queued';
alter table public.ai_runs add column if not exists started_at timestamptz;
alter table public.ai_runs add column if not exists finished_at timestamptz;
alter table public.ai_runs add column if not exists tool_calls jsonb not null default '[]'::jsonb;
alter table public.ai_runs add column if not exists tokens_in bigint not null default 0;
alter table public.ai_runs add column if not exists tokens_out bigint not null default 0;
alter table public.ai_runs add column if not exists cost_cents bigint not null default 0;
alter table public.ai_runs add column if not exists error text;
alter table public.ai_runs add column if not exists created_at timestamptz not null default now();
alter table public.ai_runs add column if not exists updated_at timestamptz not null default now();

create table if not exists public.ai_approvals (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  task_id uuid not null references public.ai_tasks(id) on delete cascade,
  action text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ai_approvals add column if not exists id uuid default gen_random_uuid();
alter table public.ai_approvals add column if not exists owner_id text;
alter table public.ai_approvals add column if not exists task_id uuid;
alter table public.ai_approvals add column if not exists action text;
alter table public.ai_approvals add column if not exists payload jsonb not null default '{}'::jsonb;
alter table public.ai_approvals add column if not exists status text not null default 'pending';
alter table public.ai_approvals add column if not exists decided_at timestamptz;
alter table public.ai_approvals add column if not exists created_at timestamptz not null default now();
alter table public.ai_approvals add column if not exists updated_at timestamptz not null default now();

create table if not exists public.ai_activity_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  agent_id uuid references public.ai_agents(id) on delete set null,
  task_id uuid references public.ai_tasks(id) on delete set null,
  event_type text not null,
  message text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
alter table public.ai_activity_logs add column if not exists id uuid default gen_random_uuid();
alter table public.ai_activity_logs add column if not exists owner_id text;
alter table public.ai_activity_logs add column if not exists workspace_id uuid;
alter table public.ai_activity_logs add column if not exists agent_id uuid;
alter table public.ai_activity_logs add column if not exists task_id uuid;
alter table public.ai_activity_logs add column if not exists event_type text;
alter table public.ai_activity_logs add column if not exists message text;
alter table public.ai_activity_logs add column if not exists metadata jsonb not null default '{}'::jsonb;
alter table public.ai_activity_logs add column if not exists created_at timestamptz not null default now();

-- Categorias que o seed/app pressupõem (seed-tools.mjs busca por slug).
insert into public.tool_categories(name,slug,position) select 'IA','ia',1 where not exists (select 1 from public.tool_categories where slug='ia');
insert into public.tool_categories(name,slug,position) select 'Automação','automacao',2 where not exists (select 1 from public.tool_categories where slug='automacao');
insert into public.tool_categories(name,slug,position) select 'Produtividade','produtividade',3 where not exists (select 1 from public.tool_categories where slug='produtividade');
insert into public.tool_categories(name,slug,position) select 'Marketing','marketing',4 where not exists (select 1 from public.tool_categories where slug='marketing');
insert into public.tool_categories(name,slug,position) select 'Design & Documentação','design-documentacao',5 where not exists (select 1 from public.tool_categories where slug='design-documentacao');
insert into public.tool_categories(name,slug,position) select 'Segurança','seguranca',6 where not exists (select 1 from public.tool_categories where slug='seguranca');
insert into public.tool_categories(name,slug,position) select 'Educação','educacao',7 where not exists (select 1 from public.tool_categories where slug='educacao');
insert into public.tool_categories(name,slug,position) select 'Utilidades','utilidades',8 where not exists (select 1 from public.tool_categories where slug='utilidades');
insert into public.tool_categories(name,slug,position) select 'Dev & Infra Cloud','dev-infra-cloud',9 where not exists (select 1 from public.tool_categories where slug='dev-infra-cloud');
insert into public.tool_categories(name,slug,position) select 'Vendas & CRM','vendas-crm',10 where not exists (select 1 from public.tool_categories where slug='vendas-crm');
insert into public.tool_categories(name,slug,position) select 'Suporte Remoto & Help Desk','suporte-remoto-help-desk',11 where not exists (select 1 from public.tool_categories where slug='suporte-remoto-help-desk');
insert into public.tool_categories(name,slug,position) select 'Diagnóstico & SO','diagnostico-so',12 where not exists (select 1 from public.tool_categories where slug='diagnostico-so');

create index if not exists workspaces_owner_idx on public.workspaces(owner_id);
create index if not exists workspaces_owner_updated_idx on public.workspaces(owner_id,updated_at desc);
create index if not exists projects_owner_idx on public.projects(owner_id);
create index if not exists projects_owner_updated_idx on public.projects(owner_id,updated_at desc);
create index if not exists user_settings_owner_idx on public.user_settings(owner_id);
create index if not exists user_settings_owner_updated_idx on public.user_settings(owner_id,updated_at desc);
create index if not exists activity_logs_owner_idx on public.activity_logs(owner_id);
create index if not exists flows_owner_idx on public.flows(owner_id);
create index if not exists flows_owner_updated_idx on public.flows(owner_id,updated_at desc);
create index if not exists notes_owner_idx on public.notes(owner_id);
create index if not exists notes_owner_updated_idx on public.notes(owner_id,updated_at desc);
create index if not exists note_links_owner_idx on public.note_links(owner_id);
create index if not exists favorites_owner_idx on public.favorites(owner_id);
create index if not exists tool_usage_owner_idx on public.tool_usage(owner_id);
create index if not exists tool_usage_owner_updated_idx on public.tool_usage(owner_id,updated_at desc);
create index if not exists finance_families_owner_idx on public.finance_families(owner_id);
create index if not exists finance_families_owner_updated_idx on public.finance_families(owner_id,updated_at desc);
create index if not exists finance_members_owner_idx on public.finance_members(owner_id);
create index if not exists finance_members_owner_updated_idx on public.finance_members(owner_id,updated_at desc);
create index if not exists finance_entities_owner_idx on public.finance_entities(owner_id);
create index if not exists finance_entities_owner_updated_idx on public.finance_entities(owner_id,updated_at desc);
create index if not exists finance_accounts_owner_idx on public.finance_accounts(owner_id);
create index if not exists finance_accounts_owner_updated_idx on public.finance_accounts(owner_id,updated_at desc);
create index if not exists finance_invites_owner_idx on public.finance_invites(owner_id);
create index if not exists finance_invites_owner_updated_idx on public.finance_invites(owner_id,updated_at desc);
create index if not exists transactions_owner_idx on public.transactions(owner_id);
create index if not exists transactions_owner_updated_idx on public.transactions(owner_id,updated_at desc);
create index if not exists finance_goals_owner_idx on public.finance_goals(owner_id);
create index if not exists finance_goals_owner_updated_idx on public.finance_goals(owner_id,updated_at desc);
create index if not exists tool_categories_deleted_idx on public.tool_categories(deleted_at);
create index if not exists tool_catalog_owner_idx on public.tool_catalog(owner_id);
create index if not exists tool_catalog_owner_updated_idx on public.tool_catalog(owner_id,updated_at desc);
create index if not exists tool_catalog_deleted_idx on public.tool_catalog(deleted_at);
create index if not exists tool_tags_deleted_idx on public.tool_tags(deleted_at);
create index if not exists tool_stacks_owner_idx on public.tool_stacks(owner_id);
create index if not exists tool_stacks_owner_updated_idx on public.tool_stacks(owner_id,updated_at desc);
create index if not exists tool_stacks_deleted_idx on public.tool_stacks(deleted_at);
create index if not exists tool_quick_links_owner_idx on public.tool_quick_links(owner_id);
create index if not exists tool_quick_links_owner_updated_idx on public.tool_quick_links(owner_id,updated_at desc);
create index if not exists tool_quick_links_deleted_idx on public.tool_quick_links(deleted_at);
create index if not exists tool_checklist_templates_owner_idx on public.tool_checklist_templates(owner_id);
create index if not exists tool_checklist_templates_owner_updated_idx on public.tool_checklist_templates(owner_id,updated_at desc);
create index if not exists tool_checklist_templates_deleted_idx on public.tool_checklist_templates(deleted_at);
create index if not exists tool_checklist_runs_owner_idx on public.tool_checklist_runs(owner_id);
create index if not exists tool_checklist_runs_owner_updated_idx on public.tool_checklist_runs(owner_id,updated_at desc);
create index if not exists tool_knowledge_entries_owner_idx on public.tool_knowledge_entries(owner_id);
create index if not exists tool_knowledge_entries_owner_updated_idx on public.tool_knowledge_entries(owner_id,updated_at desc);
create index if not exists tool_knowledge_entries_deleted_idx on public.tool_knowledge_entries(deleted_at);
create index if not exists tool_vault_items_owner_idx on public.tool_vault_items(owner_id);
create index if not exists tool_vault_items_owner_updated_idx on public.tool_vault_items(owner_id,updated_at desc);
create index if not exists tool_vault_items_deleted_idx on public.tool_vault_items(deleted_at);
create index if not exists tool_vault_audit_owner_idx on public.tool_vault_audit(owner_id);
create index if not exists tool_service_orders_owner_idx on public.tool_service_orders(owner_id);
create index if not exists tool_service_orders_owner_updated_idx on public.tool_service_orders(owner_id,updated_at desc);
create index if not exists tool_service_orders_deleted_idx on public.tool_service_orders(deleted_at);
create index if not exists ai_agents_owner_idx on public.ai_agents(owner_id);
create index if not exists ai_agents_owner_updated_idx on public.ai_agents(owner_id,updated_at desc);
create index if not exists ai_agents_deleted_idx on public.ai_agents(deleted_at);
create index if not exists ai_tasks_owner_idx on public.ai_tasks(owner_id);
create index if not exists ai_tasks_owner_updated_idx on public.ai_tasks(owner_id,updated_at desc);
create index if not exists ai_tasks_deleted_idx on public.ai_tasks(deleted_at);
create index if not exists ai_runs_owner_idx on public.ai_runs(owner_id);
create index if not exists ai_runs_owner_updated_idx on public.ai_runs(owner_id,updated_at desc);
create index if not exists ai_approvals_owner_idx on public.ai_approvals(owner_id);
create index if not exists ai_approvals_owner_updated_idx on public.ai_approvals(owner_id,updated_at desc);
create index if not exists ai_activity_logs_owner_idx on public.ai_activity_logs(owner_id);
create index if not exists notes_owner_type_idx on public.notes(owner_id,type);
create index if not exists transactions_family_period_idx on public.transactions(family_id,occurred_on);
create index if not exists transactions_owner_period_idx on public.transactions(owner_id,occurred_on desc);
create index if not exists transactions_status_due_idx on public.transactions(status,due_on);
create index if not exists finance_members_family_idx on public.finance_members(family_id,active);
create index if not exists finance_members_linked_idx on public.finance_members(linked_auth_user_id);
create index if not exists finance_invites_token_idx on public.finance_invites(token);
create index if not exists finance_invites_owner_status_idx on public.finance_invites(owner_id,status);
create index if not exists tool_catalog_owner_kind_idx on public.tool_catalog(owner_id,kind);
create index if not exists tool_catalog_category_idx on public.tool_catalog(category_id);
create index if not exists tool_catalog_normalized_idx on public.tool_catalog(normalized_name);
create index if not exists projects_workspace_idx on public.projects(workspace_id);
create index if not exists ai_tasks_owner_status_idx on public.ai_tasks(owner_id,status,updated_at desc);
create index if not exists ai_agents_owner_active_idx on public.ai_agents(owner_id,active);
create index if not exists notes_tags_gin_idx on public.notes using gin(tags);

-- Únicos exigidos pelos upserts (onConflict) do app. Bloco protegido:
-- duplicado antigo gera NOTICE e o resto da migration segue.
do $$ begin create unique index if not exists profiles_auth_user_uidx on public.profiles(auth_user_id); exception when others then raise notice 'unique profiles_auth_user_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists favorites_owner_tool_uidx on public.favorites(owner_id,tool_id); exception when others then raise notice 'unique favorites_owner_tool_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists tool_usage_owner_tool_uidx on public.tool_usage(owner_id,tool_id); exception when others then raise notice 'unique tool_usage_owner_tool_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists user_settings_owner_uidx on public.user_settings(owner_id); exception when others then raise notice 'unique user_settings_owner_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists tool_categories_slug_uidx on public.tool_categories(slug); exception when others then raise notice 'unique tool_categories_slug_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists tool_tags_slug_uidx on public.tool_tags(slug); exception when others then raise notice 'unique tool_tags_slug_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists finance_invites_token_uidx on public.finance_invites(token); exception when others then raise notice 'unique finance_invites_token_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists note_links_pair_uidx on public.note_links(source_note_id,target_note_id); exception when others then raise notice 'unique note_links_pair_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists tool_stack_items_uidx on public.tool_stack_items(stack_id,tool_id); exception when others then raise notice 'unique tool_stack_items_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists tool_checklist_run_items_uidx on public.tool_checklist_run_items(run_id,item_id); exception when others then raise notice 'unique tool_checklist_run_items_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists tool_tag_links_uidx on public.tool_tag_links(tool_id,tag_id); exception when others then raise notice 'unique tool_tag_links_uidx pendente: %', sqlerrm; end $$;
do $$ begin create unique index if not exists workspaces_owner_slug_uidx on public.workspaces(owner_id,slug); exception when others then raise notice 'unique workspaces_owner_slug_uidx pendente: %', sqlerrm; end $$;

-- Helper de família: SECURITY DEFINER para a policy de finance_members
-- não recursar nela mesma. Só responde sim/não para o usuário atual.
create or replace function public.is_finance_family_member(p_family_id uuid)
returns boolean language sql stable security definer
set search_path = public as $$
  select p_family_id is not null and exists (
    select 1 from public.finance_members m
     where m.family_id = p_family_id and m.active
       and (m.linked_auth_user_id = auth.user_id() or m.owner_id = auth.user_id())
  ) or exists (
    select 1 from public.finance_families f
     where f.id = p_family_id and f.owner_id = auth.user_id()
  );
$$;


-- RLS + policies (padrão owner_id = auth.user_id()).
do $$
declare r record;
begin
  for r in select tablename, policyname from pg_policies
            where schemaname='public' and tablename in ('profiles','workspaces','projects','user_settings','activity_logs','flows','notes','note_links','favorites','tool_usage','finance_families','finance_members','finance_entities','finance_accounts','finance_invites','transactions','finance_goals','tool_categories','tool_catalog','tool_tags','tool_tag_links','tool_stacks','tool_stack_items','tool_quick_links','tool_checklist_templates','tool_checklist_items','tool_checklist_runs','tool_checklist_run_items','tool_knowledge_entries','tool_vault_items','tool_vault_audit','tool_service_orders','tool_service_order_items','ai_agents','ai_tasks','ai_runs','ai_approvals','ai_activity_logs')
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.projects enable row level security;
alter table public.user_settings enable row level security;
alter table public.activity_logs enable row level security;
alter table public.flows enable row level security;
alter table public.notes enable row level security;
alter table public.note_links enable row level security;
alter table public.favorites enable row level security;
alter table public.tool_usage enable row level security;
alter table public.finance_families enable row level security;
alter table public.finance_members enable row level security;
alter table public.finance_entities enable row level security;
alter table public.finance_accounts enable row level security;
alter table public.finance_invites enable row level security;
alter table public.transactions enable row level security;
alter table public.finance_goals enable row level security;
alter table public.tool_categories enable row level security;
alter table public.tool_catalog enable row level security;
alter table public.tool_tags enable row level security;
alter table public.tool_tag_links enable row level security;
alter table public.tool_stacks enable row level security;
alter table public.tool_stack_items enable row level security;
alter table public.tool_quick_links enable row level security;
alter table public.tool_checklist_templates enable row level security;
alter table public.tool_checklist_items enable row level security;
alter table public.tool_checklist_runs enable row level security;
alter table public.tool_checklist_run_items enable row level security;
alter table public.tool_knowledge_entries enable row level security;
alter table public.tool_vault_items enable row level security;
alter table public.tool_vault_audit enable row level security;
alter table public.tool_service_orders enable row level security;
alter table public.tool_service_order_items enable row level security;
alter table public.ai_agents enable row level security;
alter table public.ai_tasks enable row level security;
alter table public.ai_runs enable row level security;
alter table public.ai_approvals enable row level security;
alter table public.ai_activity_logs enable row level security;

create policy workspaces_owner_all on public.workspaces for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy projects_owner_all on public.projects for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy activity_logs_owner_all on public.activity_logs for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy flows_owner_all on public.flows for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy notes_owner_all on public.notes for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy favorites_owner_all on public.favorites for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_usage_owner_all on public.tool_usage for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_stacks_owner_all on public.tool_stacks for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_quick_links_owner_all on public.tool_quick_links for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_checklist_templates_owner_all on public.tool_checklist_templates for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_checklist_runs_owner_all on public.tool_checklist_runs for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_knowledge_entries_owner_all on public.tool_knowledge_entries for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_vault_items_owner_all on public.tool_vault_items for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_vault_audit_owner_all on public.tool_vault_audit for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_service_orders_owner_all on public.tool_service_orders for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy ai_agents_owner_all on public.ai_agents for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy ai_tasks_owner_all on public.ai_tasks for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy ai_runs_owner_all on public.ai_runs for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy ai_approvals_owner_all on public.ai_approvals for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy ai_activity_logs_owner_all on public.ai_activity_logs for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy profiles_owner_all on public.profiles for all using (auth_user_id = auth.user_id()) with check (auth_user_id = auth.user_id());
create policy user_settings_owner_all on public.user_settings for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy note_links_owner_all on public.note_links for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id() and exists (select 1 from public.notes n where n.id = source_note_id and n.owner_id = auth.user_id()) and exists (select 1 from public.notes n where n.id = target_note_id and n.owner_id = auth.user_id()));
create policy finance_families_select on public.finance_families for select using (owner_id = auth.user_id() or public.is_finance_family_member(id));
create policy finance_families_write on public.finance_families for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy finance_members_select on public.finance_members for select using (owner_id = auth.user_id() or linked_auth_user_id = auth.user_id() or public.is_finance_family_member(family_id));
create policy finance_members_write on public.finance_members for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy transactions_select on public.transactions for select using (owner_id = auth.user_id() or public.is_finance_family_member(family_id));
create policy transactions_write on public.transactions for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy finance_entities_select on public.finance_entities for select using (owner_id = auth.user_id() or public.is_finance_family_member(family_id));
create policy finance_entities_write on public.finance_entities for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy finance_goals_select on public.finance_goals for select using (owner_id = auth.user_id() or public.is_finance_family_member(family_id));
create policy finance_goals_write on public.finance_goals for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy finance_accounts_select on public.finance_accounts for select using (owner_id = auth.user_id() or public.is_finance_family_member(family_id) or exists (select 1 from public.finance_members m where m.id = member_id and m.linked_auth_user_id = auth.user_id()));
create policy finance_accounts_write on public.finance_accounts for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy finance_invites_owner_all on public.finance_invites for all using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_catalog_select on public.tool_catalog for select using (auth.user_id() is not null and (owner_id is null or owner_id = auth.user_id()));
create policy tool_catalog_insert on public.tool_catalog for insert with check (owner_id = auth.user_id());
create policy tool_catalog_update on public.tool_catalog for update using (owner_id = auth.user_id()) with check (owner_id = auth.user_id());
create policy tool_catalog_delete on public.tool_catalog for delete using (owner_id = auth.user_id());
create policy tool_categories_select on public.tool_categories for select using (auth.user_id() is not null);
create policy tool_tags_select on public.tool_tags for select using (auth.user_id() is not null);
create policy tool_tag_links_select on public.tool_tag_links for select using (exists (select 1 from public.tool_catalog c where c.id = tool_id and (c.owner_id is null or c.owner_id = auth.user_id())));
create policy tool_tag_links_write on public.tool_tag_links for all using (exists (select 1 from public.tool_catalog c where c.id = tool_id and c.owner_id = auth.user_id())) with check (exists (select 1 from public.tool_catalog c where c.id = tool_id and c.owner_id = auth.user_id()));
create policy tool_stack_items_owner_all on public.tool_stack_items for all using (exists (select 1 from public.tool_stacks p where p.id = stack_id and p.owner_id = auth.user_id())) with check (exists (select 1 from public.tool_stacks p where p.id = stack_id and p.owner_id = auth.user_id()));
create policy tool_checklist_items_owner_all on public.tool_checklist_items for all using (exists (select 1 from public.tool_checklist_templates p where p.id = template_id and p.owner_id = auth.user_id())) with check (exists (select 1 from public.tool_checklist_templates p where p.id = template_id and p.owner_id = auth.user_id()));
create policy tool_checklist_run_items_owner_all on public.tool_checklist_run_items for all using (exists (select 1 from public.tool_checklist_runs p where p.id = run_id and p.owner_id = auth.user_id())) with check (exists (select 1 from public.tool_checklist_runs p where p.id = run_id and p.owner_id = auth.user_id()));
create policy tool_service_order_items_owner_all on public.tool_service_order_items for all using (exists (select 1 from public.tool_service_orders p where p.id = service_order_id and p.owner_id = auth.user_id())) with check (exists (select 1 from public.tool_service_orders p where p.id = service_order_id and p.owner_id = auth.user_id()));

-- Fim. Depois de rodar: abra o painel logado, confira Financeiro,
-- Notas, Ferramentas, Projetos, Fluxo e AI Operations, e rode as
-- consultas de conferência do cabeçalho. Se algum NOTICE de índice
-- único aparecer, deduplique a tabela indicada e rode de novo.
