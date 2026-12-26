// Alertas e toasts do Tools Digital (Lote 5).
// SweetAlert2 e Toastify são carregados sob demanda (lazy) de CDN com
// versão EXATA fixada — nada baixa no boot. Se a CDN falhar, caímos para
// diálogos nativos / toast local para nunca quebrar a view.
const CDN = "https://cdn.jsdelivr.net/npm/";
export const LIB_VERSIONS = {
  sweetalert2: "11.26.25",
  toastify: "1.12.0",
};

const scriptCache = new Map();
const styleCache = new Map();

export function loadScript(src) {
  if (!scriptCache.has(src)) {
    scriptCache.set(src, new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => { scriptCache.delete(src); reject(new Error("Falha ao carregar " + src)); };
      document.head.appendChild(el);
    }));
  }
  return scriptCache.get(src);
}

export function loadStyle(href) {
  if (!styleCache.has(href)) {
    styleCache.set(href, new Promise((resolve) => {
      const el = document.createElement("link");
      el.rel = "stylesheet";
      el.href = href;
      el.onload = () => resolve();
      el.onerror = () => resolve(); // CSS é enfeite: segue sem ele
      document.head.appendChild(el);
    }));
  }
  return styleCache.get(href);
}

let swalPromise = null;
export function loadSwal() {
  if (window.Swal) return Promise.resolve(window.Swal);
  if (!swalPromise) {
    swalPromise = loadScript(`${CDN}sweetalert2@${LIB_VERSIONS.sweetalert2}/dist/sweetalert2.all.min.js`)
      .then(() => window.Swal || null)
      .catch(() => null);
  }
  return swalPromise;
}

let toastifyPromise = null;
function loadToastify() {
  if (window.Toastify) return Promise.resolve(window.Toastify);
  if (!toastifyPromise) {
    toastifyPromise = Promise.all([
      loadStyle(`${CDN}toastify-js@${LIB_VERSIONS.toastify}/src/toastify.css`),
      loadScript(`${CDN}toastify-js@${LIB_VERSIONS.toastify}/src/toastify.js`),
    ]).then(() => window.Toastify || null).catch(() => null);
  }
  return toastifyPromise;
}

// Defaults do projeto (antes espalhados / no "modal guard" do main.js):
// tema via tokens CSS (styles.css .swal2-*), fechar com X/Esc/fora.
function withDefaults(options = {}) {
  const o = { ...options };
  if (o.toast !== true) {
    o.showCloseButton = o.showCloseButton ?? true;
    o.closeButtonAriaLabel = o.closeButtonAriaLabel || "Fechar";
    o.allowEscapeKey = o.allowEscapeKey ?? true;
    o.allowOutsideClick = o.allowOutsideClick ?? true;
  }
  o.cancelButtonText = o.cancelButtonText || "Cancelar";
  o.confirmButtonText = o.confirmButtonText || "OK";
  return o;
}

function nativeFallback(o) {
  // Sem SweetAlert2 (CDN fora): confirmação/prompt nativos, resultado no
  // mesmo formato {isConfirmed,isDenied,value} que os chamadores esperam.
  if (o.input) {
    const value = window.prompt(o.title || "Informe o valor", o.inputValue || "");
    return { isConfirmed: value !== null, isDenied: false, value: value ?? undefined };
  }
  if (o.showCancelButton || o.showDenyButton) {
    const ok = window.confirm([o.title, o.text].filter(Boolean).join("\n"));
    return { isConfirmed: ok, isDenied: false, value: undefined };
  }
  if (o.title || o.text) window.alert([o.title, o.text].filter(Boolean).join("\n"));
  return { isConfirmed: true, isDenied: false, value: undefined };
}

