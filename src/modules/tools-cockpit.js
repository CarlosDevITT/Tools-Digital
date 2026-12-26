import { tools as fallbackTools } from "../data/tools.js?v=5.64.1";
import { listToolCockpitSnapshot, pendingOps } from "../services/neon.js?v=5.64.1";

// Cache v4: a v3 podia guardar no dispositivo as entradas pessoais
// antigas do seed; subir a versão descarta esse cache na abertura.
const CACHE_PREFIX = "td:tools:cockpit:v4:", CACHE_VERSION = 4, FULL_SYNC_MS = 5 * 60 * 1000;
// Migração dos links pessoais concluída (ver README): as entradas
// pessoais saíram do seed público e vivem nas ferramentas
// customizadas da conta master no Neon, com id "personal-<id antigo>".
// Este mapa só com ids (sem URLs) mantém favoritos/recentes/uso e
// referências de stacks/links rápidos antigos resolvendo para a cópia.
const PERSONAL_TOOL_ALIASES = {
  "ticks-tools-1": "personal-ticks-tools-1",
  "botpress-2": "personal-botpress-2",
  "tidio-3": "personal-tidio-3",
  "convergence-5": "personal-convergence-5",
  "deepseek-6": "personal-deepseek-6",
  "blackbox-7": "personal-blackbox-7",
  "gemini-ia-9": "personal-gemini-ia-9",
  "copyw-ia-10": "personal-copyw-ia-10",
  "learningstudio-29": "personal-learningstudio-29",
  "facebook-ads-43": "personal-facebook-ads-43",
  "supabase": "personal-supabase"
};

const labels = { "ia": "IA", "automacao": "Automação", "produtividade": "Produtividade", "marketing": "Marketing", "design-documentacao": "Design & Documentação", "seguranca": "Segurança", "educacao": "Educação", "utilidades": "Utilidades", "vendas-crm": "Vendas & CRM", "dev-infra-cloud": "Dev & Infra Cloud", "suporte-remoto-help-desk": "Suporte Remoto & Help Desk", "diagnostico-so": "Diagnóstico & SO" };
const mapTool = t => ({ id: t.id, name: t.name, description: t.description || "", category: labels[t.tool_categories?.slug] || t.tool_categories?.name || "Utilidades", categorySlug: t.tool_categories?.slug || "utilidades", url: t.launch_url || "", launchUrl: t.launch_url || "", loginUrl: t.login_url || "", icon: t.icon || String(t.name || "?").slice(0, 2).toUpperCase(), kind: t.kind || "catalog", ownerId: t.owner_id || null, personal: String(t.id).startsWith("personal-"), saasCost: t.saas_cost == null ? null : Number(t.saas_cost), currency: t.currency || null, billingCycle: t.billing_cycle || "none", updatedAt: t.updated_at || null, tags: (t.tool_tag_links || []).map(x => x.tool_tags).filter(Boolean) });
const fallback = fallbackTools.map(t => ({ ...t, launchUrl: t.url, loginUrl: null, kind: "catalog", ownerId: null, tags: [], saasCost: null, currency: null, billingCycle: "none" }));

export const toolCockpit = { userId: null, tools: fallback, stacks: [], quickLinks: [], checklists: [], knowledge: [], updatedAt: null, lastFullSync: 0, ready: false };
// seedId -> id da cópia na nuvem, para favoritos/recentes/uso e
// referências antigas continuarem resolvendo após a deduplicação.
const toolIdAliases = new Map();
export const getToolIdAliases = () => Object.fromEntries(toolIdAliases);

const normalizeUrl = value => {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return (u.protocol + "//" + u.host + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
  } catch { return raw.toLowerCase(); }
};
// Preferência na deduplicação por URL: cópia customizada do próprio
// usuário > catálogo global da nuvem > seed local.
const toolScore = (t, userId) =>
  (userId && t.ownerId === userId && (t.kind === "custom_link" || t.kind === "internal_system")) ? 3
  : t.ownerId ? 2
  : t.kind === "catalog" ? 1
  : 0;
function dedupeTools(list, userId) {
  const byUrl = new Map(), result = [];
  for (const t of list || []) {
    const key = normalizeUrl(t.launchUrl || t.url);
    if (!key) { result.push(t); continue; }
    const current = byUrl.get(key);
    if (!current) { byUrl.set(key, t); result.push(t); continue; }
    if (toolScore(t, userId) > toolScore(current, userId)) {
      result[result.indexOf(current)] = t;
      byUrl.set(key, t);
      if (current.id !== t.id) toolIdAliases.set(current.id, t.id);
    } else if (t.id !== current.id) {
      toolIdAliases.set(t.id, current.id);
    }
  }
  // Alias antigo -> cópia pessoal só entra quando a cópia está na
  // lista (conta master); para os demais usuários nada é remapeado.
  for (const [seedId, copyId] of Object.entries(PERSONAL_TOOL_ALIASES)) {
    if (result.some(t => t.id === copyId)) toolIdAliases.set(seedId, copyId);
  }
  return result;
}

