# Banco de dados — mapa de sincronização (Lote 9 + sincronização de módulos, v5.71.1)

O navegador fala direto com o Neon (Postgres) via Data API REST +
Neon Auth. Toda a camada de dados vive em `src/services/neon/` (por domínio: client, sync-queue, sync, finance, notes, account, projects-flows, activity, tools, vault, ai), re-exportada pelo barrel `src/services/neon.js`:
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
  sobrescrever edição local com a cópia antiga. O flush é central
  (`flushPendingModules` no `main.js`): notas, transações,
  favoritos, uso, **settings/recentes, atividade local, AI
  Operations (`td:ai-ops:pending`) e Fluxos (`td:flows:pending`)**
  sobem na mesma fila — nenhum módulo depende de ser reaberto para
  tentar de novo.
- **Flag global recalculada:** módulo que termina a própria escrita
  chama `refreshSyncPendingFlag()` (em `neon/sync-queue.js`), que recalcula
  `td:sync:pending` a partir das filas; ninguém grava `false`
  direto e apaga a pendência de outro módulo.
- **Fila offline de operações (`td:ops:queue`, v5.71.1):** os
  módulos direto-na-nuvem (stacks, checklists/SOP, conhecimento,
  ordens de serviço, cofre, custom tools e links rápidos) tentam
  gravar online; falhando por rede/offline, a escrita entra numa
  fila única de operações `{id, table, type: upsert|update|delete,
  payload, filters, onConflict, createdAt, tries}` em
  `src/services/neon.js`. O flush central (`flushPendingModules`)
  sobe a fila **em ordem** antes do restante: upsert idempotente
  pela PK/unique, soft-delete por `id+owner_id`, remoção física só
  dos itens filhos (stack/SOP/OS) na troca do conjunto. Erro de
  rede para o flush mantendo o resto; erro permanente
  (validação/RLS/schema) descarta só aquela operação, com log.
  A UI avisa "salvo para sincronizar" e o cockpit aplica as
  operações pendentes sobre o cache (estado otimista). **Cofre:**
  só entra na fila o payload já criptografado
  (`ciphertext`/`iv`/`salt`), igual ao que iria ao banco — senha
  em claro nunca é enfileirada. Logout/cadastro limpam a fila e o
  indicador de pendência a considera.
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
| Fluxo Tools | `flows` | — | `td:flows:v2` (com `deletedIds`), `td:flows:pending` |
| AI Operations | `ai_agents`, `ai_tasks`, `ai_runs`, `ai_approvals`, `ai_activity_logs` | — (JEV é função serverless) | `td:ai-ops:v1`, `td:ai-ops:pending` |
| Sync global | — | — | `td:sync:pending`, `td:sync:deletions`, `td:ops:queue`, `td:neon:migrated` |
| Conversor de imagens / QR Code | — | — | — (processamento local, nada persiste) |

Logout limpa todas as chaves locais acima (inclusive
`td:flows:pending` e `td:ops:queue`) e trava o cofre (`lockVault`); cadastro de
conta nova também limpa cache/filas do usuário anterior do
aparelho. Leituras/escritas diretas filtram por `owner_id` além
da RLS (catálogo global e financeiro familiar são as exceções
intencionais).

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
5. `migrations/finance-goals-rls.sql` — aplicada em 2026-12-26;
   redundante após o passo 4, mas idempotente.
6. `migrations/deactivate-personal-catalog-links.sql` — aplicada
   em 2026-12-26 (11 linhas globais desativadas).
7. `migrations/access-rpcs.sql` — aplicada em 2026-12-26:
   cria `is_admin()` (não existia) e alinha as 5 RPCs de acesso
   ao contrato do código.
8. `migrations/checklist-runs-created-at.sql` — aplicada em 2026-12-26:
   o banco real tem `tool_checklist_runs` sem `created_at`
   (42703 em 2026-12-26; o código já ordena por `updated_at`).
   Idempotente, com backfill a partir de `updated_at`.

Divergência conhecida do banco real: alguma(s) tabela(s) de log
têm `id` identity GENERATED ALWAYS (428C9 ao mandar id local).
O cliente (`src/services/neon/client.js`) trata com retry sem id
— chave natural no upsert, update-then-insert na PK e dedupe por
chave natural nos logs — e erro permanente de sync não bloqueia
hydrate nem repete toast a cada boot.

## Conferência no Neon real (2026-12-26)

Migrations 4–7 aplicadas e conferidas na produção: 34 tabelas
públicas, 57 policies, 6 funções de acesso presentes
(`is_admin`, `admin_list_users`, `admin_set_user_access`,
`current_module_access`, `app_infrastructure_status`,
`family_invite_accept`) e papéis master=1/user=2, todos ativos.
Notas de tipo: `neon_auth."user".id` e
`user_module_access.user_id` são uuid; `auth.user_id()` retorna
texto (casts `user_id::text = auth.user_id()`).
