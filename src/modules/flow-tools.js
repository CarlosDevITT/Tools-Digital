// Fluxo Tools (v5.76.0): editor de diagramas Draw.io embutido
// (embed.diagrams.net, integração oficial via postMessage proto=json).
// Substitui o canvas próprio anterior; nome, rota e permissão do módulo
// continuam os mesmos. Os fluxos seguem salvos no mesmo lugar de antes
// (localStorage td:flows:v2 + tabela flows no Neon via cloud.onSave),
// agora com o XML do Draw.io em flow.xml / document.xml. Fluxo antigo
// (nodes/edges do canvas) é convertido na abertura para XML equivalente
// (rótulos, posições e conexões preservados) e o formato antigo continua
// guardado no registro até o primeiro salvamento por cima.
import { alertConfirm, alertPrompt } from "../lib/alerts.js?v=5.76.0";
import { esc } from "../lib/dom.js?v=5.76.0";
import { uid } from "../lib/format.js?v=5.76.0";
import { rememberCloudDeletion, refreshSyncPendingFlag } from "../services/neon.js?v=5.76.0";

const EMBED_ORIGIN = "https://embed.diagrams.net";
const EMPTY_XML = '<mxfile><diagram name="Página-1"></diagram></mxfile>';
const KEY = "td:flows:v2";

const xmlEsc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

// Conversão mínima do formato antigo (canvas) para mxGraph: cada nó vira
// uma célula com o mesmo rótulo/posição/tamanho e cada conexão uma aresta.
function legacyToXml(flow) {
  const nodes = Array.isArray(flow?.nodes) ? flow.nodes : [];
  const edges = Array.isArray(flow?.edges) ? flow.edges : [];
  if (!nodes.length) return EMPTY_XML;
  const ids = new Map();
  const cells = ['<mxCell id="0"/>', '<mxCell id="1" parent="0"/>'];
  nodes.forEach((n, i) => {
    const id = `n${i + 2}`;
    if (n?.id != null) ids.set(String(n.id), id);
    const type = String(n?.type || "process");
    const style = type === "decision"
      ? "rhombus;whiteSpace=wrap;html=1;"
      : type === "note"
        ? "ellipse;whiteSpace=wrap;html=1;"
        : type === "text"
          ? "text;html=1;align=center;verticalAlign=middle;resizable=0;points=[];autosize=1;strokeColor=none;fillColor=none;"
          : "rounded=1;whiteSpace=wrap;html=1;";
    cells.push(`<mxCell id="${id}" value="${xmlEsc(n?.label ?? n?.text ?? n?.title ?? "")}" style="${style}" vertex="1" parent="1"><mxGeometry x="${num(n?.x, 40 + i * 30)}" y="${num(n?.y, 40 + i * 30)}" width="${num(n?.w ?? n?.width, 140)}" height="${num(n?.h ?? n?.height, 60)}" as="geometry"/></mxCell>`);
  });
  edges.forEach((e, i) => {
    const source = ids.get(String(e?.from ?? e?.source ?? ""));
    const target = ids.get(String(e?.to ?? e?.target ?? ""));
    if (!source || !target) return;
    cells.push(`<mxCell id="e${i + 2}" value="${xmlEsc(e?.label ?? "")}" style="edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;" edge="1" parent="1" source="${source}" target="${target}"><mxGeometry relative="1" as="geometry"/></mxCell>`);
  });
  return `<mxfile><diagram name="Página-1"><mxGraphModel dx="1200" dy="800" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0"><root>${cells.join("")}</root></mxGraphModel></diagram></mxfile>`;
}

const flowXml = (flow) => (typeof flow?.xml === "string" && flow.xml.trim() ? flow.xml : legacyToXml(flow));

