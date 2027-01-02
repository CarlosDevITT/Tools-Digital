// PairDrop (v5.76.0): transferência P2P entre dispositivos via instância
// pública pairdrop.net embutida em iframe. Nenhum código do projeto
// (GPL-3.0) é copiado aqui — só o embed; os arquivos vão direto de um
// aparelho ao outro (WebRTC) e não passam pelo painel nem pelo servidor
// além da sinalização da própria instância.
const PAIRDROP_URL = "https://pairdrop.net";
const PAIRDROP_REPO = "https://github.com/schlagmichdoch/PairDrop";

export function pairdropView() {
  return `<div class="hero"><span class="eyebrow">Transferência P2P</span><h1>PairDrop</h1><p>Envie arquivos e textos entre seus aparelhos: abra esta tela nos dois, na mesma rede Wi-Fi (ou entre na mesma sala pelo código/QR do PairDrop) e toque no aparelho que aparecer. A transferência é direta entre os dispositivos — nada passa pelo painel.</p></div>
<div class="pairdrop-actions"><a class="btn" href="${PAIRDROP_URL}" target="_blank" rel="noopener noreferrer">Abrir em nova aba</a><span class="pairdrop-credit">Projeto open source (GPL-3.0): <a href="${PAIRDROP_REPO}" target="_blank" rel="noopener noreferrer">schlagmichdoch/PairDrop</a></span></div>
<div class="card pairdrop-frame-wrap"><iframe class="pairdrop-frame" id="pairdropFrame" src="${PAIRDROP_URL}" title="PairDrop — transferência de arquivos entre dispositivos" allow="clipboard-read; clipboard-write; downloads" referrerpolicy="no-referrer" loading="lazy"></iframe><p class="pairdrop-fallback" id="pairdropFallback" hidden>Não foi possível carregar o PairDrop aqui dentro. Use o botão “Abrir em nova aba” acima.</p></div>`;
}

export function bindPairdrop() {
  const frame = document.querySelector("#pairdropFrame");
  const fallback = document.querySelector("#pairdropFallback");
  if (!frame || !fallback) return;
  // Iframe bloqueado/sem rede não dispara erro confiável em todo navegador:
  // se o load não chegar em 15s, mostra o caminho da nova aba (sem esconder
  // o iframe, que pode só estar lento).
  const timer = setTimeout(() => { if (frame.isConnected) fallback.hidden = false; }, 15000);
  frame.addEventListener("load", () => { clearTimeout(timer); fallback.hidden = true; }, { once: true });
  frame.addEventListener("error", () => { clearTimeout(timer); fallback.hidden = false; }, { once: true });
}
