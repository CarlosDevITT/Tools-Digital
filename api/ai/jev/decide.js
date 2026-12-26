// Vercel serverless endpoint: JEV protocol powered by OpenAI Responses API.
// Requires OPENAI_API_KEY only on the server.
//
// Segurança (Lote 8):
// - Exige login: Authorization: Bearer <token de sessão do Neon Auth>,
//   validado no servidor (ver api/_lib/security.js). Sem login, 401.
// - Rate limit por IP, payload limitado e validado campo a campo.
// - `route` só pode ser um agente enviado (validado) ou "human_review":
//   a allowlist entra no JSON Schema e é conferida de novo na resposta.
// - Erros genéricos: nada de detalhe da OpenAI/runtime para o cliente.
import { rateLimit, requireNeonAuth, sameOrigin, securityHeaders } from "../../_lib/security.js";

const MAX_BODY_BYTES = 32 * 1024;
const MODES = ["manual", "assisted", "autonomous"];
const PRIORITIES = ["low", "normal", "high", "critical"];
const TASK_STATUSES = ["backlog", "running", "approval", "done", "blocked", "failed"];
const AGENT_STATUSES = ["idle", "working", "approval", "blocked", "error"];
const TOP_KEYS = new Set(["task", "agents", "mode", "state", "questions"]);

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
const cleanText = (value, max) =>
  typeof value === "string" && value.length <= max ? value.trim() : null;

function parseBody(req) {
  const length = Number(req.headers?.["content-length"] || 0);
  if (length > MAX_BODY_BYTES) return { error: 413 };
  let body = req.body;
  if (typeof body === "string") {
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) return { error: 413 };
    try { body = JSON.parse(body); } catch { return { error: 400 }; }
  }
  if (!isObject(body)) return { error: 400 };
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES) return { error: 413 };
  if (Object.keys(body).some((key) => !TOP_KEYS.has(key))) return { error: 400 };
  return { body };
}

function validatePayload(body) {
  const mode = body.mode === undefined ? "assisted" : body.mode;
  if (!MODES.includes(mode)) return null;
  if (body.state !== undefined
    && (typeof body.state !== "string" || body.state.length > 12000)) return null;
  if (body.questions !== undefined
    && (!Array.isArray(body.questions) || body.questions.length > 8)) return null;

  if (!isObject(body.task)) return null;
  const title = cleanText(body.task.title, 300);
  if (!title) return null;
  const description = body.task.description === undefined
    ? "" : cleanText(body.task.description, 2000);
  const project = body.task.project === undefined || body.task.project === null
    ? "" : cleanText(body.task.project, 160);
  const agent = body.task.agent === undefined || body.task.agent === null
    ? "" : cleanText(body.task.agent, 80);
  if (description === null || project === null || agent === null) return null;
  const priority = body.task.priority === undefined ? "normal" : body.task.priority;
  const status = body.task.status === undefined ? "backlog" : body.task.status;
  if (!PRIORITIES.includes(priority) || !TASK_STATUSES.includes(status)) return null;

  if (!Array.isArray(body.agents) || body.agents.length < 1 || body.agents.length > 32) {
    return null;
  }
  const agents = [];
  const names = new Set();
  for (const raw of body.agents) {
    if (!isObject(raw)) return null;
    const name = cleanText(raw.name, 80);
    const role = raw.role === undefined ? "" : cleanText(raw.role, 160);
    if (!name || role === null || names.has(name)) return null;
    const agentStatus = raw.status === undefined ? "idle" : raw.status;
    const autonomy = raw.autonomy === undefined ? "manual" : raw.autonomy;
    if (!AGENT_STATUSES.includes(agentStatus) || !MODES.includes(autonomy)) return null;
    const tools = raw.tools === undefined ? [] : raw.tools;
    if (!Array.isArray(tools) || tools.length > 20
      || tools.some((tool) => cleanText(tool, 60) === null)) return null;
    names.add(name);
    agents.push({ name, role, status: agentStatus, autonomy, tools });
  }

  return {
    mode,
    task: { title, description, project, agent, priority, status },
    agents,
    routes: [...names, "human_review"],
  };
}

