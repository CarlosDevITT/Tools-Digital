// Projetos (Lote 7) — painel simples conectado ao GitHub do Carlos.
//
// O que mudou: a tela principal agora lista TODOS os repositórios de
// github.com/CarlosDevITT (busca, filtro por linguagem/visibilidade,
// recentes em carrossel Swiper), vindos de /api/github/repos (função
// serverless; com GITHUB_TOKEN no servidor inclui os privados) ou, se a
// função não existir no deploy, direto da API pública do GitHub.
//
// O que foi preservado (dados e contratos, sem exceção):
// - Projetos locais do Neon (state.cloudProjects) continuam existindo:
//   seção "Projetos locais" no fim da tela, com criar/editar/excluir
//   pelos mesmos callbacks do main e o mesmo formato salvo (inclusive o
//   metadata links.__project2, que o diálogo simplificado não apaga).
// - projectSource(state) segue alimentando o dashboard.
// - Os projetos fixos (Diamond Game, Ignite, States) viram "Destaques".
//
// Saiu da UI antiga: KPIs, progresso/roadmap/bloqueio/próximo passo nos
// cards, filtros por status/bloqueio/produção, alternância grade/lista e
// o diálogo de detalhes. Os dados disso continuam no Neon, intactos.
import { dialog, alertError, toast, showValidationMessage } from "../lib/alerts.js?v=5.64.0";
import { esc } from "../lib/dom.js?v=5.64.0";
import { enhanceSelect } from "../lib/forms.js?v=5.64.0";
import { initSwiper } from "../lib/data-ui.js?v=5.64.0";

const OWNER = "CarlosDevITT";
const CACHE_KEY = "td:github:repos";
const CACHE_TTL = 30 * 60 * 1000; // 30 min; "Atualizar" força busca nova

const statusLabel = {
  active: "Em desenvolvimento", paused: "Pausado", archived: "Arquivado",
  planning: "Planejamento", testing: "Testes", production: "Produção", done: "Concluído",
};

// ---------------------------------------------------------------------------
// Projetos locais (Neon) — contratos que main/dashboard já usam
// ---------------------------------------------------------------------------
const meta = (p) => {
  const raw = p?.links && typeof p.links === "object" && !Array.isArray(p.links) ? p.links.__project2 : null;
  return raw || {};
};
const linksOf = (p) => (Array.isArray(p?.links)
  ? p.links.filter((x) => Array.isArray(x))
  : Array.isArray(p?.links?.items) ? p.links.items : []);

export function normalizeProjects(items = []) {
  return items.map((project) => ({ ...project, links: linksOf(project), project2: meta(project) }));
}
export function projectSource(state) {
  return state.session ? normalizeProjects(state.cloudProjects) : [];
}

