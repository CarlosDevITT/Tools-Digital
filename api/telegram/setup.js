// Vercel serverless endpoint: ativa os comandos do bot do Telegram
// chamando setWebhook apontando para /api/telegram/webhook deste
// deploy, com o secret derivado de token+chat id. Assim o Carlos ativa
// com um clique em Configurações → Alertas, sem colar token em URL.
//
// Segurança (mesmo padrão do alert): login Neon Auth, POST only,
// same-origin, rate limit. Retorna só ok/detail genérico — token,
// chat id e secret nunca aparecem na resposta.
import { rateLimit, requireNeonAuth, sameOrigin, securityHeaders } from "../_lib/security.js";
import { getTelegramConfig, telegramApi, webhookSecret } from "../_lib/telegram.js";

const WEBHOOK_URL = "https://tools-digital.vercel.app/api/telegram/webhook";

export default async function handler(req, res) {
  securityHeaders(res);
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ error: "forbidden" });
  if (!rateLimit(req, res, { key: "telegram-setup", limit: 5, windowMs: 5 * 60 * 1000 })) return;
  const auth = await requireNeonAuth(req);
  if (!auth) return res.status(401).json({ error: "unauthorized" });

  const { token, chatId, detail } = getTelegramConfig();
  if (detail) {
    return res.status(503).json({ error: "telegram_not_configured", detail });
  }

  const result = await telegramApi(token, "setWebhook", {
    url: WEBHOOK_URL,
    secret_token: webhookSecret(token, chatId),
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: true,
  });
  if (!result.ok) {
    return res.status(502).json({ error: "telegram_unavailable", detail: result.detail });
  }
  return res.status(200).json({ ok: true });
}
