// Projetos — painel conectado ao GitHub do Carlos (Lote 7, melhorado).
//
// Lista TODOS os repositórios de github.com/CarlosDevITT vindos de
// /api/github/repos (função serverless; com GITHUB_TOKEN no servidor
// inclui os privados) ou, se a função não existir no deploy (ex.:
// GitHub Pages), direto da API pública do GitHub (só públicos).
//
// Melhorias: KPIs clicáveis, ordenação, filtros (visibilidade, forks,
// arquivados, fixados), agrupar por linguagem, fixar favoritos locais
// (localStorage td:github:pins — só local, apagado no logout), card com
// homepage/topics/licença/branch/tamanho, copiar clone HTTPS/SSH,
// links de issues/PRs, idade do cache, skeleton e erro com retry.
//
// Preservado (dados e contratos, sem exceção):
// - Projetos locais do Neon (state.cloudProjects): seção "Projetos
//   locais" com criar/editar/excluir pelos mesmos callbacks do main e
//   o mesmo formato salvo (inclusive links.__project2).
// - projectSource(state) segue alimentando o dashboard.
// - Os projetos fixos (Diamond Game, Ignite, States) são "Destaques".
// - CRUD profissional: card com logo (URL https ou upload reduzido
//   no navegador) e notas do projeto, salvos em
//   links.__project2.{logo,notes}; "Personalizar" num repo cria/vincula
//   o projeto local com links.__project2.repo = fullName (sem duplicar).
import { dialog, alertError, toast, showValidationMessage } from "../lib/alerts.js?v=5.67.0";
import { esc } from "../lib/dom.js?v=5.67.0";
import { enhanceSelect } from "../lib/forms.js?v=5.67.0";
import { initSwiper } from "../lib/data-ui.js?v=5.67.0";

const OWNER = "CarlosDevITT";
const CACHE_KEY = "td:github:repos";
const PINS_KEY = "td:github:pins";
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

// Logo: só https ou data:image raster (sem SVG embutido, que pode
// carregar script). Teto de ~400 mil caracteres protege o JSONB.
export const LOGO_MAX_CHARS = 400000;
export const NOTES_MAX = 2000;
export function validLogo(value) {
  const v = String(value || "").trim();
  if (!v || v.length > LOGO_MAX_CHARS) return "";
  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(v)) return v;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
  } catch { return ""; }
}
const initialsOf = (name) => String(name || "?").replace(/[^\p{L}\p{N} ]/gu, " ")
  .split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
const hueOf = (name) => [...String(name || "")].reduce((a, c) => (a * 31 + c.codePointAt(0)) % 360, 7);
// Logo do projeto ou avatar com iniciais + cor derivada do nome.
export function projectLogoHtml(name, logo, size = "") {
  const src = validLogo(logo);
  if (src) return `<span class="proj-logo${size}"><img src="${esc(src)}" alt="Logo de ${esc(name || "projeto")}" loading="lazy" referrerpolicy="no-referrer"></span>`;
  return `<span class="proj-logo proj-logo--initials${size}" style="--proj-hue:${hueOf(name)}" aria-hidden="true">${esc(initialsOf(name))}</span>`;
}
const notesOf = (p) => String(p?.project2?.notes || meta(p).notes || "").trim();
const notesHtml = (notes) => notes
  ? `<p class="proj-notes" title="${esc(notes)}"><span>📝 Notas</span>${esc(notes.length > 180 ? notes.slice(0, 180) + "…" : notes)}</p>` : "";
// Projeto local vinculado a um repo (links.__project2.repo), se houver.
export function findLinkedProject(projects = [], fullName = "") {
  const key = String(fullName || "").toLowerCase();
  if (!key) return null;
  return (projects || []).find((p) => String(meta(p).repo || "").toLowerCase() === key) || null;
}

export function normalizeProjects(items = []) {
  return items.map((project) => ({ ...project, links: linksOf(project), project2: meta(project) }));
}
export function projectSource(state) {
  return state.session ? normalizeProjects(state.cloudProjects) : [];
}

