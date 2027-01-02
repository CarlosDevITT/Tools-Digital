// Financeiro (Lote 6) — módulo refeito do zero, mais simples.
//
// O que foi preservado do módulo antigo (dados e formato, sem exceção):
// - Mesmas transações em state.transactions e em localStorage
//   "td:transactions", com os mesmos campos (description, category,
//   amount em centavos com sinal, financeScope PF/PJ, financeEntityId,
//   counterparty, financeMemberId, financeAccountId, personalScope,
//   status, recurrence, dueOn, metadata...).
// - Mesmas funções do Neon (saveFinanceTransaction, deleteCloudRecord,
//   makeCloudId) e as mesmas chaves "td:finance:scope"/"td:finance:member".
// - Contas fixas continuam sendo transações com metadata.fixedBill,
//   como sempre foram — inclusive leitura de energia (kWh/tarifa).
//
// O que saiu da UI (dados/backend intactos no Neon): workspace familiar
// completo (convites, membros, contas/carteiras, sincronização familiar),
// gerenciador de CNPJs, visão geral com "saúde do período", duplicar
// transação e desfazer exclusão. Restou o mínimo para o escopo funcionar:
// alternância PF/PJ, filtro de empresa, Minha conta/Família e os campos
// de empresa/conta/destino no lançamento, quando já existem dados disso.
import { dialog, alertConfirm, alertError, toast, showValidationMessage } from "../lib/alerts.js?v=5.73.2";
import { esc } from "../lib/dom.js?v=5.73.2";
import { money, monthKey, download } from "../lib/format.js?v=5.73.2";
import { maskCurrency, enhanceSelect, enhanceDate } from "../lib/forms.js?v=5.73.2";
import { renderGrid, renderChart } from "../lib/data-ui.js?v=5.73.2";
import { saveFinanceTransaction, deleteCloudRecord, makeCloudId, rememberCloudDeletion, refreshSyncPendingFlag } from "../services/neon.js?v=5.73.2";

// ---------------------------------------------------------------------------
// Estado da tela (só em memória; nada novo vai para o localStorage)
// ---------------------------------------------------------------------------
let selectedMonth = monthKey(Date.now()); // "YYYY-MM"
let selectedEntityId = ""; // empresa filtrada no PJ ("" = todas)

const isFixedBill = (t) => t?.metadata?.fixedBill === true;
const scopeOf = (t) => t.financeScope || "personal";
const dateLabel = (ts) => new Date(ts).toLocaleDateString("pt-BR");
const monthLabel = (key) => {
  const [y, m] = key.split("-").map(Number);
  const label = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return label.charAt(0).toUpperCase() + label.slice(1);
};
function shiftMonth(key, delta) {
  const [y, m] = key.split("-").map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1).getTime());
}

// Categorias sugeridas (as mesmas do módulo antigo) + as já usadas.
function defaultCategories(scope, type) {
  if (scope === "business") {
    return type === "in"
      ? ["Vendas", "Serviços", "Recebimentos", "Outras receitas"]
      : ["Fornecedores", "Impostos e taxas", "Pró-labore", "Marketing", "Software", "Operacional", "Outras despesas"];
  }
  return type === "in"
    ? ["Salário", "Freelance", "Investimentos", "Outras receitas"]
    : ["Moradia", "Alimentação", "Transporte", "Saúde", "Lazer", "Educação", "Outras despesas"];
}

// Filtro pessoal (mantido do módulo antigo; coberto por tests/finance.test.js).
export function matchesPersonalFinanceFilter(transaction, { memberFilter = "me", members = [], userId = "" } = {}) {
  if (memberFilter === "family") return transaction.personalScope === "family";
  const me = members.find((member) => member.isMe);
  if (memberFilter === "me") {
    return transaction.ownerId
      ? transaction.ownerId === userId
      : !transaction.financeMemberId || transaction.financeMemberId === me?.id;
  }
  return transaction.financeMemberId === memberFilter;
}

// Transações visíveis no escopo/mês atuais.
function visibleTransactions(ctx) {
  return (ctx.state.transactions || [])
    .filter((t) => scopeOf(t) === ctx.scope)
    .filter((t) => ctx.scope !== "business" || !selectedEntityId || t.financeEntityId === selectedEntityId)
    .filter((t) =>
      ctx.scope !== "personal" ||
      matchesPersonalFinanceFilter(t, {
        memberFilter: ctx.memberFilter === "family" ? "family" : "me",
        members: ctx.members,
        userId: ctx.state.session?.user?.id || "",
      })
    )
    .filter((t) => monthKey(t.createdAt) === selectedMonth)
    .sort((a, b) => b.createdAt - a.createdAt);
}

