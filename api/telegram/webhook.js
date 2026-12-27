// Vercel serverless endpoint: webhook do bot do Telegram — responde
// comandos e botões com a lista real de projetos (repositórios do
// GitHub) e, quando DATABASE_URL está configurada no deploy, com os
// dados do painel (financeiro, contas fixas, OS, notas).
//
// Segurança:
// - O Telegram chama esta rota com o header
//   x-telegram-bot-api-secret-token; ele precisa bater com o secret
//   derivado de token+chat id (api/_lib/telegram.js), senão 401.
// - Só o chat configurado (TELEGRAM_CHAT_ID) recebe resposta — vale
//   para mensagem e para clique em botão (callback_query); qualquer
//   outro chat é ignorado em silêncio (200, sem revelar nada).
// - Token/chat id/connection string nunca aparecem em resposta/log.
// - /ping recusa localhost/IP privado/metadata (anti-SSRF).
// - Depois de processar, sempre 200 para o Telegram não ficar
//   reenviando a mesma atualização (retry).
import { securityHeaders } from "../_lib/security.js";
import {
  escapeHtml,
  getTelegramConfig,
  secretMatches,
  sendTelegramMessage,
  telegramApi,
  webhookSecret,
} from "../_lib/telegram.js";
import { fetchRepos } from "../_lib/github.js";
import {
  LEVEL_ICON,
  countLevels,
  levelOf,
  pingProjects,
  pingUrl,
  projectLink,
  projectMarks,
  projectUrl,
  statusLine,
} from "../_lib/projects-status.js";
import { hasDatabase, masterOwnerId, sqlQuery } from "../_lib/db.js";

const PANEL_URL = "https://tools-digital.vercel.app";
const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGE_CHARS = 3900; // margem sob o limite de 4096 do Telegram
const TIME_ZONE = "America/Sao_Paulo";

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const money = (cents) => (Number(cents || 0) / 100)
  .toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const nowSaoPaulo = () => new Intl.DateTimeFormat("pt-BR", {
  timeZone: TIME_ZONE,
  day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
}).format(new Date());

// Divide linhas em mensagens sequenciais numeradas respeitando o
// limite do Telegram. O cabeçalho vai na primeira; as demais ganham
// "(parte N/M)".
function chunkMessages(header, lines) {
  const chunks = [];
  let current = header;
  for (const line of lines) {
    if (current.length + 1 + line.length > MAX_MESSAGE_CHARS && current !== header) {
      chunks.push(current);
      current = line;
    } else {
      current += `\n${line}`;
    }
  }
  chunks.push(current);
  if (chunks.length === 1) return chunks;
  return chunks.map((text, index) => index === 0
    ? `${text}\n<i>(parte 1/${chunks.length})</i>`
    : `<i>(parte ${index + 1}/${chunks.length})</i>\n${text}`);
}

async function sendChunks(token, chatId, header, lines) {
  for (const text of chunkMessages(header, lines)) {
    await sendTelegramMessage(token, chatId, text, { disablePreview: true });
  }
}

const DB_HINT = "🗄️ Para este comando, cadastre <b>DATABASE_URL</b> nas "
  + "variáveis de ambiente da Vercel (Production) e faça um redeploy. "
  + "Os comandos de projetos funcionam sem isso.";

// Dono dos dados ou null quando o banco não está configurado/
// acessível — os comandos de dados respondem a instrução curta.
async function dataOwner() {
  if (!hasDatabase()) return null;
  try {
    return await masterOwnerId();
  } catch {
    return null;
  }
}

// ---- Projetos -----------------------------------------------------

async function replyProjects(token, chatId) {
  const { repos } = await fetchRepos();
  if (!repos.length) {
    await sendTelegramMessage(token, chatId, "📁 Nenhum projeto cadastrado no sistema.");
    return;
  }
  const lines = repos.map((repo) => `• ${projectLink(repo)}${projectMarks(repo)}`);
  await sendChunks(token, chatId, `📁 <b>Projetos (${repos.length})</b>`, lines);
}

