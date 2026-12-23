// Offline campus maps. The map's own requests (style, tile index, tiles, icons, fonts) go through a
// "gwmap://" address that this file answers: from the phone's saved copy when there is one (fast on campus,
// and the only way when there's no signal), otherwise from OpenFreeMap. "Save campus map" stores every tile
// around a campus (zoom 10–14; OpenFreeMap's tiles stop at 14 and are drawn sharper from there) plus the
// styles, icons and fonts the map looks use: a few megabytes. Saved tiles are kept until the campus is
// removed; a saved map older than 30 days refreshes itself the next time the map opens online.
//
// The cache lives beside the offline app files (sw.js leaves caches named gradway-map* alone).

const CACHE = "gradway-map-v1";
const INDEX_KEY = "gradway.offlineMaps";
const SCHEME = "gwmap://";
const ZOOMS = [10, 11, 12, 13, 14];
const GLYPH_RANGES = ["0-255", "256-511", "8192-8447"];
const MAX_AGE_DAYS = 30;

const readIndex = () => { try { return JSON.parse(localStorage.getItem(INDEX_KEY)) || {}; } catch { return {}; } };
const writeIndex = index => { try { localStorage.setItem(INDEX_KEY, JSON.stringify(index)); } catch { /* storage full or off */ } };
const openCache = () => (typeof caches === "undefined" ? Promise.resolve(null) : caches.open(CACHE).catch(() => null));