// Diálogo do projeto local (CRUD + logo + notas). Edita nome/status/
// descrição/workspace/links/logo/notas e PRESERVA o restante do
// metadata __project2 já salvo. preset.repo vincula a um repo GitHub:
// salvar de novo edita o mesmo registro, nunca duplica.
export async function project2Dialog(p, workspaces = [], preset = {}) {
  const m = meta(p);
  const repo = preset.repo || m.repo || "";
  let logoValue = validLogo(m.logo);
  const opts = workspaces
    .map((w) => `<option value="${esc(w.id)}" ${p?.workspace_id === w.id ? "selected" : ""}>${esc(w.name)}</option>`)
    .join("");
  const defaultLinks = linksOf(p).length ? linksOf(p)
    : preset.htmlUrl ? [["GitHub", preset.htmlUrl]] : [];
  const r = await dialog({
    title: preset.repo && !p ? "Personalizar projeto" : p ? "Editar projeto" : "Novo projeto",
    width: 680,
    html: `<div class="proj-form">
      ${repo ? `<p class="proj-form-repo">🔗 Vinculado ao repositório <strong>${esc(repo)}</strong></p>` : ""}
      <div class="proj-logo-field">
        <span id="cpLogoPreview">${projectLogoHtml(p?.name || preset.name || "Projeto", logoValue, " proj-logo--lg")}</span>
        <div class="proj-logo-controls">
          <label><span class="project-field-label">Logo do projeto (URL https)</span>
            <input class="project-enhanced-field" id="cpLogoUrl" type="url" inputmode="url"
              value="${esc(logoValue.startsWith("data:") ? "" : logoValue)}" placeholder="https://…/logo.png"></label>
          <div class="proj-logo-actions">
            <label class="btn proj-btn proj-upload">⬆ Enviar imagem
              <input id="cpLogoFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
            <button class="btn proj-btn" id="cpLogoRemove" type="button" ${logoValue ? "" : "hidden"}>Remover logo</button>
          </div>
          <small class="project-field-hint" id="cpLogoHint">Upload é reduzido no navegador para no máximo 256px e salvo junto do projeto. Sem logo, o card usa as iniciais.</small>
        </div>
      </div>
      <label><span class="project-field-label">Nome do projeto *</span>
        <input class="project-enhanced-field" id="cpName" value="${esc(p?.name || preset.name || "")}" placeholder="Nome do projeto"></label>
      <label><span class="project-field-label">Status</span>
        <select class="project-enhanced-field" id="cpStatus">${Object.entries(statusLabel)
          .map(([k, v]) => `<option value="${k}" ${(p?.status || "active") === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      <label><span class="project-field-label">Descrição</span>
        <textarea class="project-enhanced-field" id="cpDesc" maxlength="500">${esc(p?.description || preset.description || "")}</textarea>
        <small class="project-description-counter"></small></label>
      <label><span class="project-field-label">Notas do projeto</span>
        <textarea class="project-enhanced-field proj-notes-input" id="cpNotes" maxlength="${NOTES_MAX}"
          placeholder="Anotações livres deste projeto (próximos passos, acessos, decisões…)">${esc(m.notes || "")}</textarea>
        <small class="project-field-hint">Ficam no card do projeto; não são as notas do módulo Notas. <span id="cpNotesCounter"></span></small></label>
      <label><span class="project-field-label">Workspace</span>
        <select class="project-enhanced-field" id="cpWorkspace"><option value="">Sem workspace</option>${opts}</select></label>
      <label><span class="project-field-label">Links / ambientes</span>
        <textarea class="project-enhanced-field" id="cpLinks" placeholder="Nome | https://...">${esc(defaultLinks.map((x) => x.join(" | ")).join("\n"))}</textarea>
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
      const notes = popup.querySelector("#cpNotes");
      const notesCounter = popup.querySelector("#cpNotesCounter");
      const updateNotes = () => { notesCounter.textContent = `${notes.value.length}/${NOTES_MAX}`; };
      notes.addEventListener("input", updateNotes);
      updateNotes();
      // --- Logo: preview, URL, upload reduzido e remoção ---
      const preview = popup.querySelector("#cpLogoPreview");
      const urlInput = popup.querySelector("#cpLogoUrl");
      const fileInput = popup.querySelector("#cpLogoFile");
      const removeBtn = popup.querySelector("#cpLogoRemove");
      const hint = popup.querySelector("#cpLogoHint");
      const paintLogo = () => {
        preview.innerHTML = projectLogoHtml(popup.querySelector("#cpName").value || preset.name || "Projeto", logoValue, " proj-logo--lg");
        removeBtn.hidden = !logoValue;
      };
      popup.querySelector("#cpName").addEventListener("input", () => { if (!logoValue) paintLogo(); });
      urlInput.addEventListener("change", () => {
        const raw = urlInput.value.trim();
        if (!raw) { if (!logoValue.startsWith("data:")) { logoValue = ""; paintLogo(); } return; }
        const valid = validLogo(raw);
        if (!valid) {
          hint.textContent = "⚠ URL inválida: use um link https direto para a imagem.";
          return;
        }
        logoValue = valid;
        hint.textContent = "Logo por URL — confira o preview ao lado.";
        paintLogo();
      });
      removeBtn.addEventListener("click", () => {
        logoValue = "";
        urlInput.value = "";
        fileInput.value = "";
        hint.textContent = "Logo removida; o card volta a usar as iniciais.";
        paintLogo();
      });
      fileInput.addEventListener("change", async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
          hint.textContent = "⚠ Formato não suportado: envie PNG, JPEG, WebP ou GIF.";
          return;
        }
        if (file.size > 8 * 1024 * 1024) {
          hint.textContent = "⚠ Imagem muito grande (máx. 8 MB antes da redução).";
          return;
        }
        hint.textContent = "Reduzindo a imagem…";
        try {
          logoValue = await shrinkLogo(file);
          urlInput.value = "";
          hint.textContent = `Logo enviada e reduzida (${Math.round(logoValue.length / 1024)} KB salvos).`;
          paintLogo();
        } catch {
          hint.textContent = "⚠ Não foi possível ler essa imagem. Tente outro arquivo ou a URL.";
        }
      });
      popup.querySelector("#cpName")?.focus();
    },
    preConfirm: () => {
      const name = document.querySelector("#cpName").value.trim();
      if (!name) return showValidationMessage("Informe o nome do projeto");
      const urlRaw = document.querySelector("#cpLogoUrl").value.trim();
      if (urlRaw && !validLogo(urlRaw)) {
        return showValidationMessage("URL da logo inválida: use https direto para a imagem ou envie o arquivo");
      }
      const logo = urlRaw ? validLogo(urlRaw) : logoValue;
      if (logo && !validLogo(logo)) return showValidationMessage("Logo inválida ou grande demais");
      const items = document.querySelector("#cpLinks").value.split("\n")
        .map((x) => x.split("|").map((y) => y.trim()))
        .filter((x) => x[0] && x[1]);
      const nextMeta = { ...m };
      if (repo) nextMeta.repo = repo; else delete nextMeta.repo;
      if (logo) nextMeta.logo = logo; else delete nextMeta.logo;
      const notes = document.querySelector("#cpNotes").value.trim().slice(0, NOTES_MAX);
      if (notes) nextMeta.notes = notes; else delete nextMeta.notes;
      return {
        name,
        description: document.querySelector("#cpDesc").value.trim(),
        status: document.querySelector("#cpStatus").value,
        workspace_id: document.querySelector("#cpWorkspace").value || null,
        links: { items, __project2: nextMeta },
      };
    },
  });
  return r.isConfirmed ? r.value : null;
}

