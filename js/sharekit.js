// "Help GradWay grow": share-ready posts and a printable flyer, made for the person's campus.
// Every image is drawn here on a canvas (nothing is uploaded), in five shapes:
// square and portrait feed posts, 9:16 for stories, TikTok and Reels, wide for X/Facebook links, and a letter-size flyer.
// Campus initials only, never a university logo, and every image says GradWay is independent of the school.
import { qrDraw } from "./qr.js";

const NAVY = "#0f1524", CARD = "#1b2336", GOLD = "#e4b463", PAPER = "#f6f1e7", MUTED = "rgba(246,241,231,.66)";
const GREEN = "#3ccf7a", AMBER = "#f0a93b", BLUE = "#4fb3ff";
const DISPLAY = "Fraunces, Georgia, 'Times New Roman', serif";
const UI = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const HOST = "campus.gradwayapp.com";

/** The shapes. Logical sizes (the drawing is scaled to `out`); top/bottom keep clear of each app's own buttons. */
export const FORMATS = [
  { id: "square", label: "Square", hint: "Instagram & Facebook posts", W: 1080, H: 1080, out: 1080, top: 64, bottom: 56, h1: 86, sub: 36 },
  { id: "portrait", label: "Portrait", hint: "Taller feed posts", W: 1080, H: 1350, out: 1080, top: 72, bottom: 64, h1: 98, sub: 38 },
  { id: "story", label: "Story · TikTok", hint: "Stories, TikTok and Reels (9:16)", W: 1080, H: 1920, out: 1080, top: 250, bottom: 330, h1: 112, sub: 42 },
  { id: "wide", label: "Wide", hint: "X, Facebook links and group chats", W: 1200, H: 630, out: 1200, wide: true },
  { id: "flyer", label: "Flyer", hint: "Print on letter paper (8.5 × 11 in)", W: 1080, H: 1397.6, out: 1700, top: 80, bottom: 70, h1: 92, sub: 38, qr: true }
];

/** The designs: a headline, a line under it, a picture of the feature, and a caption to post with it. */
export const DESIGNS = [
  { id: "late", bg: "navy", h1: "Never be late to class again.", sub: "Leave-by reminders that know your walk.", art: "notify",
    caption: c => `GradWay tells me when to leave for class at ${c.short}, based on my actual walk. Free, no sign-up:` },
  { id: "figured", bg: "campus", h1: "Your campus, figured out.", sub: c => `Every building at ${c.short}, with walking routes.`, art: "route",
    caption: c => `Every building at ${c.name}, with walking routes to the door. Free campus maps on GradWay:` },
  { id: "panic", bg: "gold", h1: "Find the building. Skip the panic.", sub: "Search any building in seconds.", art: "search",
    caption: c => `Can't find your building at ${c.short}? GradWay finds it in seconds and walks you there. Free:` },
  { id: "open", bg: "navy", h1: "What's open near campus? Right now.", sub: "Coffee, food, fuel and more, with closing times.", art: "open",
    caption: c => `Late night near ${c.short}? GradWay shows what's open right now and when it closes. Free:` },
  { id: "senior", bg: "campus", h1: "Freshman? Look like a senior on day one.", sub: "Your classes, your buildings, your walk times.", art: "classes",
    caption: c => `New at ${c.short}? Put your classes in GradWay and walk in like you've been here for years. Free, no sign-up:` },
  { id: "parking", bg: "navy", h1: "Parking, solved.", sub: "Visitor parking near your building, then directions to the door.", art: "parking",
    caption: c => `Visiting ${c.name}? GradWay finds visitor parking near your building, then walks you to the door. Free:` },
  { id: "free", bg: "gold", h1: "Free. No sign-up. Works offline.", sub: "The campus app that just works.", art: "checks",
    caption: c => `The free campus app for ${c.short}: maps, walking routes, class reminders and what's open now. No account needed:` },
  { id: "stepfree", bg: "navy", h1: "Step-free routes, every time.", sub: "Routes that skip the stairs and end at an accessible door.", art: "stepfree",
    caption: c => `GradWay has step-free routes around ${c.short} that skip the stairs and end at an accessible entrance. Free:` },
  { id: "tour", bg: "campus", h1: c => `Tour ${c.short} at your own pace.`, sub: "Self-guided campus tours you can pause and resume.", art: "tour",
    caption: c => `Touring ${c.name}? GradWay has self-guided tours you can pause and pick back up. Free:` }
];

const val = (v, c) => typeof v === "function" ? v(c) : v;

