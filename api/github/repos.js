// Vercel serverless endpoint (Lote 7): lista os repositórios do Carlos
// para o painel de Projetos, já no formato enxuto que a tela consome.
//
// - Com GITHUB_TOKEN no servidor: usa /user/repos e inclui os privados.
// - Sem token: usa /users/CarlosDevITT/repos (só públicos).
// O token NUNCA vai para o frontend. Atenção: este endpoint não tem
// autenticação própria — com token configurado, quem souber a URL vê a
// lista (inclusive nomes/descrições dos privados). Use um token
// fine-grained somente leitura, restrito aos repositórios, e rotacione
// se vazar. Por isso, no modo com token a resposta não é cacheada em
// CDN compartilhada (private, no-store); sem token, cache curto de borda.
import { rateLimit, sameOrigin, securityHeaders } from "../_lib/security.js";

const OWNER = "CarlosDevITT";

function lean(repo) {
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

export default async function handler(req, res) {
  // Lote 8: headers de segurança, same-origin e rate limit por IP.
  // O cache-control definitivo é definido abaixo (no-store com token,
  // cache curto de borda sem token); aqui entra o padrão seguro.
  securityHeaders(res);
  if (req.method !== "GET") {
    res.setHeader("allow", "GET");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ error: "forbidden" });
  if (!rateLimit(req, res, { key: "github-repos", limit: 60, windowMs: 60 * 1000 })) return;
  const token = process.env.GITHUB_TOKEN || "";
  const headers = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "tools-digital",
  };
  if (token) headers.authorization = "Bearer " + token;

  try {
    const repos = [];
    // 100 por página; o Carlos tem dezenas de repos, mas pagina por
    // segurança até esgotar (teto de 5 páginas = 500 repositórios).
    for (let page = 1; page <= 5; page++) {
      const url = token
        ? `https://api.github.com/user/repos?per_page=100&sort=updated&direction=desc&affiliation=owner&page=${page}`
        : `https://api.github.com/users/${OWNER}/repos?per_page=100&sort=updated&direction=desc&page=${page}`;
      const r = await fetch(url, { headers });
      if (!r.ok) {
        // Sem detalhe do GitHub na resposta: nada de vazar token,
        // rate-limit interno ou mensagem crua para o cliente.
        return res.status(r.status === 403 || r.status === 429 ? 503 : 502)
          .json({ error: "github_unavailable" });
      }
      const batch = await r.json();
      if (!Array.isArray(batch)) return res.status(502).json({ error: "github_unavailable" });
      repos.push(...batch);
      if (batch.length < 100) break;
    }
    res.setHeader(
      "cache-control",
      token ? "private, no-store" : "public, s-maxage=300, stale-while-revalidate=600",
    );
    return res.status(200).json(repos.map(lean));
  } catch {
    return res.status(502).json({ error: "github_unavailable" });
  }
}
