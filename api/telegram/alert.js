// Vercel serverless endpoint: alertas no Telegram (contas fixas, OS nova).
// O token do bot e o chat id vivem SÓ nas variáveis de ambiente do
// deploy (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) — nunca no frontend,
// nunca no repositório, nunca na resposta ou em log. A normalização das
// variáveis e o envio ficam em api/_lib/telegram.js (compartilhado com
// o webhook de comandos).
//
// Segurança (mesmo padrão do JEV, ver api/_lib/security.js):
// - Exige login: Authorization: Bearer <token de sessão do Neon Auth>.
// - POST only, same-origin, rate limit por IP, payload pequeno validado.
// - Título/mensagem escapados antes do parse_mode HTML do Telegram.
// - Erros genéricos: sem detalhe do Telegram/runtime para o cliente.
//   O 502 traz só um detail de uma lista fechada (token recusado, chat
//   não encontrado, bot bloqueado...) para o teste manual dizer o que
//   corrigir — nunca token, chat id ou description bruta.
import { rateLimit, requireNeonAuth, sameOrigin, securityHeaders } from "../_lib/security.js";
import { escapeHtml, getTelegramConfig, sendTelegramMessage } from "../_lib/telegram.js";

const MAX_BODY_BYTES = 8 * 1024;
const TOP_KEYS = new Set(["title", "message"]);

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const cleanText = (value, max) =>
  typeof value === "string" && value.length <= max ? value.trim() : null;

function parseBody(req) {
  const length = Number(req.headers?.["content-length"] || 0);
  if (length > MAX_BODY_BYTES) return { error: 413 };
  let body = req.body;
  if (typeof body === "string") {
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return { error: 413 };
    try { body = JSON.parse(body); } catch { return { error: 400 }; }
  }
  if (!isObject(body)) return { error: 400 };
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) return { error: 413 };
  if (Object.keys(body).some((key) => !TOP_KEYS.has(key))) return { error: 400 };
  return { body };
}

export default async function handler(req, res) {
  securityHeaders(res);
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ error: "forbidden" });
  if (!rateLimit(req, res, { key: "telegram", limit: 10, windowMs: 5 * 60 * 1000 })) return;
  if (!String(req.headers?.["content-type"] || "").toLowerCase().startsWith("application/json")) {
    return res.status(415).json({ error: "unsupported_media_type" });
  }
  const auth = await requireNeonAuth(req);
  if (!auth) return res.status(401).json({ error: "unauthorized" });

  const { token: botToken, chatId, detail } = getTelegramConfig();
  if (detail) {
    return res.status(503).json({ error: "telegram_not_configured", detail });
  }

  const parsed = parseBody(req);
  if (parsed.error) {
    return res.status(parsed.error).json({
      error: parsed.error === 413 ? "payload_too_large" : "invalid_payload",
    });
  }
  const title = cleanText(parsed.body.title, 120);
  const message = parsed.body.message === undefined
    ? "" : cleanText(parsed.body.message, 3000);
  if (!title || message === null) {
    return res.status(400).json({ error: "invalid_payload" });
  }

  const text = `🚨 <b>${escapeHtml(title)}</b>${message ? `\n\n${escapeHtml(message)}` : ""}`;
  const result = await sendTelegramMessage(botToken, chatId, text);
  if (!result.ok) {
    return res.status(502).json({ error: "telegram_unavailable", detail: result.detail });
  }
  return res.status(200).json({ ok: true });
}
