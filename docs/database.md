# Banco de dados — mapa de sincronização (Lote 9)

O navegador fala direto com o Neon (Postgres) via Data API REST +
Neon Auth. Toda a camada de dados vive em `src/services/neon.js`:
é lá, e só lá, que moram os mapeamentos `snake_case` (banco) ↔
`camelCase` (app). Módulo nenhum monta nome de coluna.

## Como sincroniza (padrão único)

- **Cache local + nuvem:** notas, transações, favoritos, uso,
  recentes (via `user_settings`), fluxos e AI Operations têm cache
  em `localStorage` e sincronizam com o Neon. O restante lê/grava
  direto na nuvem (com cache de leitura no cockpit de ferramentas).
- **Fila pendente:** escrita que falha (offline/erro) marca
  `td:sync:pending`; ao voltar a conexão/login, o app **sobe o
  pendente antes de baixar** (`hydrateCloud`), para o pull não
  sobrescrever edição local com a cópia antiga.
- **Tombstones:** exclusão de nota/transação/fluxo entra na fila
  `td:sync:deletions` e é propagada no próximo push, mesmo se a
  exclusão aconteceu offline. Desfazer remove o tombstone.
- **Soft-delete:** catálogo, stacks, links rápidos, checklists,
  conhecimento, cofre, ordens de serviço e agentes/tarefas de IA
  usam `deleted_at`. O snapshot incremental do cockpit inclui os
  soft-deletes para a exclusão propagar entre dispositivos.
- **Paginação:** leituras grandes paginam a Data API
  (`fetchAll`, 1000/lote) — nada trunca silenciosamente.
- **Upserts em lote** pela PK/unique (`onConflict`), sem
  select+insert linha a linha.
- **RLS:** isolamento por `owner_id = auth.user_id()`; catálogo
  global (`owner_id` nulo) é leitura para logados; financeiro
  familiar lê por vínculo (`is_finance_family_member`), escreve
  só o dono da linha; tabelas filhas herdam o dono do pai.

## Mapa módulo → tabelas/RPCs → chaves locais

| Módulo | Tabelas | RPCs | Cache local |
| --- | --- | --- | --- |
| Conta/perfil | `profiles`, `workspaces`, `user_settings`, `activity_logs` | `current_module_access`, `admin_list_users`, `admin_set_user_access`, `app_infrastructure_status` | `td:settings`, `td:activity`, `td:infra` |
| Dashboard/ferramentas | `tool_catalog`, `tool_categories`, `tool_tags`, `tool_tag_links`, `favorites`, `tool_usage` | — | `td:favorites`, `td:recent`, `td:usage`, `td:tools:cockpit:v4:<user>` |
| Stacks/links/checklists/conhecimento | `tool_stacks`, `tool_stack_items`, `tool_quick_links`, `tool_checklist_templates`, `tool_checklist_items`, `tool_checklist_runs`, `tool_checklist_run_items`, `tool_knowledge_entries` | — | cockpit (acima) |
| Cofre | `tool_vault_items`, `tool_vault_audit` | — | — (só nuvem, cifrado no cliente) |
| Ordens de serviço | `tool_service_orders`, `tool_service_order_items` | — | — |
| Projetos locais | `projects` (+ `workspaces`) | — | `td:github:repos` (cache GitHub, não é Neon) |
| Financeiro | `transactions`, `finance_entities`, `finance_families`, `finance_members`, `finance_accounts`, `finance_invites`, `finance_goals` | `family_invite_accept` | `td:transactions`, `td:finance:scope`, `td:finance:member` |
| Notas / Segundo Cérebro | `notes`, `note_links` | — | `td:notes` |
| Fluxo Tools | `flows` | — | `td:flows:v2` (com `deletedIds` pendentes) |
| AI Operations | `ai_agents`, `ai_tasks`, `ai_runs`, `ai_approvals`, `ai_activity_logs` | — (JEV é função serverless) | `td:ai-ops:v1`, `td:ai-ops:pending` |
| Sync global | — | — | `td:sync:pending`, `td:sync:deletions`, `td:neon:migrated` |

`finance_goals`, `ai_runs` e `ai_approvals` têm schema/RLS
versionados mas ainda não têm tela que grave nelas (metas e
execuções/aprovações de IA são evolução futura; nada foi removido).

## Migrations — ordem de execução

Rodar manualmente no SQL Editor do Neon (produção), nesta ordem:

1. `migrations/ai-operations.sql` (se ainda não rodou)
2. `migrations/finance-upgrade.sql` (se ainda não rodou)
3. `migrations/second-brain.sql` (se ainda não rodou)
4. `migrations/sync-schema.sql` — schema completo e idempotente
   das 38 tabelas que o código usa: colunas, índices, únicos dos
   upserts, RLS/policies e categorias do catálogo. Aditivo, não
   apaga dado.
5. `migrations/finance-goals-rls.sql` — pendente do Lote 8;
   redundante após o passo 4, mas idempotente.
6. `migrations/deactivate-personal-catalog-links.sql` — pendente
   da migração dos links pessoais.

## Pendente de conferência no Neon real

As RPCs `current_module_access`, `admin_list_users`,
`admin_set_user_access`, `app_infrastructure_status` e
`family_invite_accept` são chamadas pelo app, mas a tabela de
acesso por trás delas não aparece no código — a definição **não**
foi inventada. O cabeçalho de `sync-schema.sql` traz a consulta
`pg_get_functiondef` para extrair e versionar as definições.
Também conferir depois de rodar: tabelas/colunas/policies/RLS
(consultas no cabeçalho da migration) e eventuais NOTICEs de
índice único aguardando deduplicação manual.