function cacheTransactions(ctx) {
  ctx.store.set("td:transactions", ctx.state.transactions);
}

// Salva local + Neon do mesmo jeito que o módulo antigo fazia.
async function persistTransaction(ctx, tx, action) {
  cacheTransactions(ctx);
  try {
    if (ctx.state.session) {
      await saveFinanceTransaction(tx);
      refreshSyncPendingFlag();
    } else {
      ctx.store.set("td:sync:pending", true);
      ctx.queueCloudSync();
    }
    ctx.audit("Financeiro", action, tx.description);
    return true;
  } catch (e) {
    ctx.store.set("td:sync:pending", true);
    console.error("Finance save:", e);
    toast("Salvo neste aparelho · sincronização pendente", "error");
    return false;
  }
}

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------
export function financeView(ctx) {
  const list = visibleTransactions(ctx);
  const income = list.filter((t) => t.amount > 0).reduce((sum, t) => sum + t.amount, 0);
  const expenses = list.filter((t) => t.amount < 0).reduce((sum, t) => sum + t.amount, 0);
  const companies = (ctx.entities || []).filter((x) => x.kind === "business");
  if (selectedEntityId && !companies.some((c) => c.id === selectedEntityId)) selectedEntityId = "";
  const hasFamily = ctx.scope === "personal" &&
    ((ctx.members || []).length > 1 || (ctx.state.transactions || []).some((t) => t.personalScope === "family"));

  return `
  <div class="module-head">
    <div class="hero">
      <span class="eyebrow">Financeiro</span>
      <h1>Financeiro</h1>
      <p>Pessoal e empresa separados, sincronizados no Neon.</p>
    </div>
    <div class="module-actions">
      <button class="ghost-action" id="finImportBtn">↑ Importar</button>
      <input id="finImportFile" type="file" accept="application/json,.json" hidden>
      <button class="ghost-action" id="finBackupBtn">↓ Backup</button>
      <button class="ghost-action" id="finCsvBtn">↓ CSV</button>
      <button class="primary" id="finNewBtn">＋ Lançamento</button>
    </div>
  </div>

  <div class="fin-toolbar">
    <div class="fin-scope" role="tablist" aria-label="Escopo">
      <button data-fin-scope="personal" class="${ctx.scope === "personal" ? "active" : ""}">PF · Pessoal</button>
      <button data-fin-scope="business" class="${ctx.scope === "business" ? "active" : ""}">PJ · Empresa</button>
    </div>
    ${ctx.scope === "business" && companies.length ? `
      <select id="finEntity" class="fin-entity" aria-label="Empresa">
        <option value="">Todas as empresas</option>
        ${companies.map((c) => `<option value="${esc(c.id)}" ${selectedEntityId === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select>` : ""}
    ${hasFamily ? `
      <div class="fin-scope" aria-label="Conta">
        <button data-fin-member="me" class="${ctx.memberFilter !== "family" ? "active" : ""}">Minha conta</button>
        <button data-fin-member="family" class="${ctx.memberFilter === "family" ? "active" : ""}">Família</button>
      </div>` : ""}
    <div class="fin-month">
      <button class="btn" id="finPrevMonth" aria-label="Mês anterior">‹</button>
      <strong>${esc(monthLabel(selectedMonth))}</strong>
      <button class="btn" id="finNextMonth" aria-label="Próximo mês">›</button>
      <button class="ghost-action" id="finThisMonth">Hoje</button>
    </div>
  </div>

  <div class="fin-cards">
    <article class="card fin-card"><p>Saldo do mês</p><div class="money ${income + expenses >= 0 ? "positive" : "negative"}">${money(income + expenses)}</div><small>${list.length} lançamentos</small></article>
    <article class="card fin-card"><p>Entradas</p><div class="money positive">${money(income)}</div><small>${list.filter((t) => t.amount > 0).length} entradas</small></article>
    <article class="card fin-card"><p>Saídas</p><div class="money negative">${money(expenses)}</div><small>${list.filter((t) => t.amount < 0).length} saídas</small></article>
  </div>

  <section class="card fin-chart-card">
    <div class="fin-section-head"><h2>Despesas por categoria</h2><small>${esc(monthLabel(selectedMonth))}</small></div>
    <div class="fin-chart"><canvas id="finChart"></canvas></div>
    <div id="finChartFallback" class="fin-empty" hidden></div>
  </section>

  <section class="card fin-table-card">
    <div class="fin-section-head"><h2>Lançamentos</h2><small>${list.length} no mês</small></div>
    <div id="finGrid"></div>
  </section>

  ${ctx.scope === "personal" ? fixedBillsHtml(ctx) : ""}`;
}

// ---------------------------------------------------------------------------
// Contas fixas (mesmo formato de sempre: transação com metadata.fixedBill)
// ---------------------------------------------------------------------------
const FIXED_BILL_TYPES = {
  electricity: { icon: "⚡", label: "Luz" },
  water: { icon: "💧", label: "Água" },
  rent: { icon: "⌂", label: "Aluguel" },
  internet: { icon: "⌁", label: "Internet" },
  condo: { icon: "▦", label: "Condomínio" },
  other: { icon: "●", label: "Outra" },
};

function fixedBillStatus(t) {
  if (t.status === "paid") return ["Pago", "paid"];
  const due = t.dueOn ? new Date(t.dueOn + "T23:59:59") : null;
  return due && due < Date.now() ? ["Atrasada", "overdue"] : ["Pendente", "pending"];
}

function fixedBillsHtml(ctx) {
  const list = (ctx.state.transactions || [])
    .filter((t) => scopeOf(t) === "personal" && isFixedBill(t))
    .sort((a, b) => String(a.dueOn || "").localeCompare(String(b.dueOn || "")));
  const pendingTotal = list
    .filter((t) => fixedBillStatus(t)[1] !== "paid")
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);

  return `
  <section class="card fin-fixed">
    <div class="fin-section-head">
      <div><h2>Contas fixas</h2><small>${list.length} cadastradas · ${money(pendingTotal)} pendente</small></div>
      <button class="primary" id="finNewFixed">＋ Conta fixa</button>
    </div>
    ${list.length ? `<div class="fin-fixed-list">${list.map((t) => {
      const type = FIXED_BILL_TYPES[t.metadata?.billType] || FIXED_BILL_TYPES.other;
      const [label, status] = fixedBillStatus(t);
      const usage = t.metadata?.consumptionKwh;
      return `<article class="fin-fixed-item">
        <span class="fin-fixed-icon">${type.icon}</span>
        <div class="fin-fixed-copy">
          <strong>${esc(t.description)}</strong>
          <small>${esc(type.label)}${t.metadata?.variableAmount ? " · variável" : ""} · vence ${t.dueOn ? dateLabel(new Date(t.dueOn + "T12:00:00").getTime()) : "—"}${usage != null ? ` · ${Number(usage).toLocaleString("pt-BR")} kWh` : ""}</small>
        </div>
        <b>${money(Math.abs(t.amount))}</b>
        <span class="fin-status ${status}">${label}</span>
        ${status !== "paid" ? `<button class="btn fin-small" data-fin-pay="${esc(t.id)}">Marcar paga</button>` : ""}
        <button class="btn fin-small" data-fin-fixed-edit="${esc(t.id)}">Editar</button>
        <button class="btn fin-small fin-danger" data-fin-fixed-delete="${esc(t.id)}">Excluir</button>
      </article>`;
    }).join("")}</div>`
    : `<p class="fin-empty">Nenhuma conta fixa cadastrada. Cadastre luz, água, aluguel ou outra despesa recorrente.</p>`}
  </section>`;
}

// ---------------------------------------------------------------------------
// Gráfico e tabela
// ---------------------------------------------------------------------------
async function paintChart(list) {
  const byCategory = {};
  list.filter((t) => t.amount < 0).forEach((t) => {
    const key = t.category || "Geral";
    byCategory[key] = (byCategory[key] || 0) + Math.abs(t.amount);
  });
  const entries = Object.entries(byCategory).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const canvas = document.querySelector("#finChart");
  const fallback = document.querySelector("#finChartFallback");
  if (!entries.length) {
    if (canvas) canvas.hidden = true;
    if (fallback) { fallback.hidden = false; fallback.textContent = "Sem despesas neste mês."; }
    return;
  }
  const chart = await renderChart(canvas, {
    type: "bar",
    labels: entries.map(([category]) => category),
    datasets: [{ label: "Despesas (R$)", data: entries.map(([, cents]) => cents / 100) }],
    options: { indexAxis: "y", plugins: { legend: { display: false } } },
  });
  if (!chart && fallback) {
    // CDN fora do ar: lista simples com os mesmos números.
    if (canvas) canvas.hidden = true;
    fallback.hidden = false;
    fallback.innerHTML = entries.map(([category, cents]) =>
      `<div class="fin-fallback-row"><span>${esc(category)}</span><b>${money(cents)}</b></div>`).join("");
  }
}

async function paintGrid(ctx, list) {
  const el = document.querySelector("#finGrid");
  if (!el) return;
  const statusLabel = (t) => (isFixedBill(t) ? fixedBillStatus(t)[0] : t.status === "pending" ? "Pendente" : "Pago");
  const rows = list.map((t) => ({
    id: t.id,
    date: t.createdAt,
    description: t.description || "",
    category: t.category || "Geral",
    amount: t.amount,
    status: statusLabel(t),
  }));
  const grid = await renderGrid(el, {
    columns: [
      { id: "date", name: "Data", formatter: (cell) => dateLabel(cell) },
      { id: "description", name: "Descrição" },
      { id: "category", name: "Categoria" },
      { id: "amount", name: "Valor", formatter: (cell) => money(cell) },
      { id: "status", name: "Status" },
      {
        id: "id",
        name: "Ações",
        sort: false,
        formatter: (cell) => {
          const html = `<button class="btn fin-small" data-fin-edit="${esc(cell)}">Editar</button> ` +
            `<button class="btn fin-small fin-danger" data-fin-delete="${esc(cell)}">Excluir</button>`;
          return window.gridjs?.html ? window.gridjs.html(html) : html;
        },
      },
    ],
    data: rows,
    pageSize: 10,
  });
  if (grid) return;
  // Fallback sem Grid.js (CDN fora): tabela simples com as mesmas ações.
  el.innerHTML = rows.length ? `<table class="fin-table"><thead><tr>
      <th>Data</th><th>Descrição</th><th>Categoria</th><th>Valor</th><th>Status</th><th>Ações</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${dateLabel(r.date)}</td><td>${esc(r.description)}</td>
      <td>${esc(r.category)}</td><td>${money(r.amount)}</td><td>${esc(r.status)}</td>
      <td><button class="btn fin-small" data-fin-edit="${esc(r.id)}">Editar</button>
      <button class="btn fin-small fin-danger" data-fin-delete="${esc(r.id)}">Excluir</button></td></tr>`).join("")}
    </tbody></table>`
    : `<p class="fin-empty">Nenhum lançamento neste mês.</p>`;
}

// ---------------------------------------------------------------------------
// Diálogo de lançamento (novo/editar)
// ---------------------------------------------------------------------------
function categoryOptions(ctx, scope, type, current) {
  const used = (ctx.state.transactions || [])
    .filter((t) => scopeOf(t) === scope && (type === "in" ? t.amount > 0 : t.amount < 0))
    .map((t) => t.category || "Geral");
  return [...new Set([...defaultCategories(scope, type), ...used, ...(current ? [current] : [])])].sort();
}

async function transactionDialog(ctx, tx = null) {
  const scope = tx ? scopeOf(tx) : ctx.scope;
  const companies = (ctx.entities || []).filter((x) => x.kind === "business");
  if (selectedEntityId && !companies.some((c) => c.id === selectedEntityId)) selectedEntityId = "";
  const accounts = ctx.accounts || [];
  const isoDate = tx ? new Date(tx.createdAt).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10);
  const brDate = isoDate.split("-").reverse().join("/");

  const result = await dialog({
    title: tx ? "Editar lançamento" : "Novo lançamento",
    width: 560,
    showCancelButton: true,
    confirmButtonText: tx ? "Salvar" : "Adicionar",
    customClass: { popup: "td-modal td-finance-modal" },
    html: `
      <div class="fin-type-picker">
        <button type="button" data-fin-type="in" class="${!tx || tx.amount > 0 ? "active" : ""}">＋ Entrada</button>
        <button type="button" data-fin-type="out" class="${tx?.amount < 0 ? "active" : ""}">− Saída</button>
      </div>
      <input id="finType" type="hidden" value="${tx?.amount < 0 ? "out" : "in"}">
      <div class="td-field"><label>Descrição</label>
        <input id="finDesc" maxlength="120" value="${esc(tx?.description || "")}"
          placeholder="${scope === "business" ? "Ex.: Pagamento do cliente" : "Ex.: Supermercado"}"></div>
      <div class="td-field-row">
        <div class="td-field"><label>Valor</label>
          <input id="finAmount" inputmode="decimal" placeholder="R$ 0,00"
            value="${tx ? (Math.abs(tx.amount) / 100).toFixed(2).replace(".", ",") : ""}"></div>
        <div class="td-field"><label>Data</label>
          <input id="finDate" value="${brDate}" data-iso="${isoDate}" placeholder="dd/mm/aaaa"></div>
      </div>
      <div class="td-field"><label>Categoria</label><select id="finCategory"></select></div>
      ${scope === "business" ? `
      <div class="td-field-row">
        <div class="td-field"><label>Empresa / CNPJ</label>
          <select id="finTxEntity"><option value="">Sem empresa específica</option>
          ${companies.map((c) => `<option value="${esc(c.id)}" ${tx?.financeEntityId === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select></div>
        <div class="td-field"><label>Cliente / fornecedor</label>
          <input id="finCounterparty" maxlength="100" value="${esc(tx?.counterparty || "")}" placeholder="Opcional"></div>
      </div>` : `
      <div class="td-field-row">
        ${accounts.length ? `<div class="td-field"><label>Conta</label>
          <select id="finTxAccount"><option value="">Sem conta específica</option>
          ${accounts.map((a) => `<option value="${esc(a.id)}" ${tx?.financeAccountId === a.id ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
          </select></div>` : ""}
        <div class="td-field"><label>Destino</label>
          <select id="finPersonalScope">
            <option value="individual" ${tx?.personalScope !== "family" ? "selected" : ""}>Minha conta</option>
            <option value="family" ${tx?.personalScope === "family" ? "selected" : ""}>Família</option>
          </select></div>
      </div>`}`,
    didOpen: async () => {
      const typeInput = document.querySelector("#finType");
      const categorySelect = document.querySelector("#finCategory");
      const paintCategories = (keep) => {
        const options = categoryOptions(ctx, scope, typeInput.value, keep || tx?.category);
        categorySelect.innerHTML = options.map((c) =>
          `<option value="${esc(c)}" ${c === (keep || tx?.category) ? "selected" : ""}>${esc(c)}</option>`).join("");
        return options;
      };
      paintCategories();
      // Botões ligados antes de qualquer await: se uma biblioteca
      // falhar ao carregar, o diálogo continua totalmente utilizável
      // (e fechável) com os campos nativos.
      let tom = null;
      document.querySelectorAll("[data-fin-type]").forEach((btn) => {
        btn.onclick = () => {
          typeInput.value = btn.dataset.finType;
          document.querySelectorAll("[data-fin-type]").forEach((b) => b.classList.toggle("active", b === btn));
          const options = paintCategories(categorySelect.value);
          if (tom) {
            tom.clear(true);
            tom.clearOptions();
            tom.addOptions(options.map((c) => ({ value: c, text: c })));
            tom.refreshOptions(false);
          }
        };
      });
      maskCurrency(document.querySelector("#finAmount"));
      enhanceDate(document.querySelector("#finDate"), { defaultDate: new Date(isoDate + "T12:00:00") });
      tom = await enhanceSelect(categorySelect, { create: true, placeholder: "Escolha ou crie uma categoria" });
    },
    preConfirm: () => {
      const description = document.querySelector("#finDesc").value.trim();
      const amountInput = document.querySelector("#finAmount");
      const rawValue = amountInput._tdMask
        ? Number(amountInput._tdMask.unmaskedValue)
        : Number(amountInput.value.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
      const amountCents = Math.round(Math.abs(rawValue) * 100);
      const dateInput = document.querySelector("#finDate");
      let iso = dateInput.dataset.iso || "";
      if (!iso && /^\d{2}\/\d{2}\/\d{4}$/.test(dateInput.value.trim())) {
        iso = dateInput.value.trim().split("/").reverse().join("-");
      }
      if (!description || !Number.isFinite(amountCents) || amountCents === 0 || !iso) {
        showValidationMessage("Informe descrição, valor diferente de zero e data.");
        return false;
      }
      const type = document.querySelector("#finType").value;
      return {
        description,
        amount: type === "out" ? -amountCents : amountCents,
        category: document.querySelector("#finCategory").value.trim() || "Geral",
        createdAt: new Date(iso + "T12:00:00").getTime(),
        financeScope: scope,
        financeEntityId: scope === "business" ? document.querySelector("#finTxEntity")?.value || null : tx?.financeEntityId || null,
        counterparty: scope === "business" ? document.querySelector("#finCounterparty")?.value.trim() || "" : tx?.counterparty || "",
        financeMemberId: scope === "personal"
          ? tx?.financeMemberId || ctx.members?.find((m) => m.isMe)?.id || null
          : tx?.financeMemberId || null,
        financeAccountId: scope === "personal"
          ? document.querySelector("#finTxAccount")?.value || tx?.financeAccountId || null
          : tx?.financeAccountId || null,
        personalScope: scope === "personal"
          ? document.querySelector("#finPersonalScope")?.value || "individual"
          : "individual",
      };
    },
  });

  if (!result.isConfirmed || !result.value) return;
  let saved;
  if (tx) {
    Object.assign(tx, result.value, { updatedAt: Date.now() });
    saved = tx;
  } else {
    saved = { id: makeCloudId(), ...result.value, updatedAt: Date.now() };
    ctx.state.transactions.unshift(saved);
  }
  selectedMonth = monthKey(saved.createdAt);
  const ok = await persistTransaction(ctx, saved, tx ? "edit" : "create");
  if (ok) toast(tx ? "Lançamento atualizado" : "Lançamento adicionado");
  ctx.render();
}

async function deleteTransaction(ctx, tx) {
  const ok = (await alertConfirm({
    title: "Excluir lançamento?",
    text: tx.description,
    confirmButtonText: "Excluir",
  })).isConfirmed;
  if (!ok) return;
  ctx.state.transactions = ctx.state.transactions.filter((t) => t.id !== tx.id);
  cacheTransactions(ctx);
  rememberCloudDeletion("transactions", tx.id);
  deleteCloudRecord("transactions", tx.id).catch((e) => {
    console.warn("Delete tx sync:", e);
    ctx.store.set("td:sync:pending", true);
  });
  ctx.audit("Financeiro", "delete", tx.description);
  toast("Lançamento excluído");
  ctx.render();
}

// ---------------------------------------------------------------------------
// Diálogo de conta fixa (mesmos campos/metadata de sempre)
// ---------------------------------------------------------------------------
async function fixedBillDialog(ctx, tx = null) {
  const meta = tx?.metadata || {};
  const kind = meta.billType || "electricity";
  const due = tx?.dueOn || new Date().toISOString().slice(0, 10);

  const result = await dialog({
    title: tx ? "Editar conta fixa" : "Nova conta fixa",
    width: 560,
    showCancelButton: true,
    confirmButtonText: "Salvar",
    customClass: { popup: "td-modal td-finance-modal" },
    html: `
      <div class="td-field-row">
        <div class="td-field"><label>Tipo</label>
          <select id="finBillType">${Object.entries(FIXED_BILL_TYPES).map(([key, v]) =>
            `<option value="${key}" ${kind === key ? "selected" : ""}>${v.icon} ${v.label}</option>`).join("")}
          </select></div>
        <div class="td-field"><label>Vencimento</label>
          <input id="finBillDue" value="${due.split("-").reverse().join("/")}" data-iso="${due}" placeholder="dd/mm/aaaa"></div>
      </div>
      <div class="td-field"><label>Nome</label>
        <input id="finBillName" maxlength="100" value="${esc(tx?.description || FIXED_BILL_TYPES[kind]?.label || "")}"
          placeholder="Ex.: Energia apartamento"></div>
      <div class="td-field"><label>Valor</label>
        <input id="finBillValue" inputmode="decimal" placeholder="R$ 0,00"
          value="${tx ? (Math.abs(tx.amount) / 100).toFixed(2).replace(".", ",") : ""}"></div>
      <label class="fin-check"><input id="finBillVariable" type="checkbox" ${meta.variableAmount ? "checked" : ""}>
        <span>Valor varia todo mês (ex.: luz e água)</span></label>
      <div id="finBillEnergy" ${kind === "electricity" ? "" : "hidden"}>
        <div class="td-field-row">
          <div class="td-field"><label>Leitura anterior (kWh)</label>
            <input id="finBillPrev" type="number" step=".1" value="${esc(meta.previousReading ?? "")}"></div>
          <div class="td-field"><label>Leitura atual (kWh)</label>
            <input id="finBillCurrent" type="number" step=".1" value="${esc(meta.currentReading ?? "")}"></div>
        </div>
        <div class="td-field"><label>Tarifa R$/kWh</label>
          <input id="finBillRate" type="number" min="0" step=".01" value="${esc(meta.ratePerKwh ?? "0.90")}"></div>
        <small id="finBillCalc"></small>
      </div>
      <label class="fin-check"><input id="finBillPaid" type="checkbox" ${tx?.status === "paid" ? "checked" : ""}>
        <span>Conta paga</span></label>`,
    didOpen: () => {
      const type = document.querySelector("#finBillType");
      const energy = document.querySelector("#finBillEnergy");
      const name = document.querySelector("#finBillName");
      const value = document.querySelector("#finBillValue");
      const calc = document.querySelector("#finBillCalc");
      const recalc = () => {
        const prev = Number(document.querySelector("#finBillPrev")?.value);
        const current = Number(document.querySelector("#finBillCurrent")?.value);
        const rate = Number(document.querySelector("#finBillRate")?.value);
        if (Number.isFinite(prev) && Number.isFinite(current) && current >= prev && rate >= 0 && (prev || current)) {
          const use = current - prev;
          const cost = use * rate;
          calc.textContent = `${use.toLocaleString("pt-BR")} kWh · ${cost.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}`;
          if (!value.value) value.value = cost.toFixed(2).replace(".", ",");
        }
      };
      type.onchange = () => {
        energy.hidden = type.value !== "electricity";
        if (!name.value.trim()) name.value = FIXED_BILL_TYPES[type.value]?.label || "Conta";
        recalc();
      };
      ["finBillPrev", "finBillCurrent", "finBillRate"].forEach((id) =>
        document.querySelector("#" + id)?.addEventListener("input", recalc));
      recalc();
      maskCurrency(value);
      enhanceDate(document.querySelector("#finBillDue"), { defaultDate: new Date(due + "T12:00:00") });
    },
    preConfirm: () => {
      const name = document.querySelector("#finBillName").value.trim();
      const valueInput = document.querySelector("#finBillValue");
      const rawValue = valueInput._tdMask
        ? Number(valueInput._tdMask.unmaskedValue)
        : Number(valueInput.value.replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."));
      const dueInput = document.querySelector("#finBillDue");
      let dueOn = dueInput.dataset.iso || "";
      if (!dueOn && /^\d{2}\/\d{2}\/\d{4}$/.test(dueInput.value.trim())) {
        dueOn = dueInput.value.trim().split("/").reverse().join("-");
      }
      if (!name || !Number.isFinite(rawValue) || rawValue < 0 || !dueOn) {
        showValidationMessage("Preencha nome, valor e vencimento.");
        return false;
      }
      return {
        name,
        value: rawValue,
        dueOn,
        type: document.querySelector("#finBillType").value,
        variable: document.querySelector("#finBillVariable").checked,
        paid: document.querySelector("#finBillPaid").checked,
        prev: Number(document.querySelector("#finBillPrev")?.value),
        current: Number(document.querySelector("#finBillCurrent")?.value),
        rate: Number(document.querySelector("#finBillRate")?.value),
      };
    },
  });

  if (!result.isConfirmed || !result.value) return;
  const v = result.value;
  const isEnergy = v.type === "electricity" && Number.isFinite(v.prev) && Number.isFinite(v.current) && v.current >= v.prev && (v.prev || v.current);
  const item = {
    ...(tx || {}),
    id: tx?.id || makeCloudId(),
    description: v.name,
    category: "Moradia",
    amount: -Math.abs(Math.round(v.value * 100)),
    financeScope: "personal",
    personalScope: tx?.personalScope || "individual",
    status: v.paid ? "paid" : "pending",
    recurrence: "monthly",
    dueOn: v.dueOn,
    createdAt: tx?.createdAt || Date.now(),
    updatedAt: Date.now(),
    metadata: {
      ...meta,
      fixedBill: true,
      billType: v.type,
      variableAmount: v.variable,
      previousReading: isEnergy ? v.prev : null,
      currentReading: isEnergy ? v.current : null,
      consumptionKwh: isEnergy ? v.current - v.prev : null,
      ratePerKwh: isEnergy ? v.rate : null,
    },
  };
  const index = ctx.state.transactions.findIndex((t) => t.id === item.id);
  if (index >= 0) ctx.state.transactions[index] = item;
  else ctx.state.transactions.unshift(item);
  const ok = await persistTransaction(ctx, item, tx ? "edit" : "create");
  if (ok) toast(tx ? "Conta fixa atualizada" : "Conta fixa adicionada");
  ctx.render();
}

async function markFixedBillPaid(ctx, tx) {
  tx.status = "paid";
  tx.updatedAt = Date.now();
  const ok = await persistTransaction(ctx, tx, "edit");
  if (ok) toast("Conta marcada como paga");
  ctx.render();
}

// ---------------------------------------------------------------------------
// Importar / backup / CSV (mesmos formatos do módulo antigo)
// ---------------------------------------------------------------------------
function exportCsv(ctx) {
  const rows = [["Data", "Descrição", "Categoria", "Tipo", "Valor"],
    ...[...ctx.state.transactions].sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => [dateLabel(t.createdAt), t.description, t.category || "Geral",
        t.amount > 0 ? "Entrada" : "Saída", (t.amount / 100).toFixed(2).replace(".", ",")])];
  const csv = rows.map((r) => r.map((v) => '"' + String(v ?? "").replaceAll('"', '""') + '"').join(";")).join("\n");
  download(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }),
    "tools-digital-financeiro-" + new Date().toISOString().slice(0, 10) + ".csv");
  toast("Financeiro exportado em CSV");
}

function exportBackup(ctx) {
  const payload = { app: "Tools Digital", version: "4.2.1", exportedAt: new Date().toISOString(), transactions: ctx.state.transactions };
  download(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
    "tools-digital-financeiro-backup-" + new Date().toISOString().slice(0, 10) + ".json");
  toast("Backup financeiro exportado");
}

async function importBackup(ctx, file) {
  try {
    const data = JSON.parse(await file.text());
    const list = Array.isArray(data) ? data : data.transactions;
    if (!Array.isArray(list)) throw new Error("formato");
    const valid = list
      .filter((t) => t && typeof t === "object" && t.description && Number.isFinite(Number(t.amount)))
      .map((t) => ({
        ...t,
        id: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(t.id || "") ? t.id : makeCloudId(),
        amount: Number(t.amount),
        category: t.category || "Geral",
        createdAt: Number(t.createdAt) || Date.now(),
        updatedAt: Number(t.updatedAt) || Number(t.createdAt) || Date.now(),
      }));
    ctx.state.transactions = [...valid, ...ctx.state.transactions.filter((t) => !valid.some((x) => x.id === t.id))];
    cacheTransactions(ctx);
    ctx.store.set("td:sync:pending", true);
    ctx.queueCloudSync();
    ctx.audit("Financeiro", "import", valid.length + " transações");
    toast(valid.length + " transações importadas");
    ctx.render();
  } catch {
    toast("Backup financeiro inválido", "error");
  }
}

// ---------------------------------------------------------------------------
// Ligação dos eventos da tela
// ---------------------------------------------------------------------------
export function bindFinance(ctx) {
  const list = visibleTransactions(ctx);
  paintChart(list);
  paintGrid(ctx, list);

  document.querySelectorAll("[data-fin-scope]").forEach((btn) => {
    btn.onclick = () => { ctx.setScope(btn.dataset.finScope); ctx.render(); };
  });
  document.querySelectorAll("[data-fin-member]").forEach((btn) => {
    btn.onclick = () => { ctx.setMemberFilter(btn.dataset.finMember); ctx.render(); };
  });
  document.querySelector("#finEntity")?.addEventListener("change", (e) => {
    selectedEntityId = e.target.value;
    ctx.render();
  });
  document.querySelector("#finPrevMonth").onclick = () => { selectedMonth = shiftMonth(selectedMonth, -1); ctx.render(); };
  document.querySelector("#finNextMonth").onclick = () => { selectedMonth = shiftMonth(selectedMonth, 1); ctx.render(); };
  document.querySelector("#finThisMonth").onclick = () => { selectedMonth = monthKey(Date.now()); ctx.render(); };

  document.querySelector("#finNewBtn").onclick = () =>
    transactionDialog(ctx).catch((e) => alertError("Erro ao salvar", e?.message || "Tente novamente"));
  document.querySelector("#finCsvBtn").onclick = () => exportCsv(ctx);
  document.querySelector("#finBackupBtn").onclick = () => exportBackup(ctx);
  document.querySelector("#finImportBtn").onclick = () => document.querySelector("#finImportFile")?.click();
  document.querySelector("#finImportFile")?.addEventListener("change", (e) => {
    if (e.target.files?.[0]) importBackup(ctx, e.target.files[0]);
  });

  // Ações da tabela (delegação: funciona com Grid.js e com o fallback).
  document.querySelector("#finGrid")?.addEventListener("click", (e) => {
    const edit = e.target.closest("[data-fin-edit]");
    const del = e.target.closest("[data-fin-delete]");
    const tx = ctx.state.transactions.find((t) => t.id === (edit?.dataset.finEdit || del?.dataset.finDelete));
    if (!tx) return;
    if (edit) transactionDialog(ctx, tx).catch((err) => alertError("Erro", err?.message || "Tente novamente"));
    else deleteTransaction(ctx, tx);
  });

  document.querySelector("#finNewFixed")?.addEventListener("click", () =>
    fixedBillDialog(ctx).catch((e) => alertError("Erro ao salvar", e?.message || "Tente novamente")));
  document.querySelectorAll("[data-fin-fixed-edit]").forEach((btn) => {
    btn.onclick = () => fixedBillDialog(ctx, ctx.state.transactions.find((t) => t.id === btn.dataset.finFixedEdit))
      .catch((e) => alertError("Erro", e?.message || "Tente novamente"));
  });
  document.querySelectorAll("[data-fin-fixed-delete]").forEach((btn) => {
    btn.onclick = () => {
      const tx = ctx.state.transactions.find((t) => t.id === btn.dataset.finFixedDelete);
      if (tx) deleteTransaction(ctx, tx);
    };
  });
  document.querySelectorAll("[data-fin-pay]").forEach((btn) => {
    btn.onclick = () => {
      const tx = ctx.state.transactions.find((t) => t.id === btn.dataset.finPay);
      if (tx) markFixedBillPaid(ctx, tx);
    };
  });
}
