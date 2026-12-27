// Acesso opcional ao Neon a partir das funções serverless (comandos
// do bot: /financeiro, /contas, /os, /nota e estado do monitor).
//
// Usa a API SQL HTTP do Neon (POST https://<host>/sql com o header
// Neon-Connection-String), sem dependência nova. A connection string
// vive só em DATABASE_URL no deploy — nunca no frontend, no repo, em
// resposta ou em log. Sem DATABASE_URL, hasDatabase() é false e os
// comandos respondem a instrução de cadastro sem quebrar os demais.
//
// Todas as queries são parametrizadas ($1, $2...): nada de interpolar
// texto do usuário no SQL.

const SQL_TIMEOUT_MS = 8000;

function connectionString() {
  let value = String(process.env.DATABASE_URL || "").trim();
  while (value.length >= 2
    && ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'")))) {
    value = value.slice(1, -1).trim();
  }
  value = value.replace(/^DATABASE_URL=/i, "").trim();
  return /^postgres(ql)?:\/\//i.test(value) ? value : "";
}

export function hasDatabase() {
  return !!connectionString();
}

// Executa uma query parametrizada e devolve as linhas. Em qualquer
// falha lança Error genérico (sem detalhe do banco/connection string).
export async function sqlQuery(query, params = []) {
  const connection = connectionString();
  if (!connection) {
    const error = new Error("database_not_configured");
    error.code = "database_not_configured";
    throw error;
  }
  let host;
  try {
    host = new URL(connection).host;
  } catch {
    const error = new Error("database_not_configured");
    error.code = "database_not_configured";
    throw error;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SQL_TIMEOUT_MS);
  try {
    const r = await fetch(`https://${host}/sql`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        "neon-connection-string": connection,
      },
      body: JSON.stringify({ query, params }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data || !Array.isArray(data.rows)) {
      throw new Error("database_unavailable");
    }
    return data.rows;
  } catch (error) {
    if (error?.code === "database_not_configured") throw error;
    throw new Error("database_unavailable");
  } finally {
    clearTimeout(timer);
  }
}

// Dono dos dados do painel: o usuário master em user_module_access
// (role='master', ativo). owner_id nas tabelas é text (uuid do Neon
// Auth como texto). Sem master, retorna null e os comandos de dados
// respondem como indisponíveis.
let cachedOwnerId = null;
export async function masterOwnerId() {
  if (cachedOwnerId) return cachedOwnerId;
  const rows = await sqlQuery(
    "select user_id::text as owner_id from public.user_module_access "
    + "where role = 'master' and active = true limit 1",
  );
  cachedOwnerId = rows[0]?.owner_id || null;
  return cachedOwnerId;
}