// Diálogo simples do projeto local. Edita nome/status/descrição/
// workspace/links e PRESERVA o metadata __project2 já salvo.
export async function project2Dialog(p, workspaces = []) {
  const opts = workspaces
    .map((w) => `<option value="${esc(w.id)}" ${p?.workspace_id === w.id ? "selected" : ""}>${esc(w.name)}</option>`)
    .join("");
  const r = await dialog({
    title: p ? "Editar projeto local" : "Novo projeto local",
    width: 640,
    html: `<div class="proj-form">
      <label><span class="project-field-label">Nome do projeto *</span>
        <input class="project-enhanced-field" id="cpName" value="${esc(p?.name || "")}" placeholder="Nome do projeto"></label>
      <label><span class="project-field-label">Status</span>
        <select class="project-enhanced-field" id="cpStatus">${Object.entries(statusLabel)
          .map(([k, v]) => `<option value="${k}" ${p?.status === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label><span class="project-field-label">Descrição</span>
        <textarea class="project-enhanced-field" id="cpDesc" maxlength="500">${esc(p?.description || "")}</textarea>
        <small class="project-description-counter"></small></label>
      <label><span class="project-field-label">Workspace</span>
        <select class="project-enhanced-field" id="cpWorkspace"><option value="">Sem workspace</option>${opts}</select></label>
      <label><span class="project-field-label">Links / ambientes</span>
        <textarea class="project-enhanced-field" id="cpLinks" placeholder="Nome | https://...">${esc(linksOf(p).map((x) => x.join(" | ")).join("\n"))}</textarea>
        <small class="project-field-hint">Um por linha, no formato Nome | URL.</small></label>
    </div>`,
    showCancelButton: true,
    confirmButtonText: "Salvar projeto",
    cancelButtonText: "Cancelar",
    didOpen: (popup) => {
      const description = popup.querySelector("#cpDesc");
      const counter = popup.querySelector(".project-description-counter");
      const updateCounter = () => {
        counter.textContent = description.value.length + "/500 caracteres";
        counter.classList.toggle("limit", description.value.length > 450);
      };
      description.addEventListener("input", updateCounter);
      updateCounter();
      popup.querySelector("#cpName")?.focus();
    },
    preConfirm: () => {
      const name = document.querySelector("#cpName").value.trim();
      if (!name) return showValidationMessage("Informe o nome do projeto");
      const items = document.querySelector("#cpLinks").value.split("\n")
        .map((x) => x.split("|").map((y) => y.trim()))
        .filter((x) => x[0] && x[1]);
      return {
        name,
        description: document.querySelector("#cpDesc").value.trim(),
        status: document.querySelector("#cpStatus").value,
        workspace_id: document.querySelector("#cpWorkspace").value || null,
        links: { items, __project2: meta(p) },
      };
    },
  });
  return r.isConfirmed ? r.value : null;
}

// ---------------------------------------------------------------------------
// Repositórios do GitHub — busca, cache e normalização
// ---------------------------------------------------------------------------
let repos = null; // lista normalizada em memória (null = ainda não buscou)
let reposSource = ""; // "servidor" | "público" | "cache"
let loadingPromise = null;
let recentPaintedFor = null; // lista já montada no carrossel
const filters = { q: "", language: "", visibility: "all" };

function normalizeRepo(r) {
  // Aceita o formato enxuto de /api/github/repos e o cru da API pública.
  return {
    name: r.name || "",
    description: r.description || "",
    language: r.language || "",
    private: !!r.private,
    archived: !!r.archived,
    fork: !!r.fork,
    stars: r.stars ?? r.stargazers_count ?? 0,
    forks: r.forks ?? r.forks_count ?? 0,
    openIssues: r.openIssues ?? r.open_issues_count ?? 0,
    updatedAt: r.updatedAt || r.updated_at || "",
    htmlUrl: r.htmlUrl || r.html_url || "",
    homepage: r.homepage || "",
    defaultBranch: r.defaultBranch || r.default_branch || "",
    topics: Array.isArray(r.topics) ? r.topics : [],
  };
}

function readCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (raw && Array.isArray(raw.repos)) return raw;
  } catch { /* cache ilegível: ignora */ }
  return null;
}
function writeCache(list, source) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), source, repos: list }));
  } catch { /* sem espaço/sem permissão: segue sem cache */ }
}

async function fetchJson(url) {
  const r = await fetch(url, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("http_" + r.status);
  const data = await r.json();
  if (!Array.isArray(data)) throw new Error("resposta_invalida");
  return data;
}

async function fetchRepos() {
  try {
    // Função serverless do próprio deploy (inclui privados com token).
    return { list: (await fetchJson("/api/github/repos")).map(normalizeRepo), source: "servidor" };
  } catch {
    // Deploy sem a função (ex.: hospedagem só estática): API pública,
    // só repositórios públicos e com rate limit de 60 req/h por IP.
    const url = `https://api.github.com/users/${OWNER}/repos?per_page=100&sort=updated&direction=desc`;
    return { list: (await fetchJson(url)).map(normalizeRepo), source: "público" };
  }
}

// Carrega (cache fresco -> memória -> rede). Retorna {ok, stale}.
async function loadRepos(force = false) {
  if (!force && repos) return { ok: true, stale: false };
  const cache = readCache();
  if (!force && cache && Date.now() - cache.at < CACHE_TTL) {
    repos = cache.repos.map(normalizeRepo);
    reposSource = cache.source || "cache";
    return { ok: true, stale: false };
  }
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    try {
      const { list, source } = await fetchRepos();
      repos = list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      reposSource = source;
      writeCache(repos, source);
      return { ok: true, stale: false };
    } catch {
      if (cache) { // rede fora: mostra o cache velho em vez de tela vazia
        repos = cache.repos.map(normalizeRepo);
        reposSource = "cache";
        return { ok: true, stale: true };
      }
      return { ok: false, stale: false };
    } finally {
      loadingPromise = null;
    }
  })();
  return loadingPromise;
}