/** The real https address behind a gwmap:// one. */
const real = url => (url.startsWith(SCHEME) ? `https://${url.slice(SCHEME.length)}` : url);
/** The key a file is saved under: OpenFreeMap's weekly tile version is left out, so saved tiles survive it. */
export function cacheKey(url) {
  try { return new URL(real(url).replace(/\/\d{8}_[^/]+\//, "/v/")).href; } catch { return real(url); }
}
const viaUs = url => (typeof url === "string" && /^https:\/\//.test(url) ? SCHEME + url.slice(8) : url);

/** Points a style's tiles, icons and fonts at gwmap://, so they can come from the saved copy. */
export function offlineStyle(style) {
  if (!style || typeof style !== "object") return style;
  const copy = { ...style, sources: {} };
  for (const [name, source] of Object.entries(style.sources || {})) {
    copy.sources[name] = { ...source, ...(source.url ? { url: viaUs(source.url) } : {}), ...(source.tiles ? { tiles: source.tiles.map(viaUs) } : {}) };
  }
  if (typeof style.glyphs === "string") copy.glyphs = viaUs(style.glyphs);
  if (typeof style.sprite === "string") copy.sprite = viaUs(style.sprite);
  else if (Array.isArray(style.sprite)) copy.sprite = style.sprite.map(s => ({ ...s, url: viaUs(s.url) }));
  return copy;
}

async function fromNetwork(url, signal, ms = 9000) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener?.("abort", stop);
  const timer = setTimeout(stop, ms);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Map file ${response.status}`);
    return response;
  } finally { clearTimeout(timer); signal?.removeEventListener?.("abort", stop); }
}

/**
 * Fetches a style (or any small map file) network-first, saving it, and falling back to the saved copy
 * when there's no connection. Returns parsed JSON.
 */
export async function fetchMapJSON(url, { signal } = {}) {
  const cache = await openCache();
  try {
    const response = await fromNetwork(url, signal, 8000);
    const text = await response.text();
    cache?.put(cacheKey(url), new Response(text, { headers: { "Content-Type": "application/json" } })).catch(() => {});
    return JSON.parse(text);
  } catch (error) {
    const saved = await cache?.match(cacheKey(url));
    if (saved) return saved.json();
    throw error;
  }
}

/** What MapLibre gets back for a request, by the kind it asked for. */
async function answer(response, type, url) {
  if (type === "json") {
    const json = await response.json();
    // A tile index lists its tile addresses: send those through gwmap:// too.
    if (Array.isArray(json?.tiles)) json.tiles = json.tiles.map(viaUs);
    return { data: json };
  }
  if (type === "string") return { data: await response.text() };
  return { data: await response.arrayBuffer() };
}

/** Answers gwmap:// requests: saved copy first (except the tile index), then the network. */
export function registerOfflineProtocol(gl) {
  if (!gl?.addProtocol || registerOfflineProtocol.done) return;
  registerOfflineProtocol.done = true;
  gl.addProtocol("gwmap", async (params, abortController) => {
    const url = real(params.url), key = cacheKey(params.url);
    const cache = await openCache();
    const isIndex = params.type === "json" && !/\.json$/.test(new URL(url).pathname); // the tile index changes weekly
    const small = /\/fonts\/|\/sprites?\//.test(url) || params.type === "json";
    if (!isIndex) {
      const saved = await cache?.match(key);
      if (saved) return answer(saved, params.type, url);
    }
    try {
      const response = await fromNetwork(url, abortController?.signal, params.type === "json" ? 8000 : 12000);
      // Fonts, icons and the tile index are small and shared: keep them. Tiles are kept only by "Save campus map".
      if (small && cache) cache.put(key, response.clone()).catch(() => {});
      return answer(response, params.type, url);
    } catch (error) {
      if (isIndex) { const saved = await cache?.match(key); if (saved) return answer(saved, params.type, url); }
      throw error;
    }
  });
}

/** The tiles that cover a box at a zoom. */
function tilesFor(box, z) {
  const n = 2 ** z;
  const x = lng => Math.floor(((lng + 180) / 360) * n);
  const y = lat => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n); };
  const out = [];
  for (let tx = x(box.west); tx <= x(box.east); tx++) for (let ty = y(box.north); ty <= y(box.south); ty++) out.push([z, tx, ty]);
  return out;
}

/** The fonts a style's labels use. */
const fontStacks = style => [...new Set((style.layers || []).map(l => l.layout?.["text-font"]).filter(Array.isArray).map(f => f.join(",")))];

/**
 * Saves the map around a campus for offline use. styleURLs are the vector looks (Streets, Light, Navy):
 * their styles, icons and fonts are saved, and the tiles they share. onProgress(done, total).
 * Resolves to { bytes, files } or throws if nothing could be saved.
 */
export async function saveCampusMap(campus, styleURLs, { onProgress, signal } = {}) {
  const cache = await openCache();
  if (!cache) throw new Error("This browser can't save maps.");
  const { center, latDelta, lngDelta } = campus.region;
  // The campus and about a mile around it, so nearby places and the walk in from parking are there too.
  const pad = 0.016;
  const box = { north: center.lat + latDelta / 2 + pad, south: center.lat - latDelta / 2 - pad, east: center.lng + lngDelta / 2 + pad * 1.2, west: center.lng - lngDelta / 2 - pad * 1.2 };
  const files = new Set();
  const styles = [];
  for (const url of styleURLs.filter(Boolean)) {
    try { styles.push(await fetchMapJSON(url, { signal })); files.add(cacheKey(url)); } catch { /* that look won't be offline */ }
  }
  if (!styles.length) throw new Error("The map service can't be reached right now.");
  const jobs = new Map(); // key -> url to fetch
  const add = url => { if (url) jobs.set(cacheKey(url), url); };
  for (const style of styles) {
    for (const source of Object.values(style.sources || {})) {
      if (source.type !== "vector") continue;
      let templates = source.tiles;
      if (!templates && source.url) {
        try { const index = await fetchMapJSON(source.url, { signal }); templates = index.tiles; files.add(cacheKey(source.url)); } catch { /* skip */ }
      }
      for (const template of templates || []) for (const z of ZOOMS) for (const [tz, tx, ty] of tilesFor(box, z)) add(template.replace("{z}", tz).replace("{x}", tx).replace("{y}", ty));
    }
    const sprites = typeof style.sprite === "string" ? [style.sprite] : (style.sprite || []).map(s => s.url);
    for (const s of sprites) for (const end of [".json", ".png", "@2x.json", "@2x.png"]) add(s + end);
    if (style.glyphs) for (const stack of fontStacks(style)) for (const range of GLYPH_RANGES) add(style.glyphs.replace("{fontstack}", encodeURIComponent(stack).replace(/%2C/g, ",")).replace("{range}", range));
  }
  let done = 0, bytes = 0, failed = 0;
  const list = [...jobs.entries()];
  onProgress?.(0, list.length);
  // A few at a time: kind to OpenFreeMap and to a phone on a slow connection.
  const worker = async () => {
    while (list.length) {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const [key, url] = list.shift();
      try {
        const response = await fromNetwork(url, signal, 20000);
        const body = await response.arrayBuffer();
        bytes += body.byteLength;
        await cache.put(key, new Response(body, { headers: { "Content-Type": response.headers.get("Content-Type") || "application/octet-stream" } }));
        files.add(key);
      } catch (error) {
        if (signal?.aborted) throw error;
        failed++;
      }
      onProgress?.(++done, jobs.size);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  if (!files.size || failed > jobs.size / 2) throw new Error("The map couldn't be saved. Check your connection and try again.");
  const index = readIndex();
  index[campus.name] = { at: Date.now(), bytes, files: [...files], missing: failed };
  writeIndex(index);
  return { bytes, files: files.size, missing: failed };
}

/** Whether a campus's map is saved: { at, bytes } or null. */
export function savedCampusMap(campusName) {
  const entry = readIndex()[campusName];
  return entry ? { at: entry.at, bytes: entry.bytes, stale: Date.now() - entry.at > MAX_AGE_DAYS * 86_400_000 } : null;
}

/** Removes a campus's saved map (files other saved campuses still use stay). */
export async function removeCampusMap(campusName) {
  const index = readIndex();
  const entry = index[campusName];
  if (!entry) return;
  delete index[campusName];
  writeIndex(index);
  const stillUsed = new Set(Object.values(index).flatMap(e => e.files || []));
  const cache = await openCache();
  await Promise.all((entry.files || []).filter(key => !stillUsed.has(key)).map(key => cache?.delete(key)));
}
