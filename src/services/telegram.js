// Alertas no Telegram — cliente.
// O navegador chama a função serverless própria (/api/telegram/alert)
// com o token fresco da sessão do Neon Auth; o token do bot nunca passa
// pelo frontend. Sem a função no deploy (ex.: GitHub Pages) ou sem as
// variáveis configuradas, retorna { ok:false, configured:false } sem
// quebrar nada. Gatilhos automáticos falham em silêncio (console.warn);
// só o teste manual em Configurações mostra o resultado.
import { getFreshAuthToken } from "./neon.js?v=5.73.2";
import { money } from "../lib/format.js?v=5.73.2";

// Preferências em state.settings.telegram (sincronizam com a conta).
// Lidas do cache local para os gatilhos não dependerem de ctx.
export function telegramPrefs() {
  try {
    const settings = JSON.parse(localStorage.getItem("td:settings") || "{}");
    const prefs = settings?.telegram && typeof settings.telegram === "object"
      ? settings.telegram : {};
    return {
      fixedBills: prefs.fixedBills !== false,
      serviceOrders: prefs.serviceOrders !== false,
    };
  } catch {
    return { fixedBills: true, serviceOrders: true };
  }
}

export async function sendTelegramAlert(title, message, { manual = false } = {}) {
  const fail = (error, configured, detail) => {
    if (!manual) console.warn("Telegram:", error, detail || "");
    return { ok: false, error, configured, detail };
  };
  try {
    const token = await getFreshAuthToken();
    if (!token) return fail("unauthorized", undefined);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let r;
    try {
      r = await fetch("/api/telegram/alert", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify({ title, message }),
      });
    } finally {
      clearTimeout(timer);
    }
    if (r.ok) return { ok: true, configured: true };
    // 404 = função não existe neste deploy (hospedagem só estática);
    // 503 = função existe, variáveis do Telegram não configuradas.
    // O detail (token_missing/token_format/chat_id_missing/chat_id_format)
    // diz qual variável corrigir, sem expor valor nenhum.
    if (r.status === 404 || r.status === 503) {
      const data = await r.json().catch(() => null);
      return fail("not_configured", false, data?.detail);
    }
    // 502 = variáveis em formato válido, mas o Telegram recusou o envio.
    // O detail genérico (telegram_unauthorized, telegram_chat_not_found,
    // telegram_bot_blocked, telegram_bad_request, telegram_unavailable)
    // diz o que corrigir sem expor token/chat id.
    if (r.status === 502) {
      const data = await r.json().catch(() => null);
      return fail("telegram_rejected", true, data?.detail);
    }
    return fail("unavailable_" + r.status, undefined);
  } catch {
    return fail("network", undefined);
  }
}

// Ativa os comandos do bot (/status, /projetos, /relatorio, /ajuda):
// a função serverless chama setWebhook no Telegram com o secret
// derivado das variáveis do deploy — o token nunca passa por aqui.
export async function setupTelegramWebhook() {
  try {
    const token = await getFreshAuthToken();
    if (!token) return { ok: false, error: "unauthorized" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    let r;
    try {
      r = await fetch("/api/telegram/setup", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: "{}",
      });
    } finally {
      clearTimeout(timer);
    }
    if (r.ok) return { ok: true, configured: true };
    const data = await r.json().catch(() => null);
    if (r.status === 404 || r.status === 503) {
      return { ok: false, error: "not_configured", configured: false, detail: data?.detail };
    }
    if (r.status === 502) {
      return { ok: false, error: "telegram_rejected", configured: true, detail: data?.detail };
    }
    return { ok: false, error: "unavailable_" + r.status };
  } catch {
    return { ok: false, error: "network" };
  }
}

// Gatilho: boot logado, no máximo 1 resumo por dia neste aparelho.
// Contas fixas não pagas vencidas ou vencendo em até 3 dias.
export async function maybeAlertFixedBills(transactions) {
  if (!telegramPrefs().fixedBills) return;
  const today = new Date();
  const dayKey = today.getFullYear() + "-"
    + String(today.getMonth() + 1).padStart(2, "0") + "-"
    + String(today.getDate()).padStart(2, "0");
  let last = null;
  try { last = localStorage.getItem("td:telegram:fixed-bills:last"); } catch {}
  if (last === dayKey) return;

  const startOfToday = new Date(today).setHours(0, 0, 0, 0);
  const limit = startOfToday + 3 * 864e5;
  const bills = (transactions || [])
    .filter((t) => t?.metadata?.fixedBill === true && t.status !== "paid" && t.dueOn
      && (t.financeScope || "personal") === "personal")
    .map((t) => ({ ...t, due: new Date(t.dueOn + "T12:00:00").getTime() }))
    .filter((t) => Number.isFinite(t.due) && t.due <= limit)
    .sort((a, b) => a.due - b.due);
  if (!bills.length) return;

  const when = (due) => {
    const days = Math.round((new Date(due).setHours(0, 0, 0, 0) - startOfToday) / 864e5);
    if (days === 0) return "vence hoje";
    if (days === 1) return "vence amanhã";
    if (days > 1) return `vence em ${days} dias`;
    return days === -1 ? "vencida ontem" : `vencida há ${-days} dias`;
  };
  const shown = bills.slice(0, 10);
  const total = bills.reduce((sum, t) => sum + Math.abs(t.amount || 0), 0);
  const lines = shown.map((t) =>
    `• ${t.description || "Conta fixa"} — ${money(Math.abs(t.amount || 0))} — ${when(t.due)} (${new Date(t.due).toLocaleDateString("pt-BR")})`);
  if (bills.length > shown.length) lines.push(`…e mais ${bills.length - shown.length}`);
  lines.push("", `Total pendente: ${money(total)}`);

  const result = await sendTelegramAlert(
    bills.length === 1 ? "Conta fixa vencendo" : `${bills.length} contas fixas vencendo`,
    lines.join("\n"),
  );
  // Marca o dia no sucesso e também quando não está configurado, para
  // não tentar de novo a cada abertura; erro transitório tenta no
  // próximo boot.
  if (result.ok || result.configured === false) {
    try { localStorage.setItem("td:telegram:fixed-bills:last", dayKey); } catch {}
  }
}

// Gatilho: nova Ordem de Serviço criada (não edição).
export function alertNewServiceOrder(order) {
  if (!telegramPrefs().serviceOrders) return;
  const lines = [
    `Cliente: ${order?.customerName || "—"}`,
    `Equipamento: ${order?.equipment || "—"}`,
  ];
  if (order?.problem) lines.push(`Problema: ${String(order.problem).slice(0, 300)}`);
  sendTelegramAlert("Nova Ordem de Serviço", lines.join("\n")).catch(() => {});
}