// ---------------------------------------------------------------------------
// Apresentação
// ---------------------------------------------------------------------------
const LANG_COLORS = {
  JavaScript: "#f1e05a", TypeScript: "#3178c6", HTML: "#e34c26", CSS: "#663399",
  Python: "#3572A5", Java: "#b07219", PHP: "#4F5D95", "C#": "#178600",
  "C++": "#f34b7d", C: "#555555", Go: "#00ADD8", Rust: "#dea584",
  Dart: "#00B4AB", Kotlin: "#A97BFF", Swift: "#F05138", Ruby: "#701516",
  Shell: "#89e051", SQL: "#e38c00", PLpgSQL: "#336790", Vue: "#41b883",
  Svelte: "#ff3e00", Astro: "#ff5a03", MDX: "#fcb32c", Dockerfile: "#384d54",
};
const langColor = (lang) => LANG_COLORS[lang] || "var(--muted)";

function safeUrl(url) {
  try {
    const u = new URL(String(url || ""));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
  } catch { return ""; }
}

function updatedLabel(iso) {
  const t = Date.parse(iso || "");
  if (!t) return "";
  const diff = t - Date.now();
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });
  const units = [["year", 365 * 864e5], ["month", 30 * 864e5], ["week", 7 * 864e5],
    ["day", 864e5], ["hour", 36e5], ["minute", 6e4]];
  for (const [unit, ms] of units) {
    if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  }
  return "agora há pouco";
}

