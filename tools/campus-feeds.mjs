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

const UA = "Mozilla/5.0 (compatible; GradWay campus feed; +https://campus.gradwayapp.com/)";
const NEWS_COUNT = 8, GAME_COUNT = 16, EVENT_COUNT = 12, EVENT_DAYS = 8, PRESS_DAYS = 120;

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
    return { title, link, date: Number.isFinite(time) ? new Date(time).toISOString() : null, summary: stripTags(body.replace(/\\n/g, "\n")).slice(0, 220), lines: decode(decode(body)).replace(/\\n/g, "\n").replace(/<[^>]+>/g, "\n"), image, extra, raw: block };
  }).filter(item => item.title && item.link);
}
const hostOf = url => { try { return new URL(url).hostname.replace(/^www\\./, ""); } catch { return ""; } };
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

/** Links on a page that look like its RSS feed ("RSS", /rss, /feed, .xml). */
export function rssAnchors(html, base) {
  const found = [];
  for (const m of String(html || "").matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1];
    if (!href || /^(mailto|tel|javascript):/i.test(href)) continue;
    const text = stripTags(m[2]);
    if (/(^|[\/._-])(rss|feed|atom)([\/._?-]|$)|\.xml(\?|$)/i.test(href) || /\bRSS\b/.test(text)) {
      const url = absolute(href, base);
      if (url && !/comments|podcast|calendar|events?\b|jobs?\b/i.test(url) && new URL(url).hostname.split(".").slice(-2).join(".") === new URL(base).hostname.split(".").slice(-2).join(".")) found.push(url);
    }
  }
  return found.slice(0, 6);
}

/** A news headline, not a page name ("Study Abroad", "Site Index (G)", "Admissions | Office of ..."). */
export function isHeadline(title) {
  const t = String(title || "").trim();
  return /^[\p{L}\p{N}"“‘'#$]/u.test(t) && !/\s[|·]\s|^(home|index|site index|calendar|events?|contact|about)\b/i.test(t) && t.split(/\s+/).length >= 5;
}

/** Last resort: Google News's feed of recent stories from the school's own domain. */
export function googleNewsFeed(siteURL) {
  const host = new URL(siteURL).hostname.replace(/^www\./, "").split(".").slice(-2).join(".");
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`site:${host} when:30d`)}&hl=en-US&gl=US&ceid=US:en`;
}

/** Google News's feed of a student paper's recent stories: its exact host and path, not the whole university domain. */
export function pressGoogleFeed(siteURL) {
  const u = new URL(siteURL);
  const where = (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, "")).replace(/\/$/, "");
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`site:${where} when:60d`)}&hl=en-US&gl=US&ceid=US:en`;
}

// MARK: - Games (SIDEARM Sports calendar feed)

const SPORTS = /((?:Men's|Women's|Mens|Womens)\s+)?(Football|Basketball|Baseball|Softball|Beach Volleyball|Volleyball|Soccer|Tennis|Golf|Indoor Track & Field|Outdoor Track & Field|Track & Field|Track and Field|Cross Country|Swimming & Diving|Swimming and Diving|Artistic Swimming|Swimming|Gymnastics|Bowling|Rowing|Lacrosse|Wrestling|Equestrian|Rifle|Ice Hockey|Hockey|Cheer|STUNT|Dance|Acrobatics & Tumbling|Esports|Triathlon|Fencing|Water Polo|Field Hockey|Wheelchair Basketball)\s*$/i;

/**
 * A SIDEARM Sports calendar item. Title: "11/5 3:00 PM [L] Texas Southern University Women's Soccer at Jackson State"
 * ([W]/[L]/[T] = result, [N] = neutral site); description: "...\nL 0-3\n"; fields ev:startdate (UTC, or a bare date
 * for all-day events), s:opponent, ev:location, s:recap and s:boxscore.
 */
