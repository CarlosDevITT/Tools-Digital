// Ping/status dos projetos, compartilhado entre os comandos do bot
// (api/telegram/webhook.js) e o monitor agendado
// (api/telegram/monitor.js). Projetos = repositórios do GitHub
// (api/_lib/github.js); URL = homepage https quando houver, senão a
// página do repo.
import { escapeHtml } from "./telegram.js";

const PING_TIMEOUT_MS = 5000;
const PING_CONCURRENCY = 10;
const SLOW_MS = 1500;

export function projectUrl(repo) {
  const homepage = String(repo.homepage || "").trim();
  if (homepage) {
    try {
      const url = new URL(homepage);
      if (url.protocol === "https:") return url.href;
    } catch { /* homepage inválida: cai para o GitHub */ }
  }
  return repo.htmlUrl || "";
}

export const projectLink = (repo) =>
  `<a href="${escapeHtml(projectUrl(repo))}">${escapeHtml(repo.name)}</a>`;
export const projectMarks = (repo) =>
  `${repo.private ? " 🔒" : ""}${repo.archived ? " 🗄️ arquivado" : ""}`;

// Ping real numa URL: HEAD primeiro, GET se o HEAD falhar ou o método
// não for aceito. Mede o tempo até a resposta (headers).
export async function pingUrl(url) {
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

export const levelOf = ({ status, ms }) =>
  !status || status >= 500 ? "offline"
    : status >= 400 || ms >= SLOW_MS ? "alert"
    : "online";

// Ping em todos os projetos com concorrência limitada, preservando a
// ordem da lista. Classificação: 🟢 2xx/3xx rápido, 🟡 lento ou 4xx
// (respondeu, mas com erro), 🔴 5xx/timeout/sem resposta.
export async function pingProjects(repos) {
  const results = new Array(repos.length);
  let next = 0;
  const worker = async () => {
    while (next < repos.length) {
      const index = next++;
      const repo = repos[index];
      const ping = await pingUrl(projectUrl(repo));
      results[index] = { repo, ...ping, level: levelOf(ping) };
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PING_CONCURRENCY, repos.length) }, worker),
  );
  return results;
}

export const LEVEL_ICON = { online: "🟢", alert: "🟡", offline: "🔴" };

export function statusLine({ repo, status, ms, level }) {
  const detail = status ? `HTTP ${status} · ${ms} ms` : "sem resposta";
  return `${LEVEL_ICON[level]} ${projectLink(repo)}${projectMarks(repo)} — ${detail}`;
}

export function countLevels(results) {
  const count = (level) => results.filter((r) => r.level === level).length;
  return { online: count("online"), alert: count("alert"), offline: count("offline") };
}
