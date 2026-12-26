-- tool_checklist_runs.created_at (2026-12-26)
-- O banco real diverge do sync-schema.sql: a tabela existe sem
-- created_at (só updated_at), e listToolChecklistRuns ordenava por
-- created_at -> 42703 no console. O código passou a ordenar por
-- updated_at; esta migration alinha o banco, idempotente.
-- Rodar manualmente no SQL Editor do Neon (produção).

alter table public.tool_checklist_runs
  add column if not exists created_at timestamptz not null default now();

-- Backfill das linhas existentes a partir de updated_at.
update public.tool_checklist_runs
   set created_at = updated_at
 where created_at is null;