export function gameFrom(item, raw = "") {
  const x = item.extra || {};
  const field = name => x[name] || stripTags(tagText(raw, [name]));
  const startText = field("ev:startdate");
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(startText);
  const start = allDay ? Date.parse(`${startText}T12:00:00Z`) : Date.parse(startText) || Date.parse(item.date) || null;
  let title = item.title.replace(/^\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s+(?:(?:\d{1,2}(?::\d{2})?\s*[AP]\.?M\.?|TBA|TBD|All Day|Noon)\s+)?/i, "");
  let result = "";
  const bracket = /^\[([A-Z])\]\s*/.exec(title);
  if (bracket) title = title.slice(bracket[0].length);
  const lines = String(item.summary || "").replace(/\\n/g, "\n").split(/\n+/).map(l => l.trim());
  const scoreLine = lines.find(l => /^[WLT]\s*,?\s*\d+\s*[-–]\s*\d+/.test(l));
  if (scoreLine) result = scoreLine.replace(/^([WLT])\s*,?\s*/, "$1 ").replace(/\s*[-–]\s*/, "-").slice(0, 40);
  else if (bracket && /[WLT]/.test(bracket[1])) result = bracket[1];
  const split = /^(.*?)\s+(vs\.?|at|@)\s+(.+)$/i.exec(title);
  const team = split ? split[1] : title;
  const sport = (SPORTS.exec(team)?.[0] || "").trim().replace(/^Mens\b/i, "Men's").replace(/^Womens\b/i, "Women's");
  return {
    title: title.trim(),
    sport,
    opponent: field("s:opponent") || (split ? split[3] : ""),
    location: field("ev:location"),
    home: split ? /^vs/i.test(split[2]) && bracket?.[1] !== "N" : null,
    start: start ? new Date(start).toISOString() : null,
    // The campus's own clock ("2026-12-06T17:00:00"), so 5 PM in Starkville reads 5 PM anywhere.
    local: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(field("s:localstartdate")) ? field("s:localstartdate").slice(0, 16) : "",
    allDay,
    result,
    link: absolute(field("s:recap") || field("s:boxscore"), item.link) || item.link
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
    list.push(...feedLinks(text, url), ...rssAnchors(text, url));
  } catch (error) { log(`    · page ${page.href}: ${error.message}`); }
  const dir = page.href.replace(/[^/]*$/, "");
  list.push(...extras.map(p => new URL(p, /^\//.test(p) ? page.origin : dir).href));
  return [...new Set(list)];
}

export function sanitizeOverrides(raw) {
  const out = {};
  for (const [name, value] of Object.entries(raw || {})) if (!name.startsWith("_") && value && typeof value === "object") out[name] = value;
  return out;
}

/** SIDEARM links sometimes point at the back-office host (admin.hailstate.com): use the public one. */
export function publicHost(link, siteURL) {
  try {
    const u = new URL(link), site = new URL(siteURL);
    if (u.hostname !== site.hostname && u.hostname.endsWith("." + site.hostname.replace(/^www\./, ""))) u.hostname = site.hostname;
    return u.href;
  } catch { return link; }
}


// MARK: - Events ("This week on campus")

/** "2026-12-05T19:00" from a local time string, or "" (the campus's own clock, like games). */
const absOrEmpty = (value, base) => (value ? absolute(value, base) : "");
const localPart = text => (/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(String(text || "")) || []).slice(1, 3).join("T");

function eventItem({ title, start, local, allDay, end, location, link, image }) {
  const t = Date.parse(start);
  if (!title || !Number.isFinite(t)) return null;
  return { title: stripTags(title).slice(0, 140), start: new Date(t).toISOString(), local: local || "", allDay: Boolean(allDay),
    end: Number.isFinite(Date.parse(end)) ? new Date(Date.parse(end)).toISOString() : null,
    location: stripTags(location || "").slice(0, 80), link: link || "", image: image || "" };
}

/** Localist (calendar.ua.edu, events.olemiss.edu, …): GET /api/2/events?days=N. */
export function eventsFromLocalist(json, base) {
  return (json?.events || []).flatMap(({ event: e }) => (e?.event_instances || []).map(({ event_instance: i }) => eventItem({
    title: e.title, start: i?.start, local: localPart(i?.start), allDay: i?.all_day, end: i?.end,
    location: e.location_name || e.room_number || "", link: absOrEmpty(e.localist_url || e.url, base), image: absOrEmpty(e.photo_url, base)
  }))).filter(Boolean);
}

/** WordPress "The Events Calendar": GET /wp-json/tribe/events/v1/events. */
export function eventsFromTribe(json, base) {
  return (json?.events || []).map(e => eventItem({
    title: decode(e.title), start: e.utc_start_date ? e.utc_start_date.replace(" ", "T") + "Z" : e.start_date, local: localPart(e.start_date),
    allDay: e.all_day, end: e.utc_end_date ? e.utc_end_date.replace(" ", "T") + "Z" : e.end_date,
    location: e.venue?.venue || "", link: absOrEmpty(e.url, base), image: absOrEmpty(e.image?.url, base)
  })).filter(Boolean);
}

/** iCalendar (.ics): VEVENTs with DTSTART (UTC "Z", TZID local, or a bare date). */
export function eventsFromICS(text, base) {
  const unfolded = String(text || "").replace(/\r?\n[ \t]/g, "");
  return [...unfolded.matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/g)].map(([, block]) => {
    const field = name => { const m = new RegExp(`^${name}(;[^:\\n]*)?:(.*)$`, "m").exec(block); return m ? { params: m[1] || "", value: m[2].trim() } : null; };
    const unescape = v => String(v || "").replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1");
    const when = f => {
      if (!f) return {};
      const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(f.value);
      if (!m) return {};
      const [, y, mo, d, hh, mm, , z] = m;
      if (!hh) return { start: `${y}-${mo}-${d}T12:00:00Z`, local: `${y}-${mo}-${d}T00:00`, allDay: true };
      const local = `${y}-${mo}-${d}T${hh}:${mm}`;
      // TZID times are the campus clock; treat them as Central/Eastern-ish for sorting (local is what's shown).
      return { start: z ? `${local}:00Z` : `${local}:00-06:00`, local: z ? "" : local, allDay: false };
    };
    const s = when(field("DTSTART"));
    return eventItem({ title: unescape(field("SUMMARY")?.value), ...s, end: when(field("DTEND")).start, location: unescape(field("LOCATION")?.value), link: absOrEmpty(field("URL")?.value, base) });
  }).filter(Boolean);
}

/** The next EVENT_DAYS days, one entry per title per day, soonest first. */
export function upcomingEvents(list, now = Date.now()) {
  const seen = new Set();
  return list
    .filter(e => { const t = Date.parse(e.start), end = Date.parse(e.end) || t + 2 * 3600_000; return end >= now && t <= now + EVENT_DAYS * 86_400_000; })
    .filter(e => !/\b(cancel+ed|postponed)\b/i.test(e.title))
    .sort((a, b) => a.start.localeCompare(b.start))
    .filter(e => { const key = `${e.title.toLowerCase()}|${(e.local || e.start).slice(0, 10)}`; return !seen.has(key) && seen.add(key); })
    .slice(0, EVENT_COUNT);
}

async function getJSON(url) {
  const { text } = await get(url, "application/json");
  return JSON.parse(text);
}

/** Tries the calendar systems schools use, in order; returns { url, events } or null. */
async function findEvents(campus, override, log) {
  const page = override.events || campus.links.events;
  if (!page) return null;
  const origin = new URL(page).origin;
  const today = new Date().toISOString().slice(0, 10);
  const tries = [
    [`${origin}/api/2/events?days=${EVENT_DAYS}&pp=100&distinct=true`, async url => eventsFromLocalist(await getJSON(url), origin)],
    [`${origin}/wp-json/tribe/events/v1/events?per_page=50&start_date=${today}`, async url => eventsFromTribe(await getJSON(url), origin)]
  ];
  // The page itself: an iCal link, or an RSS feed of events.
  try {
    const { text, url } = await get(page);
    const ics = [...text.matchAll(/href\s*=\s*["']((?:webcal|https?):[^"']+?\.ics[^"']*|[^"']+?\.ics(?:\?[^"']*)?)["']/gi)].map(m => absolute(m[1].replace(/^webcal:/i, "https:"), url)).filter(Boolean);
    // Subscribe links ("iCal", "RSS", "Subscribe"), and Trumba calendars (embedded with a web name).
    for (const m of text.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(m[1])?.[1];
      if (href && (/\b(ical|icalendar|subscribe|rss|feed)\b/i.test(stripTags(m[2])) || /\.(ics|rss)(\?|$)|[/=](ical|rss|ics)\b|webcal:/i.test(href))) {
        const u = absolute(href.replace(/^webcal:/i, "https:"), url);
        if (u && !/google\.com|outlook|apple\.com/i.test(u)) ics.push(u);
      }
    }
    for (const m of text.matchAll(/webName\s*:\s*["']([\w-]+)["']/g)) ics.push(`https://www.trumba.com/calendars/${m[1]}.ics`);
    for (const u of [...new Set(ics)].slice(0, 5)) tries.push([u, async x => {
      const body = (await get(x, "text/calendar,application/rss+xml,*/*")).text;
      if (/BEGIN:VCALENDAR/.test(body)) return eventsFromICS(body, origin);
      return (parseFeed(body, x) || []).map(i => eventItem({ title: i.title, start: i.date, link: i.link, image: i.image })).filter(Boolean);
    }]);
    for (const u of feedLinks(text, url).slice(0, 2)) tries.push([u, async x => {
      const items = parseFeed((await get(x)).text, x) || [];
      // An events RSS: the item date is usually the event's date.
      return items.map(i => eventItem({ title: i.title, start: i.date, link: i.link, image: i.image })).filter(Boolean);
    }]);
  } catch (error) { log(`    · events page ${page}: ${error.message}`); }
  for (const [url, read] of tries) {
    try {
      const events = upcomingEvents(await read(url));
      if (events.length) return { url, events };
      log(`    · ${url}: no upcoming events`);
    } catch (error) { log(`    · ${url}: ${error.message.slice(0, 80)}`); }
  }
  return null;
}

async function buildCampus(campus, override, log, probe, press = null) {
  const result = { campus: campus.name, updated: new Date().toISOString(), sources: {}, news: [], athletics: [], recent: [], upcoming: [], events: [] };
  const sportsSite = campus.links.sports;

  // Campus news
  if (override.news !== null) {
    const newsPage = campus.links.news || campus.links.website;
    const candidates = override.news ? [override.news] : newsPage ? [
      ...await candidatesFor(newsPage, ["feed/", "/feed/", "/news/feed/", "rss", "/rss", "/rss.xml", "/news/rss.xml", "/news/rss", "/rss/news", "feed.xml", "/feed.xml", "/news.xml", "/index.xml", "/news/index.xml"], log),
      ...(campus.links.website && hostOf(campus.links.website) !== hostOf(newsPage) ? await candidatesFor(campus.links.website, [], log) : [])
    ] : [];
    let feed = await firstFeed(candidates, log);
    if (!feed && !override.news && newsPage) {
      feed = await firstFeed([googleNewsFeed(campus.links.website || newsPage)], log);
      // Google indexes every page on the domain; keep the ones that read like news headlines.
      if (feed) feed.items = feed.items.map(item => ({ ...item, title: item.title.replace(/\s+[-–—]\s+[^-–—]{3,80}$/, "").trim(), image: "" })).filter(item => isHeadline(item.title));
    }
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
      result.athletics = feed.items.slice(0, NEWS_COUNT).map(({ title, link, date, summary, image }) => ({ title, link: publicHost(link, sportsSite), date, summary, image }));
      if (probe) log(`    athletics sample: ${feed.raw.match(/<(item|entry)\b[\s\S]*?<\/\1>/i)?.[0].slice(0, 900)}`);
    }
  }

  // Games (SIDEARM: /calendar.ashx/calendar.rss?sport_id=0)
  if (override.games !== null && sportsSite) {
    const origin = new URL(sportsSite).origin;
    const feed = await firstFeed(override.games ? [override.games] : [`${origin}/calendar.ashx/calendar.rss?sport_id=0`, `${origin}/calendar.ashx/calendar.rss`], log);
    if (feed) {
      result.sources.games = feed.url;
      const games = feed.items.map(item => gameFrom({ ...item, summary: item.lines }, item.raw)).filter(g => g.start).map(g => ({ ...g, link: publicHost(g.link, sportsSite) }));
      const now = Date.now();
      // A game is "recent" once it has a result or ended (started 4+ hours ago) within the last 10 days.
      result.recent = games.filter(g => /^[WLT]/.test(g.result) && Date.parse(g.start) > now - 10 * 86_400_000 && Date.parse(g.start) < now)
        .sort((a, b) => b.start.localeCompare(a.start)).slice(0, GAME_COUNT);
      result.upcoming = games.filter(g => !g.result && Date.parse(g.start) >= now - (g.allDay ? 14 : 3) * 3600_000)
        .sort((a, b) => a.start.localeCompare(b.start)).slice(0, GAME_COUNT);
      if (probe) log(`    games sample: ${feed.raw.match(/<item\b[\s\S]*?<\/item>/i)?.[0].slice(0, 1400)}`);
    }
  }
  // Events this week
  if (override.events !== null) {
    const found = await findEvents(campus, override, log);
    if (found) { result.sources.events = found.url; result.events = found.events; if (probe) log(`    events sample: ${JSON.stringify(found.events[0])}`); }
  }

  // The student newspaper (data/student-press.json): what students are writing about their campus.
  if (press?.site || press?.feed) {
    const candidates = press.feed ? [press.feed] : await candidatesFor(press.site, ["/feed/", "/plugin/feeds/all.xml", "/search/?f=rss&t=article&l=25&s=start_time&sd=desc", "/home?format=rss", "/feed.xml", "/rss.xml", "/rss"], log);
    let feed = await firstFeed(candidates, log);
    const freshIn = f => (f?.items || []).filter(i => Date.now() - (Date.parse(i.date) || 0) < PRESS_DAYS * 86_400_000);
    // Many papers' sites turn away requests from GitHub's servers (403/405/429). Google News lists
    // their stories anyway; the links open the paper's own article.
    if (!freshIn(feed).length && press.site) {
      const viaGoogle = await firstFeed([pressGoogleFeed(press.site)], log);
      if (viaGoogle) {
        viaGoogle.items = viaGoogle.items.map(item => ({ ...item, title: item.title.replace(/\s+[-–—]\s+[^-–—]{3,80}$/, "").trim(), image: "" })).filter(item => isHeadline(item.title));
        if (freshIn(viaGoogle).length) feed = viaGoogle;
      }
    }
    if (feed) {
      // A paper that stopped publishing drops out on its own: only stories from the last 120 days.
      const fresh = freshIn(feed).sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));
      if (fresh.length) result.sources.press = feed.url;
      result.pressName = String(press.name || "").slice(0, 60);
      result.pressSite = press.site || "";
      result.press = fresh.slice(0, NEWS_COUNT).map(({ title, link, date, summary, image }) => ({ title, link, date, summary, image }));
    }
  }
  return result;
}

/** data/student-press.json by campus name (trimmed, since campus.json has the odd trailing space). */
export function pressFor(list, name) {
  const key = String(name || "").trim();
  for (const [k, v] of Object.entries(list || {})) if (!k.startsWith("_") && k.trim() === key && v && typeof v === "object") return v;
  return null;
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
  let campuses = (JSON.parse(listText).Campuses || []).map(normalizeCampus).filter(Boolean).filter(c => !args.only || c.slug === args.only);
  // --game-days: between the hourly runs, refresh only campuses with a game on right now (for quick finals).
  if (args["game-days"]) {
    const now = Date.now();
    campuses = campuses.filter(c => {
      try {
        const last = JSON.parse(fs.readFileSync(path.join(outDir, `${c.slug}.json`), "utf8"));
        return (last.upcoming || []).some(g => !g.allDay && Date.parse(g.start) < now + 30 * 60_000 && Date.parse(g.start) > now - 5 * 3600_000);
      } catch { return false; }
    });
    console.log(`Game day check: ${campuses.map(c => c.name).join(", ") || "no games on right now"}`);
    if (!campuses.length) return;
  }
  let overrides = {};
  try { overrides = sanitizeOverrides(JSON.parse(fs.readFileSync(path.join(root, "data/feeds.json"), "utf8"))); } catch {}
  let pressList = {};
  try { pressList = JSON.parse(fs.readFileSync(path.join(root, "data/student-press.json"), "utf8")); } catch {}

  const summary = [];
  const queue = [...campuses];
  const worker = async () => {
    for (let campus; (campus = queue.shift());) {
      const lines = [`• ${campus.name}`];
      const log = line => lines.push(line);
      let built;
      try { built = await buildCampus(campus, overrides[campus.name] || {}, log, !!args.probe, pressFor(pressList, campus.name)); } catch (error) { log(`    failed: ${error.message}`); }
      const file = path.join(outDir, `${campus.slug}.json`);
      const count = built ? built.news.length + (built.press || []).length + built.athletics.length + built.recent.length + built.upcoming.length + built.events.length : 0;
      if (count) fs.writeFileSync(file, JSON.stringify(built) + "\n");
      lines[0] += count ? `: ${built.news.length} news, ${(built.press || []).length} student press, ${built.athletics.length} athletics, ${built.recent.length} results, ${built.upcoming.length} upcoming, ${built.events.length} events` : (fs.existsSync(file) ? ": nothing new, kept the last file" : ": no feeds found");
      if (built) for (const [kind, url] of Object.entries(built.sources)) lines.push(`    ${kind}: ${url}`);
      summary.push([campus.name, count]);
      console.log(lines.join("\n"));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (args["game-days"]) return; // the index only changes on the hourly runs
  const index = { updated: new Date().toISOString(), campuses: Object.fromEntries(campuses.filter(c => fs.existsSync(path.join(outDir, `${c.slug}.json`))).map(c => [c.slug, c.name])) };
  fs.writeFileSync(path.join(outDir, "index.json"), JSON.stringify(index, null, 1) + "\n");
  console.log(`\n${summary.filter(([, n]) => n).length} of ${campuses.length} campuses have a feed.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exit(1); });
}
