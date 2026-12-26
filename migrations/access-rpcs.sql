-- Tools Digital · RPCs de acesso (sincronizadas com o banco real)
--
-- Origem: definições extraídas do Neon de produção em 2026-12-26
-- (projeto Tools-digital, branch production) e corrigidas aqui:
--   1. public.is_admin() NÃO existia no banco, embora três RPCs a
--      chamassem — current_module_access/admin_* falhavam em runtime
--      e o painel dependia do fallback por e-mail master no cliente.
--   2. admin_set_user_access não aceitava p_role nem devolvia jsonb,
--      e admin_list_users/current_module_access não devolviam role —
--      o código atual (src/services/neon.js, src/main.js) espera isso.
-- Idempotente. Depende de neon_auth."user" (Neon Auth),
-- public.user_module_access e auth.user_id()/auth.jwt().

CREATE TABLE IF NOT EXISTS public.user_module_access (
  user_id uuid PRIMARY KEY,
  role text NOT NULL DEFAULT 'user',
  modules text[] NOT NULL DEFAULT ARRAY['dashboard', 'account'],
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  capabilities text[] NOT NULL DEFAULT ARRAY[]::text[]
);

-- Admin = role admin/master ativa na tabela de acesso.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
select coalesce(
  (select role in ('admin', 'master') and active
     from public.user_module_access
    where user_id::text = auth.user_id()),
  false)
$function$;

DROP FUNCTION IF EXISTS public.admin_list_users();
CREATE FUNCTION public.admin_list_users()
RETURNS TABLE(user_id uuid, email text, name text, role text, modules text[], active boolean, created_at timestamp with time zone)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
select u.id::uuid, u.email, u.name,
       coalesce(a.role, 'user'),
       coalesce(a.modules, '{}'),
       coalesce(a.active, true),
       u."createdAt"
  from neon_auth."user" u
  left join public.user_module_access a on a.user_id::text = u.id
 where public.is_admin()
 order by u."createdAt" desc
$function$;

DROP FUNCTION IF EXISTS public.admin_set_user_access(uuid, text[], boolean);
DROP FUNCTION IF EXISTS public.admin_set_user_access(uuid, text[], boolean, text);
CREATE FUNCTION public.admin_set_user_access(p_user_id uuid, p_modules text[], p_active boolean, p_role text DEFAULT 'user')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
begin
  if not public.is_admin() then
    return jsonb_build_object('ok', false, 'error', 'Acesso negado');
  end if;
  -- Master é permanente: não rebaixa nem bloqueia pela RPC.
  if exists (select 1 from public.user_module_access
              where user_id = p_user_id and role = 'master') then
    return jsonb_build_object('ok', false, 'error', 'Conta Master é permanente');
  end if;
  insert into public.user_module_access (user_id, role, modules, active, updated_at, updated_by)
  values (p_user_id,
          case when p_role in ('user', 'admin') then p_role else 'user' end,
          coalesce(p_modules, '{}'),
          coalesce(p_active, true),
          now(),
          auth.user_id()::uuid)
  ON CONFLICT (user_id) DO UPDATE
     SET role = excluded.role,
         modules = excluded.modules,
         active = excluded.active,
         updated_at = now(),
         updated_by = auth.user_id()::uuid;
  return jsonb_build_object('ok', true);
end
$function$;

CREATE OR REPLACE FUNCTION public.app_infrastructure_status()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
select jsonb_build_object(
  'postgres', true,
  'auth', to_regclass('neon_auth.user') is not null,
  'data_api', true
)
$function$;

CREATE OR REPLACE FUNCTION public.current_module_access()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
select jsonb_build_object(
  'email', auth.jwt() ->> 'email',
  'role', coalesce(
    (select role from public.user_module_access
      where user_id::text = auth.user_id()),
    'user'),
  'modules', coalesce(
    (select modules from public.user_module_access
      where user_id::text = auth.user_id() and active),
    '{}'::text[]),
  'capabilities', coalesce(
    (select capabilities from public.user_module_access
      where user_id::text = auth.user_id() and active),
    '{}'::text[]),
  'active', coalesce(
    (select active from public.user_module_access
      where user_id::text = auth.user_id()),
    true),
  'admin', public.is_admin()
)
$function$;

CREATE OR REPLACE FUNCTION public.family_invite_accept(p_token uuid)
RETURNS jsonb
LANGUAGE sql SECURITY DEFINER
SET search_path TO 'public'
AS $function$
update public.finance_invites i
   set status = 'accepted',
       accepted_by = auth.user_id(),
       accepted_at = now()
 where i.token = p_token
   and i.status = 'pending'
   and i.expires_at > now()
   and lower(coalesce(i.email, '')) = lower(coalesce(auth.jwt() ->> 'email', ''))
returning jsonb_build_object(
  'id', i.id,
  'owner_id', i.owner_id,
  'member_id', i.member_id,
  'name', i.invited_name,
  'relationship', i.invited_relationship
)
$function$;