/** Everything a design needs about the campus. */
export function kitCampus(campus) {
  // Places you'd walk to for class: no garages, lots, dorms or stadiums in "Time to head to …".
  const usable = (campus.buildings || []).map(String).filter(n => n.length >= 4 && n.length <= 26 && !/\d{3,}/.test(n)
    && !/garage|parking|\blot\b|deck|apartment|village|residence|dorm|stadium|field|ballpark|arena|house|plant|warehouse|police|annex/i.test(n));
  const academic = usable.filter(n => /hall|building|center|library|college|science|arts|engineering|business/i.test(n) && !/dining|recreation|rec center|health|student center|union/i.test(n));
  const names = academic.length >= 4 ? academic : usable;
  const pick = names.length >= 4 ? [names[0], names[Math.floor(names.length / 3)], names[Math.floor(names.length / 2)], names[Math.floor((names.length * 2) / 3)]]
    : ["Student Union", "Main Library", "Science Hall", "Recreation Center"];
  const short = campus.initials && campus.initials.length <= 6 ? campus.initials : campus.name;
  return { name: campus.name, short, initials: campus.initials || "", slug: campus.slug, theme: campus.theme || "#7a1f2b", buildings: pick };
}

/** The link on every image: opens GradWay on this campus and counts the visit for this design. */
export function kitLink(c, design) {
  const origin = /gradwayapp\.com$/.test(location.hostname) ? location.origin : `https://${HOST}`;
  return `${origin}/#/join/${encodeURIComponent(c.slug)}?d=${design.id}`;
}

export function kitCaption(c, design) {
  return `${val(design.caption, c)} ${kitLink(c, design)}`;
}

let iconImg = null;
async function loadAssets() {
  try { await Promise.all([document.fonts?.load(`700 80px Fraunces`), document.fonts?.load(`600 40px 'IBM Plex Sans'`), document.fonts?.load(`700 40px 'IBM Plex Sans'`), document.fonts?.load(`500 40px 'IBM Plex Sans'`)]); } catch { /* system fonts */ }
  if (!iconImg) iconImg = await new Promise(resolve => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = "icons/icon-192.png"; });
}

const luminance = hex => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return 0;
  const n = parseInt(m[1], 16), ch = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};

/** Draws one design in one shape; returns a canvas. `scale` shrinks it for previews. */
export async function drawKit(design, format, c, { scale = 1 } = {}) {
  await loadAssets();
  const s = (format.out / format.W) * scale;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(format.W * s);
  canvas.height = Math.round(format.H * s);
  const g = canvas.getContext("2d");
  g.scale(s, s);
  const W = format.W, H = format.H;
  // A light school color (gold, yellow) can't carry white text, so that design falls back to navy.
  const bg = design.bg === "campus" && luminance(c.theme) > 0.3 ? "navy" : design.bg;
  const ink = bg === "gold" ? NAVY : PAPER, soft = bg === "gold" ? "rgba(15,21,36,.72)" : MUTED;
  const T = { g, c, W, H, bg, ink, soft, card: bg === "gold" ? NAVY : CARD };

  // Background.
  if (bg === "gold") {
    g.fillStyle = GOLD; g.fillRect(0, 0, W, H);
    const shade = g.createLinearGradient(0, 0, W, H); shade.addColorStop(0, "rgba(255,255,255,.16)"); shade.addColorStop(1, "rgba(120,70,0,.12)");
    g.fillStyle = shade; g.fillRect(0, 0, W, H);
  } else if (bg === "campus") {
    const grad = g.createLinearGradient(0, 0, W * 0.4, H);
    grad.addColorStop(0, c.theme); grad.addColorStop(1, mix(c.theme, NAVY, 0.62));
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
  } else {
    g.fillStyle = NAVY; g.fillRect(0, 0, W, H);
    const glow = g.createRadialGradient(W * 0.85, -H * 0.05, 20, W * 0.85, -H * 0.05, Math.max(W, H) * 0.75);
    glow.addColorStop(0, c.theme); glow.addColorStop(1, "rgba(15,21,36,0)");
    g.globalAlpha = 0.75; g.fillStyle = glow; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
  }
  if (format.id !== "flyer") dottedPath(T, bg, format.wide ? 0.88 : 0.6);

  if (format.wide) drawWide(T, design);
  else drawTall(T, design, format);
  return canvas;
}

export function kitBlob(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}

// MARK: - Layouts