// Reduz a imagem enviada para no máximo 256px no navegador e devolve
// data URL (PNG; se passar do teto, JPEG sobre fundo branco).
async function shrinkLogo(file) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  let width, height, source = bitmap;
  if (bitmap) { width = bitmap.width; height = bitmap.height; }
  else {
    const url = URL.createObjectURL(file);
    try {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
      });
      width = source.naturalWidth; height = source.naturalHeight;
    } finally { URL.revokeObjectURL(url); }
  }
  if (!width || !height) throw new Error("imagem_invalida");
  const scale = Math.min(1, 256 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  bitmap?.close?.();
  const png = canvas.toDataURL("image/png");
  if (png.length <= LOGO_MAX_CHARS) return png;
  const flat = document.createElement("canvas");
  flat.width = canvas.width; flat.height = canvas.height;
  const ctx = flat.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, flat.width, flat.height);
  ctx.drawImage(canvas, 0, 0);
  const jpeg = flat.toDataURL("image/jpeg", 0.82);
  if (jpeg.length > LOGO_MAX_CHARS) throw new Error("logo_grande");
  return jpeg;
}

// ---------------------------------------------------------------------------
// Repositórios do GitHub — busca, cache, pins e normalização
// ---------------------------------------------------------------------------
let repos = null; // lista normalizada em memória (null = ainda não buscou)
let reposSource = ""; // "servidor" | "público" | "cache"
let reposAt = 0; // quando a lista foi buscada (idade do cache)
let reposStale = false; // true = rede falhou, mostrando cache velho
let loadingPromise = null;
let recentPaintedFor = null; // lista já montada no carrossel
let currentState = null; // state da view (vínculos logo/notas dos repos)
const linkedFor = (r) => findLinkedProject(currentState?.cloudProjects || [], r.fullName);
const filters = { q: "", language: "", visibility: "all", kind: "all", sort: "updated", group: "none" };

function loadPins() {
  try {
    const raw = JSON.parse(localStorage.getItem(PINS_KEY) || "[]");
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []);
  } catch { return new Set(); }
}
const pins = loadPins();
function savePins() {
  try { localStorage.setItem(PINS_KEY, JSON.stringify([...pins])); } catch { /* sem espaço: segue */ }
}
const pinKey = (r) => r.fullName || r.name;
const isPinned = (r) => pins.has(pinKey(r)) || pins.has(r.name);

function normalizeRepo(r) {
  // Aceita o formato enxuto de /api/github/repos e o cru da API pública.
  const name = r.name || "";
  const license = typeof r.license === "string"
    ? r.license
    : (r.license?.spdx_id && r.license.spdx_id !== "NOASSERTION" ? r.license.spdx_id : r.license?.name || "");
  return {
    name,
    fullName: r.fullName || r.full_name || (name ? `${OWNER}/${name}` : ""),
    description: r.description || "",
    language: r.language || "",
    private: !!r.private,
    archived: !!r.archived,
    fork: !!r.fork,
    stars: r.stars ?? r.stargazers_count ?? 0,
    forks: r.forks ?? r.forks_count ?? 0,
    watchers: r.watchers ?? r.watchers_count ?? 0,
    openIssues: r.openIssues ?? r.open_issues_count ?? 0,
    size: Number(r.size) || 0, // KB, como a API do GitHub entrega
    license: license || "",
    updatedAt: r.updatedAt || r.updated_at || "",
    pushedAt: r.pushedAt || r.pushed_at || "",
    createdAt: r.createdAt || r.created_at || "",
    htmlUrl: r.htmlUrl || r.html_url || (name ? `https://github.com/${OWNER}/${name}` : ""),
    homepage: r.homepage || "",
    defaultBranch: r.defaultBranch || r.default_branch || "",
    cloneUrl: r.cloneUrl || r.clone_url || (name ? `https://github.com/${OWNER}/${name}.git` : ""),
    sshUrl: r.sshUrl || r.ssh_url || (name ? `git@github.com:${OWNER}/${name}.git` : ""),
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
    // Deploy sem a função (ex.: GitHub Pages): API pública, só
    // repositórios públicos, rate limit de 60 req/h por IP. Pagina
    // até 300 repos para não cortar a lista em 100.
    const all = [];
    for (let page = 1; page <= 3; page++) {
      const url = `https://api.github.com/users/${OWNER}/repos?per_page=100&sort=updated&direction=desc&page=${page}`;
      const batch = await fetchJson(url);
      all.push(...batch);
      if (batch.length < 100) break;
    }
    return { list: all.map(normalizeRepo), source: "público" };
  }
}