const key = id => CACHE_PREFIX + id;
const read = id => { try { const x = JSON.parse(localStorage.getItem(key(id)) || "null"); return x?.version === CACHE_VERSION && x.userId === id ? x : null; } catch { return null; } };
const write = data => { if (!toolCockpit.userId) return; try { localStorage.setItem(key(toolCockpit.userId), JSON.stringify({ version: CACHE_VERSION, userId: toolCockpit.userId, savedAt: Date.now(), ...data })); } catch {} };
function reset(userId = null) { toolCockpit.userId = userId; toolCockpit.tools = fallback; toolCockpit.stacks = []; toolCockpit.quickLinks = []; toolCockpit.checklists = []; toolCockpit.knowledge = []; toolCockpit.updatedAt = null; toolCockpit.lastFullSync = 0; toolCockpit.ready = false; toolIdAliases.clear(); }
function hydrateUser(userId) {
  if (!userId) return;
  if (toolCockpit.userId !== userId) reset(userId);
  const cached = read(userId);
  if (cached && !toolCockpit.ready) {
    toolCockpit.tools = cached.tools?.length ? dedupeTools(cached.tools, userId) : fallback;
    toolCockpit.stacks = cached.stacks || []; toolCockpit.quickLinks = cached.quickLinks || [];
    toolCockpit.checklists = cached.checklists || []; toolCockpit.knowledge = cached.knowledge || [];
    toolCockpit.updatedAt = cached.updatedAt || null; toolCockpit.lastFullSync = cached.lastFullSync || 0;
  }
}
export function clearToolCockpit() { reset(); window.dispatchEvent(new CustomEvent("td:tools-refreshed")); }
export const getTools = () => toolCockpit.tools;
export const getStacks = () => toolCockpit.stacks;
export const getQuickLinks = () => toolCockpit.quickLinks;
export const getChecklists = () => toolCockpit.checklists;
export const getKnowledgeIndex = () => toolCockpit.knowledge;
export const findTool = id => toolCockpit.tools.find(x => x.id === id) || toolCockpit.tools.find(x => x.id === toolIdAliases.get(id));
export function monthlySaasTotals() { const totals = {}; for (const t of toolCockpit.tools) { if (t.saasCost == null || !t.currency || t.billingCycle === "none") continue; const v = t.billingCycle === "annual" ? t.saasCost / 12 : t.saasCost; totals[t.currency] = (totals[t.currency] || 0) + v; } return totals; }
export function localToolSearch(query) { const q = (query || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim(); if (!q) return toolCockpit.tools; const tokens = q.split(/\s+/).filter(Boolean); return toolCockpit.tools.map(t => { const tags = (t.tags || []).map(x => x.slug || x.name || "").join(" "); const hay = (t.name + " " + t.description + " " + t.category + " " + tags).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); let score = 0; for (const token of tokens) { if (t.name.toLowerCase().includes(token)) score += 8; if (tags.includes(token)) score += 6; if (t.category.toLowerCase().includes(token)) score += 3; if (hay.includes(token)) score += 1; } return { t, score }; }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).map(x => x.t); }

