// Dashboard (atualizado v5.73.2) e telas simples.
// Só dados reais já presentes no state/cockpit — nenhuma chamada nova
// ao Neon e nenhum número inventado. Cards de módulo sem acesso
// (canAccess) não aparecem.
import { monthlySaasTotals } from "../modules/tools-cockpit.js?v=5.73.2";
import { projectSource } from "../modules/project-source.js?v=5.73.2";
import { esc } from "../lib/dom.js?v=5.73.2";
import { money, moneyValue, monthKey } from "../lib/format.js?v=5.73.2";
import { renderChart } from "../lib/data-ui.js?v=5.73.2";

export function createDashboard(ctx) {
  const { state, store, tools, projects, toolCard, syncLabel, canAccess } = ctx;
  const can = (id) => (canAccess ? canAccess(id) : true);

  const isFixedBill = (t) => t?.metadata?.fixedBill === true;
  const txTime = (t) => Number(t.createdAt) || (t.created_at ? new Date(t.created_at).getTime() : 0);
  const monthLabel = (key) => {
    const [y, m] = key.split("-").map(Number);
    const label = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
    return label.charAt(0).toUpperCase() + label.slice(1);
  };
  const relDay = (ts) => {
    const days = Math.round((new Date(ts).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
    if (days === 0) return "hoje";
    if (days === 1) return "amanhã";
    if (days === -1) return "ontem";
    if (days > 1) return `em ${days} dias`;
    return `há ${-days} dias`;
  };

  // Série real entradas x saídas dos últimos 6 meses (transações locais).
  function financeSeries() {
    const now = new Date();
    const months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: monthKey(d.getTime()), label: d.toLocaleDateString("pt-BR", { month: "short" }).replace(".", ""), income: 0, expenses: 0 });
    }
    const byKey = new Map(months.map((m) => [m.key, m]));
    for (const t of state.transactions || []) {
      const m = byKey.get(monthKey(txTime(t)));
      if (!m) continue;
      if (t.amount > 0) m.income += t.amount;
      else if (t.amount < 0) m.expenses += Math.abs(t.amount);
    }
    return months;
  }

  // Saudação/data acompanham o relógio mesmo com o painel aberto por
  // horas: timer leve de 60s + retorno à aba/janela atualizam só os
  // dois textos (sem re-render, sem perder scroll, foco ou gráfico).
  // Ao sair do dashboard, o próximo tick/wake não encontra os elementos
  // e limpa timer e listeners; voltar à tela rearma pelo bindDashboard.
  const greetingFor = (now) => {
    const hour = now.getHours();
    return hour >= 5 && hour < 12 ? "Bom dia" : hour >= 12 && hour < 18 ? "Boa tarde" : "Boa noite";
  };
  const firstNameOf = () => (state.profile?.display_name || state.session?.user?.name || "").trim().split(/\s+/)[0];
  let clockTimer = null;
  function paintClock() {
    const greetingEl = document.querySelector("#dashGreeting");
    const dateEl = document.querySelector("#dashDateLine");
    if (!greetingEl || !dateEl || !greetingEl.isConnected) { stopClockWatcher(); return; }
    const now = new Date();
    const name = firstNameOf();
    const greeting = `${greetingFor(now)}${name ? `, ${name}` : ""}.`;
    if (greetingEl.textContent !== greeting) greetingEl.textContent = greeting;
    const dateLine = now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    if (dateEl.textContent !== dateLine) dateEl.textContent = dateLine;
  }
  function onClockWake() {
    if (document.visibilityState === "hidden") return;
    paintClock();
  }
  function stopClockWatcher() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
    document.removeEventListener("visibilitychange", onClockWake);
    window.removeEventListener("focus", onClockWake);
  }
  function startClockWatcher() {
    paintClock();
    if (clockTimer) return;
    clockTimer = setInterval(paintClock, 60000);
    document.addEventListener("visibilitychange", onClockWake);
    window.addEventListener("focus", onClockWake);
  }

  function bindDashboard() {
    startClockWatcher();
    const canvas = document.querySelector("#dashChart");
    if (!canvas || !can("finance")) return;
    const series = financeSeries();
    if (!series.some((m) => m.income || m.expenses)) return;
    renderChart(canvas, {
      type: "bar",
      labels: series.map((m) => m.label),
      datasets: [
        { label: "Entradas", data: series.map((m) => m.income / 100), borderRadius: 6 },
        { label: "Saídas", data: series.map((m) => m.expenses / 100), borderRadius: 6 },
      ],
      options: {
        plugins: {
          legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10 } },
          tooltip: { callbacks: { label: (c) => ` ${c.dataset.label}: ${moneyValue(c.parsed.y)}` } },
        },
        scales: { y: { ticks: { callback: (v) => moneyValue(v) } } },
      },
    }).then((chart) => {
      if (!chart) {
        const fallback = document.querySelector("#dashChartFallback");
        if (fallback) {
          fallback.hidden = false;
          fallback.innerHTML = series.map((m) =>
            `<div class="dash-fallback-row"><span>${esc(m.label)}</span><b class="positive">${money(m.income)}</b><b class="negative">${money(-m.expenses)}</b></div>`).join("");
        }
        canvas.hidden = true;
      }
    });
  }

  function dashboard() {
    const now = new Date();
    const greeting = greetingFor(now);
    const firstName = firstNameOf();
    const dateLine = now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
    const [syncText, syncStatus] = state.session ? syncLabel() : ["Sessão local", "offline"];
    const pendingOps = store?.get("td:ops:queue", [])?.length || 0;
    const syncPending = store?.get("td:sync:pending", false);

    const fav = tools.filter((t) => state.favorites.has(t.id));
    const recent = state.recent.map((id) => tools.find((t) => t.id === id)).filter(Boolean);
    const mostUsed = [...tools].filter((t) => (state.usage[t.id] || 0) > 0)
      .sort((a, b) => (state.usage[b.id] || 0) - (state.usage[a.id] || 0)).slice(0, 4);
    const userProjects = projectSource(state);
    const notes = [...state.notes]
      .sort((a, b) => (b.pinned - a.pinned) || ((b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)))
      .slice(0, 4);

    // Financeiro do mês corrente (mesma base da tela do Financeiro:
    // transações por createdAt, amount em centavos com sinal).
    const thisMonth = monthKey(now.getTime());
    const monthTx = (state.transactions || []).filter((t) => monthKey(txTime(t)) === thisMonth);
    const income = monthTx.filter((t) => t.amount > 0).reduce((a, b) => a + b.amount, 0);
    const expenses = monthTx.filter((t) => t.amount < 0).reduce((a, b) => a + b.amount, 0);
    const series = financeSeries();
    const hasSeries = series.some((m) => m.income || m.expenses);
    const bills = (state.transactions || [])
      .filter((t) => isFixedBill(t) && t.status !== "paid" && t.dueOn)
      .map((t) => ({ ...t, due: new Date(t.dueOn + "T12:00:00").getTime() }))
      .filter((t) => t.due <= now.getTime() + 30 * 864e5)
      .sort((a, b) => a.due - b.due)
      .slice(0, 4);
    const billsTotal = bills.reduce((a, b) => a + Math.abs(b.amount), 0);

    // AI Operations: só conta se já existe dado salvo (sem seed inventado).
    const ai = can("agents") ? store?.get("td:ai-ops:v1", null) : null;
    const aiTasks = Array.isArray(ai?.tasks) ? ai.tasks : [];
    const aiApproval = aiTasks.filter((t) => t.status === "approval");
    const aiRunning = aiTasks.filter((t) => t.status === "running");

    // Atividade: nuvem + local, sem duplicar o mesmo evento.
    const seen = new Set();
    const activity = [
      ...(state.cloudActivity || []).map((a) => ({ module: a.module, action: a.action, label: a.label, at: new Date(a.created_at).getTime() })),
      ...(state.activity || []).map((a) => ({ module: a.module, action: a.action, label: a.label, at: a.at })),
    ].filter((a) => a.at && !seen.has([a.module, a.action, a.label, Math.floor(a.at / 6e4)].join("|")) &&
      seen.add([a.module, a.action, a.label, Math.floor(a.at / 6e4)].join("|")))
      .sort((a, b) => b.at - a.at).slice(0, 6);

    const saas = Object.entries(monthlySaasTotals());

    const kpis = [
      can("finance") && { go: "finance", label: `Saldo de ${monthLabel(thisMonth).split(" de ")[0].toLowerCase()}`, value: money(income + expenses), hint: `${money(income)} entradas · ${money(expenses)} saídas`, tone: income + expenses >= 0 ? "positive" : "negative" },
      can("projects") && { go: "projects", label: "Projetos", value: userProjects.length, hint: state.session ? "salvos na nuvem" : "workspaces ativos" },
      can("notes") && { go: "notes", label: "Notas", value: state.notes.length, hint: notes[0] ? `última ${relDay(notes[0].updatedAt || notes[0].createdAt)}` : "nenhuma ainda" },
      can("tools") && { go: "tools", label: "Ferramentas", value: tools.length, hint: `${fav.length} favoritas · ${recent.length} recentes` },
      ai && { go: "agents", label: "AI Operations", value: aiRunning.length, hint: aiApproval.length ? `${aiApproval.length} aguardando aprovação` : "em execução agora", tone: aiApproval.length ? "warn" : "" },
    ].filter(Boolean);

    const actions = [
      can("notes") && { go: "notes", icon: "＋", title: "Nova nota", hint: "Registrar uma ideia" },
      can("finance") && { go: "finance", icon: "$", title: "Lançamento", hint: "Entrada ou saída do mês" },
      can("flow") && { go: "flow", icon: "⌁", title: "Novo fluxo", hint: "Abrir whiteboard" },
      can("qrcode") && { go: "qrcode", icon: "▦", title: "Gerar QR", hint: "Criar QR Code" },
      can("tools") && { go: "tools", icon: "◫", title: "Explorar tools", hint: "Abrir biblioteca" },
    ].filter(Boolean).slice(0, 4);

    const empty = (text, go, cta) =>
      `<div class="dash-empty"><span>${text}</span>${go ? `<button data-go="${go}">${cta}</button>` : ""}</div>`;
    const head = (title, go, cta) =>
      `<div class="dash-card-head"><h2>${title}</h2>${go ? `<button data-go="${go}">${cta}</button>` : ""}</div>`;

    return `
    <div class="dash">
      <header class="dash-hero">
        <div class="dash-hero-copy">
          <div class="dash-kicker">
            <span class="eyebrow" id="dashDateLine">${esc(dateLine)}</span>
            <span id="syncStatus" class="sync-status ${syncStatus}"><i></i><span>${esc(syncText)}</span></span>
          </div>
          <h1 id="dashGreeting">${greeting}${firstName ? `, ${esc(firstName)}` : ""}.</h1>
          <p>${syncPending || pendingOps
            ? `Há sincronização pendente${pendingOps ? ` (${pendingOps} operação(ões) na fila offline)` : ""} — sobe sozinha quando a conexão voltar.`
            : "Seu trabalho, projetos e ferramentas em um só lugar."}</p>
        </div>
        <button class="dash-search" data-action="command">⌕ Buscar <kbd>Ctrl K</kbd></button>
      </header>

      ${kpis.length ? `<div class="dash-kpis">${kpis.map((k) => `
        <button class="dash-kpi" data-go="${k.go}">
          <span>${esc(k.label)}</span>
          <strong class="${k.tone || ""}">${esc(String(k.value))}</strong>
          <small>${esc(k.hint)}</small>
        </button>`).join("")}</div>` : ""}

      ${actions.length ? `<div class="dash-actions">${actions.map((a) => `
        <button data-go="${a.go}"><i>${a.icon}</i><span><strong>${a.title}</strong><small>${a.hint}</small></span></button>`).join("")}</div>` : ""}

      ${can("finance") ? `
      <div class="dash-grid dash-grid-finance">
        <section class="dash-card">
          ${head(`Financeiro · ${monthLabel(thisMonth)}`, "finance", "Abrir financeiro")}
          <div class="dash-fin-numbers">
            <div><span>Entradas</span><strong class="positive">${money(income)}</strong><small>${monthTx.filter((t) => t.amount > 0).length} lançamentos</small></div>
            <div><span>Saídas</span><strong class="negative">${money(expenses)}</strong><small>${monthTx.filter((t) => t.amount < 0).length} lançamentos</small></div>
            <div><span>Saldo do mês</span><strong class="${income + expenses >= 0 ? "positive" : "negative"}">${money(income + expenses)}</strong><small>${monthTx.length} no total</small></div>
          </div>
          ${hasSeries
            ? `<div class="dash-chart"><canvas id="dashChart" aria-label="Entradas e saídas dos últimos 6 meses"></canvas></div><div id="dashChartFallback" hidden></div>`
            : empty("Sem lançamentos nos últimos 6 meses para montar o gráfico.", "finance", "Fazer primeiro lançamento")}
        </section>
        <section class="dash-card">
          ${head("Contas fixas próximas", "finance", "Ver todas")}
          ${bills.length ? `<div class="dash-list">${bills.map((b) => `
            <button data-go="finance">
              <span><strong>${esc(b.description || "Conta fixa")}</strong>
              <small class="${b.due < now.setHours(0, 0, 0, 0) ? "dash-overdue" : ""}">vence ${relDay(b.due)} · ${new Date(b.due).toLocaleDateString("pt-BR")}</small></span>
              <b>${money(Math.abs(b.amount))}</b>
            </button>`).join("")}</div>
            <p class="dash-card-foot">Total próximo: <strong>${money(billsTotal)}</strong></p>`
            : empty("Nenhuma conta fixa vencendo nos próximos 30 dias.", "finance", "Cadastrar conta fixa")}
        </section>
      </div>` : ""}

      <div class="dash-grid">
        ${can("projects") ? `<section class="dash-card">
          ${head("Projetos", "projects", "Ver todos")}
          ${userProjects.length ? `<div class="dash-list">${userProjects.slice(0, 4).map((p) => `
            <button data-go="projects"><i class="dash-avatar">${esc((p.name || "?").slice(0, 2).toUpperCase())}</i>
            <span><strong>${esc(p.name)}</strong><small>${esc(p.status || "")}</small></span><b>→</b></button>`).join("")}</div>`
            : empty("Nenhum projeto salvo ainda.", "projects", "Criar projeto")}
        </section>` : ""}

        ${can("notes") ? `<section class="dash-card">
          ${head("Notas recentes", "notes", "Abrir notas")}
          ${notes.length ? `<div class="dash-list">${notes.map((n) => `
            <button data-go="notes"><span><strong>${n.pinned ? "⌖ " : ""}${esc(n.title || "Sem título")}</strong>
            <small>${esc((n.body || "").slice(0, 70)) || relDay(n.updatedAt || n.createdAt)}</small></span>
            <b>${relDay(n.updatedAt || n.createdAt)}</b></button>`).join("")}</div>`
            : empty("Nenhuma nota ainda.", "notes", "Criar primeira nota")}
        </section>` : ""}

        ${ai ? `<section class="dash-card">
          ${head("AI Operations", "agents", "Abrir central")}
          ${aiApproval.length || aiRunning.length ? `<div class="dash-list">${[...aiApproval, ...aiRunning].slice(0, 4).map((t) => `
            <button data-go="agents"><span><strong>${esc(t.title || "Tarefa")}</strong>
            <small>${esc(t.agent || "")}${t.project ? ` · ${esc(t.project)}` : ""}</small></span>
            <b class="${t.status === "approval" ? "dash-warn" : ""}">${t.status === "approval" ? "aprovar" : "rodando"}</b></button>`).join("")}</div>`
            : empty("Nenhuma tarefa de IA em execução ou aguardando aprovação.", "agents", "Criar tarefa")}
        </section>` : ""}

        <section class="dash-card">
          ${head("Atividade recente", can("account") ? "account" : "", "Ver conta")}
          ${activity.length ? `<div class="dash-list dash-activity">${activity.map((a) => `
            <div><i></i><span><strong>${esc(a.module || "")}</strong>
            <small>${esc([a.action, a.label].filter(Boolean).join(" · "))}</small></span>
            <b>${relDay(a.at)}</b></div>`).join("")}</div>`
            : empty("Nenhuma atividade registrada ainda.")}
        </section>

        ${can("tools") && saas.length ? `<section class="dash-card">
          ${head("SaaS Tracker", "tools", "Ferramentas")}
          <div class="dash-saas">${saas.map(([currency, value]) =>
            `<span><b>${esc(currency)}</b> ${moneyValue(value, currency)}<small>/mês</small></span>`).join("")}</div>
          <p class="dash-card-foot">Custo mensal normalizado das ferramentas cadastradas.</p>
        </section>` : ""}
      </div>

      ${can("tools") ? `
      <div class="dash-section-head"><h2>${recent.length ? "Acesso recente" : fav.length ? "Favoritas" : "Ferramentas"}</h2><button data-go="tools">Biblioteca</button></div>
      <div class="grid">${(recent.length ? recent : fav.length ? fav : mostUsed.length ? mostUsed : tools.slice(0, 4)).slice(0, 4).map(toolCard).join("")}</div>
      ${mostUsed.length && recent.length ? `
      <div class="dash-section-head"><h2>Mais usadas</h2><button data-go="tools">Biblioteca</button></div>
      <div class="grid">${mostUsed.map(toolCard).join("")}</div>` : ""}` : ""}
    </div>`;
  }

  function saasDashboard() {
    const entries = Object.entries(monthlySaasTotals());
    return `<section class="dash-card dash-saas-card"><div class="dash-card-head"><h2>SaaS Tracker</h2></div><div class="dash-saas">${entries.length ? entries.map(([currency, value]) => `<span><b>${esc(currency)}</b> ${moneyValue(value, currency)}<small>/mês</small></span>`).join("") : "<span>Nenhum custo cadastrado</span>"}</div></section>`;
  }
  function qrView() { return `<div class="hero"><span class="eyebrow">Utilitário nativo</span><h1>QR Code</h1><p>Gere um QR Code sem sair do seu workspace.</p></div><div class="qr-layout"><form class="card qr-form" id="qrForm"><label>Texto ou URL</label><input class="search" id="qrText" placeholder="https://..." required><label>Tamanho</label><select id="qrSize"><option>256</option><option selected>512</option><option>768</option><option>1024</option></select><button class="primary">Gerar QR Code</button></form><article class="card qr-preview"><div id="qrOutput"><span>Seu QR aparecerá aqui</span></div><a id="qrDownload" class="primary download-link" hidden download="tools-digital-qr.png">Baixar PNG</a></article></div>`; }
  function agentsView() { return `<div id="aiOperationsMount"></div>`; }
  function flowView() { return `<div class="flow-page"><div class="hero flow-hero"><span class="eyebrow">Canvas Workspace</span><h1>Fluxo Tools</h1><p>Mapeie ideias, arquitetura, processos e integrações dentro do Tools Digital.</p></div><div id="flowMount"></div></div>`; }

  return { dashboard, bindDashboard, saasDashboard, qrView, agentsView, flowView };
}
