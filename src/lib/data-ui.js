// Dados e UI (Lote 5): Grid.js, Chart.js, Swiper e Tippy sob demanda,
// versões EXATAS fixadas na jsDelivr. Nada baixa no boot — só quando a
// view chama. Se a CDN falhar, a função retorna null e a view segue.
import { loadScript, loadStyle } from "./alerts.js?v=5.73.1";

const CDN = "https://cdn.jsdelivr.net/npm/";
export const DATA_UI_VERSIONS = {
  gridjs: "6.2.0",
  chartjs: "4.5.1",
  swiper: "11.2.10",
  tippy: "6.3.7",
  popper: "2.11.8",
};

function token(name, fallback) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

let gridPromise = null;
function loadGrid() {
  if (window.gridjs) return Promise.resolve(window.gridjs);
  if (!gridPromise) {
    gridPromise = Promise.all([
      loadStyle(`${CDN}gridjs@${DATA_UI_VERSIONS.gridjs}/dist/theme/mermaid.min.css`),
      loadScript(`${CDN}gridjs@${DATA_UI_VERSIONS.gridjs}/dist/gridjs.production.min.js`),
    ]).then(() => window.gridjs || null).catch(() => null);
  }
  return gridPromise;
}

// Tabela com busca, ordenação e paginação (pt-BR).
// columns: ["Nome", ...] ou objetos do Grid.js; data: array de arrays/objetos.
export async function renderGrid(el, { columns = [], data = [], pageSize = 10, search = true } = {}) {
  if (!el) return null;
  try {
  const gridjs = await loadGrid();
  if (!gridjs) return null;
  el.innerHTML = "";
  const grid = new gridjs.Grid({
    columns,
    data,
    search,
    sort: true,
    pagination: { limit: pageSize },
    language: {
      search: { placeholder: "Buscar…" },
      pagination: {
        previous: "Anterior",
        next: "Próxima",
        showing: "Mostrando",
        of: "de",
        to: "a",
        results: "registros",
      },
      loading: "Carregando…",
      noRecordsFound: "Nenhum registro encontrado",
      error: "Erro ao carregar os dados",
    },
    className: { container: "td-grid" },
  });
  grid.render(el);
  return grid;
  } catch (e) { console.warn("Grid.js indisponível:", e); return null; }
}

let chartPromise = null;
function loadChart() {
  if (window.Chart) return Promise.resolve(window.Chart);
  if (!chartPromise) {
    chartPromise = loadScript(`${CDN}chart.js@${DATA_UI_VERSIONS.chartjs}/dist/chart.umd.min.js`)
      .then(() => window.Chart || null).catch(() => null);
  }
  return chartPromise;
}

// Gráfico Chart.js com cores dos tokens do tema atual.
// config: {type, labels, datasets:[{label,data,...}], options}
export async function renderChart(canvas, config = {}) {
  if (!canvas) return null;
  try {
  const Chart = await loadChart();
  if (!Chart) return null;
  canvas._tdChart?.destroy?.();
  const text = token("--text", "#fff");
  const muted = token("--muted", "#929292");
  const line = token("--line", "#202020");
  const palette = [token("--accent", "#fff"), token("--ok", "#45d483"), token("--danger", "#ff7474"), "#8db9ff", "#ffd45a"];
  const datasets = (config.datasets || []).map((d, i) => ({
    borderColor: palette[i % palette.length],
    backgroundColor: palette[i % palette.length],
    tension: 0.35,
    ...d,
  }));
  canvas._tdChart = new Chart(canvas, {
    type: config.type || "bar",
    data: { labels: config.labels || [], datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: text } } },
      scales: {
        x: { ticks: { color: muted }, grid: { color: line } },
        y: { ticks: { color: muted }, grid: { color: line }, beginAtZero: true },
      },
      ...(config.options || {}),
    },
  });
  return canvas._tdChart;
  } catch (e) { console.warn("Chart.js indisponível:", e); return null; }
}

let swiperPromise = null;
function loadSwiper() {
  if (window.Swiper) return Promise.resolve(window.Swiper);
  if (!swiperPromise) {
    swiperPromise = Promise.all([
      loadStyle(`${CDN}swiper@${DATA_UI_VERSIONS.swiper}/swiper-bundle.min.css`),
      loadScript(`${CDN}swiper@${DATA_UI_VERSIONS.swiper}/swiper-bundle.min.js`),
    ]).then(() => window.Swiper || null).catch(() => null);
  }
  return swiperPromise;
}

// Carrossel Swiper no elemento .swiper informado.
// NUNCA passar navigation/pagination como undefined: isso sobrescreve
// o default do bundle e o módulo Navigation quebra lendo
// params.navigation.enabled (derrubou Projetos no Firefox). As chaves
// só entram na config quando os elementos existem no DOM. Qualquer
// falha vira fallback: slides visíveis com scroll horizontal.
export async function initSwiper(el, options = {}) {
  if (!el) return null;
  try {
    const Swiper = await loadSwiper();
    if (!Swiper) throw new Error("Swiper não carregou");
    if (el.swiper) return el.swiper;
    const config = { slidesPerView: "auto", spaceBetween: 16, grabCursor: true };
    const paginationEl = el.querySelector(".swiper-pagination");
    if (paginationEl) config.pagination = { el: paginationEl, clickable: true };
    const nextEl = el.querySelector(".swiper-button-next");
    const prevEl = el.querySelector(".swiper-button-prev");
    if (nextEl && prevEl) config.navigation = { nextEl, prevEl };
    for (const [k, v] of Object.entries(options || {})) if (v !== undefined) config[k] = v;
    el.classList.remove("td-swiper-fallback");
    return new Swiper(el, config);
  } catch (e) {
    console.warn("Swiper indisponível, usando scroll horizontal:", e);
    el.classList.add("td-swiper-fallback");
    return null;
  }
}

let tippyPromise = null;
function loadTippy() {
  if (window.tippy) return Promise.resolve(window.tippy);
  if (!tippyPromise) {
    tippyPromise = Promise.all([
      loadStyle(`${CDN}tippy.js@${DATA_UI_VERSIONS.tippy}/dist/tippy.css`),
      loadScript(`${CDN}@popperjs/core@${DATA_UI_VERSIONS.popper}/dist/umd/popper.min.js`),
    ]).then(() => loadScript(`${CDN}tippy.js@${DATA_UI_VERSIONS.tippy}/dist/tippy-bundle.umd.min.js`))
      .then(() => window.tippy || null).catch(() => null);
  }
  return tippyPromise;
}

// Tooltips nos elementos com data-tippy-content dentro de root
// (padrão: documento inteiro). Não duplica instâncias já criadas.
export async function initTooltips(root = document) {
  try {
    const els = [...root.querySelectorAll("[data-tippy-content]")].filter((el) => !el._tippy);
    if (!els.length) return [];
    const tippy = await loadTippy();
    if (!tippy) return [];
    return tippy(els, {
      theme: "td",
      delay: [350, 0],
      placement: "bottom",
      arrow: true,
    });
  } catch (e) { console.warn("Tippy indisponível:", e); return []; }
}