function drawTall(T, design, f) {
  const { g, c, W, H } = T;
  const pad = f.id === "flyer" ? 84 : 72;
  let y = f.top;
  brandRow(T, pad, y, W - pad * 2, f.id === "story" ? 84 : 74);
  y += (f.id === "story" ? 84 : 74) + (f.id === "story" ? 70 : 54);

  // Headline and the line under it.
  g.fillStyle = T.ink; g.textAlign = "left"; g.textBaseline = "alphabetic";
  let size = f.h1;
  g.font = `700 ${size}px ${DISPLAY}`;
  let lines = wrap(g, val(design.h1, c), W - pad * 2);
  while (lines.length > 3 && size > 56) { size -= 6; g.font = `700 ${size}px ${DISPLAY}`; lines = wrap(g, val(design.h1, c), W - pad * 2); }
  for (const line of lines) { y += size * 1.02; g.fillText(line, pad, y); }
  y += f.sub * 2.1;
  g.fillStyle = T.soft; g.font = `500 ${f.sub}px ${UI}`;
  for (const line of wrap(g, val(design.sub, c), W - pad * 2).slice(0, 2)) { g.fillText(line, pad, y); y += f.sub * 1.35; }
  y += f.id === "story" ? 60 : 34;

  // Footer: the link (or, on the flyer, a big QR code), then the independence line.
  const disclaimerY = H - f.bottom;
  const footH = f.qr ? 330 : 86;
  const footY = disclaimerY - 44 - footH;
  if (f.qr) flyerFooter(T, design, pad, footY, W - pad * 2, footH);
  else linkPill(T, pad, footY + (footH - 76) / 2, W - pad * 2, 76);
  g.fillStyle = T.soft; g.font = `500 22px ${UI}`; g.textAlign = "center"; g.textBaseline = "alphabetic";
  g.fillText(fit(g, `Independent app · not affiliated with ${c.name}`, W - pad * 2), W / 2, disclaimerY);

  // The picture fills what's left.
  const artTop = y, artBottom = footY - (f.id === "story" ? 60 : 36);
  if (artBottom - artTop > 140) art(T, design.art, { x: pad, y: artTop, w: W - pad * 2, h: artBottom - artTop });
}

function drawWide(T, design) {
  const { g, c, W, H } = T;
  const pad = 56, colW = 600;
  brandRow(T, pad, 44, colW, 58, { badge: false });
  g.fillStyle = T.ink; g.textAlign = "left"; g.textBaseline = "alphabetic";
  let size = 66;
  g.font = `700 ${size}px ${DISPLAY}`;
  let lines = wrap(g, val(design.h1, c), colW);
  while (lines.length > 3 && size > 44) { size -= 4; g.font = `700 ${size}px ${DISPLAY}`; lines = wrap(g, val(design.h1, c), colW); }
  let y = 150;
  for (const line of lines) { y += size * 1.04; g.fillText(line, pad, y); }
  y += 54;
  g.fillStyle = T.soft; g.font = `500 28px ${UI}`;
  for (const line of wrap(g, val(design.sub, c), colW).slice(0, 2)) { g.fillText(line, pad, y); y += 38; }
  linkPill(T, pad, H - 150, colW, 62, { small: true });
  g.fillStyle = T.soft; g.font = `500 18px ${UI}`; g.textAlign = "left"; g.textBaseline = "alphabetic";
  g.fillText(fit(g, `Independent app · not affiliated with ${c.name}`, colW), pad, H - 44);
  const ax = pad + colW + 44;
  badge(T, W - pad - 64, 76, 64);
  art(T, design.art, { x: ax, y: 150, w: W - ax - pad, h: H - 150 - 56 });
}

// MARK: - Pieces

function brandRow(T, x, y, w, h, { badge: withBadge = true } = {}) {
  const { g } = T;
  const icon = h, gap = h * 0.3;
  if (iconImg) { g.save(); round(g, x, y, icon, icon, icon * 0.24); g.clip(); g.drawImage(iconImg, x, y, icon, icon); g.restore(); }
  g.fillStyle = T.ink; g.font = `700 ${h * 0.68}px ${DISPLAY}`; g.textAlign = "left"; g.textBaseline = "middle";
  g.fillText("GradWay", x + (iconImg ? icon + gap : 0), y + h / 2 + 2);
  if (withBadge) badge(T, x + w - h * 0.55, y + h / 2, h * 1.1);
}

/** The school's initials in its color, ringed in gold (never its logo). */
function badge(T, cx, cy, d) {
  const { g, c } = T;
  g.fillStyle = c.theme; g.beginPath(); g.arc(cx, cy, d / 2, 0, Math.PI * 2); g.fill();
  g.strokeStyle = T.bg === "gold" ? NAVY : GOLD; g.lineWidth = d * 0.06; g.stroke();
  const label = c.initials || c.short.slice(0, 3);
  g.fillStyle = luminance(c.theme) > 0.45 ? NAVY : "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
  let fs = d * (label.length > 3 ? 0.27 : 0.34);
  g.font = `700 ${fs}px ${UI}`;
  while (g.measureText(label).width > d * 0.78 && fs > 8) { fs -= 1; g.font = `700 ${fs}px ${UI}`; }
  g.fillText(label, cx, cy + 1);
}

