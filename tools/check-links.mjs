// Checks every link in campus.json the way a strict phone browser would: certificate problems
// (expired, wrong name, missing intermediate certificate), dead pages and redirect loops.
// Run by .github/workflows/check-links.yml (Actions → "Check campus links" → Run workflow), or:
//   node tools/check-links.mjs [--only "Auburn University"]
// Node, like iPhones in some cases, doesn't fill in a missing intermediate certificate, so a site
// that "works on my laptop" but fails here usually fails on some phones too.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import https from "node:https";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, "config.js"), "utf8"), sandbox);
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/** One request without following redirects: { status, location } or { error } (with the TLS code). */
function probe(url) {
  return new Promise(resolve => {
    const req = https.request(url, { method: "GET", headers: { "User-Agent": UA, Accept: "text/html,*/*" }, timeout: 15000 }, res => {
      res.resume();
      resolve({ status: res.statusCode, location: res.headers.location });
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", error => resolve({ error: error.code || error.message }));
    req.end();
  });
}

async function check(url) {
  let current = url;
  for (let hop = 0; hop < 8; hop++) {
    if (!/^https:/i.test(current)) return { ok: false, why: `redirects to a non-https address (${current})` };
    const r = await probe(current);
    if (r.error) return { ok: false, why: r.error, at: current };
    if (r.status >= 300 && r.status < 400 && r.location) { current = new URL(r.location, current).href; continue; }
    // 403/405/429 are usually bot blocking; phones get the page.
    if (r.status >= 400 && ![403, 405, 429, 999].includes(r.status)) return { ok: false, why: `HTTP ${r.status}`, at: current };
    return { ok: true, final: current };
  }
  return { ok: false, why: "too many redirects", at: current };
}

const text = await (await fetch(sandbox.window.GRADWAY_CONFIG.campusDataURL)).text();
const campuses = JSON.parse(text).Campuses.filter(c => !only || c.Name === only);
const problems = [];
const queue = campuses.flatMap(c => Object.entries(c).filter(([, v]) => typeof v === "string" && /^https?:\/\//i.test(v)).map(([field, url]) => ({ campus: c.Name, field, url })));
const seen = new Map();
await Promise.all(Array.from({ length: 10 }, async () => {
  for (let item; (item = queue.shift());) {
    if (!seen.has(item.url)) seen.set(item.url, check(item.url));
    const result = await seen.get(item.url);
    if (!result.ok) problems.push({ ...item, ...result });
  }
}));
const tls = p => /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO|ALTNAME|EPROTO/i.test(p.why);
console.log(`Checked ${seen.size} links on ${campuses.length} campuses.\n`);
for (const [title, list] of [["Certificate problems (Safari shows \"This Connection Is Not Private\")", problems.filter(tls)], ["Other problems", problems.filter(p => !tls(p))]]) {
  console.log(`== ${title}: ${list.length}`);
  for (const p of list.sort((a, b) => a.campus.localeCompare(b.campus))) console.log(`  ${p.campus} · ${p.field}: ${p.url}\n      ${p.why}${p.at && p.at !== p.url ? ` (at ${p.at})` : ""}`);
  console.log("");
}
