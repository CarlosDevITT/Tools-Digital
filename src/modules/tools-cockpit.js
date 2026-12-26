import { tools as fallbackTools } from "../data/tools.js?v=5.57.0";
import { listToolCockpitSnapshot, listToolCategories, saveCustomTool } from "../services/neon.js?v=5.57.0";
import { toast } from "../lib/alerts.js?v=5.57.0";

const CACHE_PREFIX = "td:tools:cockpit:v3:", CACHE_VERSION = 3, FULL_SYNC_MS = 5 * 60 * 1000;
// Etapa 1 da migração dos links pessoais (ver README): as entradas
// "personal": true do seed são copiadas para as ferramentas customizadas
// da conta master no Neon. Só o master migra — copiar para qualquer
// usuário logado vazaria os atalhos pessoais dele. Mesmo e-mail de
// MASTER_EMAIL em src/main.js (controle de interface; RLS é a proteção).
const MASTER_EMAIL = "carlosdomingos93@gmail.com";
const MIGRATION_FLAG = "td:personal-tools-migration:v1";
const personalSeed = fallbackTools.filter(t => t.personal);
const personalSeedIds = new Set(personalSeed.map(t => t.id));
// Id estável da cópia na nuvem: recarregar nunca duplica.
const personalCopyId = seedId => "personal-" + seedId;

const labels = { "ia": "IA", "automacao": "Automação", "produtividade": "Produtividade", "marketing": "Marketing", "design-documentacao": "Design & Documentação", "seguranca": "Segurança", "educacao": "Educação", "utilidades": "Utilidades", "vendas-crm": "Vendas & CRM", "dev-infra-cloud": "Dev & Infra Cloud", "suporte-remoto-help-desk": "Suporte Remoto & Help Desk", "diagnostico-so": "Diagnóstico & SO" };
const mapTool = t => ({ id: t.id, name: t.name, description: t.description || "", category: labels[t.tool_categories?.slug] || t.tool_categories?.name || "Utilidades", categorySlug: t.tool_categories?.slug || "utilidades", url: t.launch_url || "", launchUrl: t.launch_url || "", loginUrl: t.login_url || "", icon: t.icon || String(t.name || "?").slice(0, 2).toUpperCase(), kind: t.kind || "catalog", ownerId: t.owner_id || null, personal: personalSeedIds.has(t.id) || String(t.id).startsWith("personal-"), saasCost: t.saas_cost == null ? null : Number(t.saas_cost), currency: t.currency || null, billingCycle: t.billing_cycle || "none", updatedAt: t.updated_at || null, tags: (t.tool_tag_links || []).map(x => x.tool_tags).filter(Boolean) });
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
  : t.kind === "catalog" && !t.personal ? 1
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
  for (const seed of personalSeed) {
    const copy = result.find(t => t.id === personalCopyId(seed.id));
    if (copy) toolIdAliases.set(seed.id, copy.id);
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

// Mesmos slugs de categoria do scripts/seed-tools.mjs.
const categorySlugs = { "IA": "ia", "Dev": "dev-infra-cloud", "Automação": "automacao", "Produtividade": "produtividade", "Marketing": "marketing", "Design": "design-documentacao", "Segurança": "seguranca", "Educação": "educacao", "Utilidades": "utilidades" };
async function migratePersonalTools(data) {
  if ((data.email || "").toLowerCase() !== MASTER_EMAIL) return [];
  const owned = (data.tools || []).filter(t => t.owner_id === data.userId);
  const ownedIds = new Set(owned.map(t => t.id));
  const ownedUrls = new Set(owned.map(t => normalizeUrl(t.launch_url)).filter(Boolean));
  const missing = personalSeed.filter(t => !ownedIds.has(personalCopyId(t.id)) && !ownedUrls.has(normalizeUrl(t.url)));
  const migrated = [];
  if (missing.length) {
    const categories = await listToolCategories();
    const bySlug = new Map(categories.map(c => [c.slug, c]));
    for (const seed of missing) {
      const slug = seed.id === "tidio-3" ? "vendas-crm" : (categorySlugs[seed.category] || "utilidades");
      const category = bySlug.get(slug) || bySlug.get("utilidades") || categories[0];
      if (!category) break;
      try {
        await saveCustomTool({ id: personalCopyId(seed.id), name: seed.name, icon: seed.icon, categoryId: category.id, kind: "custom_link", description: seed.description || "", launchUrl: seed.url, loginUrl: "", saasCost: "", currency: "", billingCycle: "none" });
        migrated.push({ ...seed, id: personalCopyId(seed.id), launchUrl: seed.url, loginUrl: "", kind: "custom_link", ownerId: data.userId, categorySlug: category.slug, tags: [], saasCost: null, currency: null, billingCycle: "none" });
      } catch (e) { console.warn("Migração de link pessoal:", seed.id, e); }
    }
    if (migrated.length) toast(migrated.length + (migrated.length === 1 ? " link pessoal migrado" : " links pessoais migrados") + " para sua conta");
  }
  // Flag local só evita forçar snapshot completo a cada abertura;
  // a idempotência de verdade é o id estável + checagem por URL acima.
  try { localStorage.setItem(MIGRATION_FLAG, data.userId); } catch {}
  return migrated;
}

export async function refreshToolCockpit(options = {}) {
  let forceFull = !!options.full || !toolCockpit.lastFullSync || Date.now() - toolCockpit.lastFullSync > FULL_SYNC_MS;
  let data = await listToolCockpitSnapshot(forceFull ? null : toolCockpit.updatedAt);
  if (!data) return toolCockpit;
  // Sem a flag deste usuário neste dispositivo, exige snapshot completo
  // para a checagem de migração enxergar todas as customizadas.
  if (!forceFull && localStorage.getItem(MIGRATION_FLAG) !== data.userId) {
    data = await listToolCockpitSnapshot(null);
    if (!data) return toolCockpit;
    forceFull = true;
  }
  hydrateUser(data.userId);
  const full = forceFull || toolCockpit.userId !== data.userId;
  const merge = (a, b) => { const m = new Map((a || []).map(x => [x.id, x])); for (const x of b || []) m.set(x.id, x); return [...m.values()]; };
  let tools = full ? (data.tools || []).map(mapTool) : merge(toolCockpit.tools, (data.tools || []).map(mapTool));
  if (full) {
    try { tools = tools.concat(await migratePersonalTools(data)); }
    catch (e) { console.warn("Migração de links pessoais:", e); }
  }
  toolCockpit.tools = dedupeTools(tools, data.userId);
  toolCockpit.stacks = full ? (data.stacks || []) : merge(toolCockpit.stacks, data.stacks || []);
  toolCockpit.quickLinks = full ? (data.quickLinks || []) : merge(toolCockpit.quickLinks, data.quickLinks || []);
  toolCockpit.checklists = full ? (data.checklists || []) : merge(toolCockpit.checklists, data.checklists || []);
  toolCockpit.knowledge = full ? (data.knowledge || []) : merge(toolCockpit.knowledge, data.knowledge || []);
  toolCockpit.updatedAt = data.serverTime || new Date().toISOString();
  if (full) toolCockpit.lastFullSync = Date.now();
  toolCockpit.ready = true;
  write({ tools: toolCockpit.tools, stacks: toolCockpit.stacks, quickLinks: toolCockpit.quickLinks, checklists: toolCockpit.checklists, knowledge: toolCockpit.knowledge, updatedAt: toolCockpit.updatedAt, lastFullSync: toolCockpit.lastFullSync });
  window.dispatchEvent(new CustomEvent("td:tools-refreshed"));
  return toolCockpit;
}
