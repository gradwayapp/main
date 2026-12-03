// QR codes for directions links: an SVG to show on screen and a PNG to print on signs and flyers.
import qrcode from "./vendor/qrcode.js";

function matrix(text) {
  const qr = qrcode(0, "M"); // smallest size that fits; medium error correction survives a little wear
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return { n, dark: (r, c) => qr.isDark(r, c) };
}

/** A crisp, scalable SVG with a 4-module quiet zone. */
export function qrSVG(text, { label = "QR code" } = {}) {
  const { n, dark } = matrix(text);
  const size = n + 8;
  let path = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label.replace(/"/g, "&quot;")}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** A PNG for printing: about 1024 px, with an optional caption under the code. */
export function qrPNG(text, { caption = "", px = 1024 } = {}) {
  const { n, dark } = matrix(text);
  const scale = Math.max(4, Math.floor(px / (n + 8)));
  const side = (n + 8) * scale;
  const captionHeight = caption ? Math.round(scale * 7) : 0;
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side + captionHeight;
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) g.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale);
  if (caption) {
    g.font = `600 ${Math.round(scale * 2.6)}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    let text = caption;
    while (g.measureText(text).width > side - scale * 6 && text.length > 4) text = text.slice(0, -2) + "…";
    g.fillText(text, side / 2, side + captionHeight / 2 - scale);
  }
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}