function decisionSchema(routes) {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      route: { type: "string", enum: routes },
      priority: { type: "string", enum: PRIORITIES },
      quality_score: { type: "number", minimum: 0, maximum: 100 },
      safe_to_continue: { type: "boolean" },
      confidence: { type: "number", minimum: 0, maximum: 1 },
      reason: { type: "string", maxLength: 1000 },
      next_action: { type: "string", maxLength: 1000 },
    },
    required: ["route", "priority", "quality_score", "safe_to_continue",
      "confidence", "reason", "next_action"],
  };
}

function validDecision(decision, routes) {
  return isObject(decision)
    && routes.includes(decision.route)
    && PRIORITIES.includes(decision.priority)
    && Number.isFinite(decision.quality_score)
    && decision.quality_score >= 0 && decision.quality_score <= 100
    && typeof decision.safe_to_continue === "boolean"
    && Number.isFinite(decision.confidence)
    && decision.confidence >= 0 && decision.confidence <= 1
    && cleanText(decision.reason, 1000) !== null
    && cleanText(decision.next_action, 1000) !== null;
}

export default async function handler(req, res) {
  securityHeaders(res);
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return res.status(405).json({ error: "method_not_allowed" });
  }
  if (!sameOrigin(req)) return res.status(403).json({ error: "forbidden" });
  if (!rateLimit(req, res, { key: "jev", limit: 20, windowMs: 5 * 60 * 1000 })) return;
  if (!String(req.headers?.["content-type"] || "").toLowerCase().startsWith("application/json")) {
    return res.status(415).json({ error: "unsupported_media_type" });
  }
  const auth = await requireNeonAuth(req);
  if (!auth) return res.status(401).json({ error: "unauthorized" });
  if (!process.env.OPENAI_API_KEY) {
    return res.status(503).json({ error: "openai_not_configured" });
  }

  const parsed = parseBody(req);
  if (parsed.error) {
    return res.status(parsed.error).json({
      error: parsed.error === 413 ? "payload_too_large" : "invalid_payload",
    });
  }
  const payload = validatePayload(parsed.body);
  if (!payload) return res.status(400).json({ error: "invalid_payload" });

  const model = process.env.OPENAI_JEV_MODEL || "gpt-5.6-luna";
  const system = "Você é o motor JEV do Tools Digital. Tome decisões operacionais estruturadas. Choice=route/priority; Score=quality_score/confidence; Noul=safe_to_continue. Ações de alto impacto (financeiro, credenciais, exclusão, publicação, envio externo, produção ou dados sensíveis) exigem human_review. Nunca alegue ter executado ferramenta. Responda somente no schema.";
  const input = JSON.stringify({
    task: payload.task,
    agents: payload.agents,
    available_routes: payload.routes,
    mode: payload.mode,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const r = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      signal: controller.signal,
      headers: {
        authorization: "Bearer " + process.env.OPENAI_API_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        instructions: system,
        input,
        store: false,
        max_output_tokens: 500,
        text: {
          format: {
            type: "json_schema",
            name: "jev_decision",
            strict: true,
            schema: decisionSchema(payload.routes),
          },
        },
      }),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok || !data) {
      return res.status(r.status === 429 ? 503 : 502).json({ error: "jev_unavailable" });
    }
    const raw = data.output_text
      || data.output?.flatMap((x) => x.content || []).find((x) => x.type === "output_text")?.text;
    let decision;
    try { decision = JSON.parse(raw || ""); } catch { decision = null; }
    if (!validDecision(decision, payload.routes)) {
      return res.status(502).json({ error: "jev_unavailable" });
    }
    return res.status(200).json({
      ...decision,
      source: "openai",
      model: data.model || model,
      response_id: data.id || null,
      usage: {
        input_tokens: Number(data.usage?.input_tokens) || 0,
        output_tokens: Number(data.usage?.output_tokens) || 0,
      },
    });
  } catch {
    return res.status(502).json({ error: "jev_unavailable" });
  } finally {
    clearTimeout(timer);
  }
}