export function mountFlow(root, { store, onNotify, cloud } = {}) {
  const legacy = store?.get("td:flow:v1", null);
  let db = store?.get(KEY, null);
  if (cloud?.initial?.length) {
    const remote = cloud.initial.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: Date.parse(r.created_at) || Date.now(),
      updatedAt: Date.parse(r.updated_at) || Date.now(),
      xml: typeof r.document?.xml === "string" ? r.document.xml : "",
      nodes: r.document?.legacy?.nodes || r.document?.nodes || [],
      edges: r.document?.legacy?.edges || r.document?.edges || [],
    }));
    const deletedIds = db?.deletedIds || [];
    // Merge por updatedAt (como antes): edição local offline mais nova não
    // é sobrescrita pela cópia antiga da nuvem; exclusão pendente esconde
    // a linha remota até propagar.
    const byId = new Map(remote.filter((r) => !deletedIds.includes(r.id)).map((r) => [r.id, r]));
    for (const l of db?.flows || []) {
      const r = byId.get(l.id);
      if (!r || (l.updatedAt || 0) > (r.updatedAt || 0)) byId.set(l.id, l);
    }
    const merged = [...byId.values()];
    db = { active: db?.active && merged.some((f) => f.id === db.active) ? db.active : merged[0]?.id, flows: merged, deletedIds };
    if (deletedIds.length && cloud.onDelete) {
      for (const id of [...deletedIds]) {
        cloud.onDelete(id).then(() => { db.deletedIds = db.deletedIds.filter((x) => x !== id); store?.set(KEY, db); }).catch(() => {});
      }
    }
  }
  if (!db?.flows?.length) {
    const id = uid();
    db = { active: id, flows: [{ id, name: "Meu primeiro fluxo", createdAt: Date.now(), updatedAt: Date.now(), xml: "", nodes: legacy?.nodes || [], edges: legacy?.edges || [] }], deletedIds: db?.deletedIds || [] };
  }

  let doc = db.flows.find((x) => x.id === db.active) || db.flows[0];
  let mode = "editor"; // "editor" (Draw.io) | "list" (listagem de fluxos)
  let dark = document.documentElement.dataset.theme !== "light";
  let frame = null;
  let saveTimer = null;
  let cloudTimer = null;

  const notify = (m, i) => onNotify?.(m, i);
  const persistLocal = () => { db.active = doc.id; store?.set(KEY, db); };
  const setStatus = (text) => { const el = root.querySelector("#flowSaved"); if (el) el.textContent = text; };

  function scheduleCloudSave() {
    if (!cloud?.onSave) { setStatus("Salvo neste aparelho"); return; }
    setStatus("Salvando…");
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(async () => {
      const target = doc;
      try {
        const row = await cloud.onSave(target);
        if (row?.id && row.id !== target.id) {
          if (db.active === target.id) db.active = row.id;
          target.id = row.id;
          persistLocal();
          paintHeader();
        }
        store?.set("td:flows:pending", false);
        refreshSyncPendingFlag();
        if (target === doc) setStatus("Salvo");
      } catch {
        // Offline/erro: fica no localStorage e a fila central (sync.js)
        // reenvia td:flows:v2 quando a conexão voltar.
        store?.set("td:flows:pending", true);
        refreshSyncPendingFlag();
        if (target === doc) setStatus("Salvo neste aparelho · sincroniza ao reconectar");
      }
    }, 800);
  }

  function saveXml(xml) {
    if (typeof xml !== "string" || !xml.trim() || xml === doc.xml) return;
    doc.xml = xml;
    doc.updatedAt = Date.now();
    persistLocal();
    scheduleCloudSave();
  }

  const embedUrl = () =>
    `${EMBED_ORIGIN}/?embed=1&proto=json&spin=1&libraries=1&ui=kennedy&saveAndExit=1&noSaveBtn=1&lang=pt-BR${dark ? "&dark=1" : ""}`;

  function postToFrame(message) {
    frame?.contentWindow?.postMessage(JSON.stringify(message), EMBED_ORIGIN);
  }

  function onMessage(event) {
    if (event.origin !== EMBED_ORIGIN || !frame || event.source !== frame.contentWindow) return;
    let data = event.data;
    if (typeof data === "string") { try { data = JSON.parse(data); } catch { return; } }
    if (!data || typeof data !== "object") return;
    if (data.event === "init") {
      postToFrame({ action: "load", autosave: 1, saveAndExit: 1, xml: flowXml(doc), title: doc.name || "Fluxo Tools" });
    } else if (data.event === "autosave" || data.event === "save") {
      saveXml(data.xml);
      if (data.event === "save") postToFrame({ action: "status", message: "Salvo", modified: false });
    } else if (data.event === "exit") {
      if (typeof data.xml === "string") saveXml(data.xml);
      mode = "list";
      render();
    }
  }

  function paintHeader() {
    const select = root.querySelector("#flowSelect");
    if (select) {
      select.innerHTML = db.flows.map((f) => `<option value="${esc(f.id)}" ${f.id === doc.id ? "selected" : ""}>${esc(f.name || "Sem título")}</option>`).join("");
    }
    const themeBtn = root.querySelector("#flowTheme");
    if (themeBtn) themeBtn.textContent = dark ? "☀ Claro" : "☾ Escuro";
  }

  function render() {
    window.removeEventListener("message", onMessage);
    clearTimeout(saveTimer);
    const header = `<div class="flow-head">
      <div class="flow-head-title"><h1>Fluxo Tools</h1><small id="flowSaved">Salvo</small></div>
      <div class="flow-head-actions">
        <select id="flowSelect" class="input flow-select" aria-label="Fluxo aberto"></select>
        <button class="btn flow-btn" id="flowNew" type="button">＋ Novo</button>
        <button class="btn flow-btn" id="flowRename" type="button">Renomear</button>
        <button class="btn flow-btn flow-danger" id="flowDelete" type="button">Excluir</button>
        <button class="btn flow-btn" id="flowTheme" type="button">${dark ? "☀ Claro" : "☾ Escuro"}</button>
        <button class="btn flow-btn" id="flowMode" type="button">${mode === "editor" ? "Meus fluxos" : "Abrir editor"}</button>
      </div>
    </div>`;
    if (mode === "list") {
      frame = null;
      root.innerHTML = `<div class="flow-shell" style="display:flex;flex-direction:column;height:calc(100dvh - var(--topbar-h,70px));min-height:480px">${header}
        <div class="flow-list">${db.flows.map((f) => `
          <button type="button" class="flow-card ${f.id === doc.id ? "active" : ""}" data-flow-open="${esc(f.id)}">
            <strong>${esc(f.name || "Sem título")}</strong>
            <small>Atualizado em ${new Date(f.updatedAt || Date.now()).toLocaleString("pt-BR")}</small>
          </button>`).join("")}
        </div></div>`;
    } else {
      root.innerHTML = `<div class="flow-shell" style="display:flex;flex-direction:column;height:calc(100dvh - var(--topbar-h,70px));min-height:480px">${header}
        <iframe style="flex:1;width:100%;height:100%;min-height:0;border:0;display:block" id="flowFrame" class="flow-frame" src="${embedUrl()}" title="Fluxo Tools — editor de diagramas Draw.io" allow="clipboard-read; clipboard-write; downloads" referrerpolicy="no-referrer"></iframe>
      </div>`;
      frame = root.querySelector("#flowFrame");
      window.addEventListener("message", onMessage);
    }
    paintHeader();
    bindHeader();
  }

  function openFlow(id) {
    const next = db.flows.find((f) => f.id === id);
    if (!next) return;
    doc = next;
    db.active = doc.id;
    persistLocal();
    mode = "editor";
    render();
  }

  function bindHeader() {
    root.querySelector("#flowSelect")?.addEventListener("change", (e) => openFlow(e.target.value));
    root.querySelector("#flowMode")?.addEventListener("click", () => { mode = mode === "editor" ? "list" : "editor"; render(); });
    root.querySelector("#flowTheme")?.addEventListener("click", () => {
      // Troca só o tema do editor (dark=1); o iframe recarrega e o init
      // devolve o XML atual via load, sem perder o diagrama aberto.
      dark = !dark;
      if (mode === "editor") render(); else paintHeader();
    });
    root.querySelector("#flowNew")?.addEventListener("click", async () => {
      const result = await alertPrompt({ title: "Novo fluxo", input: "text", inputValue: "Novo fluxo", inputPlaceholder: "Nome do fluxo", confirmButtonText: "Criar", cancelButtonText: "Cancelar" });
      if (!result.isConfirmed) return;
      const flow = { id: uid(), name: String(result.value || "").trim() || "Novo fluxo", createdAt: Date.now(), updatedAt: Date.now(), xml: "", nodes: [], edges: [] };
      db.flows.unshift(flow);
      doc = flow;
      persistLocal();
      scheduleCloudSave();
      mode = "editor";
      render();
    });
    root.querySelector("#flowRename")?.addEventListener("click", async () => {
      const result = await alertPrompt({ title: "Renomear fluxo", input: "text", inputValue: doc.name || "", confirmButtonText: "Salvar", cancelButtonText: "Cancelar" });
      if (!result.isConfirmed) return;
      doc.name = String(result.value || "").trim() || doc.name;
      doc.updatedAt = Date.now();
      persistLocal();
      scheduleCloudSave();
      paintHeader();
      if (mode === "list") render();
    });
    root.querySelector("#flowDelete")?.addEventListener("click", async () => {
      const result = await alertConfirm({ title: "Excluir fluxo?", text: `"${doc.name || "Sem título"}" será removido deste aparelho e da nuvem.`, icon: "warning", confirmButtonText: "Excluir", cancelButtonText: "Cancelar" });
      if (!result.isConfirmed) return;
      const removed = doc;
      db.flows = db.flows.filter((f) => f.id !== removed.id);
      if (!db.flows.length) {
        const id = uid();
        db.flows = [{ id, name: "Meu primeiro fluxo", createdAt: Date.now(), updatedAt: Date.now(), xml: "", nodes: [], edges: [] }];
      }
      doc = db.flows[0];
      persistLocal();
      if (cloud?.onDelete) {
        db.deletedIds = [...new Set([...(db.deletedIds || []), removed.id])];
        persistLocal();
        rememberCloudDeletion("flows", removed.id);
        cloud.onDelete(removed.id)
          .then(() => { db.deletedIds = (db.deletedIds || []).filter((x) => x !== removed.id); persistLocal(); })
          .catch(() => { store?.set("td:flows:pending", true); refreshSyncPendingFlag(); });
      }
      notify("Fluxo excluído");
      render();
    });
    root.querySelectorAll("[data-flow-open]").forEach((el) => el.addEventListener("click", () => openFlow(el.dataset.flowOpen)));
  }

  render();
}
