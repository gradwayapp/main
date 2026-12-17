// Keeps GradWay's own copy of each campus photo (the "Campus" link in campus.json), so the Confirm page and
// dashboard load it from GradWay's site instead of a slow or unreliable outside site.
// Each photo is downloaded, shrunk to at most 1600 px wide and saved as img/campus/<slug>.jpg;
// data/campus-photos.json lists them (the app uses a copy when it's listed, and the original link otherwise).
//
// Run weekly by .github/workflows/campus-photos.yml, or by hand:  node tools/campus-photos.mjs
// Options:  --only <campus-slug>   --campuses <file or URL>
// Needs sharp (the workflow installs it):  npm install --no-save sharp
//
// Safe by design: a photo that can't be downloaded keeps last week's copy, and only real images are saved.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { normalizeCampus } from "../js/data.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : pairs), []));
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "config.js"), "utf8"), sandbox);
const config = sandbox.window.GRADWAY_CONFIG;
const sharp = (await import("sharp")).default;

const OUT = path.join(root, "img", "campus");
const INDEX = path.join(root, config.campusPhotosURL || "data/campus-photos.json");
const MAX_BYTES = 30 * 1024 * 1024;
const WIDTH = 1600;
// GradWay's own icon stands in for a photo on some campuses: nothing to copy there.
const PLACEHOLDER = /gradwayapp\.github\.io|\/icons?\/|icon-\d+\.png|logo/i;

async function loadCampusList() {
  const source = args.campuses || config.campusDataURL;
  const text = /^https?:\/\//.test(source)
    ? await (await fetch(source, { headers: { "User-Agent": "GradWay photo copier (+https://campus.gradwayapp.com/)" } })).text()
    : fs.readFileSync(path.resolve(root, source), "utf8");
  const json = JSON.parse(text);
  return (json.Campuses || json.campuses || []).map(normalizeCampus).filter(Boolean);
}

/** JPEG, PNG, WebP, GIF or AVIF, by the file's first bytes (a site can answer with an HTML error page). */
function isImage(buf) {
  const hex = buf.subarray(0, 12).toString("hex");
  return hex.startsWith("ffd8ff") || hex.startsWith("89504e47") || hex.startsWith("47494638")
    || (hex.startsWith("52494646") && buf.subarray(8, 12).toString() === "WEBP") || buf.subarray(4, 12).toString().startsWith("ftypavi");
}

async function download(url) {
  const response = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(60_000),
    // Some sites refuse requests that don't look like a browser.
    headers: { "User-Agent": "Mozilla/5.0 (compatible; GradWay photo copier; +https://campus.gradwayapp.com/)", Accept: "image/avif,image/webp,image/*,*/*;q=0.8" }
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_BYTES) throw new Error(`too large (${Math.round(length / 1048576)} MB)`);
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error("too large");
  if (!isImage(buf)) throw new Error(`not an image (${response.headers.get("content-type") || "unknown type"})`);
  return buf;
}

const index = (() => { try { return JSON.parse(fs.readFileSync(INDEX, "utf8")); } catch { return { photos: {} }; } })();
index.photos ||= {};
fs.mkdirSync(OUT, { recursive: true });

const campuses = (await loadCampusList()).filter(c => !args.only || c.slug === args.only);
let saved = 0, kept = 0, failed = 0;
for (const campus of campuses) {
  const url = campus.photoURL;
  const entry = index.photos[campus.slug];
  if (!url || PLACEHOLDER.test(url)) {
    // The campus no longer has a photo: its copy goes too.
    if (entry && !args.only) { fs.rmSync(path.join(root, entry.file), { force: true }); delete index.photos[campus.slug]; }
    continue;
  }
  try {
    const original = await download(url);
    const image = sharp(original, { failOn: "none" }).rotate();
    const meta = await image.metadata();
    const out = await image.resize({ width: Math.min(WIDTH, meta.width || WIDTH), withoutEnlargement: true })
      .jpeg({ quality: 78, mozjpeg: true, progressive: false }).toBuffer({ resolveWithObject: true });
    if (out.info.width < 320) throw new Error(`too small (${out.info.width} px wide)`);
    const file = `img/campus/${campus.slug}.jpg`;
    const hash = crypto.createHash("sha256").update(out.data).digest("hex").slice(0, 10);
    if (entry?.hash !== hash || !fs.existsSync(path.join(root, file))) fs.writeFileSync(path.join(root, file), out.data);
    index.photos[campus.slug] = { file, hash, source: url, width: out.info.width, height: out.info.height, bytes: out.data.length, updated: entry?.hash === hash ? entry.updated : new Date().toISOString().slice(0, 10) };
    saved++;
    console.log(`✓ ${campus.name}: ${Math.round(original.length / 1024)} KB → ${Math.round(out.data.length / 1024)} KB`);
  } catch (error) {
    failed++;
    // Last week's copy stays, unless the photo link itself changed (it would be the wrong picture).
    if (entry && entry.source === url) { entry.error = String(error.message).slice(0, 120); kept++; }
    else if (entry) { fs.rmSync(path.join(root, entry.file), { force: true }); delete index.photos[campus.slug]; }
    console.warn(`✗ ${campus.name}: ${error.message} (${url})`);
  }
}
// Campuses no longer in the list.
if (!args.only) {
  const slugs = new Set(campuses.map(c => c.slug));
  for (const [slug, entry] of Object.entries(index.photos)) if (!slugs.has(slug)) { fs.rmSync(path.join(root, entry.file), { force: true }); delete index.photos[slug]; }
}
index.about = "GradWay's own copies of the campus photos (tools/campus-photos.mjs, weekly). The app uses a copy when its campus is listed here.";
index.photos = Object.fromEntries(Object.entries(index.photos).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync(INDEX, JSON.stringify(index, null, 1) + "\n");
console.log(`\n${saved} photos saved, ${failed} failed${kept ? ` (${kept} kept last week's copy)` : ""}.`);
