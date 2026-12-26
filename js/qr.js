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

/**
 * The printable QR as a GradWay card: navy with a gold frame, the GradWay mark, the code on white
 * inside gold corner brackets, "Scan for directions", the destination and campus, and a dotted
 * path (the logo's) along the bottom. About 1200 × 1650 px; the code stays large and high-contrast.
 * opts: { destination, campus, mode ("Walking" …), campusColor, iconURL }
 */
export async function qrCardPNG(text, { destination = "", campus = "", mode = "", campusColor = "#7a1f2b", iconURL = "icons/icon-192.png" } = {}) {
  const { n, dark } = matrix(text);
  const W = 1200, H = 1650, gold = "#e4b463", navy = "#0f1524", paper = "#f6f1e7";
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d");
  try { await Promise.all([document.fonts?.load("700 80px Fraunces"), document.fonts?.load("600 40px 'IBM Plex Sans'")]); } catch { /* system fonts */ }
  const display = "Fraunces, Georgia, 'Times New Roman', serif", ui = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const round = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };

  // Background: navy, a glow of the campus color from the top, the gold frame.
  g.fillStyle = navy; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.8, -80, 40, W * 0.8, -80, 900);
  glow.addColorStop(0, campusColor); glow.addColorStop(1, "rgba(15,21,36,0)");
  g.globalAlpha = 0.7; g.fillStyle = glow; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
  g.strokeStyle = gold; g.lineWidth = 6; round(28, 28, W - 56, H - 56, 56); g.stroke();
  g.strokeStyle = "rgba(228,180,99,.35)"; g.lineWidth = 2; round(46, 46, W - 92, H - 92, 42); g.stroke();

  // The GradWay mark and name.
  const icon = await new Promise(resolve => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = iconURL; });
  const brandY = 150;
  g.font = `700 68px ${display}`;
  const brandW = g.measureText("GradWay").width, iconSize = 92, gap = 26;
  const brandX = (W - (iconSize + gap + brandW)) / 2;
  if (icon) { g.save(); round(brandX, brandY - iconSize / 2, iconSize, iconSize, 22); g.clip(); g.drawImage(icon, brandX, brandY - iconSize / 2, iconSize, iconSize); g.restore(); }
  g.fillStyle = paper; g.textBaseline = "middle"; g.textAlign = "left";
  g.fillText("GradWay", brandX + (icon ? iconSize + gap : 0), brandY + 4);
  g.textAlign = "center"; g.fillStyle = "rgba(246,241,231,.62)"; g.font = `500 30px ${ui}`;
  g.fillText("Find your way on campus", W / 2, brandY + 86);

  // The code on white, inside gold corner brackets.
  const box = 760, bx = (W - box) / 2, by = 320;
  g.fillStyle = "#fff"; round(bx, by, box, box, 34); g.fill();
  const scale = Math.floor((box - 80) / (n + 2)), qrSide = scale * n, qx = Math.round(bx + (box - qrSide) / 2), qy = Math.round(by + (box - qrSide) / 2); // whole pixels: no seams
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) g.fillRect(qx + c * scale, qy + r * scale, scale, scale);
  g.strokeStyle = gold; g.lineWidth = 12; g.lineCap = "round";
  const arm = 86, pad = 26;
  for (const [x, y, dx, dy] of [[bx - pad, by - pad, 1, 1], [bx + box + pad, by - pad, -1, 1], [bx - pad, by + box + pad, 1, -1], [bx + box + pad, by + box + pad, -1, -1]]) {
    g.beginPath(); g.moveTo(x, y + dy * arm); g.lineTo(x, y); g.lineTo(x + dx * arm, y); g.stroke();
  }

  // What it's for.
  let y = by + box + 112;
  g.fillStyle = gold; g.font = `700 32px ${ui}`;
  if ("letterSpacing" in g) g.letterSpacing = "6px";
  g.fillText(`SCAN FOR ${mode ? `${mode.toUpperCase()} ` : ""}DIRECTIONS`, W / 2, y);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.fillStyle = paper; g.font = `700 70px ${display}`;
  const lines = wrap(g, destination, W - 220).slice(0, 2);
  y += 92;
  for (const line of lines) { g.fillText(line, W / 2, y); y += 82; }
  g.fillStyle = "rgba(246,241,231,.7)"; g.font = `500 36px ${ui}`;
  g.fillText(fit(g, campus, W - 220), W / 2, y + 4);

  // The dotted path, ending in a pin, along the bottom.
  const py = H - 118;
  g.fillStyle = gold;
  for (let x = 170; x < W - 210; x += 30) { const t = (x - 170) / (W - 380); g.beginPath(); g.arc(x, py - Math.sin(t * Math.PI) * 22, 5.5, 0, Math.PI * 2); g.fill(); }
  g.beginPath(); g.arc(W - 186, py, 16, 0, Math.PI * 2); g.fill();
  g.fillStyle = navy; g.beginPath(); g.arc(W - 186, py, 7, 0, Math.PI * 2); g.fill();

  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

/**
 * A window sticker for a business on GradWay ("Find us on GradWay" or "We're on GradWay"), like the review-site
 * stickers in shop windows: a round die-cut decal, 1200 px across (4 inches at 300 dpi), transparent outside the circle.
 * The code opens the business in GradWay's map, which offers to save it to Your spots.
 */