// Estado otimista: operações ainda na fila offline (td:ops:queue)
// são aplicadas sobre o snapshot/cache para a UI refletir a escrita
// antes de ela subir ao Neon. O flush central confirma depois.
function applyPendingOps() {
  const ops = pendingOps(); if (!ops.length) return;
  const upsertInto = (list, row) => { const i = list.findIndex(x => x.id === row.id); if (i >= 0) list[i] = { ...list[i], ...row }; else list.unshift(row); };
  const removeFrom = (list, id) => { const i = list.findIndex(x => x.id === id); if (i >= 0) list.splice(i, 1); };
  for (const op of ops) {
    const rows = Array.isArray(op.payload) ? op.payload : op.payload ? [op.payload] : [];
    if (op.type === "delete" && op.payload) { // soft-delete
      const id = op.filters?.id;
      if (op.table === "tool_catalog") removeFrom(toolCockpit.tools, id);
      else if (op.table === "tool_stacks") removeFrom(toolCockpit.stacks, id);
      else if (op.table === "tool_quick_links") removeFrom(toolCockpit.quickLinks, id);
      else if (op.table === "tool_checklist_templates") removeFrom(toolCockpit.checklists, id);
      else if (op.table === "tool_knowledge_entries") removeFrom(toolCockpit.knowledge, id);
      continue;
    }
    if (op.type === "delete") { // remoção física de filhos
      if (op.table === "tool_stack_items") { const st = toolCockpit.stacks.find(x => x.id === op.filters?.stack_id); if (st) st.tool_stack_items = []; }
      if (op.table === "tool_checklist_items") { const t = toolCockpit.checklists.find(x => x.id === op.filters?.template_id); if (t) t.tool_checklist_items = []; }
      continue;
    }
    if (op.type !== "upsert") continue;
    for (const row of rows) {
      if (op.table === "tool_catalog") { const prev = toolCockpit.tools.find(x => x.id === row.id); upsertInto(toolCockpit.tools, { ...mapTool(row), category: prev?.category || mapTool(row).category, categorySlug: prev?.categorySlug || mapTool(row).categorySlug, tags: prev?.tags || [] }); }
      else if (op.table === "tool_stacks") upsertInto(toolCockpit.stacks, row);
      else if (op.table === "tool_stack_items") { const st = toolCockpit.stacks.find(x => x.id === row.stack_id); if (st) { st.tool_stack_items = [...(st.tool_stack_items || []).filter(x => x.tool_id !== row.tool_id), { tool_id: row.tool_id, position: row.position }]; } }
      else if (op.table === "tool_quick_links") upsertInto(toolCockpit.quickLinks, row);
      else if (op.table === "tool_checklist_templates") upsertInto(toolCockpit.checklists, row);
      else if (op.table === "tool_checklist_items") { const t = toolCockpit.checklists.find(x => x.id === row.template_id); if (t) { t.tool_checklist_items = [...(t.tool_checklist_items || []).filter(x => x.id !== row.id), { id: row.id, label: row.label, position: row.position }].sort((a, b) => a.position - b.position); } }
      else if (op.table === "tool_knowledge_entries") upsertInto(toolCockpit.knowledge, { ...row, body: undefined });
    }
  }
  toolCockpit.tools = dedupeTools(toolCockpit.tools, toolCockpit.userId);
}

export async function refreshToolCockpit(options = {}) {
  try {
  const forceFull = !!options.full || !toolCockpit.lastFullSync || Date.now() - toolCockpit.lastFullSync > FULL_SYNC_MS;
  const data = await listToolCockpitSnapshot(forceFull ? null : toolCockpit.updatedAt);
  if (!data) return toolCockpit;
  hydrateUser(data.userId);
  const full = forceFull || toolCockpit.userId !== data.userId;
  // Incremental traz soft-deletes: linha com deleted_at sai do cache
  // (exclusão em outro dispositivo propaga sem esperar o full sync).
  const merge = (a, b) => { const m = new Map((a || []).map(x => [x.id, x])); for (const x of b || []) { if (x.deleted_at) m.delete(x.id); else m.set(x.id, x); } return [...m.values()]; };
  const tools = full ? (data.tools || []).filter(x => !x.deleted_at).map(mapTool) : merge(toolCockpit.tools, (data.tools || []).map(x => x.deleted_at ? { id: x.id, deleted_at: x.deleted_at } : mapTool(x)));
  toolCockpit.tools = dedupeTools(tools, data.userId);
  toolCockpit.stacks = full ? (data.stacks || []) : merge(toolCockpit.stacks, data.stacks || []);
  toolCockpit.quickLinks = full ? (data.quickLinks || []) : merge(toolCockpit.quickLinks, data.quickLinks || []);
  toolCockpit.checklists = full ? (data.checklists || []) : merge(toolCockpit.checklists, data.checklists || []);
  toolCockpit.knowledge = full ? (data.knowledge || []) : merge(toolCockpit.knowledge, data.knowledge || []);
  toolCockpit.updatedAt = data.serverTime || new Date().toISOString();
  if (full) toolCockpit.lastFullSync = Date.now();
  toolCockpit.ready = true;
  applyPendingOps();
  write({ tools: toolCockpit.tools, stacks: toolCockpit.stacks, quickLinks: toolCockpit.quickLinks, checklists: toolCockpit.checklists, knowledge: toolCockpit.knowledge, updatedAt: toolCockpit.updatedAt, lastFullSync: toolCockpit.lastFullSync });
  window.dispatchEvent(new CustomEvent("td:tools-refreshed"));
  return toolCockpit;
  } catch (e) {
    // Offline/com fila pendente: mantém cache + estado otimista em
    // vez de derrubar a tela que acabou de salvar.
    if (navigator.onLine === false || pendingOps().length) {
      applyPendingOps();
      window.dispatchEvent(new CustomEvent("td:tools-refreshed"));
      return toolCockpit;
    }
    throw e;
  }
}