function repoCard(r) {
  const site = safeUrl(r.homepage);
  const badge = r.archived
    ? '<span class="proj-badge proj-badge--archived">Arquivado</span>'
    : r.private
      ? '<span class="proj-badge proj-badge--private">Privado</span>'
      : '<span class="proj-badge">Público</span>';
  return `<article class="proj-card">
    <div class="proj-card-head">
      <h3>${esc(r.name)}</h3>${badge}${r.fork ? '<span class="proj-badge">Fork</span>' : ""}
    </div>
    <p class="proj-desc">${esc(r.description || "Sem descrição no GitHub.")}</p>
    ${r.topics.length ? `<div class="proj-topics">${r.topics.slice(0, 4).map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="proj-meta">
      ${r.language ? `<span><i class="proj-lang-dot" style="background:${esc(langColor(r.language))}"></i>${esc(r.language)}</span>` : ""}
      <span title="Stars">★ ${r.stars}</span>
      <span title="Forks">⑂ ${r.forks}</span>
      <span title="Issues abertas">◎ ${r.openIssues}</span>
      ${r.updatedAt ? `<span title="${esc(new Date(r.updatedAt).toLocaleString("pt-BR"))}">atualizado ${esc(updatedLabel(r.updatedAt))}</span>` : ""}
    </div>
    <div class="proj-card-foot">
      <a class="btn proj-btn" href="${esc(safeUrl(r.htmlUrl))}" target="_blank" rel="noopener noreferrer">Abrir no GitHub ↗</a>
      ${site ? `<a class="btn proj-btn" href="${esc(site)}" target="_blank" rel="noopener noreferrer">Site ↗</a>` : ""}
    </div>
  </article>`;
}

function recentSlide(r) {
  return `<div class="swiper-slide proj-slide">
    <a class="proj-recent" href="${esc(safeUrl(r.htmlUrl))}" target="_blank" rel="noopener noreferrer">
      <strong>${esc(r.name)}</strong>
      <span>${r.language ? `<i class="proj-lang-dot" style="background:${esc(langColor(r.language))}"></i>${esc(r.language)} · ` : ""}${esc(updatedLabel(r.updatedAt))}</span>
      <small>${esc(r.description || "Sem descrição no GitHub.")}</small>
    </a>
  </div>`;
}

function featuredHtml(featured = []) {
  if (!featured.length) return "";
  return `<section class="proj-featured">
    <div class="proj-section-head"><h2>Destaques</h2></div>
    <div class="proj-featured-grid">${featured.map((p) => `
      <article class="proj-card proj-card--featured">
        <div class="proj-card-head"><h3>${esc(p.name)}</h3><span class="proj-badge">${esc(p.status || "")}</span></div>
        <p class="proj-desc">${esc(p.description || "")}</p>
        <div class="proj-card-foot">${(p.links || [])
          .filter((l) => Array.isArray(l) && safeUrl(l[1]))
          .map((l) => `<a class="btn proj-btn" href="${esc(safeUrl(l[1]))}" target="_blank" rel="noopener noreferrer">${esc(l[0])} ↗</a>`).join("")}
        </div>
      </article>`).join("")}
    </div>
  </section>`;
}

function localHtml(state) {
  const local = projectSource(state);
  return `<section class="proj-local">
    <div class="proj-section-head">
      <h2>Projetos locais</h2>
      <button class="btn proj-btn" data-account-project>＋ Novo projeto local</button>
    </div>
    <p class="proj-local-hint">Registros manuais salvos no Neon (não vêm do GitHub).</p>
    ${local.length ? `<div class="proj-local-list">${local.map((p) => `
      <article class="proj-local-row">
        <div class="proj-local-copy">
          <strong>${esc(p.name)}</strong>
          <small>${esc(statusLabel[p.status] || p.status || "")}${p.description ? " · " + esc(p.description) : ""}</small>
        </div>
        <div class="proj-local-actions">
          <button class="btn proj-btn" data-project-edit="${esc(p.id)}">Editar</button>
          <button class="btn proj-btn proj-btn--danger" data-project-delete="${esc(p.id)}">Excluir</button>
        </div>
      </article>`).join("")}</div>`
    : '<p class="proj-empty">Nenhum projeto local ainda.</p>'}
  </section>`;
}

export function projects2View(state, featured = []) {
  const languages = [...new Set((repos || []).map((r) => r.language).filter(Boolean))].sort();
  return `<div class="proj">
    <div class="proj-head">
      <div>
        <span class="eyebrow">GitHub · ${OWNER}</span>
        <h1>Projetos</h1>
        <p>Todos os seus repositórios em um painel simples, do mais recente para o mais antigo.</p>
      </div>
      <button class="btn btn-primary" id="projRefresh" type="button">↻ Atualizar</button>
    </div>
    ${featuredHtml(featured)}
    <section class="proj-recent-wrap" id="projRecentWrap" hidden>
      <div class="proj-section-head"><h2>Recentes</h2></div>
      <div class="swiper proj-swiper" id="projRecentSwiper">
        <div class="swiper-wrapper" id="projRecent"></div>
        <div class="swiper-pagination"></div>
      </div>
    </section>
    <div class="proj-toolbar">
      <input class="input proj-search" id="projSearch" type="search" autocomplete="off"
        placeholder="Buscar por nome, descrição ou tópico…" value="${esc(filters.q)}">
      <select id="projLanguage" aria-label="Filtrar por linguagem">
        <option value="">Todas as linguagens</option>
        ${languages.map((l) => `<option value="${esc(l)}" ${filters.language === l ? "selected" : ""}>${esc(l)}</option>`).join("")}
      </select>
      <select id="projVisibility" aria-label="Filtrar por visibilidade">
        <option value="all" ${filters.visibility === "all" ? "selected" : ""}>Todos</option>
        <option value="public" ${filters.visibility === "public" ? "selected" : ""}>Públicos</option>
        <option value="private" ${filters.visibility === "private" ? "selected" : ""}>Privados</option>
        <option value="archived" ${filters.visibility === "archived" ? "selected" : ""}>Arquivados</option>
      </select>
    </div>
    <div class="proj-count" id="projCount"></div>
    <div class="proj-status" id="projStatus">Carregando projetos do GitHub…</div>
    <div class="proj-grid" id="projGrid"></div>
    <p class="proj-empty" id="projEmpty" hidden>Nenhum projeto encontrado com esses filtros.</p>
    ${localHtml(state)}
  </div>`;
}

function filteredRepos() {
  const q = filters.q.trim().toLowerCase();
  return (repos || []).filter((r) => {
    if (filters.language && r.language !== filters.language) return false;
    if (filters.visibility === "public" && (r.private || r.archived)) return false;
    if (filters.visibility === "private" && (!r.private || r.archived)) return false;
    if (filters.visibility === "archived" && !r.archived) return false;
    if (!q) return true;
    const hay = `${r.name} ${r.description} ${r.language} ${r.topics.join(" ")}`.toLowerCase();
    return hay.includes(q);
  });
}

function paint() {
  const grid = document.querySelector("#projGrid");
  if (!grid || !repos) return;
  const list = filteredRepos();
  grid.innerHTML = list.map(repoCard).join("");
  const empty = document.querySelector("#projEmpty");
  if (empty) empty.hidden = list.length !== 0;
  const count = document.querySelector("#projCount");
  if (count) {
    count.textContent = list.length === repos.length
      ? `${repos.length} projeto${repos.length === 1 ? "" : "s"}`
      : `${list.length} de ${repos.length} projetos`;
  }
  const recentWrap = document.querySelector("#projRecentWrap");
  const recent = document.querySelector("#projRecent");
  if (recentWrap && recent && repos.length && (recentPaintedFor !== repos || !recent.children.length)) {
    recentPaintedFor = repos;
    const swiperEl = document.querySelector("#projRecentSwiper");
    swiperEl?.swiper?.destroy?.(true, true);
    recent.innerHTML = repos.slice(0, 5).map(recentSlide).join("");
    recentWrap.hidden = false;
    initSwiper(swiperEl, { slidesPerView: "auto", spaceBetween: 12 }).catch(() => {});
  }
  // Opções de linguagem podem ter chegado depois do primeiro render.
  const langSelect = document.querySelector("#projLanguage");
  if (langSelect) {
    const languages = [...new Set(repos.map((r) => r.language).filter(Boolean))].sort();
    const current = [...langSelect.options].map((o) => o.value).filter(Boolean);
    if (languages.join("|") !== current.join("|")) {
      if (langSelect.tomselect) {
        langSelect.tomselect.clearOptions();
        langSelect.tomselect.addOption({ value: "", text: "Todas as linguagens" });
        languages.forEach((l) => langSelect.tomselect.addOption({ value: l, text: l }));
        langSelect.tomselect.refreshOptions(false);
        langSelect.tomselect.setValue(filters.language, true);
      } else {
        langSelect.innerHTML = '<option value="">Todas as linguagens</option>' +
          languages.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join("");
        langSelect.value = filters.language;
      }
    }
  }
}

export function bindProjects2({ state, onNew, onEdit, onDelete }) {
  // Projetos locais: mesmos callbacks que o main já passava.
  document.querySelectorAll("[data-account-project]").forEach((b) => { b.onclick = onNew; });
  document.querySelectorAll("[data-project-edit]").forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); onEdit(b.dataset.projectEdit); };
  });
  document.querySelectorAll("[data-project-delete]").forEach((b) => {
    b.onclick = () => onDelete(b.dataset.projectDelete);
  });

  const search = document.querySelector("#projSearch");
  search?.addEventListener("input", () => { filters.q = search.value; paint(); });
  const language = document.querySelector("#projLanguage");
  language?.addEventListener("change", () => { filters.language = language.value; paint(); });
  const visibility = document.querySelector("#projVisibility");
  visibility?.addEventListener("change", () => { filters.visibility = visibility.value; paint(); });
  enhanceSelect(language, { placeholder: "Todas as linguagens" });
  enhanceSelect(visibility, { placeholder: "Todos" });

  const status = document.querySelector("#projStatus");
  const refresh = document.querySelector("#projRefresh");
  const load = async (force) => {
    if (refresh) { refresh.disabled = true; refresh.textContent = "Atualizando…"; }
    const { ok, stale } = await loadRepos(force);
    if (refresh) { refresh.disabled = false; refresh.textContent = "↻ Atualizar"; }
    if (!document.querySelector("#projGrid")) return; // saiu da view
    if (ok) {
      if (status) {
        status.textContent = stale
          ? "Sem conexão com o GitHub agora — mostrando a última lista salva."
          : reposSource === "público"
            ? "Mostrando só os repositórios públicos (função do servidor indisponível)."
            : "";
        status.hidden = !status.textContent;
      }
      if (stale) toast("GitHub indisponível: lista salva exibida", "info");
      paint();
    } else if (status) {
      status.innerHTML = 'Não foi possível carregar os projetos do GitHub. <button class="btn proj-btn" id="projRetry" type="button">Tentar de novo</button>';
      status.hidden = false;
      document.querySelector("#projRetry")?.addEventListener("click", () => load(true));
      alertError("Projetos do GitHub", "Não foi possível carregar a lista agora. Verifique a conexão e tente de novo.");
    }
  };
  refresh?.addEventListener("click", () => load(true));
  load(false);
}
