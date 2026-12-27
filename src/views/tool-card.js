// Card de ferramenta e abertura (extraído do main.js).
// Card profissional consistente com Projetos: logo/iniciais com cor
// derivada do nome, badges (categoria/custom/login/SaaS), ações e uso.
// O segundo parâmetro opcional é o termo de busca para destaque
// (<mark>) em nome/descrição/tags; chamadas antigas map(toolCard)
// passam o índice, por isso só string é aceita.
import { findTool } from "../modules/tools-cockpit.js?v=5.71.0";
import { esc } from "../lib/dom.js?v=5.71.0";
import { moneyValue } from "../lib/format.js?v=5.71.0";
import { saveSettings } from "../services/neon.js?v=5.71.0";

const ACCENTS = { a: "aáàâãä", e: "eéèêë", i: "iíìîï", o: "oóòôõö", u: "uúùûü", c: "cç", n: "nñ" };
function highlight(text, query) {
  const safe = esc(text || "");
  if (!query || typeof query !== "string") return safe;
  const tokens = query.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/\s+/).filter(x => x.length > 1);
  if (!tokens.length) return safe;
  const pattern = tokens.map(tok => tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").split("").map(ch => ACCENTS[ch] ? `[${ACCENTS[ch]}]` : ch).join("")).join("|");
  try { return safe.replace(new RegExp(`(${pattern})`, "gi"), "<mark>$1</mark>"); } catch { return safe; }
}
function hue(name) { let h = 0; for (const ch of String(name || "")) h = (h * 31 + ch.codePointAt(0)) % 360; return h; }
function initials(t) {
  const icon = String(t.icon || "").trim();
  if (icon && icon.length <= 3 && !/^(https?:|data:)/i.test(icon)) return icon.toUpperCase();
  return String(t.name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?";
}
function logoHtml(t) {
  const icon = String(t.icon || "").trim();
  if (/^(https:\/\/|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(icon)) {
    return `<span class="tool-logo"><img src="${esc(icon)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>`;
  }
  return `<span class="tool-logo tool-logo--initials" style="--tool-hue:${hue(t.name)}" aria-hidden="true">${esc(initials(t))}</span>`;
}
const isCustom = t => t.kind === "custom_link" || t.kind === "internal_system";

export function createToolCard(ctx) {
  const { state, store, queueCloudSync } = ctx;
  function toolCard(t, query) {
    const uses = state.usage[t.id] || 0, fav = state.favorites.has(t.id), tags = (t.tags || []).slice(0, 3);
    const recent = state.recent.includes(t.id);
    const saas = t.saasCost != null && t.currency && t.billingCycle && t.billingCycle !== "none"
      ? moneyValue(t.billingCycle === "annual" ? t.saasCost / 12 : t.saasCost, t.currency) + "/mês" : "";
    return `<article class="card tool-card${fav ? " tool-card--fav" : ""}" data-open="${esc(t.id)}" tabindex="0" role="button" aria-label="Abrir ${esc(t.name)}">
      <div class="tool-card-top">${logoHtml(t)}
        <div class="tool-card-title"><h3>${highlight(t.name, query)}</h3>
          <div class="tool-badges"><span class="tool-badge">${esc(t.category)}</span>${isCustom(t) ? `<span class="tool-badge tool-badge--custom">${t.kind === "internal_system" ? "Sistema interno" : "Personalizada"}</span>` : ""}${t.loginUrl ? `<span class="tool-badge">Com login</span>` : ""}${saas ? `<span class="tool-badge tool-badge--saas">${esc(saas)}</span>` : ""}</div>
        </div>
        <button class="fav ${fav ? "on" : ""}" data-fav="${esc(t.id)}" aria-label="${fav ? "Remover dos favoritos" : "Adicionar aos favoritos"}" aria-pressed="${fav}">★</button>
      </div>
      <p>${highlight(t.description || "Sem descrição.", query)}</p>
      ${tags.length ? `<div class="tool-tags">${tags.map(x => `<span>#${highlight(x.name || x.slug, query)}</span>`).join("")}</div>` : ""}
      <div class="tool-quick-actions">
        <button data-tool-action="launch" data-tool-id="${esc(t.id)}" ${t.launchUrl || t.url ? "" : "disabled"}>Abrir</button>
        <button data-tool-action="login" data-tool-id="${esc(t.id)}" ${t.loginUrl ? "" : "disabled"}>Copiar login</button>
        <button data-tool-action="notes" data-tool-id="${esc(t.id)}">Notas</button>
        ${isCustom(t) ? `<button class="tool-edit-btn" data-tool-edit="${esc(t.id)}" title="Editar ferramenta">Editar</button>` : ""}
      </div>
      <div class="tool-card-foot"><small class="tool-usage">${uses ? `${uses} ${uses === 1 ? "acesso" : "acessos"}` : "Novo"}${recent ? " · recente" : ""}</small><span class="tool-open">Abrir <b>↗</b></span></div>
    </article>`;
  }
  function openTool(id) {
    const t = findTool(id); if (!t) return;
    state.recent = [id, ...state.recent.filter(x => x !== id)].slice(0, 12);
    state.usage[id] = (state.usage[id] || 0) + 1;
    store.set("td:recent", state.recent); store.set("td:usage", state.usage);
    state.settings.recentTools = state.recent; store.set("td:settings", state.settings);
    if (state.session) saveSettings(state.settings).catch(() => store.set("td:sync:pending", true));
    queueCloudSync();
    if (t.launchUrl || t.url) window.open(t.launchUrl || t.url, "_blank", "noopener,noreferrer");
  }
  return { toolCard, openTool };
}