async function replyStatus(token, chatId) {
  const { repos } = await fetchRepos();
  if (!repos.length) {
    await sendTelegramMessage(token, chatId, "📡 Nenhum projeto cadastrado no sistema.");
    return;
  }
  const results = await pingProjects(repos);
  await sendChunks(
    token, chatId,
    `📡 <b>Status dos projetos (${repos.length})</b>`,
    results.map(statusLine),
  );
}

async function replyReport(token, chatId) {
  const { repos } = await fetchRepos();
  const results = repos.length ? await pingProjects(repos) : [];
  const counts = countLevels(results);
  const answered = results.filter((r) => r.ms !== null);
  const average = answered.length
    ? Math.round(answered.reduce((sum, r) => sum + r.ms, 0) / answered.length)
    : null;
  const lines = [
    "📊 <b>Relatório de projetos</b>",
    "",
    `Total: <b>${repos.length}</b>`,
    `🟢 Online: <b>${counts.online}</b>`,
    `🟡 Alerta/Lento: <b>${counts.alert}</b>`,
    `🔴 Offline: <b>${counts.offline}</b>`,
    ...(average !== null ? [`⏱️ Tempo médio de resposta: <b>${average} ms</b>`] : []),
    `🕒 Consulta: ${nowSaoPaulo()} (São Paulo)`,
  ];
  await sendTelegramMessage(token, chatId, lines.join("\n"), { disablePreview: true });
}

const normalizeText = (value) => String(value || "")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

async function replyProject(token, chatId, term) {
  if (!term) {
    await sendTelegramMessage(token, chatId,
      "Uso: <code>/projeto nome</code> — ex.: <code>/projeto ignite</code>");
    return;
  }
  const { repos } = await fetchRepos();
  const needle = normalizeText(term);
  const matches = repos.filter((repo) =>
    normalizeText(repo.name).includes(needle)
    || normalizeText(repo.fullName).includes(needle));
  if (!matches.length) {
    await sendTelegramMessage(token, chatId,
      `🔎 Nenhum projeto encontrado para “${escapeHtml(term)}”. Veja /projetos.`);
    return;
  }
  if (matches.length > 1) {
    const exact = matches.find((repo) => normalizeText(repo.name) === needle);
    if (!exact) {
      const lines = matches.slice(0, 10)
        .map((repo) => `• ${projectLink(repo)}${projectMarks(repo)}`);
      await sendChunks(token, chatId,
        `🔎 <b>${matches.length} projetos</b> para “${escapeHtml(term)}” — refine o nome:`,
        lines);
      return;
    }
    matches.length = 0;
    matches.push(exact);
  }
  const repo = matches[0];
  const ping = await pingUrl(projectUrl(repo));
  const level = levelOf(ping);
  const pushed = repo.pushedAt
    ? new Intl.DateTimeFormat("pt-BR", {
      timeZone: TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric",
    }).format(new Date(repo.pushedAt))
    : "—";
  const lines = [
    `${LEVEL_ICON[level]} <b>${escapeHtml(repo.name)}</b>${projectMarks(repo)}`,
    ...(repo.description ? [escapeHtml(repo.description)] : []),
    "",
    `Status: ${ping.status ? `HTTP ${ping.status} · ${ping.ms} ms` : "sem resposta"}`,
    `Linguagem: ${escapeHtml(repo.language || "—")}`,
    `Issues abertas: <b>${repo.openIssues}</b> · ⭐ ${repo.stars} · 🍴 ${repo.forks}`,
    `Último push: ${pushed} · branch ${escapeHtml(repo.defaultBranch || "main")}`,
    "",
    `🔗 <a href="${escapeHtml(repo.htmlUrl)}">GitHub</a>`
      + (projectUrl(repo) !== repo.htmlUrl
        ? ` · <a href="${escapeHtml(projectUrl(repo))}">Site</a>` : ""),
  ];
  await sendTelegramMessage(token, chatId, lines.join("\n"), { disablePreview: true });
}

