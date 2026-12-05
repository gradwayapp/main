// Builds feeds/<campus>.json for the dashboard's "Campus feed": the latest campus news, athletics stories,
// recent results and upcoming games, read from each school's public RSS feeds.
//
// Run every hour by .github/workflows/campus-feeds.yml, which publishes the files on the repository's
// "feeds" branch (one commit, replaced each run, so main's history stays clean). The site reads them from
// raw.githubusercontent.com (config.feedsURL). Or by hand:  node tools/campus-feeds.mjs --out feeds
// Options:  --only <campus-slug>   --campuses <file or URL>   --out <folder>   --probe (print what each feed looks like)
//
// Feeds are found on their own: a <link rel="alternate"> on the school's News or Sports page, then the usual
// places (WordPress /feed/, SIDEARM Sports /rss.aspx and /calendar.ashx/calendar.rss). data/feeds.json can
// pin a feed for a campus when discovery picks the wrong one, or turn one off with null.
// A campus whose feeds all fail keeps its previous file.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { normalizeCampus } from "../js/data.js";

const UA = "Mozilla/5.0 (compatible; GradWay campus feed; +https://gradwayapp.github.io/main/)";
const NEWS_COUNT = 8, GAME_COUNT = 4;

// MARK: - RSS and Atom

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…", eacute: "é" };
export function decode(text) {
  return String(text ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
const stripTags = html => decode(decode(html)).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/** The text of the first <tag> (namespaced names allowed, e.g. "media:content"). */
function tagText(block, names) {
  for (const name of names) {
    const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(block);
    if (m) return m[1].trim();
  }
  return "";
}
function tagAttr(block, name, attr, where = () => true) {
  const re = new RegExp(`<${name}\\b([^>]*)/?>`, "gi");
  let m;
  while ((m = re.exec(block))) {
    const attrs = m[1];
    const value = new RegExp(`\\b${attr}\\s*=\\s*["']([^"']+)["']`, "i").exec(attrs)?.[1];
    if (value && where(attrs)) return decode(value);
  }
  return "";
}

function absolute(url, base) {
  try { const u = new URL(decode(url).trim(), base); return /^https?:$/.test(u.protocol) ? u.href.replace(/^http:/, "https:") : ""; } catch { return ""; }
}

/** Items of an RSS or Atom document: { title, link, date (ISO), summary, image, extra (namespaced fields) }. */
export function parseFeed(xml, base) {
  const text = String(xml || "");
  if (!/<(rss|feed|rdf:RDF)\b/i.test(text)) return null;
  const blocks = text.match(/<item\b[\s\S]*?<\/item>/gi) || text.match(/<entry\b[\s\S]*?<\/entry>/gi) || [];
  return blocks.map(block => {
    const title = stripTags(tagText(block, ["title"]));
    const link = absolute(tagText(block, ["link"]) || tagAttr(block, "link", "href", a => !/rel\s*=\s*["'](?!alternate)/i.test(a)) || tagText(block, ["guid"]), base);
    const rawDate = stripTags(tagText(block, ["pubDate", "published", "updated", "dc:date"]));
    const time = Date.parse(rawDate);
    const body = tagText(block, ["content:encoded", "description", "summary", "content"]);
    const image = absolute(
      tagAttr(block, "media:content", "url", a => !/medium\s*=\s*["'](?!image)/i.test(a) && !/type\s*=\s*["'](?!image)/i.test(a))
      || tagAttr(block, "media:thumbnail", "url")
      || tagAttr(block, "enclosure", "url", a => /type\s*=\s*["']image/i.test(a) || /\.(jpe?g|png|webp|gif)(\?|["']|$)/i.test(a))
      || stripImg(decode(body)), base);
    const extra = {};
    for (const m of block.matchAll(/<([a-z]+:[a-z_]+)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)) {
      if (!/^(media|content|dc|atom):/i.test(m[1])) extra[m[1].toLowerCase()] = stripTags(m[2]);
    }
    return { title, link, date: Number.isFinite(time) ? new Date(time).toISOString() : null, summary: stripTags(body).slice(0, 220), image, extra };
  }).filter(item => item.title && item.link);
}
function stripImg(html) { return /<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i.exec(html)?.[1] || ""; }

/** <link rel="alternate" type="application/rss+xml|atom+xml" href> on a page. */
export function feedLinks(html, base) {
  const found = [];
  for (const m of String(html || "").matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["'][^"']*alternate/i.test(tag) || !/type\s*=\s*["']application\/(rss|atom)\+xml/i.test(tag)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const url = href && absolute(href, base);
    if (url && !/comments\/feed|\/comments\b/i.test(url)) found.push(url);
  }
  return [...new Set(found)];
}

// MARK: - Games (SIDEARM Sports calendar feed)

/**
 * A SIDEARM calendar item: "11/22 7:00 PM [W] Mississippi State vs. Ole Miss" style titles, plus fields like
 * s:opponent, s:localstartdate, ev:startdate, s:result (names vary a little between sites, so each is optional).
 */
export function gameFrom(item) {
  const x = item.extra || {};
  const pick = (...keys) => { for (const k of keys) if (x[k]) return x[k]; return ""; };
  const startText = pick("ev:startdate", "s:localstartdate", "s:gamedate");
  const start = Date.parse(startText) || Date.parse(item.date) || null;
  let title = item.title.replace(/^\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s+(?:\d{1,2}:\d{2}\s*[AP]M|TBA|TBD|All Day)?\s*/i, "");
  let result = pick("s:result", "s:gameresult");
  const bracket = /^\[([WLT])\]\s*/i.exec(title);
  if (bracket) title = title.slice(bracket[0].length);
  if (!result) {
    const inTitle = /\b([WLT])\s*,?\s*(\d+\s*[-–]\s*\d+(?:\s*\([^)]*\))?)/.exec(item.summary || "") || /\b([WLT])\s+(\d+\s*[-–]\s*\d+)/.exec(item.title);
    if (inTitle) result = `${inTitle[1].toUpperCase()} ${inTitle[2].replace(/\s+/g, "")}`;
    else if (bracket) result = bracket[1].toUpperCase();
  }
  const sport = pick("s:sport", "s:sportname", "ev:type") || (/\b(Football|(?:Men's|Women's)\s+[A-Z][a-z]+(?:\s[A-Z][a-z]+)?|Baseball|Softball|Volleyball|Soccer)\b/.exec(item.title + " " + item.summary)?.[0] || "");
  return {
    title: title.trim(),
    sport,
    opponent: pick("s:opponent"),
    location: pick("ev:location", "s:location"),
    home: /\bvs\.?\b/i.test(title) ? true : /\bat\b|@/.test(title) ? false : null,
    start: start ? new Date(start).toISOString() : null,
    result: result.replace(/\s+/g, " ").trim(),
    link: item.link
  };
}

// MARK: - Fetching

async function get(url, accept = "text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8") {
  const response = await fetch(url, { headers: { "User-Agent": UA, Accept: accept }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return { text: await response.text(), url: response.url || url };
}

/** The first candidate that parses as a feed with items. */
async function firstFeed(candidates, log) {
  for (const url of [...new Set(candidates.filter(Boolean))]) {
    try {
      const { text, url: finalURL } = await get(url, "application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.5");
      const items = parseFeed(text, finalURL);
      if (items?.length) return { url, items, raw: text };
      log(`    · ${url}: ${items ? "no items" : "not a feed"}`);
    } catch (error) { log(`    · ${url}: ${error.message}`); }
  }
  return null;
}

/** Feed candidates for a site: the page's own <link rel=alternate>, then common spots. */
async function candidatesFor(pageURL, extras, log) {
  if (!pageURL) return [];
  const page = new URL(pageURL);
  page.search = ""; page.hash = "";
  const list = [];
  try {
    const { text, url } = await get(page.href);
    list.push(...feedLinks(text, url));
  } catch (error) { log(`    · page ${page.href}: ${error.message}`); }
  const dir = page.href.replace(/[^/]*$/, "");
  list.push(...extras.map(p => new URL(p, /^\//.test(p) ? page.origin : dir).href));
  return list;
}

export function sanitizeOverrides(raw) {
  const out = {};
  for (const [name, value] of Object.entries(raw || {})) if (!name.startsWith("_") && value && typeof value === "object") out[name] = value;
  return out;
}

async function buildCampus(campus, override, log, probe) {
  const result = { campus: campus.name, updated: new Date().toISOString(), sources: {}, news: [], athletics: [], recent: [], upcoming: [] };
  const sportsSite = campus.links.sports;

  // Campus news
  if (override.news !== null) {
    const candidates = override.news ? [override.news] : await candidatesFor(campus.links.news || campus.links.website, ["feed/", "/feed/", "/news/feed/", "rss", "/rss", "/rss.xml", "/news/rss.xml"], log);
    const feed = await firstFeed(candidates, log);
    if (feed) {
      result.sources.news = feed.url;
      result.news = feed.items.slice(0, NEWS_COUNT).map(({ title, link, date, summary, image }) => ({ title, link, date, summary, image }));
      if (probe) log(`    news sample: ${feed.raw.match(/<(item|entry)\b[\s\S]*?<\/\1>/i)?.[0].slice(0, 900)}`);
    }
  }

  // Athletics stories (SIDEARM: /rss.aspx)
  if (override.athletics !== null && sportsSite) {
    const candidates = override.athletics ? [override.athletics] : await candidatesFor(sportsSite, ["/rss.aspx", "/rss", "/feed/"], log);
    const feed = await firstFeed(candidates.filter(u => !/calendar/i.test(u)), log);
    if (feed) {
      result.sources.athletics = feed.url;
      result.athletics = feed.items.slice(0, NEWS_COUNT).map(({ title, link, date, summary, image }) => ({ title, link, date, summary, image }));
      if (probe) log(`    athletics sample: ${feed.raw.match(/<(item|entry)\b[\s\S]*?<\/\1>/i)?.[0].slice(0, 900)}`);
    }
  }

  // Games (SIDEARM: /calendar.ashx/calendar.rss?sport_id=0)
  if (override.games !== null && sportsSite) {
    const origin = new URL(sportsSite).origin;
    const feed = await firstFeed(override.games ? [override.games] : [`${origin}/calendar.ashx/calendar.rss?sport_id=0`, `${origin}/calendar.ashx/calendar.rss`], log);
    if (feed) {
      result.sources.games = feed.url;
      const games = feed.items.map(gameFrom).filter(g => g.start);
      const now = Date.now();
      // A game is "recent" once it has a result or ended (started 4+ hours ago) within the last 10 days.
      result.recent = games.filter(g => (g.result || Date.parse(g.start) < now - 4 * 3600_000) && Date.parse(g.start) > now - 10 * 86_400_000 && Date.parse(g.start) < now)
        .sort((a, b) => b.start.localeCompare(a.start)).slice(0, GAME_COUNT);
      result.upcoming = games.filter(g => !g.result && Date.parse(g.start) >= now - 4 * 3600_000)
        .sort((a, b) => a.start.localeCompare(b.start)).slice(0, GAME_COUNT);
      if (probe) log(`    games sample: ${feed.raw.match(/<item\b[\s\S]*?<\/item>/i)?.[0].slice(0, 1400)}`);
    }
  }
  return result;
}

// MARK: - Main

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]] : pairs), []));
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, "config.js"), "utf8"), sandbox);
  const config = sandbox.window.GRADWAY_CONFIG;
  const outDir = path.resolve(root, args.out || "feeds");
  fs.mkdirSync(outDir, { recursive: true });

  const source = args.campuses || config.campusDataURL;
  const listText = /^https?:\/\//.test(source) ? (await get(source, "application/json")).text : fs.readFileSync(path.resolve(root, source), "utf8");
  const campuses = (JSON.parse(listText).Campuses || []).map(normalizeCampus).filter(Boolean).filter(c => !args.only || c.slug === args.only);
  let overrides = {};
  try { overrides = sanitizeOverrides(JSON.parse(fs.readFileSync(path.join(root, "data/feeds.json"), "utf8"))); } catch {}

  const summary = [];
  const queue = [...campuses];
  const worker = async () => {
    for (let campus; (campus = queue.shift());) {
      const lines = [`• ${campus.name}`];
      const log = line => lines.push(line);
      let built;
      try { built = await buildCampus(campus, overrides[campus.name] || {}, log, !!args.probe); } catch (error) { log(`    failed: ${error.message}`); }
      const file = path.join(outDir, `${campus.slug}.json`);
      const count = built ? built.news.length + built.athletics.length + built.recent.length + built.upcoming.length : 0;
      if (count) fs.writeFileSync(file, JSON.stringify(built) + "\n");
      lines[0] += count ? `: ${built.news.length} news, ${built.athletics.length} athletics, ${built.recent.length} results, ${built.upcoming.length} upcoming` : (fs.existsSync(file) ? ": nothing new, kept the last file" : ": no feeds found");
      if (built) for (const [kind, url] of Object.entries(built.sources)) lines.push(`    ${kind}: ${url}`);
      summary.push([campus.name, count]);
      console.log(lines.join("\n"));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  const index = { updated: new Date().toISOString(), campuses: Object.fromEntries(campuses.filter(c => fs.existsSync(path.join(outDir, `${c.slug}.json`))).map(c => [c.slug, c.name])) };
  fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify(index, null, 1) + "\n");
  console.log(`\n${summary.filter(([, n]) => n).length} of ${campuses.length} campuses have a feed.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exit(1); });
}
