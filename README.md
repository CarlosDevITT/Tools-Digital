# Tools Digital

Workspace operacional da **States Softwares**: um PWA pessoal/empresarial que
reúne, num painel só, catálogo de ferramentas, projetos, financeiro
(pessoal/familiar/empresarial), notas ("Segundo Cérebro"), cofre de
credenciais, fluxo/diagramas, operações de IA (JEV) e utilitários
(QR Code e conversor de imagens).

## Stack

- **Frontend:** HTML, CSS e JavaScript puro (vanilla), sem framework e sem
  bundler. ES modules carregados direto pelo navegador.
- **Design system:** tokens únicos no topo do `styles.css`
  (cores, espaçamento, raios, layout); os temas black/light/navy
  só redefinem tokens. Container centralizado via `.view`
  (`.view--full` para telas full-bleed, ex.: Fluxo Tools).

- **Bibliotecas de UI** (CDN jsDelivr, versão exata fixada, carregamento
  preguiçoso — nada baixa no boot; tema via tokens do `styles.css`):
  SweetAlert2 11.26.25 e Toastify 1.12.0 (`src/lib/alerts.js`, wrapper
  único de diálogos/toasts), IMask 7.6.1, Tom Select 2.6.2 e
  Flatpickr 4.6.13 (`src/lib/forms.js`: máscaras BRL/telefone/CPF-CNPJ/CEP,
  select pesquisável, data dd/mm/aaaa), Grid.js 6.2.0, Chart.js 4.5.1,
  Swiper 11.2.10 e Tippy.js 6.3.7 + Popper 2.11.8 (`src/lib/data-ui.js`:
  tabela com busca/paginação, gráficos, carrossel e tooltips
  `data-tippy-content`). Se a CDN falhar, diálogos caem para nativos e
  os campos seguem como inputs/selects comuns.
- **PWA:** `manifest.json` + service worker (`sw.js`) com cache versionado e
  funcionamento offline.
- **Dados:** o navegador fala direto com o **Neon** (Postgres) via Data API
  REST + Neon Auth. A camada de dados fica em `src/services/neon/` (por domínio), com `src/services/neon.js` como barrel de re-export.
- **IA:** uma única função serverless (formato Vercel) em
  `api/ai/jev/decide.js`, que chama a OpenAI com a chave guardada só no
  servidor. O endpoint exige login (token de sessão do Neon Auth
  validado no servidor), tem rate limit e validação estrita do payload.
  O cliente (`src/services/jev.js`) aplica a política de aprovação
  humana para decisões de baixa confiança ou alto impacto.

## Estrutura

```text
index.html            Casca do app (sidebar, topbar, command palette)
404.html              Página de erro
styles.css            Estilos globais (tokens + temas)
sw.js                 Service worker (precache + cache em tempo de execução)
manifest.json         Manifesto do PWA
assets/               Imagens e ícones
src/
  main.js             Orquestrador: estado global, rotas por view, render
  views/              Telas extraídas do main.js (dashboard, ferramentas,
                      configurações, notas, conta, admin, command palette,
                      navegação/acesso e sincronização central), cada uma
                      com contexto explícito, sem importar o main.js
  data/tools.js       Catálogo público (somente links genéricos)
  lib/                Utilidades centrais: alerts (SweetAlert2/Toastify),
                      forms (IMask/Tom Select/Flatpickr), data-ui
                      (Grid.js/Chart.js/Swiper/Tippy), dom, format
  modules/            Um módulo por domínio (financeiro, projetos, notas,
                      ferramentas, cofre, fluxo, IA, conversor etc.)
  services/           neon.js (barrel) + neon/ (dados/auth por domínio) e jev.js (cliente da IA)
api/
  _lib/security.js    Rate limit/headers/validação das funções
  ai/jev/decide.js    Função serverless de decisão do JEV
  github/repos.js     Função serverless que lista os repositórios
migrations/           Migrations SQL do banco Neon (rodar manualmente)
scripts/              Scripts utilitários (ex.: seed do catálogo)
docs/                 Documentação dos módulos
tests/                Testes com o runner nativo do Node (node:test)
```

