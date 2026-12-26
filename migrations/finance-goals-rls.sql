-- Tools Digital · RLS de finance_goals (Lote 8 — segurança)
--
-- A tabela public.finance_goals foi criada em finance-upgrade.sql sem
-- row level security. Sem RLS, qualquer usuário autenticado via Data API
-- poderia ler/alterar metas de outro dono. Esta migration fecha isso
-- seguindo o padrão das demais (ai-operations.sql, second-brain.sql):
-- isolamento por owner_id = auth.user_id().
--
-- COMO APLICAR (Carlos): abra o SQL Editor do Neon no branch de produção
-- e rode este arquivo inteiro. É idempotente: pode rodar de novo sem
-- quebrar (drop policy if exists antes de criar).
--
-- COMO CONFERIR depois de rodar:
--   select relrowsecurity from pg_class where relname = 'finance_goals';
--   -- esperado: t (true)
--   select policyname, cmd, qual, with_check
--     from pg_policies where tablename = 'finance_goals';
--   -- esperado: finance_goals_owner_all, ALL,
--   --           owner_id = auth.user_id() nos dois lados.
--
-- Observação: metas com family_id continuam acessíveis só pelo dono
-- (owner_id). Se um dia a família precisar ver as metas, criar uma
-- policy separada de leitura para membros ativos da família — não
-- afrouxar esta.

ALTER TABLE public.finance_goals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_goals_owner_all ON public.finance_goals;
CREATE POLICY finance_goals_owner_all ON public.finance_goals
  FOR ALL
  USING (owner_id = auth.user_id())
  WITH CHECK (owner_id = auth.user_id());
