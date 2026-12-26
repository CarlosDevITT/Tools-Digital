-- Tools Digital · Desativar links pessoais do catálogo global
-- (etapa 2 da migração dos links pessoais — ver README)
--
-- Contexto: os 11 links pessoais do seed antigo foram copiados para as
-- ferramentas customizadas da conta master no Neon (ids
-- "personal-<id antigo>", com owner_id) e removidos de
-- src/data/tools.js. Mas as linhas antigas deles podem continuar na
-- tabela public.tool_catalog como catálogo global (kind = 'catalog',
-- owner_id nulo, semeadas pelo scripts/seed-tools.mjs antigo). Enquanto
-- existirem, qualquer usuário logado pode vê-las no painel.
--
-- O que este script faz, só nas linhas globais dos 11 ids abaixo
-- (referência apenas por id/nome — nenhuma URL pessoal neste arquivo):
--   1. deleted_at = now()  -> somem do painel (o snapshot do app só
--      lê linhas com deleted_at nulo);
--   2. launch_url/login_url = NULL -> a URL pessoal sai também da
--      linha desativada, não fica guardada no banco.
-- As cópias da conta master (ids "personal-*", com owner_id) NÃO são
-- tocadas: o filtro exige owner_id IS NULL e kind = 'catalog'.
--
-- COMO APLICAR (Carlos): abra o SQL Editor do Neon no branch de
-- produção e rode este arquivo inteiro. É idempotente: rodar de novo
-- não muda nada (linhas já desativadas ficam como estão).
--
-- CONFERIR ANTES (opcional, mostra só ids/nomes e se há URL, sem
-- exibir a URL):
--   select id, name, kind, owner_id is null as global,
--          launch_url is not null as tem_url, deleted_at
--     from public.tool_catalog
--    where id in ('ticks-tools-1','botpress-2','tidio-3',
--                 'convergence-5','deepseek-6','blackbox-7',
--                 'gemini-ia-9','copyw-ia-10','learningstudio-29',
--                 'facebook-ads-43','supabase')
--       or id like 'personal-%'
--    order by id;
--   -- esperado antes: linhas globais dos ids antigos ativas
--   -- (deleted_at nulo, tem_url = true) e as 11 cópias "personal-*"
--   -- com global = false.
--
-- CONFERIR DEPOIS: rode a mesma consulta.
--   -- esperado: ids antigos com deleted_at preenchido e
--   -- tem_url = false; cópias "personal-*" intactas e ativas.
--
-- Observação: não rode versões antigas do scripts/seed-tools.mjs —
-- o seed antigo recriaria/reativaria essas linhas (ON CONFLICT ...
-- deleted_at = NULL). O seed atual só semeia links genéricos.

UPDATE public.tool_catalog
   SET deleted_at = COALESCE(deleted_at, now()),
       launch_url = NULL,
       login_url = NULL,
       updated_at = now()
 WHERE owner_id IS NULL
   AND kind = 'catalog'
   AND id IN (
     'ticks-tools-1',      -- Ticks Tools
     'botpress-2',         -- botpress
     'tidio-3',            -- Tidio (painel)
     'convergence-5',      -- Convergence
     'deepseek-6',         -- DeepSeek (chat)
     'blackbox-7',         -- Blackbox (conversa)
     'gemini-ia-9',        -- Gemini IA
     'copyw-ia-10',        -- Copyw IA
     'learningstudio-29',  -- learningstudio
     'facebook-ads-43',    -- Facebook Ads
     'supabase'            -- Supabase (projeto)
   )
   AND (deleted_at IS NULL OR launch_url IS NOT NULL OR login_url IS NOT NULL);
