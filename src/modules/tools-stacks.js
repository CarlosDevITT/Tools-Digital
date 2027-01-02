// Stacks / Workspaces: lista e CRUD em diálogo (a tela Ferramentas
// ficou simples — só o atalho "Stacks" abre isto). Dados e sync
// inalterados: saveToolStack/deleteToolStack + refreshToolCockpit.
import { dialog, closeDialog } from "../lib/alerts.js?v=5.73.3";
import { getTools, getStacks, refreshToolCockpit } from "./tools-cockpit.js?v=5.73.3";
import { saveToolStack, deleteToolStack } from "../services/neon.js?v=5.73.3";
import { esc } from "../lib/dom.js?v=5.73.3";

const selectedFrom = s => new Set((s?.items || []).map(x => x.toolId || x.tool_id));
const itemCount = s => (s.items || s.tool_stack_items || []).length;

export async function stacksDialog(notify) {
  const rows = getStacks();
  const r = await dialog({
    title: "Stacks / Workspaces", width: 640,
    html: `<div class="ops-modal-list">${rows.map(s => `<button data-stack-open="${esc(s.id)}"><b>${esc(s.name)}</b><small>${itemCount(s)} ferramentas${s.description ? " · " + esc(s.description) : ""}</small></button>`).join("") || "<p>Nenhuma stack ainda. Crie uma para vendas, setup de máquina, suporte ou outra rotina.</p>"}</div>`,
    showCancelButton: true, confirmButtonText: "Nova stack", cancelButtonText: "Fechar",
    background: "#080808", color: "#fff",
    didOpen: () => document.querySelectorAll("[data-stack-open]").forEach(b => b.onclick = async () => { closeDialog(); await editor(getStacks().find(x => x.id === b.dataset.stackOpen), notify); })
  });
  if (r.isConfirmed) await editor(null, notify);
}

async function editor(stack, notify) {
  const selected = selectedFrom(stack), tools = getTools();
  const r = await dialog({
    title: stack ? "Editar stack" : "Nova stack", width: 760,
    html: `<div class="ops-form"><input id="stackName" placeholder="Nome" value="${esc(stack?.name || "")}"><input id="stackDescription" placeholder="Descrição" value="${esc(stack?.description || "")}"><div class="stack-tool-picker">${tools.map(t => `<label><input type="checkbox" value="${esc(t.id)}" ${selected.has(t.id) ? "checked" : ""}><span><b>${esc(t.name)}</b><small>${esc(t.category)}</small></span></label>`).join("")}</div></div>`,
    showCancelButton: true, showDenyButton: !!stack, confirmButtonText: "Salvar", denyButtonText: "Excluir", cancelButtonText: "Cancelar",
    background: "#080808", color: "#fff",
    preConfirm: () => ({ id: stack?.id, name: document.querySelector("#stackName").value, description: document.querySelector("#stackDescription").value, toolIds: [...document.querySelectorAll(".stack-tool-picker input:checked")].map(x => x.value) })
  });
  if (r.isConfirmed) { const saved = await saveToolStack(r.value); await refreshToolCockpit(); notify(saved?.queued ? "Salvo para sincronizar quando voltar a conexão" : "Stack salva"); }
  else if (r.isDenied && stack) { const saved = await deleteToolStack(stack.id); await refreshToolCockpit(); notify(saved?.queued ? "Salvo para sincronizar quando voltar a conexão" : "Stack removida"); }
}
