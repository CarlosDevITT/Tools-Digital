// Temporizador Pomodoro (v5.76.0): widget compacto na sidebar +
// botão flutuante no mobile. Estado único do módulo (duas montagens,
// desktop e mobile, pintadas pela mesma função), timer por
// timestamp-alvo (sem drift), som via Web Audio API e estatísticas
// do dia em localStorage com reset automático à meia-noite.
// Sessão/minutos só contam na CONCLUSÃO de um Foco (pausar ou
// resetar no meio não soma parcial).
import { dialog } from "../lib/alerts.js?v=5.76.0";

const MODES = [
  { id: "focus", label: "Foco", minutes: 25 },
  { id: "short", label: "Pausa curta", minutes: 5 },
  { id: "long", label: "Pausa longa", minutes: 15 },
];
const DURATIONS_KEY = "td:pomodoro:durations";
const STATS_KEY = "td:pomodoro:stats";

function readJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const durations = { ...Object.fromEntries(MODES.map((m) => [m.id, m.minutes])), ...readJson(DURATIONS_KEY, {}) };
for (const m of MODES) {
  const v = Math.round(Number(durations[m.id]));
  durations[m.id] = Number.isFinite(v) && v >= 1 && v <= 180 ? v : m.minutes;
}
let stats = readJson(STATS_KEY, null);
if (!stats || stats.date !== todayKey()) stats = { date: todayKey(), sessions: 0, minutes: 0 };

let mode = "focus";
let remainingMs = durations.focus * 60000;
let endAt = null; // timestamp-alvo enquanto roda
let timerId = null;
let audioCtx = null;
let notify = () => {};
const baseTitle = document.title;

function ensureStatsDay() {
  if (stats.date !== todayKey()) {
    stats = { date: todayKey(), sessions: 0, minutes: 0 };
    writeJson(STATS_KEY, stats);
  }
}
function format(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}
function currentRemaining() {
  return endAt ? Math.max(0, endAt - Date.now()) : remainingMs;
}

function widgetHtml() {
  const modeButtons = MODES.map((m) =>
    `<button type="button" class="pomo-mode" data-pomo-mode="${m.id}">${m.label}</button>`).join("");
  return `<div class="pomo-head"><span class="pomo-title">Pomodoro</span><span class="pomo-stats" data-pomo-stats></span></div>
<div class="pomo-modes" role="group" aria-label="Modo do temporizador">${modeButtons}</div>
<button type="button" class="pomo-time" data-pomo-edit title="Clique para editar os minutos" aria-label="Tempo restante. Clique para editar os minutos">25:00</button>
<div class="pomo-progress" aria-hidden="true"><span data-pomo-bar></span></div>
<div class="pomo-controls">
<button type="button" class="pomo-btn pomo-btn-main" data-pomo-toggle>Iniciar</button>
<button type="button" class="pomo-btn" data-pomo-reset>Resetar</button>
</div>`;
}

function paint() {
  ensureStatsDay();
  const remaining = currentRemaining();
  const total = durations[mode] * 60000;
  const pct = total > 0 ? Math.min(100, Math.max(0, (1 - remaining / total) * 100)) : 0;
  document.querySelectorAll("[data-pomo-time], .pomo-time").forEach((el) => { el.textContent = format(remaining); });
  document.querySelectorAll("[data-pomo-bar]").forEach((el) => { el.style.width = `${pct}%`; });
  document.querySelectorAll("[data-pomo-mode]").forEach((el) => {
    el.classList.toggle("active", el.dataset.pomoMode === mode);
  });
  document.querySelectorAll("[data-pomo-toggle]").forEach((el) => {
    el.textContent = endAt ? "Pausar" : remaining < total ? "Continuar" : "Iniciar";
  });
  document.querySelectorAll("[data-pomo-stats]").forEach((el) => {
    el.textContent = `${stats.sessions} sessões · ${stats.minutes} min hoje`;
    el.title = "Sessões concluídas e minutos focados hoje";
  });
  const fab = document.querySelector("[data-pomo-fab]");
  if (fab) {
    fab.classList.toggle("running", !!endAt);
    fab.querySelector("[data-pomo-fab-time]").textContent = endAt || remaining < total ? format(remaining) : "";
  }
  document.title = endAt ? `(${format(remaining)}) ${MODES.find((m) => m.id === mode).label} · ${baseTitle}` : baseTitle;
}

function stopInterval() {
  if (timerId) { clearInterval(timerId); timerId = null; }
}
function tick() {
  if (!endAt) return;
  if (currentRemaining() <= 0) { finish(); return; }
  paint();
}

