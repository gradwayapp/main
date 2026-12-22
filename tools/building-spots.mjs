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

// Note which map services answered for each name: a name is only called missing when both kinds of search
// (Photon by name, and Overpass) answered and found nothing. A deliberately cancelled backup request is not a failure.
let answered = new Set();
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, options = {}) => {
  const headers = { "User-Agent": "GradWay building spots (+https://campus.gradwayapp.com/)", ...(options.headers || {}) };
  const response = await realFetch(url, { ...options, headers });
  if (response.ok) answered.add(/photon/i.test(String(url)) ? "photon" : /overpass|interpreter/i.test(String(url)) ? "overpass" : "other");
  return response;
};
const bothAnswered = () => answered.has("photon") && answered.has("overpass");

// A result is only kept when it's clearly the building: never a road, a bus stop or a bench, and off the campus
// map area only under the very same name ("Career Center" must not become a career center across town).
const STREET = /\b(drive|dr|street|st|road|rd|avenue|ave|boulevard|blvd|lane|ln|way|circle|parkway|pkwy|highway|hwy)\.?$/i;
const NOT_A_BUILDING = /bus stop|bench|platform|crossing|parking entrance/i;
const same = (a, b) => norm(a).replace(/^the /, "") === norm(b).replace(/^the /, "");
function judge(found, name, isInside) {
  if (NOT_A_BUILDING.test(found.kind || "")) return "reject";
  if (STREET.test(found.name) && !STREET.test(name)) return "reject";
  if (!isInside && !same(found.name, name)) return "review";
  // A different kind of place that borrows the building's name ("RBD Library" → "RBD Library Park").
  if (!same(found.name, name) && /park|golf|childcare|doctors|apartments/i.test(found.kind || "") && !/park|golf|child|clinic|apartment/i.test(name)) return "review";
  return "keep";
}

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
  const spots = {}, missing = [], review = {};
  let errors = 0;
  process.stdout.write(`${campus.name} … `);
  for (const name of campus.buildings) {
    if (picks.has(norm(name))) continue; // a campus pick already places it
    // The phone answers these from the places file without searching (same rule as runSearch).
    if (pool.some(i => inside(i, campus.region) && [1, 0.8].includes(nameMatchScore(i.name, name)))) continue;
    let items = [], ok = false;
    for (let attempt = 0; attempt < 2 && !ok; attempt++) {
      if (attempt) await sleep(10_000); // one retry after a pause, for a busy server
      answered = new Set();
      try {
        const result = await runSearch(config, { query: name, categoryKey: null, campusRegion: campus.region, isExactLookup: true, signal: AbortSignal.timeout(60_000) });
        items = result.items || [];
      } catch { items = []; }
      ok = items.length > 0 || bothAnswered();
    }
    const best = [...items].map(i => ({ i, verdict: judge(i, name, inside(i, campus.region)) })).filter(x => x.verdict !== "reject")
      .sort((a, b) => (a.verdict === "keep" ? 0 : 1) - (b.verdict === "keep" ? 0 : 1) || nameMatchScore(b.i.name, name) - nameMatchScore(a.i.name, name) || (inside(b.i, campus.region) - inside(a.i, campus.region)))[0];
    const entry = best && { lat: +best.i.lat.toFixed(6), lng: +best.i.lng.toFixed(6), found: best.i.name, ...(best.i.kind ? { kind: best.i.kind } : {}) };
    if (best?.verdict === "keep") spots[name] = entry;
    else if (best) review[name] = entry; // phones don't use these: a person checks them (and adds a campus pick if right)
    else if (ok) missing.push(name);
    else {
      errors++;
      if (before.spots?.[name]) spots[name] = before.spots[name]; // keep last week's answer
    }
    await sleep(pauseMs); // the map servers are shared: be polite
  }
  out[campus.name] = { spots, missing, ...(Object.keys(review).length ? { review } : {}), built: new Date().toISOString(), ...(errors ? { errors } : {}) };
  placed += Object.keys(spots).length; missingTotal += missing.length; skipped += errors;
  console.log(`${Object.keys(spots).length} placed, ${missing.length} not on the map${errors ? `, ${errors} lookups failed` : ""}`);
  save();
}

// Campuses no longer listed drop out (unless this was an --only run).
if (!args.only && !args.shard) for (const name of Object.keys(out)) if (!campuses.some(c => c.name === name)) delete out[name];
save();
console.log(`\n${placed} buildings placed, ${missingTotal} not on the map${skipped ? `, ${skipped} lookups failed (kept last week's answers)` : ""}.`);
