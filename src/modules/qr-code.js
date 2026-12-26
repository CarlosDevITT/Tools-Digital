// QR Code 100% local (Lote 2): o conteúdo digitado NUNCA sai do navegador.
// Antes a view montava uma URL para api.qrserver.com com o texto embutido.
// A biblioteca qrcode-generator (MIT, versão exata fixada) é carregada via
// CDN somente no primeiro uso; nenhum dado do usuário é enviado a terceiros.
const QR_LIB_URL = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js";
let libPromise = null;

function loadQrLib() {
  if (window.qrcode) return Promise.resolve(window.qrcode);
  libPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = QR_LIB_URL;
    script.onload = () => {
      if (!window.qrcode) { reject(new Error("Biblioteca de QR Code não carregou")); return; }
      // Garante UTF-8 (acentos/emoji) em vez do byte único padrão da lib.
      window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs["UTF-8"];
      resolve(window.qrcode);
    };
    script.onerror = () => { libPromise = null; reject(new Error("Falha ao carregar a biblioteca de QR Code")); };
    document.head.appendChild(script);
  });
  return libPromise;
}

// Gera PNG (data URL) quadrado de `size` px, módulos brancos sobre fundo
// preto com margem — mesmo visual que a API externa produzia
// (color=ffffff, bgcolor=000000, margin=16).
export async function generateQrDataUrl(text, size = 512) {
  const qrcode = await loadQrLib();
  const qr = qrcode(0, "M"); // typeNumber 0 = tamanho automático
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const margin = 16;
  const cell = Math.max(1, Math.floor((size - margin * 2) / count));
  const drawn = cell * count;
  const offset = Math.floor((size - drawn) / 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "#ffffff";
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) ctx.fillRect(offset + col * cell, offset + row * cell, cell, cell);
    }
  }
  return canvas.toDataURL("image/png");
}
