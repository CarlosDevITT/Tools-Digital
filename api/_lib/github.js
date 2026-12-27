// Lista de repositórios do Carlos via API do GitHub, compartilhada
// entre o painel de Projetos (api/github/repos.js) e os comandos do
// bot do Telegram (api/telegram/webhook.js).
//
// - Com GITHUB_TOKEN no servidor: usa /user/repos e inclui os privados.
// - Sem token: usa /users/CarlosDevITT/repos (só públicos).
// O token NUNCA vai para o frontend nem para o Telegram.

export const GITHUB_OWNER = "CarlosDevITT";

export function leanRepo(repo) {
  // Só campos públicos do repo (nada de dono/permissões/URLs internas).
  const license = repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION"
    ? repo.license.spdx_id
    : repo.license?.name || "";
  return {
    name: repo.name || "",
    fullName: repo.full_name || "",
    description: repo.description || "",
    language: repo.language || "",
    private: !!repo.private,
    archived: !!repo.archived,
    fork: !!repo.fork,
    stars: repo.stargazers_count || 0,
    forks: repo.forks_count || 0,
    watchers: repo.watchers_count || 0,
    openIssues: repo.open_issues_count || 0,
    size: repo.size || 0, // KB
    license,
    updatedAt: repo.updated_at || "",
    pushedAt: repo.pushed_at || "",
    createdAt: repo.created_at || "",
    htmlUrl: repo.html_url || "",
    homepage: repo.homepage || "",
    defaultBranch: repo.default_branch || "",
    cloneUrl: repo.clone_url || "",
    sshUrl: repo.ssh_url || "",
    topics: Array.isArray(repo.topics) ? repo.topics : [],
  };
}

// Retorna { repos, hasToken } já no formato enxuto. Em falha lança
// Error com .githubStatus (status HTTP do GitHub, ou 0 em erro de
// rede/formato) — sem detalhe do GitHub, para não vazar token nem
// rate-limit interno.
export async function fetchRepos() {
  const token = process.env.GITHUB_TOKEN || "";
  const headers = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "tools-digital",
  };
  if (token) headers.authorization = "Bearer " + token;

  const repos = [];
  // 100 por página; o Carlos tem dezenas de repos, mas pagina por
  // segurança até esgotar (teto de 5 páginas = 500 repositórios).
  for (let page = 1; page <= 5; page++) {
    const url = token
      ? `https://api.github.com/user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner&page=${page}`
      : `https://api.github.com/users/${GITHUB_OWNER}/repos?per_page=100&sort=updated&direction=desc&page=${page}`;
    let r;
    try {
      r = await fetch(url, { headers });
    } catch {
      const error = new Error("github_unavailable");
      error.githubStatus = 0;
      throw error;
    }
    if (!r.ok) {
      const error = new Error("github_unavailable");
      error.githubStatus = r.status;
      throw error;
    }
    const batch = await r.json().catch(() => null);
    if (!Array.isArray(batch)) {
      const error = new Error("github_unavailable");
      error.githubStatus = 0;
      throw error;
    }
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return { repos: repos.map(leanRepo), hasToken: !!token };
}