// /ping com proteção anti-SSRF: só http/https público — bloqueia
// localhost, IPs privados/reservados e hostnames internos.
function isPublicHttpUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")
    || host.endsWith(".local") || host.endsWith(".internal")
    || !host.includes(".")) {
    return null;
  }
  if (host.includes(":")) return null; // IPv6 literal: fora do /ping
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = ipv4.slice(1).map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 169 && b === 254) // link-local / metadata
      || (a === 100 && b >= 64 && b <= 127)) {
      return null;
    }
  }
  return url.href;
}

async function replyPing(token, chatId, rawUrl) {
  const url = rawUrl ? isPublicHttpUrl(rawUrl) : null;
  if (!url) {
    await sendTelegramMessage(token, chatId,
      "Uso: <code>/ping https://exemplo.com</code> — só URLs públicas http/https.");
    return;
  }
  const ping = await pingUrl(url);
  const level = levelOf(ping);
  const detail = ping.status ? `HTTP ${ping.status} · ${ping.ms} ms` : "sem resposta";
  await sendTelegramMessage(token, chatId,
    `${LEVEL_ICON[level]} <a href="${escapeHtml(url)}">${escapeHtml(url)}</a> — ${detail}`,
    { disablePreview: true });
}

// ---- Dados do painel (DATABASE_URL opcional) ----------------------
// Schema conferido em migrations/sync-schema.sql + código de sync:
// transactions.amount_cents é absoluto, sinal vem de type in/out;
// conta fixa = metadata.fixedBill=true, status != 'paid', due_on;
// finance_scope='personal' é a regra do alerta existente.

async function fixedBills(ownerId, daysAhead) {
  return sqlQuery(
    "select description, amount_cents, due_on::text as due_on, "
    + "(due_on - (now() at time zone $2)::date) as days "
    + "from public.transactions "
    + "where owner_id = $1 and metadata->>'fixedBill' = 'true' "
    + "and status <> 'paid' and due_on is not null "
    + "and coalesce(finance_scope, 'personal') = 'personal' "
    + "and due_on <= (now() at time zone $2)::date + $3::int "
    + "order by due_on asc limit 30",
    [ownerId, TIME_ZONE, daysAhead],
  );
}

const billWhen = (days) => {
  const d = Number(days);
  if (d === 0) return "vence hoje";
  if (d === 1) return "vence amanhã";
  if (d > 1) return `vence em ${d} dias`;
  return d === -1 ? "vencida ontem" : `vencida há ${-d} dias`;
};
const billDate = (iso) => {
  const [y, m, d] = String(iso || "").split("-");
  return d ? `${d}/${m}/${y}` : "";
};
const billLine = (bill) =>
  `• ${escapeHtml(bill.description || "Conta fixa")} — `
  + `${money(Math.abs(Number(bill.amount_cents || 0)))} — `
  + `${billWhen(bill.days)} (${billDate(bill.due_on)})`;

async function openServiceOrders(ownerId, limit) {
  return sqlQuery(
    "select customer_name, equipment, status, "
    + "to_char(created_at at time zone $2, 'DD/MM/YYYY') as created "
    + "from public.tool_service_orders "
    + "where owner_id = $1 and deleted_at is null "
    + "and status in ('open', 'in_progress', 'waiting') "
    + "order by created_at desc limit $3::int",
    [ownerId, TIME_ZONE, limit],
  );
}

const OS_STATUS = {
  open: "Aberta", in_progress: "Em andamento", waiting: "Aguardando",
  done: "Concluída", delivered: "Entregue", cancelled: "Cancelada",
};
const osLine = (order) =>
  `• <b>${escapeHtml(order.customer_name || "Cliente")}</b>`
  + `${order.equipment ? ` · ${escapeHtml(order.equipment)}` : ""}`
  + ` — ${OS_STATUS[order.status] || escapeHtml(order.status)} (${order.created})`;