function ensureAudio() {
  // Criar/resumir no clique (autoplay policy): sem isso o navegador
  // bloqueia o som no fim do timer.
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch {}
}
function beep() {
  if (!audioCtx) return;
  try {
    const t0 = audioCtx.currentTime;
    [880, 880, 1174.66].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.28);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.28 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.28 + 0.24);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + i * 0.28);
      osc.stop(t0 + i * 0.28 + 0.26);
    });
  } catch {}
}

function finish() {
  stopInterval();
  endAt = null;
  ensureStatsDay();
  const finished = MODES.find((m) => m.id === mode);
  if (mode === "focus") {
    stats.sessions += 1;
    stats.minutes += durations.focus;
    writeJson(STATS_KEY, stats);
  }
  beep();
  const next = mode === "focus" ? (stats.sessions % 4 === 0 ? "long" : "short") : "focus";
  notify(mode === "focus" ? "Foco concluído. Hora da pausa." : "Pausa concluída. Bora focar.", "success");
  if (window.Notification && Notification.permission === "granted") {
    try { new Notification("Pomodoro — Tools Digital", { body: `${finished.label} concluído.` }); } catch {}
  }
  mode = next;
  remainingMs = durations[mode] * 60000;
  paint();
}

function startPause() {
  if (endAt) {
    remainingMs = currentRemaining();
    endAt = null;
    stopInterval();
  } else {
    ensureAudio();
    if (remainingMs <= 0) remainingMs = durations[mode] * 60000;
    endAt = Date.now() + remainingMs;
    stopInterval();
    timerId = setInterval(tick, 250);
  }
  paint();
}
function reset() {
  stopInterval();
  endAt = null;
  remainingMs = durations[mode] * 60000;
  paint();
}
function setMode(next) {
  if (!durations[next]) return;
  mode = next;
  reset();
}
async function editMinutes() {
  const current = MODES.find((m) => m.id === mode);
  const result = await dialog({
    title: `Minutos de ${current.label.toLowerCase()}`,
    input: "number",
    inputValue: durations[mode],
    inputAttributes: { min: 1, max: 180, step: 1 },
    showCancelButton: true,
    confirmButtonText: "Salvar",
    inputValidator: (value) => {
      const v = Math.round(Number(value));
      return Number.isFinite(v) && v >= 1 && v <= 180 ? undefined : "Informe entre 1 e 180 minutos.";
    },
  });
  if (!result.isConfirmed) return;
  durations[mode] = Math.round(Number(result.value));
  writeJson(DURATIONS_KEY, durations);
  reset(); // nova duração vale já, timer pausado no tempo cheio
}

export function openPomodoro() {
  // Desktop: widget já visível na sidebar. Mobile: abre o painel flutuante.
  const sheet = document.querySelector(".pomo-sheet");
  if (sheet && window.matchMedia("(max-width:760px)").matches) {
    sheet.hidden = false;
    paint();
  } else {
    document.querySelector(".sidebar .pomo-widget")?.scrollIntoView({ block: "nearest" });
  }
}

let initialized = false;
export function initPomodoro({ toast } = {}) {
  if (initialized) return;
  initialized = true;
  if (toast) notify = toast;

  const sidebar = document.querySelector("#sidebar");
  const footer = sidebar?.querySelector(".sidebar-footer");
  if (sidebar && footer) {
    const widget = document.createElement("section");
    widget.className = "pomo-widget";
    widget.setAttribute("aria-label", "Temporizador Pomodoro");
    widget.innerHTML = widgetHtml();
    sidebar.insertBefore(widget, footer);
  }

  // Mobile (sidebar oculta): botão flutuante discreto + painel.
  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "pomo-fab";
  fab.dataset.pomoFab = "";
  fab.setAttribute("aria-label", "Abrir temporizador Pomodoro");
  fab.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg><span data-pomo-fab-time></span>`;
  const sheet = document.createElement("section");
  sheet.className = "pomo-sheet pomo-widget";
  sheet.hidden = true;
  sheet.setAttribute("aria-label", "Temporizador Pomodoro");
  sheet.innerHTML = `<button type="button" class="pomo-sheet-close" data-pomo-close aria-label="Fechar Pomodoro">×</button>${widgetHtml()}`;
  document.body.append(fab, sheet);
  fab.addEventListener("click", () => { sheet.hidden = !sheet.hidden; paint(); });

  document.addEventListener("click", (event) => {
    const modeBtn = event.target.closest?.("[data-pomo-mode]");
    if (modeBtn) return setMode(modeBtn.dataset.pomoMode);
    if (event.target.closest?.("[data-pomo-toggle]")) return startPause();
    if (event.target.closest?.("[data-pomo-reset]")) return reset();
    if (event.target.closest?.("[data-pomo-edit]")) return editMinutes();
    if (event.target.closest?.("[data-pomo-close]")) { sheet.hidden = true; }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); paint(); });
  paint();
}
