// Builds data/places/<campus>.json: each campus's map details (emergency phones, bus stops, bike racks,
// restrooms, water, AEDs, accessible parking and entrances, elevators), quick categories and named buildings,
// from OpenStreetMap through Overpass. Phones load these files from GradWay's own site first, so the map
// doesn't depend on the public Overpass servers being free at that moment.
//
// Run weekly by .github/workflows/places.yml, or by hand:  node tools/build-places.mjs
// Options:  --only <campus-slug>   --campuses <file or URL>   --out <folder>   --overpass <url>   --pause <ms>   --wait <ms>
//
// Safe by design: a campus whose request fails keeps its previous file, and a result with far fewer places
// than last week (a partial answer from a busy server) is not saved.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { normalizeCampus } from "../js/data.js";
import { prefetchQuery, prefetchFromOverpass, placesFileKey, townQuery } from "../js/search.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : pairs), []));

// The site's own settings (config.js sets window.GRADWAY_CONFIG).
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "config.js"), "utf8"), sandbox);
const config = sandbox.window.GRADWAY_CONFIG;

const outDir = path.resolve(root, args.out || config.placesURL || "data/places");
const servers = args.overpass ? [args.overpass] : (config.overpassURLs || [config.overpassURL]).filter(Boolean);
const pauseMs = Number(args.pause ?? 4000);
const busyWaitMs = Number(args.wait ?? 20_000); // after a "busy" answer
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DAY = 86_400_000;

async function loadCampusList() {
  const source = args.campuses || config.campusDataURL;
  const text = /^https?:\/\//.test(source)
    ? await (await fetch(source, { headers: { "User-Agent": "GradWay places builder (+https://campus.gradwayapp.com/)" } })).text()
    : fs.readFileSync(path.resolve(root, source), "utf8");
  const json = JSON.parse(text);
  return (json.Campuses || json.campuses || []).map(normalizeCampus).filter(c => c && c.region);
}

/** One Overpass request, trying each server, with a longer wait when a server says it's busy. */
async function overpass(body) {
  let lastError;
  for (let round = 0; round < 2; round++) {
    for (const url of servers) {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "GradWay places builder (+https://campus.gradwayapp.com/)" },
          body: "data=" + encodeURIComponent(body),
          signal: AbortSignal.timeout(90_000)
        });
        if (response.status === 429 || response.status === 504) throw new Error(`busy (${response.status})`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const json = await response.json();
        if (json.remark && /runtime error|timed out|out of memory/i.test(json.remark)) throw new Error(`incomplete: ${json.remark.slice(0, 80)}`);
        return json;
      } catch (error) {
        lastError = new Error(`${new URL(url).host}: ${error.message}`);
        console.warn(`  ${lastError.message}`);
        await sleep(/busy|429|504/.test(error.message) ? busyWaitMs : Math.min(3000, busyWaitMs));
      }
    }
  }
  throw lastError;
}

const total = byKey => Object.entries(byKey).reduce((sum, [k, list]) => sum + (k === "landmarks" ? 0 : list.length), 0);

const campuses = (await loadCampusList()).filter(c => !args.only || c.slug === args.only);
if (!campuses.length) { console.error("No campuses to build."); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

const summary = [];
let failed = 0;
for (const [i, campus] of campuses.entries()) {
  const file = path.join(outDir, `${campus.slug}.json`);
  const key = placesFileKey(campus.region);
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* first build */ }
  process.stdout.write(`${campus.name} … `);
  try {
    const { body, groups } = prefetchQuery(campus.region);
    const byKey = prefetchFromOverpass(await overpass(body), groups);
    // Named everyday places within 6 miles (coffee, food, ATMs…), so searches reach into town without
    // depending on the public servers at that moment. If this part fails, last week's town list is kept.
    try {
      await sleep(Math.min(pauseMs, 5000));
      const town = townQuery(campus.region);
      const elements = [];
      for (const [n, body] of town.bodies.entries()) {
        if (n) await sleep(3000);
        elements.push(...((await overpass(body)).elements || []));
      }
      const found = prefetchFromOverpass({ elements }, town.groups);
      for (const [k] of town.groups) byKey[k] = (found[k] || []).filter(town.within);
    } catch (error) {
      console.warn(`  town places failed (${error.message}); keeping last week's`);
      for (const [k, list] of Object.entries(previous?.key === key ? previous.byKey : {})) if (k.startsWith("town.")) byKey[k] = list;
    }
    const campusOnly = list => Object.fromEntries(Object.entries(list).filter(([k]) => !k.startsWith("town.")));
    // The shrink check compares campus places only, so a town list appearing or not doesn't trip it.
    const before = previous?.key === key ? total(campusOnly(previous.byKey)) : 0;
    const now = total(campusOnly(byKey));
    if (before >= 20 && now < before * 0.5) throw new Error(`only ${now} places this time vs ${before} last time; keeping the last file`);
    const counts = Object.fromEntries(Object.entries(byKey).map(([k, list]) => [k, list.length]));
    fs.writeFileSync(file, JSON.stringify({ v: 1, campus: campus.name, slug: campus.slug, key, built: new Date().toISOString(), source: "© OpenStreetMap contributors (ODbL), via Overpass", counts, byKey }));
    summary.push({ slug: campus.slug, name: campus.name, built: new Date().toISOString(), places: now, ok: true });
    const townCount = Object.entries(byKey).filter(([k]) => k.startsWith("town.")).reduce((n, [, l]) => n + l.length, 0);
    console.log(`${now} places, ${byKey.landmarks.length} named buildings, ${townCount} in town`);
  } catch (error) {
    failed++;
    const kept = previous ? `kept the file from ${previous.built?.slice(0, 10)}` : "no file yet";
    summary.push({ slug: campus.slug, name: campus.name, built: previous?.built || null, places: previous ? total(previous.byKey) : 0, ok: false, error: error.message });
    console.log(`failed (${error.message}); ${kept}`);
  }
  if (i < campuses.length - 1) await sleep(pauseMs); // be polite to the shared servers
}

// An index for checking the files at a glance (merged, so an --only run doesn't drop other campuses).
const indexFile = path.join(outDir, "index.json");
let index = {};
try { index = JSON.parse(fs.readFileSync(indexFile, "utf8")).campuses || {}; } catch { /* new */ }
for (const s of summary) index[s.slug] = { name: s.name, built: s.built, places: s.places, ...(s.ok ? {} : { lastError: s.error }) };
fs.writeFileSync(indexFile, JSON.stringify({ updated: new Date().toISOString(), campuses: index }, null, 1));

const stale = Object.values(index).filter(c => !c.built || Date.now() - Date.parse(c.built) > 14 * DAY).length;
console.log(`\n${summary.length - failed} of ${summary.length} campuses built${failed ? `, ${failed} kept last week's file or have none yet` : ""}${stale ? `; ${stale} file(s) are over 2 weeks old` : ""}.`);
// Fail the run (so GitHub emails you) only if nothing at all could be built.
process.exit(failed === summary.length ? 1 : 0);