async function replyFinance(token, chatId) {
  const ownerId = await dataOwner();
  if (!ownerId) {
    await sendTelegramMessage(token, chatId, DB_HINT);
    return;
  }
  const [totals] = await sqlQuery(
    "select "
    + "coalesce(sum(amount_cents) filter (where type = 'in'), 0)::bigint as income, "
    + "coalesce(sum(amount_cents) filter (where type = 'out'), 0)::bigint as expense "
    + "from public.transactions "
    + "where owner_id = $1 and status <> 'cancelled' "
    + "and occurred_on >= date_trunc('month', (now() at time zone $2)::date)::date "
    + "and occurred_on < (date_trunc('month', (now() at time zone $2)::date) "
    + "+ interval '1 month')::date",
    [ownerId, TIME_ZONE],
  );
  const categories = await sqlQuery(
    "select category, sum(amount_cents)::bigint as total "
    + "from public.transactions "
    + "where owner_id = $1 and status <> 'cancelled' and type = 'out' "
    + "and occurred_on >= date_trunc('month', (now() at time zone $2)::date)::date "
    + "and occurred_on < (date_trunc('month', (now() at time zone $2)::date) "
    + "+ interval '1 month')::date "
    + "group by category order by total desc limit 5",
    [ownerId, TIME_ZONE],
  );
  const income = Number(totals?.income || 0);
  const expense = Number(totals?.expense || 0);
  const month = new Intl.DateTimeFormat("pt-BR", {
    timeZone: TIME_ZONE, month: "long", year: "numeric",
  }).format(new Date());
  const lines = [
    `💰 <b>Financeiro — ${month}</b>`,
    "",
    `Entradas: <b>${money(income)}</b>`,
    `Saídas: <b>${money(expense)}</b>`,
    `Saldo do mês: <b>${money(income - expense)}</b>`,
  ];
  if (categories.length) {
    lines.push("", "<b>Maiores saídas por categoria</b>");
    for (const row of categories) {
      lines.push(`• ${escapeHtml(row.category || "Geral")} — ${money(row.total)}`);
    }
  }
  await sendTelegramMessage(token, chatId, lines.join("\n"), { disablePreview: true });
}

async function replyBills(token, chatId) {
  const ownerId = await dataOwner();
  if (!ownerId) {
    await sendTelegramMessage(token, chatId, DB_HINT);
    return;
  }
  const bills = await fixedBills(ownerId, 7);
  if (!bills.length) {
    await sendTelegramMessage(token, chatId,
      "✅ Nenhuma conta fixa vencida ou vencendo nos próximos 7 dias.");
    return;
  }
  const total = bills.reduce(
    (sum, bill) => sum + Math.abs(Number(bill.amount_cents || 0)), 0);
  await sendChunks(token, chatId,
    `🚨 <b>Contas fixas (${bills.length})</b>`,
    [...bills.map(billLine), "", `Total pendente: <b>${money(total)}</b>`]);
}

async function replyServiceOrders(token, chatId) {
  const ownerId = await dataOwner();
  if (!ownerId) {
    await sendTelegramMessage(token, chatId, DB_HINT);
    return;
  }
  const orders = await openServiceOrders(ownerId, 15);
  if (!orders.length) {
    await sendTelegramMessage(token, chatId, "🛠️ Nenhuma Ordem de Serviço aberta.");
    return;
  }
  await sendChunks(token, chatId,
    `🛠️ <b>Ordens de Serviço abertas (${orders.length})</b>`,
    orders.map(osLine));
}