function linkPill(T, x, y, w, h, { small = false } = {}) {
  const { g } = T;
  g.fillStyle = T.bg === "gold" ? NAVY : "rgba(255,255,255,.1)";
  round(g, x, y, w, h, h / 2); g.fill();
  if (T.bg !== "gold") { g.strokeStyle = "rgba(228,180,99,.55)"; g.lineWidth = 2; g.stroke(); }
  g.textBaseline = "middle"; g.textAlign = "left";
  g.fillStyle = GOLD; g.font = `700 ${small ? 24 : 32}px ${UI}`;
  g.fillText(HOST, x + h * 0.45, y + h / 2 + 1);
  g.textAlign = "right"; g.fillStyle = PAPER; g.font = `600 ${small ? 20 : 26}px ${UI}`;
  g.fillText("Free · No sign-up", x + w - h * 0.45, y + h / 2 + 1);
}

function flyerFooter(T, design, x, y, w, h) {
  const { g, c } = T;
  const box = h;
  g.fillStyle = "#fff"; round(g, x, y, box, box, 26); g.fill();
  qrDraw(g, kitLink(c, design), x + 34, y + 34, box - 68); // a quiet zone wide enough for any phone camera
  const tx = x + box + 44;
  g.textAlign = "left"; g.textBaseline = "alphabetic";
  g.fillStyle = T.bg === "gold" ? NAVY : GOLD; g.font = `700 28px ${UI}`;
  if ("letterSpacing" in g) g.letterSpacing = "4px";
  g.fillText("SCAN TO OPEN", tx, y + 70);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.fillStyle = T.ink; g.font = `700 54px ${DISPLAY}`;
  let ly = y + 140;
  for (const line of wrap(g, `GradWay for ${c.short}`, w - box - 44).slice(0, 2)) { g.fillText(line, tx, ly); ly += 62; }
  g.fillStyle = T.soft; g.font = `500 30px ${UI}`;
  g.fillText("Free · No sign-up · Works offline", tx, ly + 10);
  g.fillText(HOST, tx, ly + 54);
}

/** A faint dotted path with a pin, GradWay's mark, behind everything. */
function dottedPath(T, bg, at) {
  const { g, W, H } = T;
  g.save();
  g.globalAlpha = bg === "gold" ? 0.16 : 0.12;
  g.fillStyle = bg === "gold" ? NAVY : GOLD;
  const y0 = H * at;
  for (let x = -20; x < W + 20; x += 34) { const t = x / W; g.beginPath(); g.arc(x, y0 - Math.sin(t * Math.PI * 1.4) * H * 0.08, 6, 0, Math.PI * 2); g.fill(); }
  g.restore();
}

// MARK: - The pictures (drawn into a box, scaled to fit)

function art(T, kind, r) {
  const { g } = T;
  // Each picture is laid out on a 900 × 640 board, then scaled into the box and centered.
  const k = Math.min(r.w / 900, r.h / 640);
  const bw = 900 * k, bh = 640 * k;
  g.save();
  g.translate(r.x + (r.w - bw) / 2, r.y + (r.h - bh) / 2);
  g.scale(k, k);
  ({ notify, route, search, open, classes, parking, checks, stepfree, tour }[kind] || route)(T);
  g.restore();
}

function card(T, x, y, w, h, radius = 34) {
  const { g } = T;
  g.save();
  g.shadowColor = "rgba(0,0,0,.35)"; g.shadowBlur = 30; g.shadowOffsetY = 12;
  g.fillStyle = T.card; round(g, x, y, w, h, radius); g.fill();
  g.restore();
  g.strokeStyle = "rgba(255,255,255,.08)"; g.lineWidth = 2; round(g, x, y, w, h, radius); g.stroke();
}

