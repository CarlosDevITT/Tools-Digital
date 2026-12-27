// Utilitários de DOM compartilhados (Lote 2 — centralização).
// esc() único: escapa &, <, >, " e ' — seguro para texto e para atributos
// entre aspas. Substitui as cópias locais que existiam nos módulos
// (inclusive as variantes via textContent/innerHTML, que NÃO escapavam aspas).
const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

export const escapeHtml = esc;

// Seletor único (antes definido só no main.js; views importam daqui).
export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => [...document.querySelectorAll(selector)];

// Debounce p/ buscas: evita repintar a lista a cada tecla.
export function debounce(fn, ms = 150) {
  let timer = null;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}