Os arquivos da raiz (`index.html`, `styles.css`, `sw.js`,
`manifest.json`, `404.html`) ficam na raiz de propósito: o GitHub
Pages serve o site a partir dela e o service worker precisa estar no
escopo raiz. Não mova esses arquivos para subpastas.

## Ferramentas

Tela simples (v5.78.0): título, resumo em uma linha (total,
personalizadas e custo SaaS mensal quando cadastrado) e uma linha de
atalhos compactos — **Stacks, Base de Conhecimento, SOPs, Links
rápidos, Cofre e Ordens de Serviço** — que abrem os diálogos de cada
operação (CRUD de stacks incluído). Sem cockpit operacional nem
indicadores duplicados na página.

- **Busca** por nome, descrição, categoria e tags, sem acento, com
  relevância e termo destacado no card; **ordenação** por relevância,
  mais usadas, recentes ou nome; filtros **só favoritas**,
  **personalizadas** e **com login**; **agrupar por categoria** opcional.
  Preferências ficam em `td:tools:prefs` (local).
- Sem busca/filtro, **Recentes** e **Favoritas** aparecem em destaque
  acima da grade; a contagem mostra resultados sobre o total e o
  estado vazio limpa os filtros.
- **Card profissional** (mesmo padrão de Projetos): logo (URL/data URL
  no campo ícone) ou iniciais com cor derivada do nome, badges de
  categoria/personalizada/login/custo SaaS, ações Abrir/Copiar
  login/Notas/Editar e uso. A grade repinta sem re-render da tela,
  mantendo busca e foco; sync do catálogo, fila offline e aliases
  `personal-*` seguem como estavam.

## Fluxo Tools (v5.78.0)

Editor de diagramas **Draw.io** embutido (integração oficial
`embed.diagrams.net`, comunicação via `postMessage`): o módulo mantém
nome, rota e permissão, com cabeçalho próprio (seletor de fluxo,
novo/renomear/excluir, tema claro/escuro do editor e listagem) e o
iframe ocupando toda a área útil. O XML do diagrama salva sozinho
(autosave) no `localStorage` (`td:flows:v2`) e na tabela `flows` do
Neon (`document.xml`), com a mesma fila de sincronização de antes.
Fluxos do canvas antigo (`nodes`/`edges`) são convertidos na abertura
para o XML equivalente, preservando rótulos, posições e conexões; o
formato antigo fica guardado em `document.legacy` até o salvamento.

## PairDrop (v5.78.0)

