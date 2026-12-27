// Fonte leve dos projetos locais (Neon) p/ dashboard e vínculo com
// repos GitHub. Extraído de projects.js (performance): o dashboard usa
// projectSource sem baixar o módulo inteiro de Projetos (lazy por rota).
// projects.js importa e re-exporta estes nomes (contrato preservado).
export const meta = (p) => {
  const raw = p?.links && typeof p.links === "object" && !Array.isArray(p.links) ? p.links.__project2 : null;
  return raw || {};
};
export const linksOf = (p) => (Array.isArray(p?.links)
  ? p.links.filter((x) => Array.isArray(x))
  : Array.isArray(p?.links?.items) ? p.links.items : []);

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