async function replyNote(token, chatId, term) {
  if (!term) {
    await sendTelegramMessage(token, chatId,
      "Uso: <code>/nota termo</code> — ex.: <code>/nota ignite</code>");
    return;
  }
  const ownerId = await dataOwner();
  if (!ownerId) {
    await sendTelegramMessage(token, chatId, DB_HINT);
    return;
  }
  const rows = await sqlQuery(
    "select title, left(body, 300) as excerpt "
    + "from public.notes "
    + "where owner_id = $1 and (title ilike $2 or body ilike $2) "
    + "order by pinned desc, updated_at desc limit 5",
    [ownerId, `%${term.replace(/[%_\\]/g, "\\$&")}%`],
  );
  if (!rows.length) {
    await sendTelegramMessage(token, chatId,
      `🔎 Nenhuma nota encontrada para “${escapeHtml(term)}”.`);
    return;
  }
  const lines = rows.map((row) => {
    const excerpt = String(row.excerpt || "").replace(/\s+/g, " ").trim();
    return `• <b>${escapeHtml(row.title || "Sem título")}</b>`
      + (excerpt ? `\n  <i>${escapeHtml(excerpt.slice(0, 180))}</i>` : "");
  });
  await sendChunks(token, chatId,
    `📝 <b>Notas para “${escapeHtml(term)}” (${rows.length})</b>`, lines);
}

async function replySummary(token, chatId) {
  const { repos } = await fetchRepos();
  const results = repos.length ? await pingProjects(repos) : [];
  const counts = countLevels(results);
  const lines = [
    "🧭 <b>Resumo do dia</b>",
    "",
    `📁 Projetos: <b>${repos.length}</b> · 🟢 ${counts.online} · `
      + `🟡 ${counts.alert} · 🔴 ${counts.offline}`,
  ];
  const offline = results.filter((r) => r.level === "offline");
  if (offline.length) {
    lines.push(`🔴 Fora do ar: ${offline.map((r) => escapeHtml(r.repo.name)).join(", ")}`);
  }
  const ownerId = await dataOwner();
  if (!ownerId) {
    lines.push("", "🗄️ Contas fixas e OS entram aqui quando "
      + "<b>DATABASE_URL</b> estiver cadastrada na Vercel (+ redeploy).");
  } else {
    try {
      const bills = await fixedBills(ownerId, 3);
      if (bills.length) {
        const total = bills.reduce(
          (sum, bill) => sum + Math.abs(Number(bill.amount_cents || 0)), 0);
        lines.push("", `🚨 <b>Contas fixas (${bills.length})</b> — total ${money(total)}`);
        lines.push(...bills.slice(0, 5).map(billLine));
        if (bills.length > 5) lines.push(`…e mais ${bills.length - 5} — veja /contas`);
      } else {
        lines.push("", "✅ Nenhuma conta fixa vencida ou vencendo em 3 dias.");
      }
      const orders = await openServiceOrders(ownerId, 5);
      lines.push("", orders.length
        ? `🛠️ <b>OS abertas (${orders.length})</b>`
        : "🛠️ Nenhuma OS aberta.");
      lines.push(...orders.map(osLine));
    } catch {
      lines.push("", "⚠️ Não consegui ler contas/OS do banco agora.");
    }
  }
  lines.push("", `🕒 ${nowSaoPaulo()} (São Paulo)`);
  await sendTelegramMessage(token, chatId, lines.join("\n"), { disablePreview: true });
}

// ---- Ajuda / menu --------------------------------------------------

const MENU = {
  inline_keyboard: [
    [
      { text: "📡 Status", callback_data: "cmd:status" },
      { text: "📁 Projetos", callback_data: "cmd:projetos" },
    ],
    [
      { text: "📊 Relatório", callback_data: "cmd:relatorio" },
      { text: "🧭 Resumo", callback_data: "cmd:resumo" },
    ],
    [
      { text: "💰 Financeiro", callback_data: "cmd:financeiro" },
      { text: "🚨 Contas", callback_data: "cmd:contas" },
    ],
    [
      { text: "🛠️ OS", callback_data: "cmd:os" },
      { text: "Abrir painel", url: PANEL_URL },
    ],
  ],
};

