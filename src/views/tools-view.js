// Tela de Ferramentas — simples (v5.75.1): título + resumo em uma
// linha, atalhos compactos das operações (Stacks, KB, SOPs, Links,
// Cofre, OS — abrem diálogos), busca/filtros, recentes/favoritas e
// grade. Sem cockpit operacional nem indicadores duplicados.
// Repintura só da grade; preferências em td:tools:prefs (local).
import { getTools, localToolSearch, monthlySaasTotals } from "../modules/tools-cockpit.js?v=5.75.1";
import { operationsShortcutsHtml } from "../modules/tools-operations.js?v=5.75.1";
import { customToolsButton } from "../modules/tools-custom.js?v=5.75.1";
import { esc, $, debounce } from "../lib/dom.js?v=5.75.1";
import { moneyValue } from "../lib/format.js?v=5.75.1";

const SORTS = [["relevance", "Relevância"], ["usage", "Mais usadas"], ["recent", "Recentes"], ["name", "Nome A–Z"]];
const isCustom = t => t.kind === "custom_link" || t.kind === "internal_system";

export function createToolsView(ctx) {
  const { state, store, tools, toolCard, openTool, getCategory, setCategory, getView, replaceCloudFavorites, refreshSyncPendingFlag, rebindToolCards } = ctx;
  const prefs = { sort: "relevance", group: false, fav: false, custom: false, login: false, ...(store.get("td:tools:prefs", {}) || {}) };
  let query = "", slashBound = false;
  const savePrefs = () => store.set("td:tools:prefs", prefs);
  const recentPos = () => new Map(state.recent.map((id, i) => [id, i]));

  function filteredTools(q) {
    const cat = getCategory();
    let list = q ? localToolSearch(q) : [...getTools()];
    if (cat === "Favoritos") list = list.filter(t => state.favorites.has(t.id));
    else if (cat === "Recentes") { const pos = recentPos(); list = list.filter(t => pos.has(t.id)); }
    else if (cat === "Mais usados") list = list.filter(t => (state.usage[t.id] || 0) > 0);
    else if (cat !== "Todos") list = list.filter(t => t.category === cat);
    if (prefs.fav) list = list.filter(t => state.favorites.has(t.id));
    if (prefs.custom) list = list.filter(isCustom);
    if (prefs.login) list = list.filter(t => t.loginUrl);
    const pos = recentPos(), byName = (a, b) => String(a.name).localeCompare(String(b.name), "pt-BR");
    if (prefs.sort === "name") list.sort(byName);
    else if (prefs.sort === "usage") list.sort((a, b) => (state.usage[b.id] || 0) - (state.usage[a.id] || 0) || byName(a, b));
    else if (prefs.sort === "recent" || cat === "Recentes") list.sort((a, b) => (pos.get(a.id) ?? 999) - (pos.get(b.id) ?? 999) || byName(a, b));
    else if (!q) list.sort((a, b) => (state.favorites.has(b.id) - state.favorites.has(a.id)) || (state.usage[b.id] || 0) - (state.usage[a.id] || 0) || (pos.get(a.id) ?? 999) - (pos.get(b.id) ?? 999) || byName(a, b));
    // Com busca e relevância, mantém a ordem de score do localToolSearch.
    return list;
  }

  const hasFilters = () => !!query || getCategory() !== "Todos" || prefs.fav || prefs.custom || prefs.login;
  function spotlightHtml() {
    if (hasFilters()) return "";
    const byId = new Map(getTools().map(t => [t.id, t]));
    const recent = state.recent.map(id => byId.get(id)).filter(Boolean).slice(0, 8);
    const favs = getTools().filter(t => state.favorites.has(t.id)).slice(0, 8);
    const row = (title, list) => list.length ? `<div class="tools-spotlight"><h3>${title}</h3><div class="tools-spotlight-row">${list.map(t => `<button class="tools-spotlight-item" data-open="${esc(t.id)}" title="Abrir ${esc(t.name)}"><span>${esc(String(t.icon || t.name || "?").slice(0, 2).toUpperCase())}</span>${esc(t.name)}</button>`).join("")}</div></div>` : "";
    return row("Recentes", recent) + row("Favoritas", favs);
  }
  function gridHtml(list) {
    if (!prefs.group) return `<div class="grid tools-grid">${list.map(t => toolCard(t, query)).join("")}</div>`;
    const groups = new Map();
    for (const t of list) { if (!groups.has(t.category)) groups.set(t.category, []); groups.get(t.category).push(t); }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR")).map(([cat, items]) =>
      `<section class="tools-group"><div class="tools-group-head"><h3>${esc(cat)}</h3><span>${items.length}</span></div><div class="grid tools-grid">${items.map(t => toolCard(t, query)).join("")}</div></section>`).join("");
  }
  function summaryHtml() {
    const all = getTools(), custom = all.filter(isCustom).length;
    const saas = Object.entries(monthlySaasTotals());
    const parts = [`${all.length} ferramentas`, `${custom} personalizadas`];
    if (saas.length) parts.push("SaaS " + saas.map(([c, v]) => moneyValue(v, c)).join(" + ") + "/mês");
    return parts.join(" · ");
  }
  function toolsView() {
    const cats = ["Todos", "Favoritos", "Recentes", "Mais usados", ...new Set(tools.map(t => t.category))];
    const counts = new Map(); for (const t of getTools()) counts.set(t.category, (counts.get(t.category) || 0) + 1);
    const list = filteredTools(query);
    const toggle = (key, label) => `<button type="button" class="chip tools-toggle${prefs[key] ? " active" : ""}" data-tools-toggle="${key}" aria-pressed="${prefs[key]}">${label}</button>`;
    return `<div class="tools-head"><div><h1>Ferramentas</h1><p class="tools-summary">${esc(summaryHtml())}</p></div>${customToolsButton()}</div>
    ${operationsShortcutsHtml()}
    <div class="tools-control-panel">
      <div class="tool-search-wrap"><span>⌕</span><input class="search" id="toolSearch" placeholder="Buscar nome, descrição, categoria ou tag..." autocomplete="off" value="${esc(query)}"><kbd>/</kbd></div>
      <div class="filters tools-filter-row">${cats.map(c => `<button class="chip ${c === getCategory() ? "active" : ""}" data-cat="${esc(c)}">${esc(c)}${counts.has(c) ? ` <small>${counts.get(c)}</small>` : ""}</button>`).join("")}</div>
      <div class="tools-control-row">
        <label class="tools-sort">Ordenar <select id="toolSort">${SORTS.map(([v, l]) => `<option value="${v}" ${prefs.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        ${toggle("fav", "★ Só favoritas")}${toggle("custom", "Personalizadas")}${toggle("login", "Com login")}${toggle("group", "Agrupar por categoria")}
      </div>
    </div>
    <div id="toolsSpotlight">${spotlightHtml()}</div>
    <div class="tool-result-head"><div><strong id="toolCount">${list.length}</strong><span> de ${getTools().length} ferramentas</span><span id="toolFilterSummary"></span></div><button id="clearToolFilters" ${hasFilters() ? "" : "hidden"}>Limpar filtros</button></div>
    <div id="toolGrid">${gridHtml(list)}</div>
    <div class="tools-empty" id="toolsEmpty" ${list.length ? "hidden" : ""}><strong>Nenhuma ferramenta encontrada</strong><p>Tente outro termo ou limpe os filtros.</p><button class="primary" id="emptyClearTools">Limpar filtros</button></div>`;
  }

  function paintTools() {
    const grid = $("#toolGrid"); if (!grid) return;
    const list = filteredTools(query);
    grid.innerHTML = gridHtml(list);
    $("#toolCount").textContent = list.length;
    $("#toolsEmpty").hidden = !!list.length;
    const spot = $("#toolsSpotlight"); if (spot) spot.innerHTML = spotlightHtml();
    const clear = $("#clearToolFilters"); if (clear) clear.hidden = !hasFilters();
    const summary = $("#toolFilterSummary");
    if (summary) {
      const parts = [query && `“${query}”`, getCategory() !== "Todos" && getCategory(), prefs.fav && "favoritas", prefs.custom && "personalizadas", prefs.login && "com login"].filter(Boolean);
      summary.textContent = parts.length ? " · " + parts.join(" · ") : "";
    }
    document.querySelectorAll("[data-cat]").forEach(b => b.classList.toggle("active", b.dataset.cat === getCategory()));
    document.querySelectorAll("[data-tools-toggle]").forEach(b => { const on = !!prefs[b.dataset.toolsToggle]; b.classList.toggle("active", on); b.setAttribute("aria-pressed", on); });
    rebindToolCards?.();
  }
  function clearFilters() {
    query = ""; setCategory("Todos");
    prefs.fav = prefs.custom = prefs.login = prefs.group = false; prefs.sort = "relevance"; savePrefs();
    const input = $("#toolSearch"); if (input) input.value = "";
    const sort = $("#toolSort"); if (sort) sort.value = "relevance";
    paintTools();
  }

  function bindTools() {
    const viewEl = $("#view"); if (!viewEl) return;
    viewEl.onclick = e => {
      const fav = e.target.closest("[data-fav]");
      if (fav) {
        e.stopPropagation();
        const id = fav.dataset.fav;
        state.favorites.has(id) ? state.favorites.delete(id) : state.favorites.add(id);
        store.set("td:favorites", [...state.favorites]); store.set("td:sync:pending", true);
        replaceCloudFavorites([...state.favorites]).then(() => refreshSyncPendingFlag()).catch(err => { console.warn("Favorite sync:", err); store.set("td:sync:pending", true); });
        paintTools();
        return;
      }
      const toggleBtn = e.target.closest("[data-tools-toggle]");
      if (toggleBtn) { const key = toggleBtn.dataset.toolsToggle; prefs[key] = !prefs[key]; savePrefs(); paintTools(); return; }
      const cat = e.target.closest("[data-cat]");
      if (cat) { setCategory(cat.dataset.cat); paintTools(); return; }
      if (e.target.closest("#clearToolFilters") || e.target.closest("#emptyClearTools")) return clearFilters();
      const card = e.target.closest("[data-open]");
      if (card && (!e.target.closest("button") || e.target.closest("button") === card)) openTool(card.dataset.open);
    };
    viewEl.onkeydown = e => {
      const card = e.target.closest("[data-open]");
      if (card && (e.key === "Enter" || e.key === " ") && (!e.target.closest("button") || e.target.closest("button") === card)) { e.preventDefault(); openTool(card.dataset.open); }
    };
    const toolSearch = $("#toolSearch");
    toolSearch?.addEventListener("input", debounce(() => { query = toolSearch.value.trim(); paintTools(); }, 120));
    $("#toolSort")?.addEventListener("change", e => { prefs.sort = e.target.value; savePrefs(); paintTools(); });
    if (!slashBound) { slashBound = true; document.addEventListener("keydown", e => {
      if (getView() === "tools" && e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)) { e.preventDefault(); $("#toolSearch")?.focus(); }
    }); }
    paintTools();
  }
  return { toolsView, filteredTools, bindTools };
}
