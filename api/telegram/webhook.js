// Vercel serverless endpoint: webhook do bot do Telegram — responde
// aos comandos /status, /projetos, /relatorio e /ajuda com a lista
// real de projetos (repositórios do GitHub, via api/_lib/github.js).
//
// Segurança:
// - O Telegram chama esta rota com o header
//   x-telegram-bot-api-secret-token; ele precisa bater com o secret
//   derivado de token+chat id (api/_lib/telegram.js), senão 401.
// - Só o chat configurado (TELEGRAM_CHAT_ID) recebe resposta; qualquer
//   outro chat é ignorado em silêncio (200, sem revelar nada).
// - Token/chat id nunca aparecem em resposta ou log.
// - Depois de processar, sempre 200 para o Telegram não ficar
//   reenviando a mesma atualização (retry).
import { securityHeaders } from "../_lib/security.js";
import {
  escapeHtml,
  getTelegramConfig,
  secretMatches,
  sendTelegramMessage,
  webhookSecret,
} from "../_lib/telegram.js";
import { fetchRepos } from "../_lib/github.js";

const PANEL_URL = "https://tools-digital.vercel.app";
const MAX_BODY_BYTES = 64 * 1024;
const MAX_MESSAGE_CHARS = 3900; // margem sob o limite de 4096 do Telegram
const PING_TIMEOUT_MS = 5000;
const PING_CONCURRENCY = 10;
const SLOW_MS = 1500;

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

// URL do projeto: homepage se for https válida, senão a página do repo.
function projectUrl(repo) {
  const homepage = String(repo.homepage || "").trim();
  if (homepage) {
    try {
      const url = new URL(homepage);
      if (url.protocol === "https:") return url.href;
    } catch { /* homepage inválida: cai para o GitHub */ }
  }
  return repo.htmlUrl || "";
}

const projectLink = (repo) =>
  `<a href="${escapeHtml(projectUrl(repo))}">${escapeHtml(repo.name)}</a>`;
const projectMarks = (repo) =>
  `${repo.private ? " 🔒" : ""}${repo.archived ? " 🗄️ arquivado" : ""}`;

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

// Ping real numa URL: HEAD primeiro, GET se o HEAD falhar ou o método
// não for aceito. Mede o tempo até a resposta (headers).
async function pingUrl(url) {
  const attempt = async (method) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
    const started = Date.now();
    try {
      const r = await fetch(url, {
        method,
        signal: controller.signal,
        redirect: "follow",
        headers: { "user-agent": "tools-digital-status" },
      });
      // Descarta o corpo para liberar a conexão sem baixar a página.
      try { await r.body?.cancel(); } catch { /* corpo já fechado */ }
      return { status: r.status, ms: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const head = await attempt("HEAD");
    if (head.status !== 405 && head.status !== 501) return head;
  } catch { /* tenta GET abaixo */ }
  try {
    return await attempt("GET");
  } catch {
    return { status: 0, ms: null };
  }
}

// Ping em todos os projetos com concorrência limitada, preservando a
// ordem da lista. Classificação: 🟢 2xx/3xx rápido, 🟡 lento ou 4xx
// (respondeu, mas com erro), 🔴 5xx/timeout/sem resposta.
async function pingProjects(repos) {
  const results = new Array(repos.length);
  let next = 0;
  const worker = async () => {
    while (next < repos.length) {
      const index = next++;
      const repo = repos[index];
      const { status, ms } = await pingUrl(projectUrl(repo));
      const level = !status || status >= 500 ? "offline"
        : status >= 400 || ms >= SLOW_MS ? "alert"
        : "online";
      results[index] = { repo, status, ms, level };
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PING_CONCURRENCY, repos.length) }, worker),
  );
  return results;
}

const LEVEL_ICON = { online: "🟢", alert: "🟡", offline: "🔴" };

function statusLine({ repo, status, ms, level }) {
  const detail = status ? `HTTP ${status} · ${ms} ms` : "sem resposta";
  return `${LEVEL_ICON[level]} ${projectLink(repo)}${projectMarks(repo)} — ${detail}`;
}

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
  const count = (level) => results.filter((r) => r.level === level).length;
  const answered = results.filter((r) => r.ms !== null);
  const average = answered.length
    ? Math.round(answered.reduce((sum, r) => sum + r.ms, 0) / answered.length)
    : null;
  const when = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(new Date());
  const lines = [
    "📊 <b>Relatório de projetos</b>",
    "",
    `Total: <b>${repos.length}</b>`,
    `🟢 Online: <b>${count("online")}</b>`,
    `🟡 Alerta/Lento: <b>${count("alert")}</b>`,
    `🔴 Offline: <b>${count("offline")}</b>`,
    ...(average !== null ? [`⏱️ Tempo médio de resposta: <b>${average} ms</b>`] : []),
    `🕒 Consulta: ${when} (São Paulo)`,
  ];
  await sendTelegramMessage(token, chatId, lines.join("\n"), { disablePreview: true });
}

async function replyHelp(token, chatId) {
  const text = [
    "🤖 <b>Tools Digital — comandos</b>",
    "",
    "/status — status em tempo real de todos os projetos",
    "/projetos — lista de projetos com links",
    "/relatorio — resumo online/offline",
    "/ajuda — esta lista de comandos",
  ].join("\n");
  await sendTelegramMessage(token, chatId, text, {
    disablePreview: true,
    replyMarkup: {
      inline_keyboard: [[{ text: "Abrir Tools Digital", url: PANEL_URL }]],
    },
  });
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

  const message = isObject(body.message) ? body.message : null;
  const fromChat = message?.chat?.id;
  const text = typeof message?.text === "string" ? message.text.trim() : "";
  // Só o chat do Carlos: qualquer outro é ignorado em silêncio.
  if (!message || String(fromChat) !== String(chatId) || !text.startsWith("/")) {
    return res.status(200).json({ ok: true });
  }

  // "/status@MeuBot agora" -> "status" (argumentos ignorados).
  const command = text.slice(1).split(/\s+/)[0].split("@")[0].toLowerCase();
  try {
    if (command === "start" || command === "ajuda") await replyHelp(token, chatId);
    else if (command === "projetos") await replyProjects(token, chatId);
    else if (command === "status") await replyStatus(token, chatId);
    else if (command === "relatorio") await replyReport(token, chatId);
    else {
      await sendTelegramMessage(
        token, chatId,
        "Comando não reconhecido. Envie /ajuda para ver os comandos disponíveis.",
      );
    }
  } catch {
    // Erro interno (ex.: GitHub fora do ar): aviso genérico, sem detalhe.
    await sendTelegramMessage(
      token, chatId,
      "⚠️ Não consegui consultar os projetos agora. Tente de novo em instantes.",
    ).catch(() => {});
  }
  return res.status(200).json({ ok: true });
}
