// Vercel serverless endpoint: alertas no Telegram (contas fixas, OS nova).
// O token do bot e o chat id vivem SÓ nas variáveis de ambiente do
// deploy (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) — nunca no frontend,
// nunca no repositório, nunca na resposta ou em log.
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

const MAX_BODY_BYTES = 8 * 1024;
const TOP_KEYS = new Set(["title", "message"]);

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const cleanText = (value, max) =>
  typeof value === "string" && value.length <= max ? value.trim() : null;
const escapeHtml = (value) => value
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;");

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

  // Normaliza sujeira comum de colagem nas variáveis do deploy:
  // aspas ao redor, espaços/quebras nas pontas (e internos no token),
  // prefixo "bot" colado, "NOME=valor" e até a URL do getUpdates com o
  // token dentro. Nunca devolve valor: o detail diz só QUAL variável
  // está inválida, em termos genéricos.
  const unquote = (value) => {
    let v = String(value || "").trim();
    while (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
      v = v.slice(1, -1).trim();
    }
    return v;
  };
  const normalizeToken = (value) => {
    let v = unquote(value).replace(/\s+/g, "");
    v = v.replace(/^TELEGRAM_BOT_TOKEN=/i, "");
    v = unquote(v);
    const found = v.match(/\d+:[A-Za-z0-9_-]{20,}/);
    if (found) return found[0];
    return v.replace(/^bot(?=\d)/i, "");
  };
  const normalizeChatId = (value) => {
    let v = unquote(value).replace(/\s+/g, "");
    v = v.replace(/^TELEGRAM_CHAT_ID=/i, "");
    v = unquote(v);
    const found = v.match(/-?\d+/);
    return found && /^[^\d-]*-?\d+[^\d]*$/.test(v) ? found[0] : v;
  };
  const botToken = normalizeToken(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = normalizeChatId(process.env.TELEGRAM_CHAT_ID);
  // Formato esperado: token "<id>:<segredo>" do BotFather e chat id
  // numérico (negativo em grupos). Fora disso, trata como não configurado
  // em vez de montar URL com valor estranho.
  const detail = !botToken ? "token_missing"
    : !/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken) ? "token_format"
    : !chatId ? "chat_id_missing"
    : !/^-?\d+$/.test(chatId) ? "chat_id_format"
    : null;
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const r = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || data?.ok !== true) {
      // Mapeia o erro do Telegram para um detail genérico e seguro.
      // A description bruta nunca sai daqui (pode citar chat/token).
      const code = Number(data?.error_code) || r.status;
      const description = String(data?.description || "").toLowerCase();
      const detail = code === 401 ? "telegram_unauthorized"
        : code === 403 || description.includes("blocked") ? "telegram_bot_blocked"
        : code === 400 && (description.includes("chat not found")
          || description.includes("can't initiate")
          || description.includes("bot was kicked")) ? "telegram_chat_not_found"
        : code === 400 ? "telegram_bad_request"
        : "telegram_unavailable";
      return res.status(502).json({ error: "telegram_unavailable", detail });
    }
    return res.status(200).json({ ok: true });
  } catch {
    return res.status(502).json({ error: "telegram_unavailable", detail: "telegram_unavailable" });
  } finally {
    clearTimeout(timer);
  }
}