export async function stickerPNG(text, { variant = "find", business = "", campus = "", campusColor = "#7a1f2b", iconURL = "icons/icon-192.png" } = {}) {
  const { n, dark } = matrix(text);
  const S = 1200, c = S / 2, gold = "#e4b463", navy = "#0f1524", paper = "#f6f1e7";
  const canvas = document.createElement("canvas");
  canvas.width = S; canvas.height = S;
  const g = canvas.getContext("2d");
  try { await Promise.all([document.fonts?.load("700 80px Fraunces"), document.fonts?.load("700 40px 'IBM Plex Sans'")]); } catch { /* system fonts */ }
  const display = "Fraunces, Georgia, 'Times New Roman', serif", ui = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
  const round = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const circle = (r) => { g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); };

  // The disc: a white cutting border, navy with a glow of the campus color, two gold rings.
  g.fillStyle = "#fff"; circle(c); g.fill();
  g.save(); circle(c - 22); g.clip();
  g.fillStyle = navy; g.fillRect(0, 0, S, S);
  const glow = g.createRadialGradient(c, 80, 40, c, 80, 760);
  glow.addColorStop(0, campusColor); glow.addColorStop(1, "rgba(15,21,36,0)");
  g.globalAlpha = 0.75; g.fillStyle = glow; g.fillRect(0, 0, S, S); g.globalAlpha = 1;
  g.restore();
  g.strokeStyle = gold; g.lineWidth = 10; circle(c - 46); g.stroke();
  g.strokeStyle = "rgba(228,180,99,.4)"; g.lineWidth = 3; circle(c - 66); g.stroke();
  g.textAlign = "center"; g.textBaseline = "alphabetic";

  // "Find us on" / "We're on", then the GradWay mark and name.
  g.fillStyle = paper; g.font = `600 58px ${display}`;
  g.fillText(variant === "on" ? "We’re on" : "Find us on", c, 196);
  const icon = await new Promise(resolve => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = iconURL; });
  g.font = `700 104px ${display}`;
  const nameW = g.measureText("GradWay").width, iconSize = 96, gap = 22;
  const startX = c - (iconSize + gap + nameW) / 2, baseY = 306;
  if (icon) { g.save(); round(startX, baseY - 84, iconSize, iconSize, 24); g.clip(); g.drawImage(icon, startX, baseY - 84, iconSize, iconSize); g.restore(); }
  g.fillStyle = gold; g.textAlign = "left";
  g.fillText("GradWay", startX + (icon ? iconSize + gap : 0), baseY);
  g.textAlign = "center";

  // The code, on white.
  const box = 470, bx = c - box / 2, by = 352;
  g.fillStyle = "#fff"; round(bx, by, box, box, 30); g.fill();
  const scale = Math.floor((box - 48) / (n + 2)), side = scale * n, qx = Math.round(bx + (box - side) / 2), qy = Math.round(by + (box - side) / 2); // whole pixels: no seams
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (dark(r, col)) g.fillRect(qx + col * scale, qy + r * scale, scale, scale);

  // The business, and what scanning does.
  // Long names ("Vaught-Hemingway Stadium") get smaller type first; very long ones go on two lines.
  g.fillStyle = paper;
  let nameSize = 54;
  do { g.font = `700 ${nameSize}px ${display}`; } while (g.measureText(business).width > 720 && (nameSize -= 2) >= 42);
  let nameLines = [business];
  if (g.measureText(business).width > 720) { g.font = `700 42px ${display}`; nameLines = wrap(g, business, 720); }
  const extra = (nameLines.length - 1) * 48;
  nameLines.forEach((line, i) => g.fillText(fit(g, line, 720), c, by + box + 78 + i * 48));
  g.fillStyle = gold; g.font = `700 28px ${ui}`;
  if ("letterSpacing" in g) g.letterSpacing = "5px";
  g.fillText("SCAN FOR WALKING DIRECTIONS", c, by + box + 130 + extra);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  if (campus) { g.fillStyle = "rgba(246,241,231,.62)"; g.font = `500 28px ${ui}`; g.fillText(fit(g, campus, extra ? 440 : 520), c, by + box + 180 + extra); }

  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

function wrap(g, text, width) {
  const words = String(text || "").split(/\s+/), lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > width && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > 2) lines.splice(1, lines.length, fit(g, lines.slice(1).join(" "), width));
  return lines.map(l => fit(g, l, width));
}
function fit(g, text, width) {
  let t = String(text || "");
  while (g.measureText(t).width > width && t.length > 3) t = t.slice(0, -2).trimEnd() + "…";
  return t;
}

/** Draws a QR code (no quiet zone; put it on white) into a square on any canvas, in whole pixels so there are no seams. */
export function qrDraw(g, text, x, y, size) {
  const { n, dark } = matrix(text);
  const t = g.getTransform?.();
  const k = t ? t.a : 1; // the canvas may be scaled: snap modules to whole device pixels
  const scale = Math.max(1, Math.floor((size * k) / n)) / k, side = scale * n;
  const ox = x + (size - side) / 2, oy = y + (size - side) / 2;
  g.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (dark(r, c)) g.fillRect(ox + c * scale, oy + r * scale, scale + 0.02, scale + 0.02);
}
