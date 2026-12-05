// Lists the named buildings OpenStreetMap has around a campus, and the campus outline's size and middle.
// For adding a new campus to campus.json: the names here are the ones GradWay's map search can find.
//
//   node tools/campus-buildings.mjs --at "32.4304,-85.7072" --miles 1.2 [--label "Tuskegee University"]
//
// Prints a Markdown report (also to the GitHub job summary when run by the "New campus buildings" workflow)
// and writes campus-buildings.json with every building's name and middle point.

import fs from "node:fs";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : pairs), []));
const [lat, lng] = String(args.at || "").split(",").map(Number);
if (!Number.isFinite(lat) || !Number.isFinite(lng)) { console.error('Give the campus middle: --at "lat,lng"'); process.exit(1); }
const meters = Math.round(Math.min(Number(args.miles || 1), 5) * 1609.34);
const label = args.label || `${lat},${lng}`;
const servers = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];

const query = `[out:json][timeout:90];
(
  way["building"]["name"](around:${meters},${lat},${lng});
  relation["building"]["name"](around:${meters},${lat},${lng});
  node["building"]["name"](around:${meters},${lat},${lng});
);
out center tags;
(
  way["amenity"~"^(university|college)$"](around:${meters},${lat},${lng});
  relation["amenity"~"^(university|college)$"](around:${meters},${lat},${lng});
);
out bb tags;`;

async function overpass(body) {
  let last;
  for (let round = 0; round < 2; round++) for (const url of servers) {
    try {
      const r = await fetch(url, { method: "POST", body: "data=" + encodeURIComponent(body), signal: AbortSignal.timeout(120_000),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "GradWay campus setup (+https://gradwayapp.github.io/main/)" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) { last = e; console.warn(`${new URL(url).host}: ${e.message}`); await new Promise(res => setTimeout(res, 15_000)); }
  }
  throw last;
}

const json = await overpass(query);
const R = 6371000, rad = Math.PI / 180;
const dist = (a, b) => 2 * R * Math.asin(Math.sqrt(Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2));
const here = { lat, lng };

const outlines = json.elements.filter(e => e.bounds && /^(university|college)$/.test(e.tags?.amenity || "")).map(e => {
  const b = e.bounds, mid = { lat: (b.minlat + b.maxlat) / 2, lng: (b.minlon + b.maxlon) / 2 };
  const w = dist({ lat: mid.lat, lng: b.minlon }, { lat: mid.lat, lng: b.maxlon }) / 1609.34, h = dist({ lat: b.minlat, lng: mid.lng }, { lat: b.maxlat, lng: mid.lng }) / 1609.34;
  return { name: e.tags.name || "(no name)", middle: `${mid.lat.toFixed(4)}, ${mid.lng.toFixed(4)}`, miles: `${w.toFixed(2)} × ${h.toFixed(2)}`, sqmi: +(w * h).toFixed(2) };
}).sort((a, b) => b.sqmi - a.sqmi);

const seen = new Map();
for (const e of json.elements) {
  const p = e.center || (e.lat != null ? { lat: e.lat, lon: e.lon } : null);
  if (!p || !e.tags?.name || !e.tags.building) continue;
  const at = { lat: p.lat, lng: p.lon }, key = e.tags.name.trim().toLowerCase();
  const item = { name: e.tags.name.trim(), lat: +at.lat.toFixed(6), lng: +at.lng.toFixed(6), type: e.tags.building, operator: e.tags.operator || "", meters: Math.round(dist(here, at)) };
  if (!seen.has(key) || seen.get(key).meters > item.meters) seen.set(key, item);
}
const buildings = [...seen.values()].sort((a, b) => a.meters - b.meters);

const lines = [`## ${label}`, "", `Within ${(meters / 1609.34).toFixed(2)} mi of ${lat}, ${lng}: **${buildings.length} named buildings**.`, "",
  "### Campus outlines", "", outlines.length ? "| Name | Middle | Size (mi) | Area (sq mi) |\n|---|---|---|---|\n" + outlines.map(o => `| ${o.name} | ${o.middle} | ${o.miles} | ${o.sqmi} |`).join("\n") : "None mapped.", "",
  "### Buildings, nearest first", "", "| Name | Lat, lng | Kind | From the middle |\n|---|---|---|---|",
  ...buildings.map(b => `| ${b.name} | ${b.lat}, ${b.lng} | ${b.type} | ${b.meters} m |`)];
const report = lines.join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + "\n");
fs.writeFileSync("campus-buildings.json", JSON.stringify({ label, at: here, meters, outlines, buildings }, null, 2));