Módulo de transferência P2P entre dispositivos: item **PairDrop** no menu
lateral (com a mesma permissão dos demais módulos internos) abre a
instância pública [pairdrop.net](https://pairdrop.net) embutida em iframe,
com botão para abrir em nova aba como alternativa. Abra nos dois aparelhos
na mesma rede Wi-Fi (ou na mesma sala pelo código/QR) e transfira direto
entre eles — os arquivos não passam pelo painel. Nenhum código do projeto
[schlagmichdoch/PairDrop](https://github.com/schlagmichdoch/PairDrop)
(GPL-3.0) é copiado; é só o embed da instância pública.

## Pomodoro (v5.78.0)

Módulo próprio no menu (rota lazy, também pelo Ctrl+K): tela limpa com
modos **Foco 25 / Pausa curta 5 / Pausa longa 15**, minutos editáveis
clicando sobre o tempo (durações salvas em `td:pomodoro:durations`),
iniciar/pausar/resetar com timer por timestamp-alvo, som suave via
Web Audio API e toast ao concluir. Fora do módulo, uma pill discreta
no canto inferior mostra tempo e pausar/continuar **só enquanto há
sessão ativa** (rodando ou pausada no meio); parada no tempo cheio,
nada aparece. Estatísticas do dia (sessões concluídas e minutos
focados) em `td:pomodoro:stats`, com reset automático à meia-noite;
sessão e minutos só contam na **conclusão** de um Foco — pausar ou
resetar no meio não soma parcial. Ao concluir, sugere a próxima etapa
(pausa longa a cada 4 sessões) sem iniciar sozinho.

## Duck.ai (v5.78.0)

Botão **Duck.ai** em pill compacta na topbar (ao lado da busca, mesma
altura; só ícone no mobile) abre [duck.ai](https://duck.ai) em janela
pop-up dedicada de 440×720 encaixada no canto direito da tela, para
usar o chat de IA lado a lado com o painel. Cliques repetidos focam a
mesma janela (nome fixo `DuckAI_Assistant`); se o navegador bloquear o
pop-up, o painel avisa e oferece link direto em nova aba. Sem
iframe/embed.

## Performance (v5.68.0)

Medições estáticas (bytes de arquivo, sem gzip) antes → depois:

| Item | Antes (5.67.0) | Depois (5.68.0) |
| --- | ---: | ---: |
| JS eager no boot (grafo de imports do `main.js`) | 52 módulos · 412.824 B | 39 módulos · 228.803 B (−45%) |
| JS lazy (baixa na 1ª abertura da tela) | 0 | 14 módulos · 187.811 B |
| `styles.css` | 146.603 B | 138.223 B (−8.380 B de regras mortas) |
| Precache do service worker | 56 arquivos (~570 KB) | 7 arquivos (casca + main + CSS) |

- **Rotas lazy** (dynamic import com cache + skeleton + erro com retry):
  Projetos, Financeiro, Fluxo Tools, AI Operations, Conversor, Notas
  (+ Segundo Cérebro), Configurações e QR Code. Hover/foco no menu
  pré-carrega a rota, então o clique costuma abrir instantâneo.
  Dashboard, Ferramentas, Conta, navegação e sync seguem eager.
  `projectSource` saiu para `src/modules/project-source.js` (leve) para
  o dashboard não baixar o módulo de Projetos inteiro.
- **Service worker**: assets versionados (`?v=`) são cache-first
  definitivos (antes: network-first `no-store`, baixava tudo a cada
  load); navegação e demais GET same-origin são
  stale-while-revalidate; precache só do essencial e o resto entra no
  cache de runtime na primeira visita. Tela lazy nunca visitada não
  abre offline até ser visitada uma vez online.
- **Boot**: acesso/perfil/workspaces/projetos/atividade/fluxos/settings
  em um único `Promise.all`; hydrate e dados da conta em paralelo;
  flush de sync com passos independentes em paralelo (fila offline
  antes); refresh do cockpit de ferramentas em `requestIdleCallback`.
- **Index**: fonte DM Sans com `display=swap` e pesos usados
  (400/500/600/700), `preconnect` para o CDN do cliente Neon,
  `modulepreload` do `main.js`, imagens com `decoding="async"`/lazy.
- **Buscas** (Ferramentas, Projetos, Ctrl+K) com debounce; a busca de
  Ferramentas já repintava só a grade, sem re-render da tela.
- CSS: removidas 91 regras comprovadamente mortas (classes sem uso em
  HTML/JS, ex.: office3d, auth-card, notes-grid); classes de
  bibliotecas (SweetAlert2/Flatpickr/Grid.js/Tom Select/Tippy/Swiper)
  foram mantidas.

## Como rodar localmente

O frontend é estático: basta servir a pasta raiz com qualquer servidor
estático. Exemplo com Python:

```bash
python3 -m http.server 8000
```

Depois abra `http://localhost:8000` no navegador.

Observações:

- Login, dados e sincronização dependem do Neon (Data API + Auth), então o
  app precisa de internet para essas partes.
- A função `api/ai/jev/decide.js` é serverless e **não** roda num servidor
  estático simples; ela só funciona no ambiente de hospedagem que suporta
  funções (ex.: Vercel). Sem ela, o JEV usa o fallback local de segurança.
- O seed do catálogo (`scripts/seed-tools.mjs`) roda com Node e usa a
  variável `DATABASE_URL`.

## Variáveis de ambiente

Só os nomes — valores reais nunca vão para o repositório. Veja
`.env.example`:

| Variável           | Onde é usada                                  |
| ------------------ | --------------------------------------------- |
| `DATABASE_URL`     | Seed do catálogo; opcional no deploy p/ bot   |
| `OPENAI_API_KEY`   | Função serverless do JEV (somente servidor)   |
| `OPENAI_JEV_MODEL` | Modelo usado pelo JEV (opcional)              |
| `GITHUB_TOKEN`     | Painel de Projetos: incluir repos privados    |
| `NEON_AUTH_URL`    | Opcional: validar sessão no JEV (override)    |
| `TELEGRAM_BOT_TOKEN` | Alertas no Telegram (somente servidor)      |
| `TELEGRAM_CHAT_ID`   | Chat que recebe os alertas do Telegram      |
| `CRON_SECRET`        | Opcional: protege o monitor diário (Cron)   |


## Alertas no Telegram

O painel pode avisar no seu bot do Telegram: **contas fixas** vencidas
ou vencendo em até 3 dias (resumo 1x ao dia ao abrir o painel logado) e
**nova Ordem de Serviço** criada. Os dois gatilhos ligam/desligam em
**Configurações → Alertas**, onde também fica o botão **Enviar teste**;
as preferências sincronizam com a conta.

O envio passa pela função serverless `api/telegram/alert.js`, que exige
login (mesmo padrão do JEV), tem rate limit e lê o token/chat id só das
variáveis de ambiente do deploy — o token nunca vai no frontend nem no
repositório. Para ativar:

1. Crie o bot no **@BotFather** e copie o token. Se um token já foi
   exposto (chat, print, commit), revogue com `/revoke` e gere outro.
2. Mande uma mensagem para o bot e, em particular, abra a página
   `getUpdates` da API do Telegram com o token para copiar o número em
   `chat.id` — não cole essa URL (ela contém o token) em lugar público.
3. Cadastre `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` nas variáveis de
   ambiente do deploy (ex.: Vercel) e faça um novo deploy.
4. Em **Configurações → Alertas**, clique em **Enviar teste**.

Sem as variáveis, a função responde "não configurado" e nada quebra; em
hospedagem só estática (GitHub Pages) a função não roda e os alertas
ficam inativos.

### Comandos do bot

Com o webhook ativo, o bot também responde comandos — só para o chat
configurado em `TELEGRAM_CHAT_ID`; qualquer outro chat é ignorado:

- `/ajuda` (ou `/start`) — lista de comandos com **menu de botões**
  (Status, Projetos, Relatório, Resumo, Financeiro, Contas, OS e
  Abrir painel).
- `/status` — ping em tempo real nas URLs de todos os projetos
  (repositórios do GitHub; homepage quando houver, senão a página do
  repo), com 🟢 Online, 🟡 Alerta/Lento, 🔴 Offline, HTTP e tempo em ms.
- `/projetos` — lista dinâmica dos projetos com links clicáveis
  (🔒 marca os privados, quando `GITHUB_TOKEN` está configurado).
- `/relatorio` — resumo consolidado: total, online/alerta/offline,
  tempo médio e horário da consulta.
- `/resumo` — projetos online/alerta/offline + contas fixas vencendo
  + OS abertas (contas/OS quando `DATABASE_URL` está no deploy).
- `/projeto nome` — detalhe de um projeto (busca parcial): status,
  linguagem, issues, último push e links.
- `/ping url` — testa uma URL pública http/https (localhost e IPs
  privados são recusados).
- `/financeiro` — entradas, saídas, saldo do mês e maiores categorias
  de saída. **Requer `DATABASE_URL` no deploy.**
- `/contas` — contas fixas não pagas vencidas ou vencendo em 7 dias,
  com total. **Requer `DATABASE_URL` no deploy.**
- `/os` — ordens de serviço abertas/recentes. **Requer
  `DATABASE_URL` no deploy.**
- `/nota termo` — busca nas notas (até 5, com trecho). **Requer
  `DATABASE_URL` no deploy.**

Sem `DATABASE_URL`, os comandos de dados respondem a instrução de
cadastro e os demais funcionam normalmente. Para habilitar, cadastre
`DATABASE_URL` (connection string do Neon) nas variáveis de ambiente
da Vercel (Production) e faça um redeploy — o valor nunca passa pelo
chat nem pelo repositório. O bot lê os dados do usuário master
(`user_module_access.role = 'master'`).

### Monitor diário de projetos

A Vercel Cron chama `api/telegram/monitor.js` 1x/dia às 12:00 UTC
(09:00 em São Paulo; o plano Hobby limita cron a uma execução diária).
Ele faz ping em todos os projetos e avisa no Telegram:

- **Com `DATABASE_URL`:** guarda o estado em
  `telegram_monitor_state` (criada na primeira execução) e só avisa
  mudança — projeto que caiu ou voltou.
- **Sem `DATABASE_URL`:** avisa só se houver projeto offline no dia.

Cadastre também `CRON_SECRET` (valor qualquer gerado por você) na
Vercel para fechar a rota do monitor; a Vercel Cron envia o header de
autorização automaticamente quando a variável existe.

A rota do webhook é
`https://tools-digital.vercel.app/api/telegram/webhook`. Para ativar,
clique em **Ativar comandos do bot** em **Configurações → Alertas**:
a função `api/telegram/setup.js` (autenticada, mesmo padrão dos
alertas) chama o `setWebhook` do Telegram com um secret derivado das
variáveis do deploy — nenhum token é colado em URL e chamadas sem o
secret são recusadas. Se trocar o token ou o chat id — ou após uma
atualização que adicione botões/comandos — clique no botão de novo
para reativar (registra também os cliques do menu).

## Painel de Projetos (GitHub)

A tela de Projetos lista os repositórios de `github.com/CarlosDevITT`
com KPIs clicáveis (total, públicos/privados, linguagens, issues
abertas, ativos na semana), busca, filtros por
linguagem/visibilidade/forks/arquivados/fixados, ordenação
(atualizado/push/nome/stars/issues/forks/tamanho), agrupamento por
linguagem, recentes em carrossel e card com homepage, topics, licença,
branch padrão, tamanho, links de issues/PRs e copiar clone HTTPS/SSH.
Favoritos fixados (📌) ficam só no navegador
(`localStorage td:github:pins`, apagados no logout) e sempre no topo.
CRUD completo na mesma tela: **＋ Novo projeto** (topo e seção "Meus
projetos"), editar/excluir no card (com confirmação) e **🎨
Personalizar** em cada repositório, que cria/vincula um projeto local
no Neon (`links.__project2.repo` = `owner/repo`, sem duplicar em
edições futuras). Cada projeto aceita **logo** (URL https ou upload
reduzido no navegador para no máximo 256px) e **notas** próprias,
salvas em `links.__project2.logo`/`notes`; sem logo, o card mostra
avatar com iniciais. A busca de projetos (GitHub e locais) inclui as
notas.
Os dados vêm da função serverless `api/github/repos.js`:

- **Sem `GITHUB_TOKEN`:** só repositórios públicos.
- **Com `GITHUB_TOKEN`** configurado **no ambiente do deploy** (ex.:
  variáveis de ambiente da Vercel — nunca no frontend nem no repo): a
  lista inclui os privados. Use um token fine-grained **somente
  leitura**, restrito aos repositórios, e rotacione se vazar.
- **Atenção:** o endpoint não tem autenticação própria; com token, quem
  souber a URL da função vê a lista (nomes/descrições, inclusive dos
  privados). A resposta com token não é cacheada em CDN; sem token, tem
  cache curto de borda.
- Se a função não existir no deploy (hospedagem só estática), o painel
  cai para a API pública do GitHub (só públicos; rate limit de
  60 requisições/hora por IP). A lista fica em cache local por 30 min;
  o botão **Atualizar** força uma busca nova, e o cache é apagado no
  logout.
- Os projetos locais manuais (Neon) continuam na seção "Projetos
  locais" da mesma tela, com criar/editar/excluir.

## Banco de dados e sincronização

Mapa completo módulo → tabelas/RPCs → cache local, padrão de sync
(fila pendente, tombstones de exclusão, soft-delete, paginação) e
ordem das migrations: [`docs/database.md`](docs/database.md).

Resumo da ordem no SQL Editor do Neon: `ai-operations.sql`,
`finance-upgrade.sql`, `second-brain.sql` (se ainda não rodaram),
depois **`sync-schema.sql`** (schema completo e idempotente das 38
tabelas que o código usa, com RLS/policies), e por fim as pendentes
`finance-goals-rls.sql` e `deactivate-personal-catalog-links.sql`.
As RPCs de acesso/infra/convite familiar ainda precisam ser
extraídas do Neon real para versionar (consulta pronta no cabeçalho
de `sync-schema.sql`) — não foram inventadas no repo.

## Segurança

- **JEV (`api/ai/jev/decide.js`):** exige `Authorization: Bearer` com o
  token de sessão do Neon Auth, validado no servidor (endpoint
  `get-session` e/ou assinatura JWT via JWKS). Rate limit por IP,
  payload limitado (32 KB) e validado campo a campo, `route` restrita
  aos agentes enviados ou `human_review`, erros genéricos sem detalhe
  da OpenAI. `NEON_AUTH_URL` no deploy só sobrescreve a URL pública do
  Neon Auth já usada no frontend.
- **Projetos (`api/github/repos.js`):** rate limit por IP, checagem
  same-origin e headers de segurança; com `GITHUB_TOKEN` a resposta é
  `private, no-store`. O endpoint continua sem autenticação própria —
  ver o aviso na seção do Painel de Projetos.
- **Acesso por módulo:** fail-closed. Sem acesso carregado ou com conta
  inativa, usuário comum fica só com a tela de Conta; o master mantém
  acesso total. O reconhecimento do master por e-mail no frontend é só
  controle de interface — a proteção real é RLS/RPC no Neon, e remover
  o e-mail exige antes garantir a role master no banco.
- **RLS:** `migrations/sync-schema.sql` habilita row level security
  e recria as policies de todas as tabelas do app (isolamento por
  dono; catálogo global só leitura para logados; financeiro familiar
  lê por vínculo). Precisa ser rodada manualmente no SQL Editor do
  Neon — ver `docs/database.md`.
- **Catálogo público (`src/data/tools.js`):** só links genéricos —
  tudo ali é público no repo. Links de conta/workspace pessoal vivem
  nas ferramentas customizadas da conta no Neon, nunca no seed.

## Migração dos links pessoais do catálogo (concluída)

Os 11 links pessoais que viviam no seed público saíram do repo sem
perder os atalhos, em 2 etapas:

1. **Etapa 1 (5.57.0):** ao abrir o painel logado como master, o app
   copiou cada link pessoal para as ferramentas customizadas da conta
   no Neon (id estável `personal-<id antigo>`, sem duplicar) e mostrou
   um toast com a quantidade migrada. O Carlos confirmou a migração.
2. **Etapa 2 (5.58.0):** as entradas pessoais foram removidas de
   `src/data/tools.js` (catálogo público ficou só com links genéricos)
   e o código de migração saiu do app. Restou apenas o mapa de aliases
   antigo → cópia (só ids, sem URLs) em
   `src/modules/tools-cockpit.js`, para favoritos/recentes/uso e
   referências antigas continuarem resolvendo. O
   `scripts/seed-tools.mjs` só semeia links genéricos.

**Pendente (Carlos):** rodar
`migrations/deactivate-personal-catalog-links.sql` no SQL Editor do
Neon para desativar as linhas antigas desses links no catálogo global
(`tool_catalog`, `kind = 'catalog'`) e apagar as URLs delas. As cópias
da conta master não são tocadas. O cabeçalho do arquivo traz as
consultas de conferência antes/depois.

**Histórico do Git:** remover do arquivo atual não apaga o passado —
os links antigos continuam visíveis nos commits anteriores deste repo
público. Se algum deles era credencial de verdade (token, macro ou
link de acesso), rotacione/revogue no serviço de origem; só a rotação
invalida o que já foi exposto.

## Versionamento e publicação

O cache do PWA é controlado por uma **versão única** (hoje `5.78.0`). Ao
publicar alterações, suba a versão **em todos os lugares ao mesmo tempo**,
sempre com o mesmo número:

1. Todas as queries `?v=x.y.z` dos imports e assets (`index.html`, `sw.js` e
   `src/**/*.js`) — nenhuma pode ficar com versão diferente, senão o
   navegador carrega o mesmo módulo em duas instâncias com caches separados.
2. A constante `VERSION` no topo do `sw.js` (define os nomes dos caches).
3. A constante `APP_VERSION` em `src/main.js`.
4. A lista de precache (`CORE`) do `sw.js` precisa bater com os arquivos e
   imports reais: todo arquivo referenciado tem que existir, e todo módulo
   importado deve estar no precache para o offline funcionar.

## Regra de trabalho neste repositório

As alterações são feitas **sempre direto na branch `main`**, sem branches de
feature nem pull requests. Por isso, confira bem o que está sendo commitado:
nada de `.env`, segredos ou arquivos temporários (o `.gitignore` já cobre os
casos comuns).
