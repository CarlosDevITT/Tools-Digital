// Vercel Cron: monitoramento diário dos projetos (vercel.json).
// Ping em todos os projetos e aviso consolidado no Telegram.
//
// - Com DATABASE_URL: guarda o estado por projeto em
//   telegram_monitor_state (criada na primeira execução) e só avisa
//   mudança — caiu (🟢/🟡 -> 🔴) ou voltou (🔴 -> 🟢/🟡). Primeira
//   execução só registra o estado, sem enxurrada de alertas.
// - Sem DATABASE_URL: avisa só se houver projeto offline no dia.
// - Protegido por CRON_SECRET quando a env existe: a Vercel Cron
//   envia "Authorization: Bearer <CRON_SECRET>" automaticamente.
//   Sem a env, a rota responde igual, mas qualquer chamada dispara
//   a checagem — cadastre CRON_SECRET na Vercel (valor qualquer,
//   gerado por você) para fechar a rota.
// - Plano Hobby da Vercel limita cron a 1x/dia; por isso o horário
//   é diário (12:00 UTC = 09:00 em São Paulo).
import { securityHeaders } from "../_lib/security.js";
import {
  getTelegramConfig,
  secretMatches,
  sendTelegramMessage,
} from "../_lib/telegram.js";
import { fetchRepos } from "../_lib/github.js";
import {
  LEVEL_ICON,
  countLevels,
  pingProjects,
  projectLink,
  statusLine,
} from "../_lib/projects-status.js";
import { hasDatabase, sqlQuery } from "../_lib/db.js";

export default async function handler(req, res) {
  securityHeaders(res);
  if (req.method !== "GET" && req.method !== "POST") {
    res.setHeader("allow", "GET, POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  const cronSecret = String(process.env.CRON_SECRET || "").trim();
  if (cronSecret) {
    const received = String(req.headers?.authorization || "")
      .replace(/^Bearer\s+/i, "");
    if (!secretMatches(received, cronSecret)) {
      return res.status(401).json({ error: "unauthorized" });
    }
  }
  const { token, chatId, detail } = getTelegramConfig();
  if (detail) return res.status(503).json({ error: "telegram_not_configured" });

  try {
    const { repos } = await fetchRepos();
    const results = repos.length ? await pingProjects(repos) : [];
    const counts = countLevels(results);
    let alerted = false;

    if (hasDatabase()) {
      await sqlQuery(
        "create table if not exists public.telegram_monitor_state ("
        + "project text primary key, level text not null, "
        + "status int, ms int, checked_at timestamptz not null default now())",
      );
      const previous = await sqlQuery(
        "select project, level from public.telegram_monitor_state",
      );
      const before = new Map(previous.map((row) => [row.project, row.level]));
      const fell = results.filter((r) =>
        r.level === "offline" && before.has(r.repo.name)
        && before.get(r.repo.name) !== "offline");
      const recovered = results.filter((r) =>
        r.level !== "offline" && before.get(r.repo.name) === "offline");
      for (const r of results) {
        await sqlQuery(
          "insert into public.telegram_monitor_state "
          + "(project, level, status, ms, checked_at) "
          + "values ($1, $2, $3, $4, now()) "
          + "on conflict (project) do update set level = excluded.level, "
          + "status = excluded.status, ms = excluded.ms, "
          + "checked_at = excluded.checked_at",
          [r.repo.name, r.level, r.status || null, r.ms],
        );
      }
      if (fell.length || recovered.length) {
        const lines = ["🛰️ <b>Monitor de projetos</b>", ""];
        if (fell.length) {
          lines.push("<b>🔴 Caiu:</b>", ...fell.map(statusLine), "");
        }
        if (recovered.length) {
          lines.push("<b>🟢 Voltou:</b>", ...recovered.map(statusLine), "");
        }
        lines.push(`Resumo: ${repos.length} projetos · 🟢 ${counts.online} · `
          + `🟡 ${counts.alert} · 🔴 ${counts.offline}`);
        await sendTelegramMessage(token, chatId, lines.join("\n"),
          { disablePreview: true });
        alerted = true;
      }
    } else {
      const offline = results.filter((r) => r.level === "offline");
      if (offline.length) {
        const lines = [
          "🛰️ <b>Monitor de projetos</b>",
          "",
          `<b>🔴 Offline (${offline.length}):</b>`,
          ...offline.map((r) =>
            `${LEVEL_ICON.offline} ${projectLink(r.repo)} — `
            + `${r.status ? `HTTP ${r.status}` : "sem resposta"}`),
          "",
          `Resumo: ${repos.length} projetos · 🟢 ${counts.online} · `
            + `🟡 ${counts.alert} · 🔴 ${counts.offline}`,
          `<i>Sem DATABASE_URL o monitor não guarda estado; `
            + `este aviso repete enquanto houver offline.</i>`,
        ];
        await sendTelegramMessage(token, chatId, lines.join("\n"),
          { disablePreview: true });
        alerted = true;
      }
    }

    return res.status(200).json({
      ok: true,
      projects: repos.length,
      ...counts,
      alerted,
      stateful: hasDatabase(),
    });
  } catch {
    // Sem detalhe interno na resposta; o próximo cron tenta de novo.
    return res.status(502).json({ error: "monitor_unavailable" });
  }
}
