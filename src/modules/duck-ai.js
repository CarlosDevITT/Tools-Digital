// Duck.ai (v5.77.0): acesso rápido ao chat de IA do DuckDuckGo em
// janela pop-up dedicada ao lado do painel (sem iframe/embed).
// Nome de janela fixo: cliques repetidos focam a mesma janela.
import { dialog } from "../lib/alerts.js?v=5.77.0";

const DUCK_URL = "https://duck.ai";
const WINDOW_NAME = "DuckAI_Assistant";
let duckWindow = null;

export function openDuckAi({ toast } = {}) {
  // Já aberta: só traz para frente.
  if (duckWindow && !duckWindow.closed) {
    duckWindow.focus();
    return duckWindow;
  }
  const availW = window.screen?.availWidth || window.innerWidth || 440;
  const availH = window.screen?.availHeight || window.innerHeight || 720;
  // Mobile/tela estreita: aba normal, popup não faz sentido.
  if (availW <= 760) {
    duckWindow = window.open(DUCK_URL, WINDOW_NAME, "noopener");
    if (!duckWindow) showBlockedFallback(toast);
    return duckWindow;
  }
  const width = Math.min(440, availW - 20);
  const height = Math.min(720, availH - 80);
  const left = Math.max(0, (window.screen?.width || availW) - 460);
  const top = 60;
  const features = [
    "popup=yes",
    "toolbar=no",
    "menubar=no",
    "location=no",
    "status=no",
    "resizable=yes",
    "scrollbars=yes",
    `width=${width}`,
    `height=${height}`,
    `left=${left}`,
    `top=${top}`,
  ].join(",");
  duckWindow = window.open(DUCK_URL, WINDOW_NAME, features);
  if (!duckWindow || duckWindow.closed) {
    duckWindow = null;
    showBlockedFallback(toast);
    return null;
  }
  duckWindow.focus();
  return duckWindow;
}

function showBlockedFallback(toast) {
  toast?.("Pop-up bloqueado pelo navegador", "info");
  dialog({
    title: "Duck.ai",
    html: `O navegador bloqueou a janela pop-up. Permita pop-ups para este site ou abra direto: <a href="${DUCK_URL}" target="_blank" rel="noopener">abrir o Duck.ai em nova aba</a>.`,
    confirmButtonText: "Fechar",
    showCancelButton: false,
  });
}

export function initDuckAi({ toast } = {}) {
  const btn = document.getElementById("duckBtn");
  if (!btn || btn.dataset.duckBound) return;
  btn.dataset.duckBound = "1";
  btn.addEventListener("click", () => openDuckAi({ toast }));
}
