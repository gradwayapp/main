// Builds data/building-spots.json: where each building in a campus's list is, for the buildings the weekly
// places file and the campus picks don't already place. It runs the app's own exact building lookup (the
// one a phone runs when someone taps a building or searches its name), so phones get the same answer
// instantly instead of waiting on the public map search. Names the lookup can't find go in "missing", so a
// phone can say "not on the map yet" right away instead of searching for nothing.
//
// Run weekly by .github/workflows/building-spots.yml, or by hand:  node tools/building-spots.mjs
// Options:  --only <campus-slug>   --campuses <file or URL>   --pause <ms>
//           --shard k/n (every nth campus, for parallel jobs)   --out <file> (with --shard: just this run's campuses)
//
// Safe by design: a campus where any lookup failed keeps its previous entries for the names that failed,
// and a name is only called "missing" when every map server answered.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

// search.js saves results in localStorage; here a plain in-memory store does.
const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
  key: i => [...store.keys()][i] ?? null, get length() { return store.size; }, clear: () => store.clear()
};
globalThis.matchMedia ||= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { normalizeCampus } = await import("../js/data.js");
const { runSearch, nameMatchScore, placesFileKey } = await import("../js/search.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : pairs), []));
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "config.js"), "utf8"), sandbox);
const config = sandbox.window.GRADWAY_CONFIG;
const pauseMs = Number(args.pause ?? 1200);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const outFile = path.resolve(root, args.out || "data/building-spots.json");
const [shardK, shardN] = String(args.shard || "0/1").split("/").map(Number);

// Count every map request that fails, so a name is never called missing because a server was down.
let failures = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = { "User-Agent": "GradWay building spots (+https://campus.gradwayapp.com/)", ...(options.headers || {}) };
  try {
    const response = await realFetch(url, { ...options, headers });
    if (!response.ok) failures++;
    return response;
  } catch (error) { failures++; throw error; }
};

const source = args.campuses || config.campusDataURL;
const text = /^https?:\/\//.test(source) ? await (await realFetch(source)).text() : fs.readFileSync(path.resolve(root, source), "utf8");
const json = JSON.parse(text);
const campuses = (json.Campuses || json.campuses || []).map(normalizeCampus).filter(c => c?.region && c.buildings?.length && (!args.only || c.slug === args.only))
  .filter((c, i) => i % shardN === shardK);
const curated = JSON.parse(fs.readFileSync(path.join(root, "data/curated.json"), "utf8")).campuses || {};
let previous = { campuses: {} };
try { previous = JSON.parse(fs.readFileSync(path.join(root, "data/building-spots.json"), "utf8")); } catch { /* first build */ }

const inside = (item, r) => Math.abs(item.lat - r.center.lat) <= r.latDelta / 2 && Math.abs(item.lng - r.center.lng) <= r.lngDelta / 2;
const out = args.shard ? {} : { ...previous.campuses };
// Saved after every campus, so a run that's stopped partway keeps what it finished.
const save = () => fs.writeFileSync(outFile, JSON.stringify({
  about: "Built weekly by tools/building-spots.mjs: where listed buildings are, for the ones the places files and campus picks don't place, and the names the map search can't find. Edit data/curated.json instead to place a building by hand; a campus pick always wins.",
  v: 1, built: new Date().toISOString(), source: "© OpenStreetMap contributors (ODbL), via Photon and Overpass", campuses: out
}, null, 1) + "\n");;
let placed = 0, missingTotal = 0, skipped = 0;

for (const campus of campuses) {
  const picks = new Set((curated[campus.name] || []).flatMap(p => [p.name, ...(p.aliases || [])]).map(norm));
  let file = null;
  try { file = JSON.parse(fs.readFileSync(path.join(root, config.placesURL || "data/places", `${campus.slug}.json`), "utf8")); } catch { /* none yet */ }
  const pool = file && file.key === placesFileKey(campus.region) ? Object.values(file.byKey || {}).flat().filter(i => i?.name) : [];
  const before = previous.campuses?.[campus.name] || { spots: {}, missing: [] };
  const spots = {}, missing = [];
  let errors = 0;
  process.stdout.write(`${campus.name} … `);
  for (const name of campus.buildings) {
    if (picks.has(norm(name))) continue; // a campus pick already places it
    // The phone answers these from the places file without searching (same rule as runSearch).
    if (pool.some(i => inside(i, campus.region) && [1, 0.8].includes(nameMatchScore(i.name, name)))) continue;
    failures = 0;
    let items = [];
    try {
      const result = await runSearch(config, { query: name, categoryKey: null, campusRegion: campus.region, isExactLookup: true, signal: AbortSignal.timeout(60_000) });
      items = result.items || [];
    } catch { failures++; }
    if (items.length) {
      const best = [...items].sort((a, b) => nameMatchScore(b.name, name) - nameMatchScore(a.name, name) || (inside(b, campus.region) - inside(a, campus.region)))[0];
      spots[name] = { lat: +best.lat.toFixed(6), lng: +best.lng.toFixed(6), found: best.name, ...(best.kind ? { kind: best.kind } : {}) };
    } else if (!failures) missing.push(name);
    else {
      errors++;
      if (before.spots?.[name]) spots[name] = before.spots[name]; // keep last week's answer
    }
    await sleep(pauseMs); // the map servers are shared: be polite
  }
  out[campus.name] = { spots, missing, built: new Date().toISOString(), ...(errors ? { errors } : {}) };
  placed += Object.keys(spots).length; missingTotal += missing.length; skipped += errors;
  console.log(`${Object.keys(spots).length} placed, ${missing.length} not on the map${errors ? `, ${errors} lookups failed` : ""}`);
  save();
}

// Campuses no longer listed drop out (unless this was an --only run).
if (!args.only && !args.shard) for (const name of Object.keys(out)) if (!campuses.some(c => c.name === name)) delete out[name];
save();
console.log(`\n${placed} buildings placed, ${missingTotal} not on the map${skipped ? `, ${skipped} lookups failed (kept last week's answers)` : ""}.`);
