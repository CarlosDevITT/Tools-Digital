// Utilitários de formatação/identificação compartilhados (Lote 2 — centralização).
// Substituem as cópias locais de money/uid/monthKey/download dos módulos.

// Valor em CENTAVOS -> BRL. Comportamento das cópias de
// finance.js (visão geral/contas fixas): Number(v || 0) / 100.
// (A cópia do main.js era v/100 sem guarda: undefined/NaN virava "R$ NaN";
// agora vira R$ 0,00.)
export function money(cents) {
  return (Number(cents || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// Valor DIRETO (não centavos) -> moeda. Era o money() de
// tools-service-orders (BRL) e de tools-dashboard (moeda variável,
// assinatura money(currency, value) — aqui a ordem é (value, currency)).
export function moneyValue(value, currency = "BRL") {
  return Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: currency || "BRL" });
}

// ID único. Fallback sem crypto.randomUUID usa o formato que já existia em
// ai-operations (base36); o de flow-tools era Date.now()+"-"+hex — só o
// formato do fallback muda, continua string única.
export function uid() {
  return crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);
}

// "YYYY-MM" a partir de timestamp/data. Sem valor, usa agora — comportamento
// que já existia na visão geral do financeiro (a cópia do main.js gerava
// "NaN-NaN" para timestamp ausente).
export function monthKey(timestamp) {
  const date = new Date(timestamp || Date.now());
  return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
}

// Download de Blob ou de URL (string) com nome de arquivo.
// Unifica flow-tools download(blob, name), main.js downloadFile(name,
// content, type) e o download por URL do image-converter.
export function download(target, name) {
  const isBlob = target instanceof Blob;
  const url = isBlob ? URL.createObjectURL(target) : target;
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  if (isBlob) setTimeout(() => URL.revokeObjectURL(url), 1000);
}
