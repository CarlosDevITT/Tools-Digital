// Helpers compartilhados do Telegram (alertas, webhook de comandos e
// ativação). O token do bot e o chat id vivem SÓ nas variáveis de
// ambiente do deploy (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) — nunca no
// frontend, nunca no repositório, nunca em resposta ou log.
import { createHash, timingSafeEqual } from "node:crypto";

export const escapeHtml = (value) => String(value ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

// Normaliza sujeira comum de colagem nas variáveis do deploy: aspas ao
// redor, espaços/quebras nas pontas (e internos no token), prefixo
// "bot" colado, "NOME=valor" e até a URL do getUpdates com o token
// dentro. Nunca devolve valor para fora: o detail diz só QUAL variável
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

// Formato esperado: token "<id>:<segredo>" do BotFather e chat id
// numérico (negativo em grupos). Fora disso, detail genérico em vez de
// montar URL com valor estranho.
export function getTelegramConfig() {
  const token = normalizeToken(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = normalizeChatId(process.env.TELEGRAM_CHAT_ID);
  const detail = !token ? "token_missing"
    : !/^\d+:[A-Za-z0-9_-]{20,}$/.test(token) ? "token_format"
    : !chatId ? "chat_id_missing"
    : !/^-?\d+$/.test(chatId) ? "chat_id_format"
    : null;
  return { token, chatId, detail };
}

// Mapeia o erro do Telegram para um detail genérico e seguro. A
// description bruta nunca sai daqui (pode citar chat/token).
export function telegramErrorDetail(status, data) {
  const code = Number(data?.error_code) || status;
  const description = String(data?.description || "").toLowerCase();
  return code === 401 ? "telegram_unauthorized"
    : code === 403 || description.includes("blocked") ? "telegram_bot_blocked"
    : code === 400 && (description.includes("chat not found")
      || description.includes("can't initiate")
      || description.includes("bot was kicked")) ? "telegram_chat_not_found"
    : code === 400 ? "telegram_bad_request"
    : "telegram_unavailable";
}

// Chamada genérica à Bot API. Retorna { ok, detail } sem expor nada.
export async function telegramApi(token, method, payload, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || data?.ok !== true) {
      return { ok: false, detail: telegramErrorDetail(r.status, data) };
    }
    return { ok: true };
  } catch {
    return { ok: false, detail: "telegram_unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

export function sendTelegramMessage(token, chatId, text, { replyMarkup, disablePreview = false } = {}) {
  return telegramApi(token, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    ...(disablePreview ? { disable_web_page_preview: true } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

// Secret do webhook derivado das próprias credenciais: quem não tem
// token+chat id não consegue forjar o header, e nada novo precisa ser
// cadastrado no deploy. Nunca é exposto em resposta/log — só vai no
// setWebhook (servidor -> Telegram) e volta no header das chamadas.
export function webhookSecret(token, chatId) {
  return createHash("sha256")
    .update(`tools-digital-telegram-webhook:${token}:${chatId}`)
    .digest("hex");
}

export function secretMatches(received, expected) {
  const a = Buffer.from(String(received || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}
