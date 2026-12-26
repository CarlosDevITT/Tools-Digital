// Dados e UI (Lote 5): Grid.js, Chart.js, Swiper e Tippy sob demanda,
// versões EXATAS fixadas na jsDelivr. Nada baixa no boot — só quando a
// view chama. Se a CDN falhar, a função retorna null e a view segue.
import { loadScript, loadStyle } from "./alerts.js?v=5.54.0";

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
export async function initSwiper(el, options = {}) {
  if (!el) return null;
  const Swiper = await loadSwiper();
  if (!Swiper) return null;
  if (el.swiper) return el.swiper;
  return new Swiper(el, {
    slidesPerView: "auto",
    spaceBetween: 16,
    grabCursor: true,
    pagination: el.querySelector(".swiper-pagination") ? { el: el.querySelector(".swiper-pagination"), clickable: true } : undefined,
    navigation: el.querySelector(".swiper-button-next")
      ? { nextEl: el.querySelector(".swiper-button-next"), prevEl: el.querySelector(".swiper-button-prev") }
      : undefined,
    ...options,
  });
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
}