async function replyHelp(token, chatId) {
  const text = [
    "🤖 <b>Tools Digital — comandos</b>",
    "",
    "/status — status em tempo real de todos os projetos",
    "/projetos — lista de projetos com links",
    "/relatorio — resumo online/offline",
    "/resumo — projetos + contas fixas + OS abertas",
    "/projeto nome — detalhe de um projeto",
    "/ping url — testa uma URL pública",
    "/financeiro — entradas, saídas e saldo do mês",
    "/contas — contas fixas vencidas/vencendo (7 dias)",
    "/os — ordens de serviço abertas",
    "/nota termo — busca nas notas",
    "/ajuda — esta lista de comandos",
    "",
    "Ou toque num botão:",
  ].join("\n");
  await sendTelegramMessage(token, chatId, text, {
    disablePreview: true,
    replyMarkup: MENU,
  });
}

async function runCommand(token, chatId, command, argument) {
  if (command === "start" || command === "ajuda") await replyHelp(token, chatId);
  else if (command === "projetos") await replyProjects(token, chatId);
  else if (command === "status") await replyStatus(token, chatId);
  else if (command === "relatorio") await replyReport(token, chatId);
  else if (command === "resumo") await replySummary(token, chatId);
  else if (command === "projeto") await replyProject(token, chatId, argument);
  else if (command === "ping") await replyPing(token, chatId, argument);
  else if (command === "financeiro") await replyFinance(token, chatId);
  else if (command === "contas") await replyBills(token, chatId);
  else if (command === "os") await replyServiceOrders(token, chatId);
  else if (command === "nota") await replyNote(token, chatId, argument);
  else {
    await sendTelegramMessage(
      token, chatId,
      "Comando não reconhecido. Envie /ajuda para ver os comandos disponíveis.",
    );
  }
}

export default async function handler(req, res) {
  securityHeaders(res);
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  const { token, chatId, detail } = getTelegramConfig();
  if (detail) return res.status(503).json({ error: "telegram_not_configured" });
  const received = req.headers?.["x-telegram-bot-api-secret-token"];
  if (!secretMatches(received, webhookSecret(token, chatId))) {
    return res.status(401).json({ error: "unauthorized" });
  }

  let body = req.body;
  if (typeof body === "string") {
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      return res.status(200).json({ ok: true });
    }
    try { body = JSON.parse(body); } catch { body = null; }
  }
  if (!isObject(body) || Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) {
    return res.status(200).json({ ok: true });
  }

  // Clique em botão do menu: mesmo chat restrito, confirma o clique
  // (answerCallbackQuery tira o "relógio" do botão) e roda o comando.
  const callback = isObject(body.callback_query) ? body.callback_query : null;
  if (callback) {
    const fromChat = callback.message?.chat?.id;
    if (String(fromChat) !== String(chatId)) {
      return res.status(200).json({ ok: true });
    }
    await telegramApi(token, "answerCallbackQuery", {
      callback_query_id: callback.id,
    }).catch(() => {});
    const data = typeof callback.data === "string" ? callback.data : "";
    const command = data.startsWith("cmd:") ? data.slice(4) : "";
    try {
      await runCommand(token, chatId, command, "");
    } catch {
      await sendTelegramMessage(
        token, chatId,
        "⚠️ Não consegui consultar agora. Tente de novo em instantes.",
      ).catch(() => {});
    }
    return res.status(200).json({ ok: true });
  }

  const message = isObject(body.message) ? body.message : null;
  const fromChat = message?.chat?.id;
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  // Só o chat do Carlos: qualquer outro é ignorado em silêncio.
  if (!message || String(fromChat) !== String(chatId) || !text.startsWith("/")) {
    return res.status(200).json({ ok: true });
  }

  // "/projeto@MeuBot ignite" -> comando "projeto", argumento "ignite".
  const [head, ...rest] = text.slice(1).split(/\s+/);
  const command = head.split("@")[0].toLowerCase();
  const argument = rest.join(" ").trim().slice(0, 200);
  try {
    await runCommand(token, chatId, command, argument);
  } catch {
    // Erro interno (ex.: GitHub/banco fora do ar): aviso genérico.
    await sendTelegramMessage(
      token, chatId,
      "⚠️ Não consegui consultar agora. Tente de novo em instantes.",
    ).catch(() => {});
  }
  return res.status(200).json({ ok: true });
}
