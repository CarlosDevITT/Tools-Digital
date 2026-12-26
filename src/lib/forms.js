// Formulários (Lote 5): IMask, Tom Select e Flatpickr sob demanda,
// versões EXATAS fixadas na jsDelivr. Nada baixa no boot: cada helper
// carrega a lib na primeira vez que uma view o chama. Se a CDN falhar,
// o campo continua funcionando como input/select nativo.
import { loadScript, loadStyle } from "./alerts.js?v=5.67.0";

const CDN = "https://cdn.jsdelivr.net/npm/";
export const FORM_LIB_VERSIONS = {
  imask: "7.6.1",
  tomSelect: "2.6.2",
  flatpickr: "4.6.13",
};

let imaskPromise = null;
function loadIMask() {
  if (window.IMask) return Promise.resolve(window.IMask);
  if (!imaskPromise) {
    imaskPromise = loadScript(`${CDN}imask@${FORM_LIB_VERSIONS.imask}/dist/imask.min.js`)
      .then(() => window.IMask || null).catch(() => null);
  }
  return imaskPromise;
}

async function applyMask(el, options) {
  if (!el) return null;
  const IMask = await loadIMask();
  if (!IMask) return null;
  el._tdMask?.destroy?.();
  el._tdMask = IMask(el, options);
  return el._tdMask;
}

// Moeda BRL: digita centavos, mostra "R$ 1.234,56". O valor numérico
// (em reais) fica em el._tdMask.unmaskedValue / Number(...).
export function maskCurrency(el) {
  return applyMask(el, {
    mask: "R$ num",
    blocks: {
      num: {
        mask: Number,
        scale: 2,
        signed: true,
        thousandsSeparator: ".",
        padFractionalZeros: true,
        normalizeZeros: true,
        radix: ",",
        mapToRadix: ["."],
      },
    },
  });
}

export function maskPhone(el) {
  return applyMask(el, {
    mask: [{ mask: "(00) 0000-0000" }, { mask: "(00) 00000-0000" }],
  });
}

export function maskCpfCnpj(el) {
  return applyMask(el, {
    mask: [{ mask: "000.000.000-00" }, { mask: "00.000.000/0000-00" }],
  });
}

export function maskCep(el) {
  return applyMask(el, { mask: "00000-000" });
}

let tomPromise = null;
function loadTomSelect() {
  if (window.TomSelect) return Promise.resolve(window.TomSelect);
  if (!tomPromise) {
    tomPromise = Promise.all([
      loadStyle(`${CDN}tom-select@${FORM_LIB_VERSIONS.tomSelect}/dist/css/tom-select.min.css`),
      loadScript(`${CDN}tom-select@${FORM_LIB_VERSIONS.tomSelect}/dist/js/tom-select.complete.min.js`),
    ]).then(() => window.TomSelect || null).catch(() => null);
  }
  return tomPromise;
}

// Transforma <select> em lista pesquisável (pt-BR). Retorna a instância
// do Tom Select ou null se a lib não carregar (select nativo segue).
export async function enhanceSelect(el, options = {}) {
  if (!el || el.tomselect) return el?.tomselect || null;
  const TomSelect = await loadTomSelect();
  if (!TomSelect) return null;
  try {
    return new TomSelect(el, {
    create: false,
    allowEmptyOption: true,
    placeholder: options.placeholder || "Selecione ou busque…",
    render: {
      no_results: () => '<div class="no-results">Nenhum resultado encontrado</div>',
    },
      ...options,
    });
  } catch (e) {
    console.warn("Tom Select:", e);
    return null; // select nativo continua utilizável
  }
}

let flatpickrPromise = null;
function loadFlatpickr() {
  if (window.flatpickr) return Promise.resolve(window.flatpickr);
  if (!flatpickrPromise) {
    flatpickrPromise = Promise.all([
      loadStyle(`${CDN}flatpickr@${FORM_LIB_VERSIONS.flatpickr}/dist/flatpickr.min.css`),
      loadScript(`${CDN}flatpickr@${FORM_LIB_VERSIONS.flatpickr}/dist/flatpickr.min.js`),
    ]).then(() => loadScript(`${CDN}flatpickr@${FORM_LIB_VERSIONS.flatpickr}/dist/l10n/pt.js`))
      .then(() => window.flatpickr || null).catch(() => window.flatpickr || null);
  }
  return flatpickrPromise;
}

// Datepicker pt-BR exibindo dd/mm/aaaa. O valor ISO (aaaa-mm-dd) fica
// em el.dataset.iso e é disparado o evento "change" no input.
export async function enhanceDate(el, options = {}) {
  if (!el || el._flatpickr) return el?._flatpickr || null;
  const flatpickr = await loadFlatpickr();
  if (!flatpickr) return null;
  try {
    return flatpickr(el, {
      locale: window.flatpickr?.l10ns?.pt || "pt",
      dateFormat: "d/m/Y",
      allowInput: true,
      // static: calendário dentro do wrapper do input (dentro do
      // modal), não no body atrás do backdrop do SweetAlert2.
      static: true,
    ...options,
      onChange: (dates, _str, instance) => {
        el.dataset.iso = dates[0] ? instance.formatDate(dates[0], "Y-m-d") : "";
        options.onChange?.(dates, _str, instance);
      },
    });
  } catch (e) {
    console.warn("Flatpickr:", e);
    return null; // input de data nativo continua utilizável
  }
}