// Carrega (cache fresco -> memória -> rede). Retorna {ok, stale}.
async function loadRepos(force = false) {
  if (!force && repos) return { ok: true, stale: reposStale };
  const cache = readCache();
  if (!force && cache && Date.now() - cache.at < CACHE_TTL) {
    repos = cache.repos.map(normalizeRepo);
    reposSource = cache.source || "cache";
    reposAt = cache.at || 0;
    reposStale = false;
    return { ok: true, stale: false };
  }
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    try {
      const { list, source } = await fetchRepos();
      repos = list.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      reposSource = source;
      reposAt = Date.now();
      reposStale = false;
      writeCache(repos, source);
      return { ok: true, stale: false };
    } catch {
      if (cache) { // rede fora: mostra o cache velho em vez de tela vazia
        repos = cache.repos.map(normalizeRepo);
        reposSource = "cache";
        reposAt = cache.at || 0;
        reposStale = true;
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
  const t = typeof iso === "number" ? iso : Date.parse(iso || "");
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

function sizeLabel(kb) {
  if (!kb) return "";
  if (kb < 1024) return `${kb} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
  return `${(mb / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} GB`;
}

const activityTime = (r) => Date.parse(r.pushedAt || r.updatedAt || "") || 0;

function repoCard(r) {
  const site = safeUrl(r.homepage);
  const base = safeUrl(r.htmlUrl);
  const pinned = isPinned(r);
  const linked = linkedFor(r);
  const lm = linked ? meta(linked) : {};
  const displayName = linked?.name || r.name;
  const badge = r.archived
    ? '<span class="proj-badge proj-badge--archived">Arquivado</span>'
    : r.private
      ? '<span class="proj-badge proj-badge--private">Privado</span>'
      : '<span class="proj-badge">Público</span>';
  const detail = [
    r.defaultBranch ? `<span title="Branch padrão">⎇ ${esc(r.defaultBranch)}</span>` : "",
    r.license ? `<span title="Licença">⚖ ${esc(r.license)}</span>` : "",
    r.size ? `<span title="Tamanho do repositório">${esc(sizeLabel(r.size))}</span>` : "",
    r.pushedAt ? `<span title="Último push: ${esc(new Date(r.pushedAt).toLocaleString("pt-BR"))}">push ${esc(updatedLabel(r.pushedAt))}</span>` : "",
  ].filter(Boolean).join("");
  return `<article class="proj-card${pinned ? " proj-card--pinned" : ""}">
    <div class="proj-card-head">
      ${projectLogoHtml(displayName, lm.logo)}
      <div class="proj-card-title">
        <h3>${esc(displayName)}</h3>
        <small>${esc(r.fullName)}</small>
      </div>
      <button class="proj-pin${pinned ? " is-pinned" : ""}" type="button" data-pin="${esc(pinKey(r))}"
        aria-pressed="${pinned}" title="${pinned ? "Desfixar" : "Fixar no topo"}">${pinned ? "📌" : "📍"}</button>
    </div>
    <div class="proj-badges">${badge}${r.fork ? '<span class="proj-badge">Fork</span>' : ""}${linked ? `<span class="proj-badge proj-badge--status">${esc(statusLabel[linked.status] || linked.status || "Personalizado")}</span>` : ""}</div>
    <p class="proj-desc">${esc(linked?.description || r.description || "Sem descrição no GitHub.")}</p>
    ${notesHtml(String(lm.notes || "").trim())}
    ${r.topics.length ? `<div class="proj-topics">${r.topics.slice(0, 5).map((t) => `<button type="button" data-topic="${esc(t)}" title="Filtrar por este tópico">${esc(t)}</button>`).join("")}</div>` : ""}
    <div class="proj-meta">
      ${r.language ? `<span><i class="proj-lang-dot" style="background:${esc(langColor(r.language))}"></i>${esc(r.language)}</span>` : ""}
      <span title="Stars">★ ${r.stars}</span>
      <span title="Forks">⑂ ${r.forks}</span>
      <span title="Issues abertas">◎ ${r.openIssues}</span>
      ${r.updatedAt ? `<span title="${esc(new Date(r.updatedAt).toLocaleString("pt-BR"))}">atualizado ${esc(updatedLabel(r.updatedAt))}</span>` : ""}
    </div>
    ${detail ? `<div class="proj-meta proj-meta--detail">${detail}</div>` : ""}
    <div class="proj-card-foot">
      <a class="btn proj-btn" href="${esc(base)}" target="_blank" rel="noopener noreferrer">GitHub ↗</a>
      ${site ? `<a class="btn proj-btn" href="${esc(site)}" target="_blank" rel="noopener noreferrer">Site ↗</a>` : ""}
      <a class="btn proj-btn" href="${esc(base)}/issues" target="_blank" rel="noopener noreferrer">Issues${r.openIssues ? ` (${r.openIssues})` : ""} ↗</a>
      <a class="btn proj-btn" href="${esc(base)}/pulls" target="_blank" rel="noopener noreferrer">PRs ↗</a>
      <button class="btn proj-btn proj-btn--customize" type="button" data-customize="${esc(r.fullName)}"
        title="Logo, notas e status deste projeto">${linked ? "✎ Personalização" : "🎨 Personalizar"}</button>
    </div>
    <div class="proj-clone">
      <span>Clone:</span>
      <button class="proj-clone-btn" type="button" data-copy="${esc(r.cloneUrl)}" title="${esc(r.cloneUrl)}">HTTPS ⧉</button>
      <button class="proj-clone-btn" type="button" data-copy="${esc(r.sshUrl)}" title="${esc(r.sshUrl)}">SSH ⧉</button>
    </div>
  </article>`;
}

function recentSlide(r) {
  return `<div class="swiper-slide proj-slide">
    <a class="proj-recent" href="${esc(safeUrl(r.htmlUrl))}" target="_blank" rel="noopener noreferrer">
      <strong>${isPinned(r) ? "📌 " : ""}${esc(r.name)}</strong>
      <span>${r.language ? `<i class="proj-lang-dot" style="background:${esc(langColor(r.language))}"></i>${esc(r.language)} · ` : ""}${esc(updatedLabel(r.pushedAt || r.updatedAt))}</span>
      <small>${esc(r.description || "Sem descrição no GitHub.")}</small>
    </a>
  </div>`;
}

function featuredHtml(featured = []) {
  if (!featured.length) return "";
  const locals = currentState?.cloudProjects || [];
  return `<section class="proj-featured">
    <div class="proj-section-head"><h2>Destaques</h2></div>
    <div class="proj-featured-grid">${featured.map((p) => {
      const local = locals.find((x) => String(x.name || "").toLowerCase() === String(p.name || "").toLowerCase());
      const lm = local ? meta(local) : {};
      return `
      <article class="proj-card proj-card--featured">
        <div class="proj-card-head">${projectLogoHtml(p.name, lm.logo)}
          <div class="proj-card-title"><h3>${esc(p.name)}</h3><small>${esc(p.status || "")}</small></div></div>
        <p class="proj-desc">${esc(p.description || "")}</p>
        ${notesHtml(String(lm.notes || "").trim())}
        <div class="proj-card-foot">${(p.links || [])
          .filter((l) => Array.isArray(l) && safeUrl(l[1]))
          .map((l) => `<a class="btn proj-btn" href="${esc(safeUrl(l[1]))}" target="_blank" rel="noopener noreferrer">${esc(l[0])} ↗</a>`).join("")}
        </div>
      </article>`;
    }).join("")}
    </div>
  </section>`;
}

function localCard(p) {
  const m = p.project2 || meta(p);
  const links = (p.links || []).filter((l) => Array.isArray(l) && safeUrl(l[1]));
  return `<article class="proj-card proj-card--local">
    <div class="proj-card-head">
      ${projectLogoHtml(p.name, m.logo)}
      <div class="proj-card-title">
        <h3>${esc(p.name)}</h3>
        <small>${m.repo ? "🔗 " + esc(m.repo) : "Projeto local"}</small>
      </div>
    </div>
    <div class="proj-badges"><span class="proj-badge proj-badge--status">${esc(statusLabel[p.status] || p.status || "")}</span></div>
    <p class="proj-desc">${esc(p.description || "Sem descrição.")}</p>
    ${notesHtml(notesOf(p))}
    ${links.length ? `<div class="proj-card-foot">${links.map((l) =>
      `<a class="btn proj-btn" href="${esc(safeUrl(l[1]))}" target="_blank" rel="noopener noreferrer">${esc(l[0])} ↗</a>`).join("")}</div>` : ""}
    <div class="proj-card-actions">
      <button class="btn proj-btn" type="button" data-project-edit="${esc(p.id)}">✎ Editar</button>
      <button class="btn proj-btn proj-btn--danger" type="button" data-project-delete="${esc(p.id)}">Excluir</button>
    </div>
  </article>`;
}

function localCardsHtml(state, q = "") {
  const query = q.trim().toLowerCase();
  const local = projectSource(state).filter((p) => !query ||
    `${p.name} ${p.description || ""} ${statusLabel[p.status] || p.status || ""} ${notesOf(p)} ${p.project2?.repo || meta(p).repo || ""}`
      .toLowerCase().includes(query));
  if (!local.length) {
    return `<p class="proj-empty">${query
      ? "Nenhum projeto local encontrado para essa busca."
      : "Nenhum projeto local ainda. Crie o primeiro ou personalize um repositório acima."}</p>`;
  }
  return `<div class="proj-grid">${local.map(localCard).join("")}</div>`;
}

function localHtml(state) {
  const total = projectSource(state).length;
  return `<section class="proj-local">
    <div class="proj-section-head">
      <h2>Meus projetos ${total ? `<span class="proj-section-count">${total}</span>` : ""}</h2>
      <button class="btn btn-primary proj-btn" type="button" data-account-project>＋ Novo projeto</button>
    </div>
    <p class="proj-local-hint">CRUD completo salvo no Neon: logo, notas, status e links. Repositórios personalizados aparecem aqui vinculados, sem duplicar.</p>
    <input class="input proj-search proj-local-search" id="projLocalSearch" type="search" autocomplete="off"
      placeholder="Buscar nos meus projetos (nome, descrição, notas, repo…)">
    <div id="projLocalList">${localCardsHtml(state)}</div>
  </section>`;
}

const skeletonCards = (n) => Array.from({ length: n }, () =>
  '<div class="proj-skeleton" aria-hidden="true"><i></i><i></i><i></i><i></i></div>').join("");

export function projects2View(state, featured = []) {
  currentState = state;
  const languages = [...new Set((repos || []).map((r) => r.language).filter(Boolean))].sort();
  const opt = (value, label, current) =>
    `<option value="${value}" ${current === value ? "selected" : ""}>${label}</option>`;
  return `<div class="proj">
    <div class="proj-head">
      <div>
        <span class="eyebrow">GitHub · ${OWNER}</span>
        <h1>Projetos</h1>
        <p>Todos os seus repositórios em um painel só: KPIs, busca, filtros, fixados, logo, notas e clone rápido.</p>
      </div>
      <div class="proj-head-actions">
        <button class="btn btn-primary" type="button" data-account-project>＋ Novo projeto</button>
        <button class="btn" id="projRefresh" type="button">↻ Atualizar</button>
      </div>
    </div>
    <p class="proj-cache" id="projCache" ${repos ? "" : "hidden"}>${esc(cacheLabel())}</p>
    <div class="proj-kpis" id="projKpis">${repos ? kpisHtml() : skeletonCards(6)}</div>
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
        placeholder="Buscar por nome, descrição, tópico, licença…" value="${esc(filters.q)}">
      <select id="projLanguage" aria-label="Filtrar por linguagem">
        <option value="">Todas as linguagens</option>
        ${languages.map((l) => `<option value="${esc(l)}" ${filters.language === l ? "selected" : ""}>${esc(l)}</option>`).join("")}
      </select>
      <select id="projVisibility" aria-label="Filtrar por visibilidade">
        ${opt("all", "Todos", filters.visibility)}
        ${opt("public", "Públicos", filters.visibility)}
        ${opt("private", "Privados", filters.visibility)}
        ${opt("pinned", "📌 Fixados", filters.visibility)}
      </select>
      <select id="projKind" aria-label="Filtrar por tipo">
        ${opt("all", "Forks e arquivados", filters.kind)}
        ${opt("active", "Sem arquivados", filters.kind)}
        ${opt("archived", "Só arquivados", filters.kind)}
        ${opt("forks", "Só forks", filters.kind)}
        ${opt("noforks", "Sem forks", filters.kind)}
      </select>
      <select id="projSort" aria-label="Ordenar">
        ${opt("updated", "Atualizado ↓", filters.sort)}
        ${opt("pushed", "Último push ↓", filters.sort)}
        ${opt("name", "Nome A–Z", filters.sort)}
        ${opt("stars", "Stars ↓", filters.sort)}
        ${opt("issues", "Issues ↓", filters.sort)}
        ${opt("forks", "Forks ↓", filters.sort)}
        ${opt("size", "Tamanho ↓", filters.sort)}
      </select>
      <select id="projGroup" aria-label="Agrupar">
        ${opt("none", "Sem agrupar", filters.group)}
        ${opt("language", "Agrupar por linguagem", filters.group)}
      </select>
      <button class="btn proj-btn" id="projClear" type="button" hidden>Limpar filtros</button>
    </div>
    <div class="proj-count" id="projCount"></div>
    <div class="proj-status" id="projStatus">Carregando projetos do GitHub…</div>
    <div class="proj-grid" id="projGrid">${repos ? "" : skeletonCards(6)}</div>
    <p class="proj-empty" id="projEmpty" hidden>Nenhum projeto encontrado com esses filtros.</p>
    ${localHtml(state)}
  </div>`;
}

function filteredRepos() {
  const q = filters.q.trim().toLowerCase();
  const list = (repos || []).filter((r) => {
    if (filters.language && r.language !== filters.language) return false;
    if (filters.visibility === "public" && r.private) return false;
    if (filters.visibility === "private" && !r.private) return false;
    if (filters.visibility === "pinned" && !isPinned(r)) return false;
    if (filters.kind === "active" && r.archived) return false;
    if (filters.kind === "archived" && !r.archived) return false;
    if (filters.kind === "forks" && !r.fork) return false;
    if (filters.kind === "noforks" && r.fork) return false;
    if (!q) return true;
    const linked = linkedFor(r);
    const hay = `${r.name} ${r.description} ${r.language} ${r.license} ${r.defaultBranch} ${r.topics.join(" ")} ${linked?.name || ""} ${linked ? notesOf(linked) : ""} ${linked ? statusLabel[linked.status] || "" : ""}`.toLowerCase();
    return hay.includes(q);
  });
  const by = {
    updated: (a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)),
    pushed: (a, b) => activityTime(b) - activityTime(a),
    name: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
    stars: (a, b) => b.stars - a.stars || a.name.localeCompare(b.name, "pt-BR"),
    issues: (a, b) => b.openIssues - a.openIssues || a.name.localeCompare(b.name, "pt-BR"),
    forks: (a, b) => b.forks - a.forks || a.name.localeCompare(b.name, "pt-BR"),
    size: (a, b) => b.size - a.size || a.name.localeCompare(b.name, "pt-BR"),
  }[filters.sort] || (() => 0);
  // Fixados sempre no topo, na ordem escolhida entre eles.
  return list.sort((a, b) => (isPinned(b) ? 1 : 0) - (isPinned(a) ? 1 : 0) || by(a, b));
}

function kpisHtml() {
  if (!repos) return skeletonCards(6);
  const week = Date.now() - 7 * 864e5;
  const langs = new Map();
  repos.forEach((r) => { if (r.language) langs.set(r.language, (langs.get(r.language) || 0) + 1); });
  const topLang = [...langs.entries()].sort((a, b) => b[1] - a[1])[0];
  const kpi = (action, value, label, hint) => `<button class="proj-kpi" type="button" data-kpi="${action}" title="${esc(hint)}">
      <strong>${esc(String(value))}</strong><span>${esc(label)}</span></button>`;
  return [
    kpi("all", repos.length, "repositórios", "Limpar filtros e mostrar todos"),
    kpi("public", repos.filter((r) => !r.private).length, "públicos", "Filtrar só públicos"),
    kpi("private", repos.filter((r) => r.private).length, "privados", "Filtrar só privados"),
    kpi("languages", langs.size, topLang ? `linguagens · ${topLang[0]}` : "linguagens", "Agrupar por linguagem"),
    kpi("issues", repos.reduce((s, r) => s + r.openIssues, 0), "issues abertas", "Ordenar por issues"),
    kpi("week", repos.filter((r) => activityTime(r) >= week).length, "ativos na semana", "Ordenar por último push"),
  ].join("");
}

function cacheLabel() {
  if (!repos) return "";
  const source = reposSource === "servidor"
    ? "via servidor (inclui privados com token)"
    : reposSource === "público"
      ? "via API pública (só públicos)"
      : "do cache local";
  const age = reposAt
    ? (Date.now() - reposAt < 6e4 ? "agora mesmo" : updatedLabel(reposAt))
    : "";
  return `Lista ${source}${age ? ` · atualizada ${age}` : ""}` +
    (reposStale ? " · ⚠ sem conexão agora, mostrando a última lista salva" : "") +
    " · Atualizar força busca nova.";
}

const filtersActive = () => !!(filters.q || filters.language ||
  filters.visibility !== "all" || filters.kind !== "all" || filters.group !== "none");

function paint() {
  const grid = document.querySelector("#projGrid");
  if (!grid || !repos) return;
  const list = filteredRepos();
  if (filters.group === "language" && list.length) {
    const groups = new Map();
    list.forEach((r) => {
      const key = r.language || "Sem linguagem";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    });
    grid.className = "proj-groups";
    grid.innerHTML = [...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], "pt-BR"))
      .map(([lang, items]) => `<section class="proj-group">
          <h3 class="proj-group-head"><i class="proj-lang-dot" style="background:${esc(langColor(lang))}"></i>${esc(lang)} <span>${items.length}</span></h3>
          <div class="proj-grid">${items.map(repoCard).join("")}</div>
        </section>`).join("");
  } else {
    grid.className = "proj-grid";
    grid.innerHTML = list.map(repoCard).join("");
  }
  const empty = document.querySelector("#projEmpty");
  if (empty) empty.hidden = list.length !== 0;
  const count = document.querySelector("#projCount");
  if (count) {
    const pinnedCount = repos.filter(isPinned).length;
    count.textContent = (list.length === repos.length
      ? `${repos.length} projeto${repos.length === 1 ? "" : "s"}`
      : `${list.length} de ${repos.length} projetos`) +
      (pinnedCount ? ` · 📌 ${pinnedCount} fixado${pinnedCount === 1 ? "" : "s"} no topo` : "");
  }
  const kpis = document.querySelector("#projKpis");
  if (kpis) kpis.innerHTML = kpisHtml();
  const cache = document.querySelector("#projCache");
  if (cache) { cache.textContent = cacheLabel(); cache.hidden = !cache.textContent; }
  const clear = document.querySelector("#projClear");
  if (clear) clear.hidden = !filtersActive();
  const recentWrap = document.querySelector("#projRecentWrap");
  const recent = document.querySelector("#projRecent");
  if (recentWrap && recent && repos.length && (recentPaintedFor !== repos || !recent.children.length)) {
    recentPaintedFor = repos;
    const swiperEl = document.querySelector("#projRecentSwiper");
    swiperEl?.swiper?.destroy?.(true, true);
    recent.innerHTML = [...repos].sort((a, b) => activityTime(b) - activityTime(a)).slice(0, 5).map(recentSlide).join("");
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

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

export function bindProjects2({ state, onNew, onEdit, onDelete, onCustomize }) {
  currentState = state;
  // Logout apaga pins/cache do localStorage: relê para não vazar
  // fixados/lista do usuário anterior na mesma sessão da página.
  pins.clear();
  loadPins().forEach((p) => pins.add(p));
  // CRUD local: mesmos callbacks que o main já passava (excluir pede
  // confirmação lá). Re-liga após a busca local redesenhar os cards.
  const bindLocalActions = (root = document) => {
    root.querySelectorAll("[data-account-project]").forEach((b) => { b.onclick = onNew; });
    root.querySelectorAll("[data-project-edit]").forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); onEdit(b.dataset.projectEdit); };
    });
    root.querySelectorAll("[data-project-delete]").forEach((b) => {
      b.onclick = () => onDelete(b.dataset.projectDelete);
    });
  };
  bindLocalActions();
  const localSearch = document.querySelector("#projLocalSearch");
  localSearch?.addEventListener("input", () => {
    const list = document.querySelector("#projLocalList");
    if (!list) return;
    list.innerHTML = localCardsHtml(state, localSearch.value);
    bindLocalActions(list);
  });

  const setSelect = (id, value) => {
    const el = document.querySelector(id);
    if (!el) return;
    if (el.tomselect) el.tomselect.setValue(value, true);
    el.value = value;
  };
  const applyFilters = () => {
    const search = document.querySelector("#projSearch");
    if (search) search.value = filters.q;
    setSelect("#projLanguage", filters.language);
    setSelect("#projVisibility", filters.visibility);
    setSelect("#projKind", filters.kind);
    setSelect("#projSort", filters.sort);
    setSelect("#projGroup", filters.group);
    paint();
  };
  const clearFilters = () => {
    Object.assign(filters, { q: "", language: "", visibility: "all", kind: "all", group: "none" });
    applyFilters();
  };

  const search = document.querySelector("#projSearch");
  search?.addEventListener("input", () => { filters.q = search.value; paint(); });
  const bindSelect = (id, key, placeholder) => {
    const el = document.querySelector(id);
    el?.addEventListener("change", () => { filters[key] = el.value; paint(); });
    enhanceSelect(el, { placeholder });
  };
  bindSelect("#projLanguage", "language", "Todas as linguagens");
  bindSelect("#projVisibility", "visibility", "Todos");
  bindSelect("#projKind", "kind", "Forks e arquivados");
  bindSelect("#projSort", "sort", "Atualizado ↓");
  bindSelect("#projGroup", "group", "Sem agrupar");
  document.querySelector("#projClear")?.addEventListener("click", clearFilters);

  // KPIs clicáveis aplicam filtro/ordenação correspondente.
  document.querySelector("#projKpis")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-kpi]");
    if (!btn || !repos) return;
    const action = btn.dataset.kpi;
    if (action === "all") return clearFilters();
    if (action === "public" || action === "private") filters.visibility = action;
    if (action === "languages") filters.group = filters.group === "language" ? "none" : "language";
    if (action === "issues") filters.sort = "issues";
    if (action === "week") filters.sort = "pushed";
    applyFilters();
  });

  // Ações do card (delegação: vale para grade e grupos).
  document.querySelector("#projGrid")?.addEventListener("click", async (e) => {
    const pin = e.target.closest("[data-pin]");
    if (pin) {
      const key = pin.dataset.pin;
      const name = key.split("/").pop();
      if (pins.has(key) || pins.has(name)) { pins.delete(key); pins.delete(name); toast("Projeto desfixado", "info"); }
      else { pins.add(key); toast("📌 Projeto fixado no topo"); }
      savePins();
      paint();
      return;
    }
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      const ok = await copyText(copy.dataset.copy);
      toast(ok ? "URL de clone copiada" : "Não foi possível copiar", ok ? "success" : "error");
      return;
    }
    const customize = e.target.closest("[data-customize]");
    if (customize) {
      const repo = (repos || []).find((r) => r.fullName === customize.dataset.customize);
      if (!repo) return;
      // Vínculo relido do state na hora do clique: editar o mesmo
      // registro sempre, sem criar duplicado.
      const linked = findLinkedProject(state.cloudProjects || [], repo.fullName);
      if (onCustomize) onCustomize(repo, linked);
      else if (linked) onEdit(linked.id);
      else onNew();
      return;
    }
    const topic = e.target.closest("[data-topic]");
    if (topic) {
      filters.q = topic.dataset.topic;
      applyFilters();
    }
  });

  const status = document.querySelector("#projStatus");
  const refresh = document.querySelector("#projRefresh");
  const load = async (force) => {
    if (refresh) { refresh.disabled = true; refresh.textContent = "Atualizando…"; }
    if (!repos) {
      const grid = document.querySelector("#projGrid");
      if (grid && !grid.children.length) grid.innerHTML = skeletonCards(6);
      if (status) { status.textContent = "Carregando projetos do GitHub…"; status.hidden = false; }
    }
    const { ok, stale } = await loadRepos(force);
    if (refresh) { refresh.disabled = false; refresh.textContent = "↻ Atualizar"; }
    if (!document.querySelector("#projGrid")) return; // saiu da view
    if (ok) {
      if (status) {
        status.textContent = stale
          ? "Sem conexão com o GitHub agora — mostrando a última lista salva."
          : reposSource === "público"
            ? "Mostrando só os repositórios públicos (função do servidor indisponível neste deploy)."
            : "";
        status.hidden = !status.textContent;
      }
      if (stale) toast("GitHub indisponível: lista salva exibida", "info");
      paint();
    } else {
      const grid = document.querySelector("#projGrid");
      if (grid) grid.innerHTML = "";
      const kpis = document.querySelector("#projKpis");
      if (kpis) kpis.innerHTML = "";
      if (status) {
        status.innerHTML = `<span class="proj-error">Não foi possível carregar os projetos do GitHub. Verifique a conexão.</span>
          <button class="btn proj-btn" id="projRetry" type="button">Tentar de novo</button>`;
        status.hidden = false;
        document.querySelector("#projRetry")?.addEventListener("click", () => load(true));
      }
      alertError("Projetos do GitHub", "Não foi possível carregar a lista agora. Verifique a conexão e tente de novo.");
    }
  };
  refresh?.addEventListener("click", () => load(true));
  load(!!repos && !readCache()); // cache apagado (logout): busca de novo
}
