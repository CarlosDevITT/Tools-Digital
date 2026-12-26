// Utilidades compartilhadas das funções serverless (Lote 8 — segurança).
// Nada aqui é rota: a pasta _lib não vira endpoint na Vercel.
//
// - Rate limit em memória por IP (janela curta). É uma barreira contra
//   abuso/custo, não um limite distribuído: cada instância da função tem
//   seu próprio contador e ele zera quando a instância recicla.
// - Headers de segurança e checagem de Origin/Referer same-origin.
// - Autenticação do JEV: exige o token de sessão do Neon Auth
//   (Authorization: Bearer) e valida no servidor, primeiro no endpoint
//   get-session do Neon Auth e, se o token for um JWT, também pela
//   assinatura EdDSA contra o JWKS público. A URL do Neon Auth é pública
//   (já vai no frontend); NEON_AUTH_URL no deploy só sobrescreve o padrão.
import { createPublicKey, verify as cryptoVerify } from "node:crypto";

const DEFAULT_NEON_AUTH_URL = "https://ep-shy-hall-b4tnu7jl.neonauth.c-6.us-east-2.aws.neon.tech/neondb/auth";

const buckets = globalThis.__tdRateBuckets || (globalThis.__tdRateBuckets = new Map());
let jwksCache = { at: 0, keys: null };

export function clientIp(req) {
  const forwarded = String(req.headers?.["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || String(req.headers?.["x-real-ip"] || "").trim()
    || req.socket?.remoteAddress || "unknown";
}

export function securityHeaders(res, cacheControl = "no-store") {
  res.setHeader("cache-control", cacheControl);
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("content-security-policy", "default-src 'none'; frame-ancestors 'none'");
}

// Retorna true se pode seguir; se estourou, já responde 429 com Retry-After.
export function rateLimit(req, res, { key, limit, windowMs }) {
  const now = Date.now();
  const bucketKey = `${key}:${clientIp(req)}`;
  let bucket = buckets.get(bucketKey);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(bucketKey, bucket);
  }
  bucket.count += 1;
  // Poda oportunista para o Map não crescer sem fim numa instância quente.
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
  }
  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  res.setHeader("ratelimit-limit", String(limit));
  res.setHeader("ratelimit-remaining", String(Math.max(0, limit - bucket.count)));
  res.setHeader("ratelimit-reset", String(retryAfter));
  if (bucket.count > limit) {
    res.setHeader("retry-after", String(retryAfter));
    res.status(429).json({ error: "rate_limited" });
    return false;
  }
  return true;
}

// Origin/Referer, quando presentes, precisam ser do próprio host.
// Sem header (cliente não-browser) não bloqueia aqui: quem barra o abuso
// é a autenticação (JEV) e o rate limit (ambos os endpoints).
export function sameOrigin(req) {
  const host = String(req.headers?.["x-forwarded-host"] || req.headers?.host || "")
    .split(",")[0].trim().toLowerCase();
  if (!host) return false;
  for (const name of ["origin", "referer"]) {
    const value = req.headers?.[name];
    if (!value) continue;
    try {
      if (new URL(String(value)).host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function neonAuthUrl() {
  const raw = String(process.env.NEON_AUTH_URL || DEFAULT_NEON_AUTH_URL).replace(/\/+$/, "");
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 5000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function validateViaGetSession(authUrl, token, req) {
  const host = String(req.headers?.["x-forwarded-host"] || req.headers?.host || "")
    .split(",")[0].trim();
  const origin = host ? `https://${host}` : undefined;
  const attempts = [
    { authorization: `Bearer ${token}` },
    { cookie: `better-auth.session_token=${token}` },
  ];
  for (const authHeaders of attempts) {
    try {
      const r = await fetchWithTimeout(`${authUrl.href.replace(/\/+$/, "")}/get-session`, {
        headers: { accept: "application/json", ...(origin ? { origin } : {}), ...authHeaders },
      });
      if (!r.ok) continue;
      const data = await r.json().catch(() => null);
      const userId = data?.user?.id || data?.session?.userId || data?.session?.user_id;
      if (userId) return String(userId);
    } catch {
      // Tenta a próxima estratégia; o chamador decide o erro final.
    }
  }
  return null;
}

function base64UrlJson(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

async function validateJwt(authUrl, token) {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header, payload;
  try {
    header = base64UrlJson(parts[0]);
    payload = base64UrlJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== "EdDSA" || !header.kid) return null;
  const now = Math.floor(Date.now() / 1000);
  if (!payload.sub || !payload.exp || payload.exp <= now) return null;
  if (payload.nbf && payload.nbf > now + 60) return null;
  const issuers = new Set([authUrl.origin, authUrl.href.replace(/\/+$/, "")]);
  if (payload.iss && !issuers.has(String(payload.iss).replace(/\/+$/, ""))) return null;
  if (payload.aud) {
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.some((aud) => issuers.has(String(aud).replace(/\/+$/, "")))) return null;
  }
  if (!jwksCache.keys || Date.now() - jwksCache.at > 10 * 60 * 1000) {
    const r = await fetchWithTimeout(
      `${authUrl.href.replace(/\/+$/, "")}/.well-known/jwks.json`,
      { headers: { accept: "application/json" } },
    );
    if (!r.ok) return null;
    const data = await r.json().catch(() => null);
    if (!Array.isArray(data?.keys)) return null;
    jwksCache = { at: Date.now(), keys: data.keys };
  }
  const jwk = jwksCache.keys.find((key) => key.kid === header.kid);
  if (!jwk) return null;
  try {
    const publicKey = createPublicKey({ key: jwk, format: "jwk" });
    const valid = cryptoVerify(
      null,
      Buffer.from(`${parts[0]}.${parts[1]}`),
      publicKey,
      Buffer.from(parts[2], "base64url"),
    );
    return valid ? String(payload.sub) : null;
  } catch {
    return null;
  }
}

// Exige Authorization: Bearer <token de sessão do Neon Auth>.
// Retorna { userId } ou null (o handler responde 401 genérico).
export async function requireNeonAuth(req) {
  const match = /^Bearer\s+([^\s]+)$/i.exec(String(req.headers?.authorization || ""));
  const token = match?.[1] || "";
  if (token.length < 20 || token.length > 4096) return null;
  const authUrl = neonAuthUrl();
  if (!authUrl) return null;
  const bySession = await validateViaGetSession(authUrl, token, req).catch(() => null);
  if (bySession) return { userId: bySession };
  const byJwt = await validateJwt(authUrl, token).catch(() => null);
  return byJwt ? { userId: byJwt } : null;
}