// Fecha qualquer diálogo anterior e espera o container sair do DOM
// antes de abrir o próximo (diálogos aninhados de cofre/SOP/KB/OS
// chamam closeDialog() e abrem outro em seguida). Se a animação de
// fechar travar, remove o resíduo para nunca sobrar overlay na tela.
async function closePreviousDialog(Swal) {
  const container = document.querySelector(".swal2-container");
  if (!container) return;
  try { Swal.close(); } catch {}
  const deadline = Date.now() + 500;
  while (container.isConnected && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  if (container.isConnected) {
    container.remove();
    document.body.classList.remove("swal2-shown", "swal2-height-auto");
    document.documentElement.classList.remove("swal2-shown", "swal2-height-auto");
  }
}

// Destrói widgets de formulário criados dentro do popup (Tom Select,
// Flatpickr, IMask) para não vazarem listeners/dropdowns após fechar.
function destroyPopupWidgets(popup) {
  popup?.querySelectorAll("select, input").forEach((el) => {
    try { el.tomselect?.destroy?.(); } catch {}
    try { el._flatpickr?.destroy?.(); } catch {}
    try { el._tdMask?.destroy?.(); } catch {}
  });
  document.querySelectorAll(".flatpickr-calendar.open").forEach((el) => el.remove());
}

// Diálogo genérico (formulários, listas, detalhes): aceita as mesmas
// opções do SweetAlert2 e devolve o resultado dele.
// Fechamento garantido: X, Cancelar, clique fora e Esc sempre fecham
// (salvo allowEscapeKey/allowOutsideClick explicitamente false), mesmo
// com Tom Select/Flatpickr abertos dentro do diálogo capturando o Esc.
export async function dialog(options = {}) {
  const o = withDefaults(options);
  const Swal = await loadSwal();
  if (!Swal) return nativeFallback(o);
  await closePreviousDialog(Swal);

  const callerDidOpen = o.didOpen;
  const callerWillClose = o.willClose;
  const callerDidClose = o.didClose;
  let container = null;
  let escapeHandler = null;

  o.didOpen = (popup) => {
    container = popup.closest(".swal2-container");
    if (o.allowEscapeKey !== false) {
      escapeHandler = (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        try { Swal.close(); } catch {}
      };
      popup.addEventListener("keydown", escapeHandler, true);
    }
    try {
      const result = callerDidOpen?.(popup);
      if (result?.catch) result.catch((e) => console.warn("didOpen do diálogo:", e));
    } catch (e) {
      console.warn("didOpen do diálogo:", e);
    }
  };
  o.willClose = (popup) => {
    if (escapeHandler) popup.removeEventListener("keydown", escapeHandler, true);
    destroyPopupWidgets(popup);
    try { callerWillClose?.(popup); } catch (e) { console.warn("willClose do diálogo:", e); }
  };
  o.didClose = () => {
    try { callerDidClose?.(); } catch (e) { console.warn("didClose do diálogo:", e); }
    // Rede de segurança: se o container deste diálogo continuar no DOM
    // após a animação de fechar, remove para não bloquear a tela.
    const own = container;
    setTimeout(() => {
      if (own?.isConnected && !own.querySelector(".swal2-popup.swal2-show")) {
        own.remove();
        if (!document.querySelector(".swal2-container")) {
          document.body.classList.remove("swal2-shown", "swal2-height-auto");
          document.documentElement.classList.remove("swal2-shown", "swal2-height-auto");
        }
      }
    }, 600);
  };
  return Swal.fire(o);
}

export function alertSuccess(title, text) {
  return dialog({ icon: "success", title, text, confirmButtonText: "OK" });
}

export function alertError(title, text) {
  return dialog({ icon: "error", title: title || "Algo deu errado", text, confirmButtonText: "Entendi" });
}

// Confirmação (destrutiva ou não). Aceita objeto de opções ou (título, texto).
export function alertConfirm(options = {}, text) {
  const o = typeof options === "string" ? { title: options, text } : { ...options };
  return dialog({ icon: o.icon || "warning", showCancelButton: true, ...o });
}

// Prompt de um campo (input do SweetAlert2).
export function alertPrompt(options = {}) {
  return dialog({ showCancelButton: true, ...options });
}

export async function closeDialog() {
  const Swal = window.Swal || (await loadSwal());
  Swal?.close?.();
}

export function isDialogVisible() {
  return !!window.Swal?.isVisible?.();
}

export function getDialogPopup() {
  return window.Swal?.getPopup?.() || null;
}

export function showValidationMessage(message) {
  window.Swal?.showValidationMessage?.(message);
}

export function updateDialog(options) {
  window.Swal?.update?.(options);
}

// Toast rápido no canto (Toastify). tipo: success | error | info.
export async function toast(message, type = "success") {
  const Toastify = await loadToastify();
  if (Toastify) {
    Toastify({
      text: String(message ?? ""),
      duration: 2600,
      gravity: "top",
      position: "right",
      close: true,
      className: `td-toast td-toast--${type}`,
      stopOnFocus: true,
    }).showToast();
    return;
  }
  // Fallback local (elemento #toast do index.html)
  const el = document.querySelector("#toast");
  if (!el) return;
  el.textContent = String(message ?? "");
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2200);
}