function text(g, str, x, y, { size = 34, weight = 600, color = PAPER, font = UI, align = "left", max = 0 } = {}) {
  g.font = `${weight} ${size}px ${font}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = "middle";
  g.fillText(max ? fit(g, str, max) : str, x, y);
}

function dot(g, x, y, r, color) { g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }

function appIcon(g, x, y, size) {
  if (iconImg) { g.save(); round(g, x, y, size, size, size * 0.24); g.clip(); g.drawImage(iconImg, x, y, size, size); g.restore(); }
  else { g.fillStyle = GOLD; round(g, x, y, size, size, size * 0.24); g.fill(); }
}

function notify(T) {
  const { g, c } = T;
  // An older notification, faded, behind the new one.
  g.globalAlpha = 0.45; card(T, 60, 40, 780, 170, 36); g.globalAlpha = 1;
  card(T, 0, 150, 900, 300, 40);
  appIcon(g, 40, 190, 70);
  text(g, "GRADWAY", 130, 212, { size: 26, weight: 700, color: GOLD });
  text(g, "now", 860, 212, { size: 26, weight: 500, color: MUTED, align: "right" });
  text(g, `Time to head to ${c.buildings[0]}`, 40, 310, { size: 44, weight: 700, max: 820 });
  text(g, "Leave by 9:51 for your 10:00 class", 40, 370, { size: 32, weight: 500, color: MUTED, max: 820 });
  text(g, "9 min walk", 40, 414, { size: 32, weight: 600, color: BLUE });
  // A walking line under the card.
  g.fillStyle = GOLD;
  for (let x = 120; x < 760; x += 32) dot(g, x, 540 - Math.sin(((x - 120) / 640) * Math.PI) * 26, 7, GOLD);
  dot(g, 780, 540, 20, GOLD); dot(g, 780, 540, 8, T.card);
  dot(g, 100, 540, 16, BLUE);
}

function route(T) {
  const { g, c } = T;
  card(T, 0, 0, 900, 640, 44);
  g.save(); round(g, 0, 0, 900, 640, 44); g.clip();
  // Streets and buildings.
  g.strokeStyle = "rgba(255,255,255,.07)"; g.lineWidth = 26;
  for (const [x1, y1, x2, y2] of [[0, 180, 900, 120], [0, 470, 900, 520], [260, 0, 220, 640], [640, 0, 700, 640]]) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
  g.fillStyle = "rgba(255,255,255,.09)";
  for (const [x, y, w, h] of [[60, 230, 130, 150], [320, 220, 260, 110], [330, 370, 120, 80], [760, 200, 110, 200], [60, 40, 150, 90], [420, 560, 200, 70]]) { round(g, x, y, w, h, 10); g.fill(); }
  g.fillStyle = c.theme; g.globalAlpha = 0.85; round(g, 470, 370, 150, 90, 12); g.fill(); g.globalAlpha = 1;
  g.restore();
  // The walking path, from the blue dot to the pin.
  const pts = [[130, 560], [240, 530], [250, 420], [300, 350], [470, 345], [545, 360]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1], n = Math.max(2, Math.round(Math.hypot(x2 - x1, y2 - y1) / 26));
    for (let j = 0; j < n; j++) dot(g, x1 + ((x2 - x1) * j) / n, y1 + ((y2 - y1) * j) / n, 7, BLUE);
  }
  dot(g, 130, 560, 20, "#fff"); dot(g, 130, 560, 14, BLUE);
  pin(g, 545, 360);
  // The label.
  g.font = `700 34px ${UI}`;
  const label = fit(g, c.buildings[0], 470), lw = g.measureText(label).width + 60;
  card(T, Math.min(820 - lw, 545 - lw / 2), 200, lw, 70, 35);
  text(g, label, Math.min(820 - lw, 545 - lw / 2) + 30, 236, { size: 34, weight: 700 });
  card(T, 60, 60, 220, 84, 42);
  text(g, "7 min", 100, 103, { size: 40, weight: 700, color: GOLD });
}

function pin(g, x, y) {
  g.fillStyle = "#e5484d";
  g.beginPath(); g.arc(x, y - 52, 30, Math.PI * 0.85, Math.PI * 0.15); g.lineTo(x, y); g.closePath(); g.fill();
  dot(g, x, y - 52, 12, "#fff");
}

function search(T) {
  const { g, c } = T;
  card(T, 0, 40, 900, 110, 55);
  g.strokeStyle = MUTED; g.lineWidth = 6; g.beginPath(); g.arc(70, 92, 20, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.moveTo(85, 107); g.lineTo(100, 122); g.stroke();
  text(g, c.buildings[1], 130, 95, { size: 40, weight: 500, max: 680 });
  g.font = `500 40px ${UI}`;
  const cw = Math.min(680, g.measureText(c.buildings[1]).width);
  g.fillStyle = GOLD; g.fillRect(136 + cw, 70, 4, 50);
  card(T, 0, 200, 900, 380, 40);
  dot(g, 80, 290, 34, c.theme);
  text(g, "BUILDING", 140, 270, { size: 24, weight: 700, color: GOLD });
  text(g, c.buildings[1], 140, 315, { size: 44, weight: 700, max: 720 });
  text(g, `6 min walk · ${c.short}`, 40, 410, { size: 32, weight: 500, color: MUTED, max: 820 });
  g.fillStyle = GOLD; round(g, 40, 460, 820, 86, 43); g.fill();
  text(g, "See walking route", 450, 504, { size: 36, weight: 700, color: NAVY, align: "center" });
}

function open(T) {
  const { g } = T;
  card(T, 0, 0, 900, 640, 40);
  text(g, "Open now near campus", 44, 70, { size: 38, weight: 700 });
  const rows = [["Coffee", "Open", "Closes 9 PM", GREEN], ["Pizza", "Open", "Closes 11 PM", GREEN], ["Pharmacy", "Closes soon", "8 PM", AMBER], ["Fuel", "Open", "24 hours", GREEN]];
  rows.forEach(([name, state, when, color], i) => {
    const y = 160 + i * 124;
    g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(44, y - 62, 812, 2);
    dot(g, 74, y, 16, GOLD);
    text(g, name, 112, y - 16, { size: 38, weight: 700 });
    g.font = `700 30px ${UI}`;
    text(g, state, 112, y + 26, { size: 30, weight: 700, color });
    const sw = g.measureText(state).width;
    text(g, ` · ${when}`, 112 + sw, y + 26, { size: 30, weight: 500, color: MUTED });
  });
}

function classes(T) {
  const { g, c } = T;
  card(T, 0, 0, 900, 640, 40);
  text(g, "MONDAY", 44, 66, { size: 26, weight: 700, color: GOLD });
  const rows = [["9:00", c.buildings[0], "Leave 8:51"], ["11:00", c.buildings[2], "Leave 10:48"], ["2:00", c.buildings[3], "Leave 1:54"]];
  rows.forEach(([time, place, leave], i) => {
    const y = 160 + i * 160;
    g.fillStyle = "rgba(255,255,255,.06)"; round(g, 30, y - 64, 840, 128, 24); g.fill();
    text(g, time, 64, y, { size: 44, weight: 700, color: GOLD });
    text(g, place, 220, y - 18, { size: 36, weight: 700, max: 620 });
    text(g, leave, 220, y + 26, { size: 28, weight: 500, color: MUTED });
  });
}

function parking(T) {
  const { g, c } = T;
  card(T, 0, 0, 900, 300, 40);
  g.fillStyle = "#2f7de1"; round(g, 44, 50, 110, 110, 22); g.fill();
  text(g, "P", 99, 108, { size: 76, weight: 700, color: "#fff", align: "center" });
  text(g, "VISITOR PARKING", 190, 78, { size: 26, weight: 700, color: GOLD });
  text(g, `Nearest to ${c.buildings[2]}`, 190, 126, { size: 40, weight: 700, max: 670 });
  text(g, "Hourly · pay by phone", 190, 174, { size: 30, weight: 500, color: MUTED });
  g.fillStyle = GOLD; round(g, 44, 206, 812, 70, 35); g.fill();
  text(g, "Drive here", 450, 242, { size: 32, weight: 700, color: NAVY, align: "center" });
  card(T, 0, 350, 900, 260, 40);
  text(g, "THEN WALK", 44, 410, { size: 26, weight: 700, color: GOLD });
  for (let x = 70; x < 720; x += 30) dot(g, x, 510, 7, BLUE);
  dot(g, 70, 510, 22, "#2f7de1"); text(g, "P", 70, 512, { size: 26, weight: 700, color: "#fff", align: "center" });
  pin(g, 760, 530);
  text(g, "4 min to the door", 44, 575, { size: 30, weight: 600, color: PAPER });
}

function checks(T) {
  const { g } = T;
  const items = ["Campus maps & walking routes", "Leave-by class reminders", "What's open near campus", "Offline maps for weak signal"];
  items.forEach((item, i) => {
    const y = 20 + i * 158;
    card(T, 0, y, 900, 130, 32);
    dot(g, 74, y + 65, 34, GREEN);
    g.strokeStyle = NAVY; g.lineWidth = 9; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo(58, y + 66); g.lineTo(70, y + 79); g.lineTo(92, y + 52); g.stroke();
    text(g, item, 138, y + 66, { size: 38, weight: 700, max: 730 });
  });
}

function stepfree(T) {
  const { g, c } = T;
  card(T, 0, 30, 900, 150, 40);
  accessIcon(g, 80, 105, 44);
  text(g, "Step-free route", 150, 106, { size: 42, weight: 700 });
  g.fillStyle = GREEN; round(g, 700, 70, 150, 72, 36); g.fill();
  dot(g, 814, 106, 28, "#fff");
  text(g, "On", 735, 107, { size: 30, weight: 700, color: NAVY });
  card(T, 0, 230, 900, 380, 40);
  text(g, "NO STAIRS ON THIS ROUTE", 44, 290, { size: 26, weight: 700, color: GOLD });
  for (let x = 90; x < 700; x += 30) dot(g, x, 420 - Math.sin(((x - 90) / 610) * Math.PI) * 40, 7, BLUE);
  dot(g, 90, 420, 18, BLUE);
  pin(g, 730, 440);
  text(g, `Ends at an accessible door of ${c.buildings[1]}`, 44, 540, { size: 30, weight: 600, max: 820 });
}

function accessIcon(g, cx, cy, r) {
  g.strokeStyle = BLUE; g.lineWidth = r * 0.16; g.lineCap = "round"; g.lineJoin = "round";
  dot(g, cx - r * 0.05, cy - r * 0.85, r * 0.17, BLUE);
  g.beginPath(); g.moveTo(cx - r * 0.1, cy - r * 0.5); g.lineTo(cx - r * 0.1, cy + 0.05 * r); g.lineTo(cx + r * 0.4, cy + 0.05 * r); g.lineTo(cx + r * 0.6, cy + r * 0.55); g.stroke();
  g.beginPath(); g.arc(cx - r * 0.15, cy + r * 0.35, r * 0.48, Math.PI * 1.35, Math.PI * 0.75); g.stroke();
}

function tour(T) {
  const { g, c } = T;
  card(T, 0, 0, 900, 640, 40);
  text(g, "CAMPUS TOUR · 3 STOPS", 44, 66, { size: 26, weight: 700, color: GOLD });
  const stops = [c.buildings[0], c.buildings[1], c.buildings[3]];
  stops.forEach((name, i) => {
    const y = 160 + i * 130;
    if (i < stops.length - 1) for (let yy = y + 36; yy < y + 100; yy += 22) dot(g, 80, yy, 5, GOLD);
    dot(g, 80, y, 32, i === 1 ? GOLD : "rgba(255,255,255,.14)");
    text(g, String(i + 1), 80, y + 2, { size: 32, weight: 700, color: i === 1 ? NAVY : PAPER, align: "center" });
    text(g, name, 140, y, { size: 38, weight: i === 1 ? 700 : 600, max: 720 });
  });
  g.fillStyle = "rgba(255,255,255,.1)"; round(g, 44, 530, 812, 76, 38); g.fill();
  g.fillStyle = GOLD; g.fillRect(88, 550, 11, 36); g.fillRect(108, 550, 11, 36);
  text(g, "Paused · resume anytime", 150, 569, { size: 32, weight: 600 });
}

// MARK: - Helpers

function round(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function wrap(g, str, max) {
  const words = String(str).split(/\s+/), lines = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width > max && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function fit(g, str, max) {
  let t = String(str);
  if (g.measureText(t).width <= max) return t;
  while (t.length > 3 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

function mix(a, b, t) {
  const p = x => { const n = parseInt(x.replace("#", ""), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const [r1, g1, b1] = p(a), [r2, g2, b2] = p(b);
  return `rgb(${Math.round(r1 + (r2 - r1) * t)},${Math.round(g1 + (g2 - g1) * t)},${Math.round(b1 + (b2 - b1) * t)})`;
}

// MARK: - The page (#/grow)

let pageToken = 0;
const previews = new Map(); // design id → object URL of its preview
const fullBlobs = new Map(); // "design:format" → full-size PNG, so Share can open the share sheet right away

/** Renders the Help GradWay grow page into `view`. */
export function renderShareKit({ view, campus, icon, h, footer, track, toast, store }) {
  const c = kitCampus(campus);
  const fmtId = FORMATS.some(f => f.id === store.kitFormat) ? store.kitFormat : "square";
  const format = FORMATS.find(f => f.id === fmtId);
  const token = ++pageToken;
  for (const url of previews.values()) URL.revokeObjectURL(url);
  previews.clear();
  if (fullBlobs.size > 12) fullBlobs.clear();
  const ratio = `${format.W} / ${format.H}`;
  view.innerHTML = `
    <header class="page-header"><a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(c.name)}</p><h1 class="page-title">Help GradWay grow</h1></div></header>
    <p class="muted kit-lead">Share GradWay with friends, your org or your class group chat. Every post is made for ${h(c.short)}, and each one links straight to GradWay for your campus.</p>
    <div class="kit-formats" role="radiogroup" aria-label="Shape">${FORMATS.map(f => `<button type="button" class="chip${f.id === fmtId ? " is-active" : ""}" role="radio" aria-checked="${f.id === fmtId}" data-kit-format="${f.id}">${h(f.label)}</button>`).join("")}</div>
    <p class="muted small kit-hint">${h(format.hint)} · ${format.id === "flyer" ? "1700 × 2200 px, with a QR code" : `${format.out} × ${Math.round((format.H * format.out) / format.W)} px`}</p>
    <div class="kit-grid${format.id === "wide" ? " is-wide" : ""}">${DESIGNS.map(d => `
      <figure class="kit-card" data-kit-design="${d.id}">
        <div class="kit-frame" style="aspect-ratio:${ratio}"><img alt="${h(`${val(d.h1, c)} ${val(d.sub, c)}`)}" hidden></div>
        <figcaption>
          <button type="button" class="btn btn-gold btn-small" data-kit-share="${d.id}">${icon("share")} Share</button>
          <button type="button" class="btn btn-glass btn-small" data-kit-save="${d.id}">${icon("download")} Save</button>
          <button type="button" class="btn btn-glass btn-small" data-kit-copy="${d.id}" aria-label="Copy the caption">Caption</button>
        </figcaption>
      </figure>`).join("")}
    </div>
    <section class="card glass kit-tips" aria-label="Tips">
      <p class="eyebrow">Tips</p>
      <ul>
        <li>On Instagram or TikTok, pick the post when the share sheet opens, then paste the caption (it's copied for you).</li>
        <li>Story and TikTok posts keep the top and bottom clear for the app's own buttons.</li>
        <li>Print the flyer on letter paper for dorm boards, club tables and orientation. Ask before posting on campus boards.</li>
      </ul>
      <p class="muted small">GradWay is independent and isn't affiliated with ${h(c.name)}. Every image says so. Please don't add the university's logo.</p>
    </section>
    ${footer()}`;

  // Previews, one at a time so the page stays responsive.
  (async () => {
    for (const d of DESIGNS) {
      if (token !== pageToken) return;
      const canvas = await drawKit(d, format, c, { scale: Math.min(1, 640 / format.out) });
      const blob = await kitBlob(canvas);
      if (token !== pageToken || !blob) return;
      const url = URL.createObjectURL(blob);
      previews.set(d.id, url);
      const img = view.querySelector(`[data-kit-design="${d.id}"] img`);
      if (img) { img.src = url; img.hidden = false; }
      await new Promise(r => setTimeout(r, 0));
    }
  })();

  const full = async d => {
    const key = `${d.id}:${format.id}:${c.slug}`;
    if (!fullBlobs.has(key)) fullBlobs.set(key, await kitBlob(await drawKit(d, format, c)));
    return fullBlobs.get(key);
  };
  const fileName = d => `gradway-${c.slug}-${d.id}-${format.id}.png`;
  const copy = async textValue => {
    try { await navigator.clipboard.writeText(textValue); return true; } catch { return false; }
  };
  const save = (blob, d) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = fileName(d);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };

  view.onclick = async event => {
    const fmt = event.target.closest("[data-kit-format]");
    if (fmt) { store.kitFormat = fmt.dataset.kitFormat; track("share-kit-format", c.name, fmt.dataset.kitFormat); renderShareKit({ view, campus, icon, h, footer, track, toast, store }); return; }
    const pick = sel => { const b = event.target.closest(`[${sel}]`); return b && { button: b, design: DESIGNS.find(d => d.id === b.getAttribute(sel)) }; };
    const copyHit = pick("data-kit-copy");
    if (copyHit) {
      const ok = await copy(kitCaption(c, copyHit.design));
      toast(ok ? "Caption copied. Paste it with your post." : kitCaption(c, copyHit.design), ok ? 3000 : 9000);
      track("share-kit", c.name, `${copyHit.design.id}-${format.id}-copy`);
      return;
    }
    const saveHit = pick("data-kit-save");
    if (saveHit) {
      saveHit.button.disabled = true;
      try { save(await full(saveHit.design), saveHit.design); toast(format.id === "flyer" ? "Flyer saved. Print it on letter paper, fit to page." : "Saved to your downloads."); }
      finally { saveHit.button.disabled = false; }
      track("share-kit", c.name, `${saveHit.design.id}-${format.id}-save`);
      return;
    }
    const shareHit = pick("data-kit-share");
    if (shareHit) {
      const d = shareHit.design, caption = kitCaption(c, d);
      shareHit.button.disabled = true;
      try {
        const blob = await full(d);
        const file = new File([blob], fileName(d), { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) {
          copy(caption); // Instagram and TikTok drop shared text; it's on the clipboard to paste
          try { await navigator.share({ files: [file], text: caption }); track("share-kit", c.name, `${d.id}-${format.id}-share`); }
          catch (error) {
            if (error?.name === "NotAllowedError") toast("Ready. Tap Share again."); // the image took too long for the browser; it's ready now
            else if (error?.name !== "AbortError") { save(blob, d); toast("Saved to your downloads. The caption is copied."); }
          }
        } else {
          save(blob, d);
          const ok = await copy(caption);
          toast(ok ? "Saved. The caption is copied, so post the image and paste it." : "Saved to your downloads.");
          track("share-kit", c.name, `${d.id}-${format.id}-save`);
        }
      } finally { shareHit.button.disabled = false; }
    }
  };
}
