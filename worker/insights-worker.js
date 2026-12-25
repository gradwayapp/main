// GradWay Campus Insights: a Cloudflare Worker with a D1 database.
//   POST /e          one anonymous event from the GradWay site (no IP or identifier is stored)
//   GET  /insights   a campus's numbers for insights.html, with that campus's key
//   POST /lead       a message from partners.html (a university, business or investor)
//   GET  /leads      every message, newest first, with the admin key ("*")
//   POST /calendar            a student's class calendar feed: returns { id, token }
//   PUT/DELETE /calendar/:id  update or turn off that feed (with its token)
//   GET  /calendar/:id.ics    the feed itself, which Apple, Google and Outlook calendars subscribe to
//   GET  /osrm/:profile/...   walking, biking and driving routes, kept at Cloudflare's edge so each route is worked out once
//   GET  /place-info          a place's hours, phone and website from OpenStreetMap, kept at Cloudflare's edge for a week
//   GET  /entrances           a building's public doors from OpenStreetMap (routes end at a door), kept for a week
//   GET  /shuttles/vehicles?passio=uga   live campus buses (GTFS Realtime), as JSON, kept 10 seconds
//   GET  /shuttles/routes?passio=uga     the routes' names and colors (from the campus's GTFS file), kept a day
//   /places/...               missing places: approved campus picks (public), student suggestions, the staff report ("*" key)
//   /push/...                 leave-by notifications that arrive when GradWay is closed (Web Push; sent by the cron trigger)
//   PUT/GET /move/:id         "Move my GradWay": a locked (end-to-end encrypted) copy of one device's GradWay, held up to
//                             10 minutes for one pickup by the student's other device. The key never reaches this Worker.
//   POST /schedule/read       "Snap your schedule": reads a screenshot of a class schedule with Workers AI (binding AI)
//                             and sends back the classes it found. The picture is never stored.
//   /ambassadors/...          Campus Ambassador applications, student government nominations and the review screen
//                             (optional R2 binding AMB_VIDEOS for uploaded videos; see "Campus Ambassadors" below)
//   /rewards/...              GradWay Rewards: school-email sign-in, the points ledger, trip checks, redeeming at the bookstore
//                             (tables in rewards.sql; see "GradWay Rewards" below and in README.md)
// Keys live in the KEYS secret as JSON: {"Mississippi State University": "long-random-key", "*": "admin-key"}.

const SMALL_GROUP = 10;   // destinations, grid squares and searches seen fewer times than this are left out
const CELL_LAT = 0.00135, CELL_LNG = 0.0016;
const TYPES = new Set(["visit", "route", "search", "place", "action", "nav"]);
const MODES = ["walk", "bike", "drive"];
const ACTIONS = new Set(["schedule-import", "leave-notify-on", "leave-calendar", "calendar-feed-on", "tour-finish", "route-preview", "street-view",
  "safety-open", "share-location", "map-place", "hours-lookup", "recenter", "sponsor-click", "alert-view", "alert-click", "sticker-scan", "embed-view", "embed-click"]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      if (url.pathname === "/e" && request.method === "POST") return await collect(request, env, cors);
      if (url.pathname === "/insights" && request.method === "GET") return await insights(request, env, url, cors);
      if (url.pathname === "/lead" && request.method === "POST") return await lead(request, env, cors);
      if (url.pathname === "/leads" && request.method === "GET") return await leads(request, env, cors);
      if (url.pathname === "/calendar" && request.method === "POST") return await createCalendar(request, env, cors);
      const cal = /^\/calendar\/([a-f0-9]{32})(\.ics)?$/.exec(url.pathname);
      if (cal && cal[2] && request.method === "GET") return await serveCalendar(cal[1], env, cors);
      if (cal && !cal[2] && request.method === "PUT") return await updateCalendar(cal[1], request, env, cors);
      if (cal && !cal[2] && request.method === "DELETE") return await deleteCalendar(cal[1], request, env, cors);
      if (url.pathname.startsWith("/move/")) return await moveData(request, env, url, cors);
      if (url.pathname === "/schedule/read" && request.method === "POST") return await readSchedulePhoto(request, env, cors);
      if (url.pathname.startsWith("/rewards/")) return await rewards(request, env, url, cors);
      if (url.pathname.startsWith("/ambassadors/")) return await ambassadors(request, env, url, cors, ctx);
      if (url.pathname.startsWith("/places/")) return await places(request, env, url, cors);
      if (url.pathname.startsWith("/push/") || url.pathname === "/push") return await push(request, env, url, cors);
      if (url.pathname.startsWith("/osrm/") && request.method === "GET") return await osrm(url, env, ctx, cors, request);
      if (url.pathname === "/place-info" && request.method === "GET") return await placeInfo(url, env, ctx, cors, request);
      if (url.pathname === "/csp-report" && request.method === "POST") return await cspReport(request, env);
      if (url.pathname === "/entrances" && request.method === "GET") return await entrances(url, env, ctx, cors);
      if (url.pathname === "/overpass" && request.method === "GET") return await overpassProxy(request, url, env, ctx, cors);
      if (url.pathname.startsWith("/shuttles/") && request.method === "GET") return await shuttles(url, env, ctx, cors);
      return new Response("GradWay Insights", { status: 404, headers: cors });
    } catch (error) {
      console.error(error);
      return json({ error: "Something went wrong." }, 500, cors);
    }
  },

  // Cloudflare cron trigger (every minute): leave-by notifications that are due, and old rate-limit rows.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sendDuePushes(env).catch(error => console.error("push", error)));
    // Heartbeat for places-admin ("timer ran 1 min ago"): kept in pl_limits so no new table is needed.
    ctx.waitUntil(env.DB.prepare("INSERT OR REPLACE INTO pl_limits (key, n, day) VALUES ('cron:last', ?1, ?2)")
      .bind(Math.floor(Date.now() / 1000), new Date().toISOString().slice(0, 10)).run().catch(() => {}));
    // GitHub runs its own hourly schedule late or not at all when busy, so the campus news went hours
    // without updating. Starting the "Campus feed" job from here each hour isn't delayed.
    if (new Date(event.scheduledTime || Date.now()).getUTCMinutes() === 17 && env.GH_DISPATCH_TOKEN) ctx.waitUntil(startFeedJob(env));
    const at = new Date(event.scheduledTime || Date.now());
    if (at.getUTCHours() === 9 && at.getUTCMinutes() === 23) ctx.waitUntil(ambCleanup(env).catch(error => console.error("amb cleanup", error)));
    if (new Date(event.scheduledTime || Date.now()).getUTCMinutes() === 7) ctx.waitUntil(env.DB.prepare("DELETE FROM pl_limits WHERE day < ?1").bind(new Date().toISOString().slice(0, 10)).run());
  }
};

/** Ask GitHub to run the "Campus feed" workflow now (needs GH_DISPATCH_TOKEN: Actions read and write on gradwayapp/main). */
async function startFeedJob(env) {
  try {
    const res = await fetch("https://api.github.com/repos/gradwayapp/main/actions/workflows/campus-feeds.yml/dispatches", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "gradway-insights", "X-GitHub-Api-Version": "2022-11-28" },
      body: JSON.stringify({ ref: "main" })
    });
    // Remembered for places-admin: when the news job was last started, and whether GitHub accepted it.
    await env.DB.prepare("INSERT OR REPLACE INTO pl_limits (key, n, day) VALUES ('feed:last', ?1, ?2)")
      .bind(res.status === 204 ? Math.floor(Date.now() / 1000) : -res.status, new Date().toISOString().slice(0, 10)).run();
    if (res.status !== 204) console.error("feed job", res.status, (await res.text()).slice(0, 200));
  } catch (error) { console.error("feed job", error); }
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim());
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Vary": "Origin"
  };
}

/** Compares two secrets in constant time, so response timing can't reveal how much of a guess was right. */
function sameSecret(given, expected) {
  if (typeof given !== "string" || typeof expected !== "string" || !given || !expected) return false;
  const a = new TextEncoder().encode(given), b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i % a.length] ?? 0) ^ (b[i % b.length] ?? 0);
  return diff === 0;
}
/** True if the request carries the admin key ("*") or, with a campus, that campus's key. */
function hasKey(request, env, campus) {
  let keys = {};
  try { keys = JSON.parse(env.KEYS || "{}"); } catch {}
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  return sameSecret(given, keys["*"]) || (campus != null && Object.hasOwn(keys, campus) && sameSecret(given, keys[campus]));
}

const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const str = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const int = (v, min, max) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.min(max, Math.max(min, Math.round(+v))) : null);

// MARK: - Content Security Policy reports
// Browsers POST here when the site's policy (Content-Security-Policy-Report-Only in _headers) would have
// blocked something. Each report goes to the Worker's logs (Cloudflare › Workers › gradway-insights › Logs,
// or "npx wrangler tail"), trimmed to what's needed to fix the policy. Nothing is stored.
async function cspReport(request, env) {
  const text = await request.text();
  if (text.length > 8000 || !(await softLimit(request, env, "csp", 200))) return new Response(null, { status: 204 });
  try {
    const r = JSON.parse(text)?.["csp-report"] || {};
    const page = String(r["document-uri"] || "").split(/[?#]/)[0].slice(0, 120);
    const blocked = String(r["blocked-uri"] || "").split(/[?#]/)[0].slice(0, 160);
    console.log(`CSP report: ${String(r["violated-directive"] || r["effective-directive"] || "?").slice(0, 60)} blocked ${blocked} on ${page}`);
  } catch { /* not a report */ }
  return new Response(null, { status: 204 });
}

// MARK: - Collect

async function collect(request, env, cors) {
  const text = await request.text();
  if (text.length > 2048) return new Response(null, { status: 413, headers: cors });
  let e;
  try { e = JSON.parse(text); } catch { return new Response(null, { status: 400, headers: cors }); }
  if (e?.v !== 1 || !TYPES.has(e.type) || !str(e.campus, 120) || !/^\d{4}-\d{2}-\d{2}$/.test(e.day || "")) return new Response(null, { status: 400, headers: cors });
  if (e.type === "action" && !ACTIONS.has(e.name)) return new Response(null, { status: 400, headers: cors });
  // Only accept the visitor's date if it's within a day of now (no back-filling).
  if (Math.abs(Date.parse(`${e.day}T12:00:00Z`) - Date.now()) > 2 * 86_400_000) return new Response(null, { status: 400, headers: cors });
  // A real visitor sends a few dozen events a day; this stops one connection from flooding the counts.
  if (!(await softLimit(request, env, "collect", 1500))) return new Response(null, { status: 429, headers: cors });
  await env.DB.prepare(`INSERT INTO events (day, hour, dow, campus, type, role, mode, meters, minutes, dest, kind, cell, on_campus, category, results, query, name, detail, is_returning, arrived, rerouted)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)`).bind(
    e.day, int(e.hour, 0, 23) ?? 0, int(e.dow, 0, 6) ?? 0, str(e.campus, 120), e.type,
    ["student", "visitor", "future"].includes(e.role) ? e.role : "unknown",
    MODES.includes(e.mode) ? e.mode : null,
    int(e.meters, 0, 200_000), int(e.minutes, 0, 600), str(e.dest, 80), str(e.kind, 40),
    /^-?\d{1,6}:-?\d{1,6}$/.test(e.cell || "") ? e.cell : null, int(e.onCampus, 0, 1),
    str(e.category, 20), int(e.results, 0, 1000), e.type === "search" && +e.results === 0 ? str(e.query, 40)?.toLowerCase() ?? null : null,
    e.type === "place" ? str(e.name, 80) : e.type === "action" ? e.name : null,
    e.type === "action" && (String(e.name).startsWith("alert") || ["sticker-scan", "embed-view", "embed-click"].includes(e.name)) ? str(e.detail, 120) : null,
    int(e.returning, 0, 1),
    e.type === "nav" ? int(e.arrived, 0, 1) : null,
    e.type === "nav" ? int(e.rerouted, 0, 20) : null
  ).run();
  return new Response(null, { status: 204, headers: cors });
}

// MARK: - Insights

function authorized(request, env, campus) {
  return hasKey(request, env, campus);
}

async function insights(request, env, url, cors) {
  const campus = url.searchParams.get("campus") || "";
  const from = url.searchParams.get("from"), to = url.searchParams.get("to");
  const audience = url.searchParams.get("audience") || "all";
  if (!campus || !/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) return json({ error: "campus, from and to are required." }, 400, cors);
  if (!authorized(request, env, campus)) return json({ error: "Not authorized." }, 401, cors);

  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const prevTo = new Date(Date.parse(from) - 86_400_000).toISOString().slice(0, 10);
  const prevFrom = new Date(Date.parse(from) - days * 86_400_000).toISOString().slice(0, 10);
  const role = audience === "students" ? "student" : audience === "visitors" ? "visitor" : null;

  const where = "campus = ?1 AND day BETWEEN ?2 AND ?3 AND (?4 IS NULL OR role = ?4)";
  const q = (sql, a = from, b = to) => env.DB.prepare(sql).bind(campus, a, b, role).all().then(r => r.results);

  const totalsSQL = `SELECT
      SUM(type = 'route') AS routes,
      SUM(type = 'visit') AS people,
      SUM(type = 'search') AS searches,
      SUM(type = 'place') AS placeViews,
      AVG(CASE WHEN type = 'route' THEN meters END) AS avgMeters,
      AVG(CASE WHEN type = 'route' AND mode = 'walk' THEN minutes END) AS avgWalkMin,
      AVG(CASE WHEN type = 'route' THEN mode != 'drive' END) AS walkShare,
      AVG(CASE WHEN type = 'visit' THEN role = 'visitor' END) AS visitorShare,
      AVG(CASE WHEN type = 'route' THEN hour >= 18 OR hour < 5 END) AS afterDarkShare,
      SUM(type = 'action' AND name = 'alert-view') AS alertViews,
      SUM(type = 'action' AND name = 'alert-click') AS alertTaps,
      SUM(type = 'action' AND name = 'schedule-import') AS schedulesImported,
      SUM(type = 'action' AND name = 'leave-notify-on') AS remindersOn,
      SUM(type = 'action' AND name = 'safety-open') AS safetyOpens,
      SUM(type = 'action' AND name = 'share-location') AS shareLocation,
      SUM(type = 'route' AND (hour >= 18 OR hour < 5)) AS afterDarkRoutes,
      SUM(type = 'nav') AS navTrips,
      SUM(type = 'nav' AND arrived = 1) AS navArrived,
      SUM(type = 'nav' AND mode = 'bike') AS navBike,
      SUM(type = 'nav' AND rerouted > 0) AS navRerouted
    FROM events WHERE ${where}`;
  const shapeTotals = r => ({
    routes: r.routes || 0, people: r.people || 0, searches: r.searches || 0, placeViews: r.placeViews || 0,
    avgRouteMi: +((r.avgMeters || 0) / 1609.34).toFixed(2), avgWalkMin: +(r.avgWalkMin || 0).toFixed(1),
    walkShare: r.walkShare || 0, visitorShare: r.visitorShare || 0, afterDarkShare: r.afterDarkShare || 0,
    alertViews: r.alertViews || 0, alertTaps: r.alertTaps || 0, schedulesImported: r.schedulesImported || 0, remindersOn: r.remindersOn || 0,
    navTrips: r.navTrips || 0, navArrived: r.navArrived || 0, navBike: r.navBike || 0, navRerouted: r.navRerouted || 0
  });

  const [totalsRow, prevRow, daily, heatRows, destinations, cells, categories, noResults, lengths, audienceRows, parking, alerts] = await Promise.all([
    q(totalsSQL).then(r => r[0] || {}),
    q(totalsSQL, prevFrom, prevTo).then(r => r[0] || {}),
    q(`SELECT day, SUM(mode != 'drive') AS walk, SUM(mode = 'drive') AS drive FROM events WHERE ${where} AND type = 'route' GROUP BY day ORDER BY day`),
    q(`SELECT dow, hour, COUNT(*) AS n FROM events WHERE ${where} AND type = 'route' GROUP BY dow, hour`),
    q(`SELECT dest AS name, MAX(kind) AS kind, COUNT(*) AS routes, ROUND(AVG(meters) / 1609.34, 2) AS avgMi FROM events WHERE ${where} AND type = 'route' AND dest IS NOT NULL GROUP BY dest HAVING COUNT(*) >= ${SMALL_GROUP} ORDER BY routes DESC LIMIT 15`),
    q(`SELECT cell, COUNT(*) AS n FROM events WHERE ${where} AND type = 'route' AND cell IS NOT NULL GROUP BY cell HAVING COUNT(*) >= ${SMALL_GROUP}`),
    q(`SELECT category AS key, COUNT(*) AS searches FROM events WHERE ${where} AND type = 'search' AND category IS NOT NULL GROUP BY category ORDER BY searches DESC`),
    q(`SELECT query, COUNT(*) AS count FROM events WHERE ${where} AND type = 'search' AND results = 0 AND query IS NOT NULL GROUP BY query HAVING COUNT(*) >= ${SMALL_GROUP} ORDER BY count DESC LIMIT 10`),
    q(`SELECT CASE WHEN meters < 402 THEN 0 WHEN meters < 805 THEN 1 WHEN meters < 1207 THEN 2 WHEN meters < 1609 THEN 3 WHEN meters < 3219 THEN 4 ELSE 5 END AS bin, COUNT(*) AS n
       FROM events WHERE ${where} AND type = 'route' AND meters IS NOT NULL GROUP BY bin`),
    q(`SELECT role, COUNT(*) AS n, SUM(is_returning = 0) AS firsts FROM events WHERE ${where} AND type = 'visit' GROUP BY role`),
    q(`SELECT hour, COUNT(*) AS n FROM events WHERE ${where} AND ((type = 'search' AND category = 'parking') OR (type = 'route' AND LOWER(kind) LIKE '%parking%')) GROUP BY hour`),
    q(`SELECT detail AS text, SUM(name = 'alert-view') AS views, SUM(name = 'alert-click') AS taps FROM events WHERE ${where} AND type = 'action' AND detail IS NOT NULL GROUP BY detail ORDER BY views DESC LIMIT 8`)
  ]);

  const heat = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of heatRows) heat[r.dow][r.hour] = r.n;
  const lengthLabels = ["Under ¼ mi", "¼–½ mi", "½–¾ mi", "¾–1 mi", "1–2 mi", "2–6 mi"];
  const lengthCounts = Array(6).fill(0);
  for (const r of lengths) lengthCounts[r.bin] = r.n;
  const labels = { parking: "Parking", food: "Food", coffee: "Coffee", library: "Library", atm: "ATM", books: "Bookstore", gym: "Gym", pharmacy: "Pharmacy" };
  const parkingByHour = Array(24).fill(0);
  for (const r of parking) parkingByHour[r.hour] = r.n;
  const byRole = Object.fromEntries(audienceRows.map(r => [r.role, r]));
  const totals = shapeTotals(totalsRow);

  return json({
    campus, from, to, days,
    totals, previous: shapeTotals(prevRow),
    daily: fillDays(from, to, daily),
    heat,
    destinations: destinations.map(d => ({ ...d, kind: d.kind || "" })),
    cells: cells.map(c => { const [r, k] = c.cell.split(":").map(Number); return { lat: +(r * CELL_LAT).toFixed(5), lng: +(k * CELL_LNG).toFixed(5), count: c.n }; }),
    categories: categories.map(c => ({ ...c, label: labels[c.key] || c.key })),
    noResults,
    lengths: lengthLabels.map((label, i) => ({ label, count: lengthCounts[i] })),
    audience: { students: byRole.student?.n || 0, visitors: byRole.visitor?.n || 0, firstTimeVisitors: byRole.visitor?.firsts || 0 },
    parkingByHour,
    alerts: alerts.map(a => ({ text: a.text, type: "", views: a.views, taps: a.taps })),
    safety: { safetyOpens: totalsRow.safetyOpens || 0, shareLocation: totalsRow.shareLocation || 0, afterDarkRoutes: totalsRow.afterDarkRoutes || 0 }
  }, 200, cors);
}

function fillDays(from, to, rows) {
  const map = new Map(rows.map(r => [r.day, r]));
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ day, date: day, walk: map.get(day)?.walk || 0, drive: map.get(day)?.drive || 0 });
  }
  return out;
}

// MARK: - Partner messages (partners.html)

const LEAD_KINDS = ["university", "business", "investor", "other"];
async function lead(request, env, cors) {
  const text = await request.text();
  if (text.length > 6000) return new Response(null, { status: 413, headers: cors });
  let e;
  try { e = JSON.parse(text); } catch { return json({ error: "Bad request." }, 400, cors); }
  if (e?.website) return new Response(null, { status: 204, headers: cors }); // the hidden field only bots fill in
  if (!(await softLimit(request, env, "lead", 10))) return json({ error: "Thanks! We've got your messages. Please try again tomorrow." }, 429, cors);
  const name = str(e?.name, 100), email = str(e?.email, 160), org = str(e?.organization, 160), message = str(e?.message, 3000);
  if (!name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Name and a valid email are required." }, 400, cors);
  await env.DB.prepare(`INSERT INTO leads (created, kind, name, email, organization, role, campus, students, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`).bind(
    new Date().toISOString(), LEAD_KINDS.includes(e.kind) ? e.kind : "other", name, email, org, str(e.role, 100), str(e.campus, 120), int(e.students, 0, 1_000_000), message
  ).run();
  return json({ ok: true }, 200, cors);
}

async function leads(request, env, cors) {
  if (!hasKey(request, env)) return json({ error: "Not authorized." }, 401, cors);
  const rows = await env.DB.prepare("SELECT * FROM leads ORDER BY created DESC LIMIT 500").all();
  return json({ leads: rows.results }, 200, cors);
}

// MARK: - Class calendar feeds
// The site sends the class list (names, buildings, rooms, times, minutes to leave early), never who the student is.
// The feed's id is a long random number, so only someone with the link can read it; changes need the token.
// The calendar file is built here from that list, so a feed can only ever be a class schedule.

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async text => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const noLinks = v => (v && !/https?:|www\.|\.com\b|\.net\b|\.org\b/i.test(v) ? v : null);

/** Checks and trims the class list from the site. Returns { campus, entries } or null. */
function cleanSchedule(e) {
  const campus = noLinks(str(e?.campus, 120));
  if ((e?.v !== 1 && e?.v !== 2) || !campus || !Array.isArray(e.classes) || e.classes.length > 150) return null;
  const entries = [];
  for (const c of e.classes) {
    const name = noLinks(str(c?.name, 60));
    if (!name || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time || "") || int(c.day, 0, 6) === null) return null;
    entries.push({
      cls: { id: String(c.id || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 40) || randomHex(6), name, time: c.time,
        building: noLinks(str(c.building, 80)) || "", room: noLinks(str(c.room, 20)) || "" },
      day: int(c.day, 0, 6), leadMinutes: int(c.lead, 0, 120) ?? 15,
      walkMinutes: int(c.walk, 0, 120), fromLabel: noLinks(str(c.from, 80))
    });
  }
  // v2 sends the student's time zone; older pages didn't, and every campus so far is on Central time.
  const tz = validTimeZone(e.tz) ? e.tz : "America/Chicago";
  return { campus, entries, tz };
}

async function readSchedule(request) {
  const text = await request.text();
  if (text.length > 40_000) return null;
  try { return cleanSchedule(JSON.parse(text)); } catch { return null; }
}

async function createCalendar(request, env, cors) {
  const schedule = await readSchedule(request);
  if (!schedule) return json({ error: "That isn't a class schedule GradWay can use." }, 400, cors);
  if (!(await softLimit(request, env, "calendar", 20))) return json({ error: "Too many calendars today from this connection. Try again tomorrow." }, 429, cors);
  const id = randomHex(16), token = randomHex(24), now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO calendars (id, token, campus, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?5)")
    .bind(id, await sha256(token), schedule.campus, JSON.stringify({ tz: schedule.tz, entries: schedule.entries }), now).run();
  return json({ id, token }, 200, cors);
}

async function owns(id, request, env) {
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const row = await env.DB.prepare("SELECT token FROM calendars WHERE id = ?1").bind(id).first();
  if (!row) return "missing";
  return given && sameSecret(await sha256(given), row.token) ? "yes" : "no";
}

async function updateCalendar(id, request, env, cors) {
  const who = await owns(id, request, env);
  if (who === "missing") return json({ error: "Not found." }, 404, cors);
  if (who !== "yes") return json({ error: "Not authorized." }, 401, cors);
  const schedule = await readSchedule(request);
  if (!schedule) return json({ error: "That isn't a class schedule GradWay can use." }, 400, cors);
  await env.DB.prepare("UPDATE calendars SET campus = ?2, data = ?3, updated = ?4 WHERE id = ?1")
    .bind(id, schedule.campus, JSON.stringify({ tz: schedule.tz, entries: schedule.entries }), new Date().toISOString()).run();
  return json({ ok: true }, 200, cors);
}

async function deleteCalendar(id, request, env, cors) {
  const who = await owns(id, request, env);
  if (who === "no") return json({ error: "Not authorized." }, 401, cors);
  if (who === "yes") await env.DB.prepare("DELETE FROM calendars WHERE id = ?1").bind(id).run();
  return new Response(null, { status: 204, headers: cors });
}

async function serveCalendar(id, env, cors) {
  const row = await env.DB.prepare("SELECT campus, data FROM calendars WHERE id = ?1").bind(id).first();
  if (!row) return new Response("This GradWay calendar was turned off.", { status: 404, headers: cors });
  const data = JSON.parse(row.data); // { tz, entries }, or just the entries from before time zones
  const ics = buildICS(Array.isArray(data) ? data : data.entries, row.campus, { feed: true, tz: Array.isArray(data) ? undefined : data.tz });
  return new Response(ics, { headers: { ...cors, "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "public, max-age=900",
    "Content-Disposition": 'inline; filename="gradway-classes.ics"' } });
}

// MARK: - Stored routes
// The site asks here first. Each route is fetched from the routing server once, then kept at
// Cloudflare's edge for a week, so the same trip (dorm to McCool Hall) is instant for everyone after.
// Starting points are rounded to about 10 m and destinations to about 1 m, so nearby requests share a route.
// Point OSRM_FOOT_URL / OSRM_BIKE_URL / OSRM_CAR_URL at a private routing server later; the site doesn't change.

const OSRM_DEFAULTS = { foot: "https://routing.openstreetmap.de/routed-foot", bike: "https://routing.openstreetmap.de/routed-bike", car: "https://routing.openstreetmap.de/routed-car" };
const ROUTE_TTL = 7 * 86_400;

async function osrm(url, env, ctx, cors, request) {
  const m = /^\/osrm\/(foot|bike|car)\/(route|nearest)\/v1\/driving\/(-?\d{1,3}\.\d+,-?\d{1,2}\.\d+(?:;-?\d{1,3}\.\d+,-?\d{1,2}\.\d+)?)$/.exec(url.pathname);
  if (!m) return json({ code: "InvalidUrl" }, 400, cors);
  const [, profile, service, raw] = m;
  const points = raw.split(";").map(p => p.split(",").map(Number));
  if (points.some(([lng, lat]) => Math.abs(lng) > 180 || Math.abs(lat) > 90)) return json({ code: "InvalidValue" }, 400, cors);
  if (service === "route" && points.length !== 2) return json({ code: "InvalidValue" }, 400, cors);
  const coords = points.map(([lng, lat], i) => { const d = i === 0 && points.length > 1 ? 4 : 5; return `${lng.toFixed(d)},${lat.toFixed(d)}`; }).join(";");
  const base = env[`OSRM_${profile.toUpperCase()}_URL`] || OSRM_DEFAULTS[profile];
  const upstream = `${base}/${service}/v1/driving/${coords}?${service === "route" ? "overview=full&geometries=geojson&steps=true" : "number=1"}`;
  const headers = { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" };

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(upstream);
  const hit = cache && await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { ...headers, "X-GradWay-Route": "stored" } });
  // Fresh routes reach the free public routing servers: cap them per connection so one client can't get GradWay blocked.
  if (request && !(await softLimit(request, env, "osrm", 2000))) return json({ code: "TooBig", message: "Too many routes today from this connection." }, 429, cors);

  const response = await fetch(upstream, { headers: { "User-Agent": env.ROUTE_USER_AGENT || "GradWay campus navigation (gradwayapp.com)" } });
  const body = await response.text();
  let ok = false;
  try { ok = response.ok && JSON.parse(body).code === "Ok"; } catch {}
  if (!ok) return new Response(body, { status: response.ok ? 502 : response.status, headers });
  if (cache) {
    const stored = new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ROUTE_TTL}` } });
    const put = cache.put(key, stored);
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return new Response(body, { headers: { ...headers, "X-GradWay-Route": "new" } });
}

// MARK: - Place details
// Hours, phone and website for one place, from OpenStreetMap (Overpass). The public Overpass servers are often
// busy, so a student's phone could give up before they answered. Here each place is looked up once, retried across
// servers, and the answer kept at Cloudflare's edge for a week, so everyone after gets it instantly.
//   ?osm=node/123                          a place GradWay found by category (OpenStreetMap id)
//   ?name=Taco%20Casa&lat=33.45&lng=-88.79   a place found by name or tapped on the map
// Only the tags the site shows are returned; the site turns them into hours, phone and website itself.

const OVERPASS_DEFAULTS = ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
const INFO_TAGS = ["phone", "contact:phone", "opening_hours", "website", "contact:website", "url", "cuisine", "wheelchair", "internet_access", "fee", "brand", "addr:housenumber", "addr:street", "addr:city"];

async function placeInfo(url, env, ctx, cors, request) {
  let query, keyPart;
  const osm = /^(node|way|relation)\/(\d{1,15})$/.exec(url.searchParams.get("osm") || "");
  if (osm) {
    query = `[out:json][timeout:12];${osm[1]}(${osm[2]});out tags;`;
    keyPart = `osm=${osm[1]}/${osm[2]}`;
  } else {
    const name = str(url.searchParams.get("name"), 120);
    const lat = Number(url.searchParams.get("lat")), lng = Number(url.searchParams.get("lng"));
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json({ error: "Give osm, or name with lat and lng." }, 400, cors);
    const quoted = name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    query = `[out:json][timeout:12];nwr(around:80,${lat.toFixed(6)},${lng.toFixed(6)})["name"="${quoted}"];out tags center 3;`;
    keyPart = `name=${encodeURIComponent(name)}&at=${lat.toFixed(4)},${lng.toFixed(4)}`;
  }
  const headers = { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" };
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://place-info.gradway.invalid/v1?${keyPart}`);
  const hit = cache && await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { ...headers, "X-GradWay-Info": "stored" } });
  if (request && !(await softLimit(request, env, "place-info", 800))) return json({ error: "Too many lookups today from this connection." }, 429, cors);

  const data = await overpassAsk(env, query);
  if (!data) return json({ error: "OpenStreetMap didn't answer." }, 502, cors);
  const tags = {};
  const source = data.elements[0]?.tags || {};
  for (const tag of INFO_TAGS) if (typeof source[tag] === "string") tags[tag] = source[tag].slice(0, 300);
  const found = Object.keys(tags).length > 0;
  const body = JSON.stringify({ tags: found ? tags : null });
  if (cache) {
    // Found: a week. Nothing listed yet: a day, so new OpenStreetMap edits show up soon.
    const stored = new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${found ? 7 * 86_400 : 86_400}` } });
    const put = cache.put(key, stored);
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return new Response(body, { headers: { ...headers, "X-GradWay-Info": "new" } });
}

// MARK: - Map search lookups
// GradWay's place searches (coffee near campus, a Starbucks across town) as OpenStreetMap Overpass queries.
// Asked from here, the app doesn't depend on a phone reaching the busy public servers, and the same search
// from other students is answered from Cloudflare's cache for 6 hours.
//   GET /overpass?q=<Overpass QL, at most 3,000 characters>
async function overpassProxy(request, url, env, ctx, cors) {
  const q = url.searchParams.get("q") || "";
  // Only the read-only JSON searches GradWay makes: a small query limited to an area.
  if (!q || q.length > 3000 || !/^\[out:json\]/.test(q) || !/\(around:\d{1,5},-?\d|\(-?\d{1,2}\.\d+,-?\d{1,3}\.\d+,-?\d{1,2}\.\d+,-?\d{1,3}\.\d+\)|\b(?:way|relation|node)\(\d+\)|is_in\(/.test(q)) {
    return json({ error: "Not a GradWay map search." }, 400, cors);
  }
  const headers = { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=1800" };
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://overpass.gradway.invalid/v1/${await sha256(q)}`);
  const hit = cache && await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { ...headers, "X-GradWay-Search": "stored" } });
  if (!(await underLimit(request, env, "overpass", 600))) return json({ error: "Too many searches today from this connection." }, 429, cors);
  const data = await overpassAsk(env, q);
  if (!data) return json({ error: "OpenStreetMap didn't answer." }, 502, cors);
  const body = JSON.stringify({ elements: data.elements });
  if (cache) {
    const put = cache.put(key, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=21600" } }));
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return new Response(body, { headers: { ...headers, "X-GradWay-Search": "new" } });
}

/** Asks each Overpass server in turn (the public ones are often busy); null when none answered. */
async function overpassAsk(env, query) {
  const servers = String(env.OVERPASS_URLS || "").split(",").map(s => s.trim()).filter(Boolean);
  for (const server of (servers.length ? servers : OVERPASS_DEFAULTS)) {
    try {
      const response = await fetch(server, {
        method: "POST", body: "data=" + encodeURIComponent(query), signal: AbortSignal.timeout(9000),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": env.ROUTE_USER_AGENT || "GradWay campus navigation (gradwayapp.com)" }
      });
      if (!response.ok) continue;
      const parsed = await response.json();
      if (Array.isArray(parsed?.elements)) return parsed;
    } catch { /* busy or slow: try the next server */ }
  }
  return null;
}

// MARK: - Building entrances
// A building's doors from OpenStreetMap, so a walking route ends at a door instead of the middle of the building
// (which can be a locked side or a loading dock). Service doors, emergency exits and private doors are left out.
//   ?osm=way/123                   a building GradWay found as an OpenStreetMap way or relation
//   ?lat=33.45&lng=-88.79          the building that contains this spot (a tapped building, a campus pick)
const OPEN_DOOR = /^(|main|secondary|entrance|home|staircase)$/;

async function entrances(url, env, ctx, cors) {
  let query, keyPart;
  const osm = /^(way|relation)\/(\d{1,15})$/.exec(url.searchParams.get("osm") || "");
  const lat = Number(url.searchParams.get("lat")), lng = Number(url.searchParams.get("lng"));
  if (osm) {
    query = osm[1] === "way" ? `[out:json][timeout:12];way(${osm[2]});node(w)[entrance];out;` : `[out:json][timeout:12];relation(${osm[2]});way(r);node(w)[entrance];out;`;
    keyPart = `osm=${osm[1]}/${osm[2]}`;
  } else if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && url.searchParams.get("lat") && url.searchParams.get("lng")) {
    query = `[out:json][timeout:12];is_in(${lat.toFixed(6)},${lng.toFixed(6)})->.a;way(pivot.a)["building"];node(w)[entrance];out;`;
    keyPart = `at=${lat.toFixed(5)},${lng.toFixed(5)}`;
  } else return json({ error: "Give osm, or lat and lng." }, 400, cors);
  const headers = { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" };
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://entrances.gradway.invalid/v1?${keyPart}`);
  const hit = cache && await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { ...headers, "X-GradWay-Info": "stored" } });
  const data = await overpassAsk(env, query);
  if (!data) return json({ error: "OpenStreetMap didn't answer." }, 502, cors);
  const doors = data.elements.filter(e => e.type === "node" && Number.isFinite(e.lat) && Number.isFinite(e.lon)).map(e => ({ t: e.tags || {}, lat: e.lat, lng: e.lon }))
    .filter(({ t }) => OPEN_DOOR.test(t.entrance === "yes" ? "" : t.entrance || "") && !/^(private|no|delivery)$/.test(t.access || "") && t.entrance !== "service" && t.entrance !== "emergency" && t.entrance !== "exit")
    .slice(0, 40)
    .map(({ t, lat, lng }) => ({ lat: +lat.toFixed(7), lng: +lng.toFixed(7), main: t.entrance === "main" || undefined,
      name: str(t.name || (t.ref ? `Entrance ${t.ref}` : ""), 60) || undefined, wheelchair: /^(yes|designated|limited)$/.test(t.wheelchair || "") ? t.wheelchair : t.wheelchair === "no" ? "no" : undefined,
      automatic: t.automatic_door === "yes" || t.door === "automatic" || undefined }));
  const body = JSON.stringify({ entrances: doors });
  if (cache) {
    const stored = new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${doors.length ? 7 * 86_400 : 86_400}` } });
    const put = cache.put(key, stored);
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return new Response(body, { headers: { ...headers, "X-GradWay-Info": "new" } });
}

// MARK: - Live campus shuttles
// Many campus bus systems publish GTFS Realtime: vehicle positions as Protocol Buffers. This reads them and hands
// the site plain JSON. Only feeds GradWay knows are fetched (so this can't be used to fetch anything else):
//   ?passio=uga        a campus on Passio (UGA, Arkansas...): https://passio3.com/<name>/passioTransit/gtfs/...
//   ?feed=name         a feed listed in the SHUTTLE_FEEDS secret: {"name": {"vehicles": "https://...", "gtfs": "https://...zip"}}

function shuttleSource(url, env) {
  const passio = /^[a-z0-9]{2,30}$/.exec(url.searchParams.get("passio") || "");
  if (passio) return { key: `passio-${passio[0]}`, vehicles: `https://passio3.com/${passio[0]}/passioTransit/gtfs/realtime/vehiclePositions`, gtfs: `https://passio3.com/${passio[0]}/passioTransit/gtfs/google_transit.zip` };
  const name = url.searchParams.get("feed") || "";
  let feeds = {};
  try { feeds = JSON.parse(env.SHUTTLE_FEEDS || "{}"); } catch { /* none */ }
  const f = /^[a-z0-9-]{2,40}$/.test(name) ? feeds[name] : null;
  return f?.vehicles ? { key: `feed-${name}`, vehicles: f.vehicles, gtfs: f.gtfs || null } : null;
}

async function shuttles(url, env, ctx, cors) {
  const source = shuttleSource(url, env);
  if (!source) return json({ error: "Unknown shuttle feed." }, 400, cors);
  const what = url.pathname === "/shuttles/vehicles" ? "vehicles" : url.pathname === "/shuttles/routes" ? "routes" : null;
  if (!what || (what === "routes" && !source.gtfs)) return json({ error: "Not found." }, 404, cors);
  const ttl = what === "vehicles" ? 10 : 86_400;
  const headers = { ...cors, "Content-Type": "application/json", "Cache-Control": `public, max-age=${what === "vehicles" ? 5 : 3600}` };
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const key = new Request(`https://shuttles.gradway.invalid/${what}/${source.key}`);
  const hit = cache && await cache.match(key);
  if (hit) return new Response(hit.body, { headers });
  let body;
  try {
    const response = await fetch(what === "vehicles" ? source.vehicles : source.gtfs, { signal: AbortSignal.timeout(what === "vehicles" ? 6000 : 15000), headers: { "User-Agent": env.ROUTE_USER_AGENT || "GradWay campus navigation (gradwayapp.com)" } });
    if (!response.ok) return json({ error: "The shuttle feed didn't answer." }, 502, cors);
    const bytes = new Uint8Array(await response.arrayBuffer());
    body = JSON.stringify(what === "vehicles" ? { at: Math.floor(Date.now() / 1000), vehicles: vehiclePositions(bytes) } : { routes: await gtfsRoutes(bytes) });
  } catch (error) {
    console.error("shuttles", error);
    return json({ error: "The shuttle feed didn't answer." }, 502, cors);
  }
  if (cache) {
    const put = cache.put(key, new Response(body, { headers: { "Content-Type": "application/json", "Cache-Control": `public, max-age=${ttl}` } }));
    if (ctx?.waitUntil) ctx.waitUntil(put); else await put;
  }
  return new Response(body, { headers });
}

/** Protocol Buffers, just enough to read GTFS Realtime: a message is a list of [field number, value]. */
function protoFields(bytes, start = 0, end = bytes.length) {
  const out = [];
  let i = start;
  const varint = () => { let v = 0, mul = 1, b; do { b = bytes[i++]; v += (b & 0x7f) * mul; mul *= 128; } while (b & 0x80 && i < end); return v; };
  while (i < end) {
    const tag = varint(), field = Math.floor(tag / 8), wire = tag & 7;
    if (wire === 0) out.push([field, varint()]);
    else if (wire === 1) { out.push([field, new DataView(bytes.buffer, bytes.byteOffset + i, 8).getFloat64(0, true)]); i += 8; }
    else if (wire === 2) { const len = varint(); out.push([field, { start: i, end: i + len }]); i += len; }
    else if (wire === 5) { out.push([field, new DataView(bytes.buffer, bytes.byteOffset + i, 4).getFloat32(0, true)]); i += 4; }
    else break; // groups (3, 4) aren't used by GTFS Realtime
  }
  return out;
}
const protoText = (bytes, v) => (v && typeof v === "object" ? new TextDecoder().decode(bytes.subarray(v.start, v.end)) : "");
const protoGet = (fields, n) => fields.find(([f]) => f === n)?.[1];

/** GTFS Realtime FeedMessage -> [{ id, label, route, trip, lat, lng, bearing, at }] (vehicles with a position). */
function vehiclePositions(bytes) {
  const list = [];
  for (const [field, entity] of protoFields(bytes)) {
    if (field !== 2 || typeof entity !== "object") continue; // FeedMessage.entity
    const e = protoFields(bytes, entity.start, entity.end);
    const vp = protoGet(e, 4); // FeedEntity.vehicle
    if (!vp || typeof vp !== "object") continue;
    const v = protoFields(bytes, vp.start, vp.end);
    const pos = protoGet(v, 2), trip = protoGet(v, 1), desc = protoGet(v, 8);
    if (!pos || typeof pos !== "object") continue;
    const p = protoFields(bytes, pos.start, pos.end);
    const lat = protoGet(p, 1), lng = protoGet(p, 2), bearing = protoGet(p, 3);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
    const t = trip && typeof trip === "object" ? protoFields(bytes, trip.start, trip.end) : [];
    const d = desc && typeof desc === "object" ? protoFields(bytes, desc.start, desc.end) : [];
    list.push({
      id: (protoText(bytes, protoGet(d, 1)) || protoText(bytes, protoGet(e, 1))).slice(0, 40),
      label: protoText(bytes, protoGet(d, 2)).slice(0, 40) || undefined,
      route: protoText(bytes, protoGet(t, 5)).slice(0, 40) || undefined,
      trip: protoText(bytes, protoGet(t, 1)).slice(0, 60) || undefined,
      lat: +lat.toFixed(6), lng: +lng.toFixed(6),
      bearing: Number.isFinite(bearing) ? Math.round(bearing) : undefined,
      at: Number.isFinite(protoGet(v, 5)) ? protoGet(v, 5) : undefined
    });
    if (list.length >= 300) break;
  }
  return list;
}

/** routes.txt from a GTFS zip -> [{ id, name, long, color, text }]. */
async function gtfsRoutes(zip) {
  const text = await unzipFile(zip, "routes.txt");
  if (!text) return [];
  const rows = csvRows(text);
  const head = rows.shift()?.map(h => h.trim().replace(/^﻿/, "")) || [];
  const col = name => head.indexOf(name);
  const hex = v => (/^[0-9a-fA-F]{6}$/.test(v || "") ? `#${v.toUpperCase()}` : undefined);
  return rows.filter(r => r[col("route_id")]).slice(0, 200).map(r => ({
    id: r[col("route_id")].slice(0, 40),
    name: (r[col("route_short_name")] || r[col("route_long_name")] || "").slice(0, 40),
    long: (r[col("route_long_name")] || "").slice(0, 80) || undefined,
    color: hex(r[col("route_color")]), text: hex(r[col("route_text_color")])
  }));
}
function csvRows(text) {
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v !== ""));
}
/** One file out of a zip (stored or deflated), found through the zip's central directory. */
async function unzipFile(zip, wanted) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  let at = view.getUint32(eocd + 16, true);
  const count = view.getUint16(eocd + 10, true);
  for (let n = 0; n < count && at + 46 <= zip.length; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) return null;
    const method = view.getUint16(at + 10, true), size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true), extraLen = view.getUint16(at + 30, true), commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLen));
    if (name.split("/").pop() === wanted) {
      const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = zip.subarray(dataAt, dataAt + size);
      if (method === 0) return new TextDecoder().decode(data);
      if (method !== 8) return null;
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return await new Response(stream).text();
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

// MARK: - Calendar file (a copy of js/ics.js, so this Worker is one file you can paste into Cloudflare's editor)
// Keep the two the same; the site's tests check they make identical calendars.

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const minutesOf = time => { const [hh, mm] = String(time).split(":").map(Number); return hh * 60 + mm; };
const pad = n => String(n).padStart(2, "0");
const icsText = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
function fold(line) {
  const out = [];
  let rest = line;
  while (rest.length > 74) { out.push(rest.slice(0, 74)); rest = " " + rest.slice(74); }
  out.push(rest);
  return out.join("\r\n");
}

// MARK: - Time zones
// Class times are wall-clock times on campus ("11:00 on Wednesdays"). They are written with the
// student's time zone (TZID), so every calendar shows 11:00 there. Times without a zone ("floating")
// were read as UTC by Google Calendar, which put an 11 AM class at 5 AM in Mississippi.

/** True when the runtime knows this IANA zone name ("America/Chicago"). */
function validTimeZone(tz) {
  if (typeof tz !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+){0,2}$/.test(tz) || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Wall-clock parts of an instant in a zone. */
function partsIn(date, tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date)) parts[p.type] = p.value;
  return { y: +parts.year, m: +parts.month, d: +parts.day, h: +parts.hour % 24, min: +parts.minute, s: +parts.second };
}

/** The zone's offset from UTC at an instant, in minutes (Chicago in winter: -360). */
function offsetAt(date, tz) {
  const p = partsIn(date, tz);
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

const icsOffset = minutes => `${minutes < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`;

/**
 * A VTIMEZONE block for the zone, worked out from the runtime's own time zone data: the offsets
 * and the yearly switch to and from daylight time (as "2nd Sunday of March", "last Sunday of October").
 * Google and Apple go by the TZID name; Outlook needs this block.
 */
function vtimezone(tz, year) {
  const changes = [];
  let before = offsetAt(new Date(Date.UTC(year, 0, 1, 12)), tz);
  for (let day = 1; day <= 366; day++) {
    const at = new Date(Date.UTC(year, 0, 1 + day, 12));
    const after = offsetAt(at, tz);
    if (after === before) continue;
    let lo = at.getTime() - 86_400_000, hi = at.getTime(); // find the switch to the minute
    while (hi - lo > 60_000) { const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000; if (offsetAt(new Date(mid), tz) === before) lo = mid; else hi = mid; }
    changes.push({ at: hi, from: before, to: after });
    before = after;
  }
  const lines = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  if (changes.length !== 2) {
    const off = icsOffset(before);
    lines.push("BEGIN:STANDARD", "DTSTART:19700101T000000", `TZOFFSETFROM:${off}`, `TZOFFSETTO:${off}`, "END:STANDARD");
  } else {
    for (const c of changes) {
      const local = new Date(c.at + c.from * 60_000); // the wall-clock time the switch happens at, before it
      const day = local.getUTCDate(), month = local.getUTCMonth() + 1;
      const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), month, 0)).getUTCDate();
      const nth = day + 7 > daysInMonth ? -1 : Math.ceil(day / 7);
      const kind = c.to > c.from ? "DAYLIGHT" : "STANDARD";
      lines.push(`BEGIN:${kind}`,
        `DTSTART:${local.getUTCFullYear()}${pad(month)}${pad(day)}T${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}00`,
        `TZOFFSETFROM:${icsOffset(c.from)}`, `TZOFFSETTO:${icsOffset(c.to)}`,
        `RRULE:FREQ=YEARLY;BYMONTH=${month};BYDAY=${nth}${DAY_CODES[local.getUTCDay()]}`, `END:${kind}`);
    }
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

/** "20261202T110000" for a calendar date (UTC fields used as plain date math) plus minutes after midnight. */
function wallTime(date, minutes) {
  const d = new Date(date.getTime() + minutes * 60_000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
}

/**
 * One weekly event per class meeting, each with an alarm at its leave-by time.
 * entries: [{ cls: { id, name, building, room, time }, day: 0-6, leadMinutes, walkMinutes, fromLabel }]
 * tz: the student's IANA time zone ("America/Chicago"); times are written in it.
 * feed: true adds refresh hints for calendars that subscribe to it.
 */
function buildICS(entries, campusName, { now = new Date(), feed = false, tz = "America/Chicago" } = {}) {
  if (!validTimeZone(tz)) tz = "America/Chicago";
  const today = partsIn(now, tz);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Oakland Software Co.//GradWay//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    fold(`X-WR-CALNAME:${icsText(`GradWay classes · ${campusName}`)}`), `X-WR-TIMEZONE:${tz}`,
    ...(feed ? ["REFRESH-INTERVAL;VALUE=DURATION:PT2H", "X-PUBLISHED-TTL:PT2H"] : []),
    ...vtimezone(tz, today.y)];
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  for (const e of entries) {
    const first = new Date(Date.UTC(today.y, today.m - 1, today.d)); // today on campus
    while (first.getUTCDay() !== e.day) first.setUTCDate(first.getUTCDate() + 1);
    const start = minutesOf(e.cls.time);
    const where = [e.cls.building, e.cls.room].filter(Boolean).join(" ");
    const walk = e.walkMinutes != null ? `${e.walkMinutes} min walk${e.fromLabel ? ` from ${e.fromLabel}` : ""}` : "your walk";
    lines.push(
      "BEGIN:VEVENT",
      `UID:gradway-${e.cls.id}-${DAY_CODES[e.day]}@gradwayapp.com`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=${tz}:${wallTime(first, start)}`,
      `DTEND;TZID=${tz}:${wallTime(first, start + 50)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${DAY_CODES[e.day]}`,
      fold(`SUMMARY:${icsText(e.cls.name + (where ? ` · ${where}` : ""))}`),
      ...(e.cls.building ? [fold(`LOCATION:${icsText(`${where}, ${campusName}`)}`)] : []),
      fold(`DESCRIPTION:${icsText(`Leave ${e.leadMinutes} minutes before class (${walk}, plus a few minutes to spare). From GradWay.`)}`),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      fold(`DESCRIPTION:${icsText(`Leave now for ${e.cls.name}${where ? ` in ${where}` : ""}`)}`),
      `TRIGGER:-PT${e.leadMinutes}M`,
      "END:VALARM",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

// MARK: - GradWay Rewards
// Students earn points for walks they finish with GradWay's turn-by-turn directions and trade them for
// rewards at their campus bookstore. The points live here, not on the phone, so they can't be edited.
//
// Every trip is checked here with the server's own clock: it must start at least 0.15 mi from the place,
// end within 120 m of it, take at least 2 minutes, and average walking speed (a bike earns half).
// Starting points are deleted when the trip ends; only the place, distance, time of day and points are kept.
//
// The rules below set how hard the rewards are to reach. Each campus's settings (on/off, school email
// domains, bookstore name, gift cards per month, residence halls) are edited on rewards-admin.html.

const RW = {
  tripBase: 50, perMile: 100, bikeShare: 0.5,     // points: 50 a finished walk + 100 a mile; bikes earn half
  minMeters: 240,                                  // 0.15 mi, straight line, start to place
  dailyTrips: 3, dailyCap: 250, sameDestPerDay: 1, // what can be earned in a day
  streakDays: 7, streakBonus: 100,                 // every 7 days in a row: +100
  minSeconds: 120, maxSeconds: 3 * 3600, arriveWithin: 120,
  walkAvg: 2.7, walkBurst: 4.5,                    // m/s: 6 mph average (covers a jog and power chairs), 10 mph for a minute
  bikeAvg: 8.5, bikeBurst: 12,
  stretch: 1.8,                                    // credit at most 1.8× the straight-line distance
  codeMinutes: 15, codeTries: 5, codesPerHour: 3,
  cardMinTrips: 20, cardMinDays: 14                // before a gift card can be requested
};
const RW_RANKS = [["Freshman", 0], ["Sophomore", 1500], ["Junior", 4000], ["Senior", 8000], ["Grad", 12000]];
const RW_BADGES = [
  ["first", "First Steps", "Finish your first walk", s => s.trips >= 1],
  ["early", "Early Bird", "5 walks that end before 8 AM", s => s.early >= 5],
  ["owl", "Night Owl", "5 walks that end after 9 PM", s => s.owl >= 5],
  ["explorer", "Explorer", "Walk to 15 different places", s => s.places >= 15],
  ["streak", "On Fire", "Earn 7 days in a row", s => s.bestStreak >= 7],
  ["stepfree", "Smooth Route", "10 step-free trips", s => s.stepFree >= 10],
  ["marathon", "Marathon", "26.2 miles in all", s => s.meters >= 42165],
  ["century", "100 Club", "100 walks", s => s.trips >= 100]
];
const RW_CODE_CHARS = "ACDEFGHJKMNPQRTUVWXY34679";

function rwCatalog(s) {
  const store = s.store || "campus bookstore";
  return [
    s.coffeePlace && { id: "coffee", label: `Free coffee at ${s.coffeePlace}`, cost: 1500, perTerm: 2, days: 30, approval: false },
    { id: "discount", label: `${s.discountPercent || 15}% off at the ${store}`, cost: 4000, perTerm: 1, days: 30, approval: false },
    { id: "card", label: `$${s.cardAmount || 50} ${store} gift card`, cost: 12000, perTerm: 1, days: 90, approval: true, monthly: true }
  ].filter(Boolean);
}

const changes = r => r?.meta?.changes ?? r?.changes ?? 0;
const bearer = request => (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
function rwAdmin(request, env) {
  return hasKey(request, env);
}
async function rwBody(request, max = 4000) {
  const text = await request.text();
  if (text.length > max) return null;
  try { return JSON.parse(text); } catch { return null; }
}
async function rwSettings(env, campus) {
  if (!campus) return null;
  const row = await env.DB.prepare("SELECT data FROM rw_settings WHERE campus = ?1").bind(campus).first();
  if (!row) return null;
  try { return JSON.parse(row.data); } catch { return null; }
}
const rwZone = s => (validTimeZone(s?.tz) ? s.tz : "America/Chicago");
const rwDay = (date, tz) => { const p = partsIn(date, tz); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
const dayShift = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
function rwTerm(date, tz) {
  const p = partsIn(date, tz);
  return `${p.y}-${p.m <= 5 ? "spring" : p.m <= 7 ? "summer" : "fall"}`;
}
const metersBetween = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(x));
};
const point = p => (p && Number.isFinite(+p.lat) && Number.isFinite(+p.lng) && Math.abs(+p.lat) <= 90 && Math.abs(+p.lng) <= 180 ? { lat: +p.lat, lng: +p.lng } : null);
const emailHash = (env, email) => sha256(`${env.REWARDS_PEPPER || "gradway-rewards"}:${email}`);
const maskEmail = email => { const [user, domain] = email.split("@"); return `${user[0]}${"•".repeat(Math.min(5, Math.max(2, user.length - 1)))}@${domain}`; };
function rwCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map(b => RW_CODE_CHARS[b % RW_CODE_CHARS.length]).join("");
  return `GW-${chars.slice(0, 4)}-${chars.slice(4)}`;
}
const rwPoints = (meters, mode) => Math.round((RW.tripBase + RW.perMile * (meters / 1609.34)) * (mode === "bike" ? RW.bikeShare : 1));

async function rwAccount(request, env) {
  const token = bearer(request);
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const row = await env.DB.prepare("SELECT a.* FROM rw_sessions s JOIN rw_accounts a ON a.id = s.account WHERE s.token_hash = ?1").bind(await sha256(token)).first();
  return row || null;
}

async function rewards(request, env, url, cors) {
  const path = url.pathname.replace(/^\/rewards/, "") || "/";
  const method = request.method;
  if (path === "/config" && method === "GET") return rwConfig(env, url.searchParams.get("campus"), cors);
  if (path === "/join" && method === "POST") return rwJoin(request, env, cors);
  if (path === "/verify" && method === "POST") return rwVerify(request, env, cors);
  if (path.startsWith("/register/")) return rwRegister(path, request, env, cors);
  if (path === "/delete/start" && method === "POST") return rwDeleteStart(request, env, cors);
  if (path === "/delete/confirm" && method === "POST") return rwDeleteConfirm(request, env, cors);
  if (path.startsWith("/admin")) {
    if (!rwAdmin(request, env)) return json({ error: "Not authorized." }, 401, cors);
    return rwAdminRoute(path, request, env, url, cors);
  }
  const account = await rwAccount(request, env);
  if (!account) return json({ error: "Please sign in again.", signedOut: true }, 401, cors);
  if (path === "/me" && method === "GET") return json(await rwMe(env, account), 200, cors);
  if (path === "/me" && method === "DELETE") return rwDelete(env, account, cors);
  if (path === "/signout" && method === "POST") {
    await env.DB.prepare("DELETE FROM rw_sessions WHERE token_hash = ?1").bind(await sha256(bearer(request))).run();
    return new Response(null, { status: 204, headers: cors });
  }
  if (path === "/team" && method === "POST") return rwTeam(request, env, account, cors);
  if (path === "/trip/start" && method === "POST") return rwTripStart(request, env, account, cors);
  if (path === "/trip/finish" && method === "POST") return rwTripFinish(request, env, account, cors);
  if (path === "/redeem" && method === "POST") return rwRedeem(request, env, account, cors);
  return json({ error: "Not found." }, 404, cors);
}

// MARK: Rewards: public settings

function rwPublic(s, env) {
  return {
    enabled: Boolean(s?.enabled), testMode: env.REWARDS_DEV === "1" && !env.RESEND_API_KEY,
    domains: s?.domains || [], store: s?.store || "campus bookstore", teams: s?.teams || [], sponsor: s?.sponsor || "",
    rules: { tripBase: RW.tripBase, perMile: RW.perMile, bikeShare: RW.bikeShare, minMiles: +(RW.minMeters / 1609.34).toFixed(2), dailyTrips: RW.dailyTrips, dailyCap: RW.dailyCap,
      sameDestPerDay: RW.sameDestPerDay, streakDays: RW.streakDays, streakBonus: RW.streakBonus, cardMinTrips: RW.cardMinTrips, cardMinDays: RW.cardMinDays },
    rewards: s ? rwCatalog(s).map(({ id, label, cost, perTerm, approval }) => ({ id, label, cost, perTerm, approval })) : [],
    ranks: RW_RANKS, badges: RW_BADGES.map(([id, name, how]) => ({ id, name, how }))
  };
}
async function rwConfig(env, campus, cors) {
  const s = await rwSettings(env, str(campus, 160));
  return new Response(JSON.stringify(rwPublic(s, env)), { status: 200, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } });
}

// MARK: Rewards: sign in with a school email (a 6-digit code, no password)

async function rwJoin(request, env, cors) {
  const e = await rwBody(request);
  const campus = str(e?.campus, 160), email = str(e?.email, 120)?.toLowerCase();
  const s = await rwSettings(env, campus);
  if (!s?.enabled) return json({ error: "GradWay Rewards isn't at this campus yet." }, 400, cors);
  if (!email || !/^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return json({ error: "Enter your school email address." }, 400, cors);
  const domain = email.split("@")[1];
  if (!(s.domains || []).some(d => domain === d || domain.endsWith(`.${d}`))) {
    return json({ error: `Use your ${campus} email (${(s.domains || []).map(d => `@${d}`).join(" or ")}).` }, 400, cors);
  }
  const live = Boolean(env.RESEND_API_KEY && env.REWARDS_FROM), test = env.REWARDS_DEV === "1";
  if (!live && !test) return json({ error: "Sign-in email isn't turned on yet. Please try again soon." }, 503, cors);
  // Per email there are 3 codes an hour; per connection, a daily cap so no one can mail codes to a whole list.
  if (!(await softLimit(request, env, "rw-join", 25))) return json({ error: "Too many sign-in emails from here today. Try again tomorrow." }, 429, cors);
  const key = await emailHash(env, email), now = Date.now();
  const prior = await env.DB.prepare("SELECT sent, window FROM rw_codes WHERE email_hash = ?1").bind(key).first();
  const inWindow = prior && now - prior.window < 3_600_000;
  if (inWindow && prior.sent >= RW.codesPerHour) return json({ error: "Too many codes. Try again in an hour." }, 429, cors);
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  await env.DB.prepare(`INSERT INTO rw_codes (email_hash, code_hash, campus, expires, tries, sent, window) VALUES (?1, ?2, ?3, ?4, 0, 1, ?5)
    ON CONFLICT(email_hash) DO UPDATE SET code_hash = ?2, campus = ?3, expires = ?4, tries = 0, sent = ?6, window = ?7`)
    .bind(key, await sha256(`${key}:${code}`), campus, now + RW.codeMinutes * 60_000, now, inWindow ? prior.sent + 1 : 1, inWindow ? prior.window : now).run();
  if (live) {
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.REWARDS_FROM, to: [email], subject: `${code} is your GradWay Rewards code`,
        text: `Your GradWay Rewards code is ${code}\n\nIt works for ${RW.codeMinutes} minutes. If you didn't ask for it, you can ignore this email.\n\nGradWay · Oakland Software Co.`
      })
    });
    if (!sent.ok) return json({ error: "The email couldn't be sent. Please try again." }, 502, cors);
    return json({ ok: true }, 200, cors);
  }
  return json({ ok: true, testCode: code }, 200, cors); // test mode only: the code is shown on screen
}

async function rwVerify(request, env, cors) {
  const e = await rwBody(request);
  const campus = str(e?.campus, 160), email = str(e?.email, 120)?.toLowerCase(), code = String(e?.code || "").replace(/\D/g, "");
  if (!campus || !email || code.length !== 6) return json({ error: "Enter the 6-digit code." }, 400, cors);
  const key = await emailHash(env, email);
  const row = await env.DB.prepare("SELECT * FROM rw_codes WHERE email_hash = ?1").bind(key).first();
  if (!row || row.campus !== campus || Date.now() > row.expires || row.tries >= RW.codeTries) return json({ error: "That code has expired. Send a new one." }, 400, cors);
  if (row.code_hash !== await sha256(`${key}:${code}`)) {
    await env.DB.prepare("UPDATE rw_codes SET tries = tries + 1 WHERE email_hash = ?1").bind(key).run();
    return json({ error: "That code isn't right. Check the email and try again." }, 400, cors);
  }
  await env.DB.prepare("DELETE FROM rw_codes WHERE email_hash = ?1").bind(key).run();
  const now = new Date().toISOString();
  let account = await env.DB.prepare("SELECT * FROM rw_accounts WHERE email_hash = ?1").bind(key).first();
  if (!account) {
    account = { id: randomHex(16), campus, email_hash: key, email_mask: maskEmail(email), team: null, created: now };
    await env.DB.prepare("INSERT INTO rw_accounts (id, campus, email_hash, email_mask, team, created, last_seen) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?5)")
      .bind(account.id, campus, key, account.email_mask, now).run();
  }
  const token = randomHex(32);
  await env.DB.prepare("INSERT INTO rw_sessions (token_hash, account, created) VALUES (?1, ?2, ?3)").bind(await sha256(token), account.id, now).run();
  return json({ token, campus: account.campus }, 200, cors);
}

// MARK: Rewards: the student's numbers

async function rwBalance(env, id) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(points), 0) AS balance, COALESCE(SUM(CASE WHEN kind IN ('trip', 'streak') THEN points ELSE 0 END), 0) AS earned FROM rw_ledger WHERE account = ?1").bind(id).first();
  return { balance: row?.balance || 0, earned: row?.earned || 0 };
}

/** Days in a row with at least one earning trip, ending today (or yesterday, so it isn't lost before the first walk). */
function streakFrom(days, today) {
  const set = new Set(days);
  let start = set.has(today) ? today : dayShift(today, -1), n = 0;
  while (set.has(start)) { n++; start = dayShift(start, -1); }
  let best = 0, run = 0, prev = null;
  for (const d of [...set].sort()) { run = prev && dayShift(prev, 1) === d ? run + 1 : 1; best = Math.max(best, run); prev = d; }
  return { current: n, best };
}

async function rwStats(env, account, today) {
  const rows = (await env.DB.prepare("SELECT dest, meters, step_free, local_day, local_hour, points FROM rw_trips WHERE account = ?1 AND status = 'ok' ORDER BY started DESC LIMIT 5000").bind(account.id).all()).results;
  const streak = streakFrom(rows.filter(r => r.points > 0).map(r => r.local_day), today);
  const s = {
    trips: rows.length, meters: rows.reduce((t, r) => t + (r.meters || 0), 0), places: new Set(rows.map(r => r.dest)).size,
    early: rows.filter(r => r.local_hour < 8).length, owl: rows.filter(r => r.local_hour >= 21).length,
    stepFree: rows.filter(r => r.step_free).length, streak: streak.current, bestStreak: streak.best
  };
  const todays = rows.filter(r => r.local_day === today);
  s.today = { trips: todays.filter(r => r.points > 0).length, points: todays.reduce((t, r) => t + (r.points || 0), 0) };
  s.badges = RW_BADGES.filter(([, , , test]) => test(s)).map(([id]) => id);
  return s;
}

async function rwMe(env, account) {
  const s = (await rwSettings(env, account.campus)) || {};
  const tz = rwZone(s), now = new Date(), today = rwDay(now, tz), term = rwTerm(now, tz);
  const [{ balance, earned }, stats] = await Promise.all([rwBalance(env, account.id), rwStats(env, account, today)]);
  const reds = (await env.DB.prepare("SELECT id, reward, label, cost, code, status, term, created, expires, used_at FROM rw_redemptions WHERE account = ?1 ORDER BY created DESC LIMIT 30").bind(account.id).all()).results;
  const history = (await env.DB.prepare(`SELECT l.created, l.points, l.kind, l.note, t.dest, t.meters, t.mode FROM rw_ledger l LEFT JOIN rw_trips t ON l.kind = 'trip' AND t.id = l.ref
      WHERE l.account = ?1 ORDER BY l.id DESC LIMIT 15`).bind(account.id).all()).results;
  const ageDays = (now - Date.parse(account.created)) / 86_400_000;
  const month = today.slice(0, 7);
  const catalog = rwCatalog(s);
  const monthCards = catalog.some(r => r.monthly)
    ? (await env.DB.prepare("SELECT COUNT(*) AS n FROM rw_redemptions WHERE campus = ?1 AND month = ?2 AND reward = 'card' AND status IN ('pending', 'ready', 'used')").bind(account.campus, month).first())?.n || 0 : 0;
  const rewardsOut = catalog.map(r => {
    const usedThisTerm = reds.filter(x => x.reward === r.id && x.term === term && !["denied", "cancelled"].includes(x.status)).length;
    let blocked = null;
    if (usedThisTerm >= r.perTerm) blocked = r.perTerm === 1 ? "Claimed this term" : `Claimed ${r.perTerm} this term`;
    else if (r.monthly && monthCards >= (s.cardsPerMonth ?? 10)) blocked = `All of this month's cards are claimed. More on ${nextMonthLabel(today)}.`;
    else if (r.id === "card" && (stats.trips < RW.cardMinTrips || ageDays < RW.cardMinDays)) blocked = `Unlocks after ${RW.cardMinTrips} walks and ${RW.cardMinDays} days in Rewards`;
    return { id: r.id, label: r.label, cost: r.cost, approval: r.approval, blocked, canRedeem: !blocked && balance >= r.cost };
  });
  let cup = null;
  if (s.teams?.length) {
    const p = partsIn(now, tz), dow = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    const weekStart = dayShift(today, -((dow + 6) % 7));
    const rows = (await env.DB.prepare(`SELECT a.team AS team, SUM(t.points) AS points FROM rw_trips t JOIN rw_accounts a ON a.id = t.account
        WHERE t.campus = ?1 AND t.status = 'ok' AND t.local_day >= ?2 AND a.team IS NOT NULL GROUP BY a.team`).bind(account.campus, weekStart).all()).results;
    const byTeam = Object.fromEntries(rows.map(r => [r.team, r.points || 0]));
    cup = s.teams.map(team => ({ team, points: byTeam[team] || 0 })).sort((a, b) => b.points - a.points || a.team.localeCompare(b.team));
  }
  await env.DB.prepare("UPDATE rw_accounts SET last_seen = ?2 WHERE id = ?1").bind(account.id, now.toISOString()).run();
  const rank = [...RW_RANKS].reverse().find(([, min]) => earned >= min);
  const nextRank = RW_RANKS.find(([, min]) => earned < min) || null;
  return {
    campus: account.campus, email: account.email_mask, team: account.team, balance, earned,
    rank: rank[0], nextRank: nextRank && { name: nextRank[0], at: nextRank[1] },
    today: { ...stats.today, cap: RW.dailyCap, tripsMax: RW.dailyTrips }, streak: stats.streak,
    totals: { trips: stats.trips, miles: +(stats.meters / 1609.34).toFixed(1), places: stats.places },
    badges: stats.badges, rewards: rewardsOut,
    redemptions: reds.map(r => ({ ...r, code: r.status === "ready" || r.status === "used" ? r.code : null })),
    history: history.map(r => ({ created: r.created, points: r.points, kind: r.kind, note: r.note, dest: r.dest, miles: r.meters ? +(r.meters / 1609.34).toFixed(2) : null, mode: r.mode })),
    cup, config: rwPublic(s, env)
  };
}
const nextMonthLabel = today => new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1)).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

async function rwTeam(request, env, account, cors) {
  const e = await rwBody(request);
  const s = await rwSettings(env, account.campus);
  const team = e?.team ? str(e.team, 80) : null;
  if (team && !(s?.teams || []).includes(team)) return json({ error: "Pick a hall from the list." }, 400, cors);
  await env.DB.prepare("UPDATE rw_accounts SET team = ?2 WHERE id = ?1").bind(account.id, team).run();
  return json({ ok: true, team }, 200, cors);
}

async function rwDelete(env, account, cors) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM rw_sessions WHERE account = ?1").bind(account.id),
    env.DB.prepare("DELETE FROM rw_trips WHERE account = ?1").bind(account.id),
    env.DB.prepare("DELETE FROM rw_ledger WHERE account = ?1").bind(account.id),
    // Codes already given out stay valid at the register, without a link to the student.
    env.DB.prepare("UPDATE rw_redemptions SET status = CASE WHEN status = 'pending' THEN 'cancelled' ELSE status END, account = NULL WHERE account = ?1").bind(account.id),
    env.DB.prepare("DELETE FROM rw_accounts WHERE id = ?1").bind(account.id)
  ]);
  return new Response(null, { status: 204, headers: cors });
}

// MARK: Rewards: delete an account from the web (delete-account.html), for students without the app at hand
// A code goes to the school email; the same answer whether or not an account exists, so the page can't be used to
// find out who has one.

const RW_DELETE = "__delete__";

async function rwDeleteStart(request, env, cors) {
  const e = await rwBody(request);
  const email = str(e?.email, 120)?.toLowerCase();
  if (!email || !/^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return json({ error: "Enter the school email you used for Rewards." }, 400, cors);
  if (!(await underLimit(request, env, "rw-delete", 10))) return json({ error: "Too many tries today. Try again tomorrow." }, 429, cors);
  const live = Boolean(env.RESEND_API_KEY && env.REWARDS_FROM), test = env.REWARDS_DEV === "1";
  if (!live && !test) return json({ error: "Email isn't working right now. Write to oaklandsoftwareco@gmail.com and we'll delete it for you." }, 503, cors);
  const key = await emailHash(env, email), now = Date.now();
  const account = await env.DB.prepare("SELECT id FROM rw_accounts WHERE email_hash = ?1").bind(key).first();
  if (!account) return json({ ok: true }, 200, cors);
  const prior = await env.DB.prepare("SELECT sent, window FROM rw_codes WHERE email_hash = ?1").bind(key).first();
  const inWindow = prior && now - prior.window < 3_600_000;
  if (inWindow && prior.sent >= RW.codesPerHour) return json({ ok: true }, 200, cors);
  const code = String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
  await env.DB.prepare(`INSERT INTO rw_codes (email_hash, code_hash, campus, expires, tries, sent, window) VALUES (?1, ?2, ?3, ?4, 0, 1, ?5)
    ON CONFLICT(email_hash) DO UPDATE SET code_hash = ?2, campus = ?3, expires = ?4, tries = 0, sent = ?6, window = ?7`)
    .bind(key, await sha256(`${key}:${code}`), RW_DELETE, now + RW.codeMinutes * 60_000, now, inWindow ? prior.sent + 1 : 1, inWindow ? prior.window : now).run();
  if (live) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.REWARDS_FROM, to: [email], subject: `${code} is your code to delete your GradWay Rewards account`,
        text: `Your code to delete your GradWay Rewards account is ${code}\n\nIt works for ${RW.codeMinutes} minutes. If you didn't ask to delete your account, ignore this email and nothing will change.\n\nGradWay · Oakland Software Co.`
      })
    }).catch(() => {});
    return json({ ok: true }, 200, cors);
  }
  return json({ ok: true, testCode: code }, 200, cors); // test mode only
}

async function rwDeleteConfirm(request, env, cors) {
  const e = await rwBody(request);
  const email = str(e?.email, 120)?.toLowerCase(), code = String(e?.code || "").replace(/\D/g, "");
  if (!email || code.length !== 6) return json({ error: "Enter the 6-digit code from the email." }, 400, cors);
  const key = await emailHash(env, email);
  const row = await env.DB.prepare("SELECT * FROM rw_codes WHERE email_hash = ?1").bind(key).first();
  if (!row || row.campus !== RW_DELETE || Date.now() > row.expires || row.tries >= RW.codeTries) return json({ error: "That code has expired. Send a new one." }, 400, cors);
  if (row.code_hash !== await sha256(`${key}:${code}`)) {
    await env.DB.prepare("UPDATE rw_codes SET tries = tries + 1 WHERE email_hash = ?1").bind(key).run();
    return json({ error: "That code isn't right. Check the email and try again." }, 400, cors);
  }
  await env.DB.prepare("DELETE FROM rw_codes WHERE email_hash = ?1").bind(key).run();
  const account = await env.DB.prepare("SELECT * FROM rw_accounts WHERE email_hash = ?1").bind(key).first();
  if (account) await rwDelete(env, account, cors);
  return json({ ok: true }, 200, cors);
}

// MARK: Rewards: trips

async function rwTripStart(request, env, account, cors) {
  const e = await rwBody(request);
  const s = await rwSettings(env, account.campus);
  if (!s?.enabled) return json({ ok: false, reason: "off", message: "Rewards are paused at your campus." }, 200, cors);
  const dest = point(e?.dest), from = point(e?.from), name = str(e?.dest?.name, 120);
  if (!dest || !from || !name) return json({ error: "Bad trip." }, 400, cors);
  if (e?.campus && e.campus !== account.campus) return json({ ok: false, reason: "campus", message: `Points count at ${account.campus}.` }, 200, cors);
  const straight = metersBetween(from, dest);
  if (straight < RW.minMeters) return json({ ok: false, reason: "too-short", message: `Trips under ${(RW.minMeters / 1609.34).toFixed(2)} mi don't earn points.` }, 200, cors);
  if (straight > 8000) return json({ ok: false, reason: "too-far", message: "This trip is too far from campus to earn points." }, 200, cors);
  const mode = e?.mode === "bike" ? "bike" : "walk";
  const route = Math.min(Math.max(int(e?.routeMeters, 0, 100_000) || straight, straight), straight * 3);
  const now = Date.now();
  const startedToday = (await env.DB.prepare("SELECT COUNT(*) AS n FROM rw_trips WHERE account = ?1 AND started > ?2").bind(account.id, now - 86_400_000).first())?.n || 0;
  if (startedToday >= 40) return json({ ok: false, reason: "busy", message: "That's a lot of trips today. Points will count again tomorrow." }, 200, cors);
  const id = randomHex(16);
  await env.DB.batch([
    // Only one trip at a time; an unfinished one is dropped, with its starting point.
    env.DB.prepare("UPDATE rw_trips SET status = 'dropped', from_lat = NULL, from_lng = NULL WHERE account = ?1 AND status = 'open'").bind(account.id),
    env.DB.prepare(`INSERT INTO rw_trips (id, account, campus, dest, dest_lat, dest_lng, from_lat, from_lng, mode, step_free, route_m, started, status)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'open')`).bind(id, account.id, account.campus, name, dest.lat, dest.lng, from.lat, from.lng, mode, e?.stepFree ? 1 : 0, Math.round(route), now)
  ]);
  const credited = Math.min(route, straight * RW.stretch);
  return json({ ok: true, tripId: id, estimate: rwPoints(credited, mode) }, 200, cors);
}

async function rwTripFinish(request, env, account, cors) {
  const e = await rwBody(request);
  const id = /^[a-f0-9]{32}$/.test(e?.tripId || "") ? e.tripId : null;
  const at = point(e?.at);
  if (!id || !at) return json({ error: "Bad trip." }, 400, cors);
  const trip = await env.DB.prepare("SELECT * FROM rw_trips WHERE id = ?1 AND account = ?2").bind(id, account.id).first();
  if (!trip || trip.status !== "open") return json({ ok: false, reason: "gone", message: "This trip was already counted." }, 200, cors);
  const s = (await rwSettings(env, account.campus)) || {};
  const tz = rwZone(s), now = new Date(), today = rwDay(now, tz);
  const seconds = (now.getTime() - trip.started) / 1000;
  const straight = metersBetween({ lat: trip.from_lat, lng: trip.from_lng }, { lat: trip.dest_lat, lng: trip.dest_lng });
  const credited = Math.round(Math.min(Math.max(trip.route_m, straight), straight * RW.stretch));
  const bike = trip.mode === "bike";
  const burst = Number(e?.burst) || 0;
  let reason = null, message = null;
  if (metersBetween(at, { lat: trip.dest_lat, lng: trip.dest_lng }) > RW.arriveWithin) [reason, message] = ["not-there", "Points count when you finish at the place."];
  else if (seconds < RW.minSeconds) [reason, message] = ["too-quick", "That was quicker than a walk, so it didn't earn points."];
  else if (seconds > RW.maxSeconds) [reason, message] = ["too-long", "This trip took over 3 hours, so it didn't earn points."];
  else if (credited / seconds > (bike ? RW.bikeAvg : RW.walkAvg) || burst > (bike ? RW.bikeBurst : RW.walkBurst)) [reason, message] = ["too-fast", bike ? "That was faster than a bike, so it didn't earn points." : "That was faster than walking, so it didn't earn points. Bike trips earn half."];
  const p = partsIn(now, tz);
  if (reason) {
    await env.DB.prepare("UPDATE rw_trips SET status = 'rejected', reason = ?2, finished = ?3, from_lat = NULL, from_lng = NULL, local_day = ?4, local_hour = ?5 WHERE id = ?1")
      .bind(id, reason, now.getTime(), today, p.h).run();
    return json({ ok: false, reason, message }, 200, cors);
  }
  const before = await rwStats(env, account, today);
  const sameDest = (await env.DB.prepare("SELECT COUNT(*) AS n FROM rw_trips WHERE account = ?1 AND local_day = ?2 AND status = 'ok' AND points > 0 AND dest = ?3").bind(account.id, today, trip.dest).first())?.n || 0;
  const raw = rwPoints(credited, trip.mode);
  let points = raw, capped = null;
  if (before.today.trips >= RW.dailyTrips) [points, capped] = [0, `You've earned on ${RW.dailyTrips} walks today. Points count again tomorrow.`];
  else if (sameDest >= RW.sameDestPerDay) [points, capped] = [0, "This place already earned points today."];
  else if (before.today.points + raw > RW.dailyCap) [points, capped] = [Math.max(0, RW.dailyCap - before.today.points), `You hit today's ${RW.dailyCap}-point limit.`];
  const stamp = now.toISOString();
  const statements = [env.DB.prepare("UPDATE rw_trips SET status = 'ok', finished = ?2, meters = ?3, points = ?4, from_lat = NULL, from_lng = NULL, local_day = ?5, local_hour = ?6, reason = ?7 WHERE id = ?1")
    .bind(id, now.getTime(), credited, points, today, p.h, capped ? "capped" : null)];
  if (points > 0) statements.push(env.DB.prepare("INSERT INTO rw_ledger (account, created, points, kind, ref, note) VALUES (?1, ?2, ?3, 'trip', ?4, NULL)").bind(account.id, stamp, points, id));
  // A streak bonus on the first earning walk of each 7th day in a row.
  let bonus = 0;
  if (points > 0 && before.today.trips === 0) {
    const days = (await env.DB.prepare("SELECT DISTINCT local_day FROM rw_trips WHERE account = ?1 AND status = 'ok' AND points > 0").bind(account.id).all()).results.map(r => r.local_day);
    const streakNow = streakFrom([...days, today], today).current;
    if (streakNow % RW.streakDays === 0) {
      bonus = RW.streakBonus;
      statements.push(env.DB.prepare("INSERT INTO rw_ledger (account, created, points, kind, ref, note) VALUES (?1, ?2, ?3, 'streak', ?4, ?5)").bind(account.id, stamp, bonus, id, `${streakNow}-day streak`));
    }
  }
  await env.DB.batch(statements);
  const after = await rwStats(env, account, today);
  const newBadges = after.badges.filter(b => !before.badges.includes(b)).map(b => { const d = RW_BADGES.find(x => x[0] === b); return { id: b, name: d[1], how: d[2] }; });
  const { balance } = await rwBalance(env, account.id);
  return json({
    ok: true, points, bonus, capped, balance, streak: after.streak,
    breakdown: { base: bike ? Math.round(RW.tripBase * RW.bikeShare) : RW.tripBase, miles: +(credited / 1609.34).toFixed(2), milesPoints: points ? Math.max(0, raw - (bike ? Math.round(RW.tripBase * RW.bikeShare) : RW.tripBase)) : 0, bike },
    today: { ...after.today, cap: RW.dailyCap, tripsMax: RW.dailyTrips }, newBadges
  }, 200, cors);
}

// MARK: Rewards: trading points in

async function rwRedeem(request, env, account, cors) {
  const e = await rwBody(request);
  const s = await rwSettings(env, account.campus);
  if (!s?.enabled) return json({ error: "Rewards are paused at your campus." }, 400, cors);
  const me = await rwMe(env, account);
  const offer = me.rewards.find(r => r.id === e?.reward);
  const reward = rwCatalog(s).find(r => r.id === e?.reward);
  if (!offer || !reward) return json({ error: "That reward isn't available." }, 404, cors);
  if (offer.blocked) return json({ error: offer.blocked }, 400, cors);
  const tz = rwZone(s), now = new Date(), today = rwDay(now, tz);
  const redemption = rwCode(), id = randomHex(16), stamp = now.toISOString();
  // Take the points only if the balance still covers them (two taps at once can't spend twice).
  const taken = await env.DB.prepare(`INSERT INTO rw_ledger (account, created, points, kind, ref, note)
      SELECT ?1, ?2, ?3, 'redeem', ?4, ?5 WHERE (SELECT COALESCE(SUM(points), 0) FROM rw_ledger WHERE account = ?1) >= ?6`)
    .bind(account.id, stamp, -reward.cost, id, reward.label, reward.cost).run();
  if (!changes(taken)) return json({ error: `You need ${reward.cost.toLocaleString("en-US")} points for this.` }, 400, cors);
  const status = reward.approval ? "pending" : "ready";
  const expires = status === "ready" ? new Date(now.getTime() + reward.days * 86_400_000).toISOString() : null;
  await env.DB.prepare(`INSERT INTO rw_redemptions (id, account, campus, reward, label, cost, code, status, term, month, created, expires)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`)
    .bind(id, account.id, account.campus, reward.id, reward.label, reward.cost, redemption, status, rwTerm(now, tz), today.slice(0, 7), stamp, expires).run();
  return json({ ok: true, id, status, code: status === "ready" ? redemption : null, label: reward.label, expires }, 200, cors);
}

// MARK: Rewards: the bookstore register (register.html) checks and uses codes with the campus's register key

async function rwRegister(path, request, env, cors) {
  const e = await rwBody(request);
  const campus = str(e?.campus, 160);
  const s = await rwSettings(env, campus);
  const key = bearer(request);
  const okKey = rwAdmin(request, env) || (key && s?.registerKeyHash && sameSecret(await sha256(key), s.registerKeyHash));
  if (!okKey) return json({ error: "That register key isn't right." }, 401, cors);
  if (path === "/register/hello") return json({ ok: true, store: s?.store || "campus bookstore" }, 200, cors);
  const code = String(e?.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^GW/, "");
  if (code.length !== 8) return json({ error: "Codes look like GW-XXXX-XXXX." }, 400, cors);
  const full = `GW-${code.slice(0, 4)}-${code.slice(4)}`;
  const row = await env.DB.prepare("SELECT * FROM rw_redemptions WHERE code = ?1 AND campus = ?2").bind(full, campus).first();
  if (!row) return json({ found: false, message: "No reward has this code." }, 200, cors);
  const expired = row.expires && Date.now() > Date.parse(row.expires);
  const view = { found: true, code: full, label: row.label, reward: row.reward, status: expired && row.status === "ready" ? "expired" : row.status, expires: row.expires, usedAt: row.used_at, usedBy: row.used_by };
  if (path === "/register/check") return json(view, 200, cors);
  if (path === "/register/use") {
    if (view.status !== "ready") return json({ ...view, error: view.status === "used" ? "Already used." : view.status === "pending" ? "Not approved yet." : "This code can't be used." }, 409, cors);
    const by = str(e?.by, 60) || "Register";
    const r = await env.DB.prepare("UPDATE rw_redemptions SET status = 'used', used_at = ?2, used_by = ?3 WHERE id = ?1 AND status = 'ready'").bind(row.id, new Date().toISOString(), by).run();
    if (!changes(r)) return json({ ...view, error: "Already used." }, 409, cors);
    return json({ ...view, status: "used", usedAt: new Date().toISOString(), usedBy: by }, 200, cors);
  }
  return json({ error: "Not found." }, 404, cors);
}

// MARK: Rewards: admin (rewards-admin.html, with the "*" key)

function cleanSettings(e, old = {}) {
  const list = (v, max, n) => (Array.isArray(v) ? v : String(v || "").split(/[\n,]/)).map(x => String(x).trim()).filter(Boolean).slice(0, n).map(x => x.slice(0, max));
  return {
    enabled: Boolean(e.enabled),
    domains: list(e.domains, 60, 6).map(d => d.toLowerCase().replace(/^@/, "")).filter(d => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)),
    store: str(e.store, 60) || "campus bookstore",
    coffeePlace: str(e.coffeePlace, 60) || "",
    discountPercent: int(e.discountPercent, 5, 50) || 15,
    cardAmount: int(e.cardAmount, 5, 200) || 50,
    cardsPerMonth: int(e.cardsPerMonth, 0, 1000) ?? 10,
    teams: list(e.teams, 60, 40),
    sponsor: str(e.sponsor, 120) || "",
    tz: validTimeZone(e.tz) ? e.tz : old.tz || "America/Chicago",
    registerKeyHash: old.registerKeyHash || null
  };
}

async function rwAdminRoute(path, request, env, url, cors) {
  const method = request.method;
  if (path === "/admin/campuses" && method === "GET") {
    const rows = (await env.DB.prepare("SELECT campus, data FROM rw_settings ORDER BY campus").all()).results;
    return json({ campuses: rows.map(r => ({ campus: r.campus, enabled: JSON.parse(r.data).enabled })) }, 200, cors);
  }
  if (path === "/admin" && method === "GET") {
    const campus = str(url.searchParams.get("campus"), 160);
    if (!campus) return json({ error: "Pick a campus." }, 400, cors);
    const s = await rwSettings(env, campus);
    const tz = rwZone(s), today = rwDay(new Date(), tz), month = today.slice(0, 7);
    const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
    const [accounts, trips, points, reds, pending, used] = await Promise.all([
      q("SELECT COUNT(*) AS n, SUM(CASE WHEN last_seen >= ?2 THEN 1 ELSE 0 END) AS active FROM rw_accounts WHERE campus = ?1", campus, new Date(Date.now() - 30 * 86_400_000).toISOString()).first(),
      q("SELECT status, reason, COUNT(*) AS n FROM rw_trips WHERE campus = ?1 AND local_day >= ?2 GROUP BY status, reason", campus, `${month}-01`).all(),
      q("SELECT COALESCE(SUM(points), 0) AS n FROM rw_trips WHERE campus = ?1 AND status = 'ok' AND local_day >= ?2", campus, `${month}-01`).first(),
      q("SELECT reward, status, COUNT(*) AS n FROM rw_redemptions WHERE campus = ?1 AND month = ?2 GROUP BY reward, status", campus, month).all(),
      q(`SELECT r.id, r.label, r.cost, r.created, a.email_mask, a.created AS joined,
           (SELECT COUNT(*) FROM rw_trips t WHERE t.account = r.account AND t.status = 'ok') AS trips,
           (SELECT COUNT(*) FROM rw_trips t WHERE t.account = r.account AND t.status = 'rejected') AS rejected,
           (SELECT COALESCE(SUM(meters), 0) FROM rw_trips t WHERE t.account = r.account AND t.status = 'ok') AS meters
         FROM rw_redemptions r LEFT JOIN rw_accounts a ON a.id = r.account WHERE r.campus = ?1 AND r.status = 'pending' ORDER BY r.created`, campus).all(),
      q("SELECT label, code, used_at, used_by FROM rw_redemptions WHERE campus = ?1 AND status = 'used' AND used_at >= ?2 ORDER BY used_at DESC LIMIT 200", campus, new Date(Date.now() - 62 * 86_400_000).toISOString()).all()
    ]);
    const settings = s ? { ...s, registerKeyHash: undefined, hasRegisterKey: Boolean(s.registerKeyHash) } : null;
    return json({ campus, settings, month, accounts: accounts?.n || 0, activeAccounts: accounts?.active || 0, trips: trips.results, pointsThisMonth: points?.n || 0,
      redemptions: reds.results, pending: pending.results.map(r => ({ ...r, miles: +(r.meters / 1609.34).toFixed(1) })), used: used.results, rules: RW }, 200, cors);
  }
  if (path === "/admin/settings" && method === "PUT") {
    const e = await rwBody(request, 8000);
    const campus = str(e?.campus, 160);
    if (!campus || !e?.settings) return json({ error: "Bad settings." }, 400, cors);
    const clean = cleanSettings(e.settings, (await rwSettings(env, campus)) || {});
    if (clean.enabled && !clean.domains.length) return json({ error: "Add the school's email domain (like msstate.edu) before turning Rewards on." }, 400, cors);
    await env.DB.prepare("INSERT INTO rw_settings (campus, data, updated) VALUES (?1, ?2, ?3) ON CONFLICT(campus) DO UPDATE SET data = ?2, updated = ?3")
      .bind(campus, JSON.stringify(clean), new Date().toISOString()).run();
    return json({ ok: true, settings: { ...clean, registerKeyHash: undefined, hasRegisterKey: Boolean(clean.registerKeyHash) } }, 200, cors);
  }
  if (path === "/admin/register-key" && method === "POST") {
    const e = await rwBody(request);
    const campus = str(e?.campus, 160);
    const s = await rwSettings(env, campus);
    if (!s) return json({ error: "Save this campus's settings first." }, 400, cors);
    const key = `reg_${randomHex(12)}`;
    s.registerKeyHash = await sha256(key);
    await env.DB.prepare("UPDATE rw_settings SET data = ?2, updated = ?3 WHERE campus = ?1").bind(campus, JSON.stringify(s), new Date().toISOString()).run();
    return json({ key }, 200, cors);
  }
  if (path === "/admin/decide" && method === "POST") {
    const e = await rwBody(request);
    const row = await env.DB.prepare("SELECT * FROM rw_redemptions WHERE id = ?1").bind(String(e?.id || "")).first();
    if (!row || row.status !== "pending") return json({ error: "Already decided." }, 409, cors);
    const stamp = new Date().toISOString();
    if (e.approve) {
      const reward = rwCatalog((await rwSettings(env, row.campus)) || {}).find(r => r.id === row.reward);
      const expires = new Date(Date.now() + (reward?.days || 90) * 86_400_000).toISOString();
      await env.DB.prepare("UPDATE rw_redemptions SET status = 'ready', decided = ?2, expires = ?3 WHERE id = ?1 AND status = 'pending'").bind(row.id, stamp, expires).run();
      return json({ ok: true, status: "ready" }, 200, cors);
    }
    const statements = [env.DB.prepare("UPDATE rw_redemptions SET status = 'denied', decided = ?2 WHERE id = ?1 AND status = 'pending'").bind(row.id, stamp)];
    if (row.account) statements.push(env.DB.prepare("INSERT INTO rw_ledger (account, created, points, kind, ref, note) VALUES (?1, ?2, ?3, 'refund', ?4, ?5)").bind(row.account, stamp, row.cost, row.id, `Returned: ${row.label}`));
    await env.DB.batch(statements);
    return json({ ok: true, status: "denied" }, 200, cors);
  }
  return json({ error: "Not found." }, 404, cors);
}


// MARK: - Missing places and suggestions
//   GET    /places/picks?campus=        approved campus picks, merged into the site's data/curated.json
//   POST   /places/suggest              { campus, name, category, lat, lng, note, query }: a student's suggestion
//   POST   /places/report               { campus, name, lat, lng, problem, note }: "Is this right?" on a place card
//                                       (kept with the suggestions as category "report"; problem in the query column)
//   POST   /places/admin/fixed          ("*" key) { id }: a report that was fixed
//   POST   /places/admin/parking-rules  ("*" key) { campus, permits: ["Commuter", ...], openAfter, openUntil, openWeekends, anyoneAfter, tz, source }
//   POST   /places/admin/lot            ("*" key) { campus, id?, name, lat, lng, permits: [ids or "visitor"], reserved, note }
//                                       Parking by permit: kept in pl_picks beside the picks; a lot is removed like a pick.
//   GET    /places/admin?campus=&from=&to=   ("*" key) searches that found nothing, empty quick searches, suggestions, picks
//   POST   /places/admin/pick           ("*" key) add or change a pick; with suggestion: that suggestion is marked added
//   DELETE /places/admin/pick?id=       ("*" key)
//   POST   /places/admin/decline        ("*" key) { id }: a suggestion that won't be added
//   POST   /places/admin/word           ("*" key) { campus, word, means }: teach search a word ("cups" means coffee);
//                                       campus "*" teaches every campus. Kept in pl_picks beside the picks; removed like one.

const PICK_CATEGORIES = new Set(["academic", "food", "coffee", "library", "books", "atm", "parking", "gym", "pharmacy", "health", "restroom", "water", "printing", "study", "groceries", "gas", "laundry", "other"]);
const num = (v, min, max) => (Number.isFinite(+v) && v !== null && v !== "" && +v >= min && +v <= max ? +v : null);

function cleanPick(p) {
  const name = noLinks(str(p?.name, 80));
  const lat = num(p?.lat, -90, 90), lng = num(p?.lng, -180, 180);
  if (!name || lat === null || lng === null) return null;
  const category = PICK_CATEGORIES.has(p.category) ? p.category : "other";
  const url = str(p.url, 200);
  return {
    name, category, lat: +lat.toFixed(6), lng: +lng.toFixed(6),
    kind: noLinks(str(p.kind, 40)) || undefined, where: noLinks(str(p.where, 80)) || undefined,
    hours: noLinks(str(p.hours, 120)) || undefined, phone: str(p.phone, 30)?.replace(/[^\d+()\-. ]/g, "") || undefined,
    url: url && /^https:\/\/[^\s"<>]+$/.test(url) ? url : undefined,
    aliases: (Array.isArray(p.aliases) ? p.aliases : String(p.aliases || "").split(",")).map(a => str(String(a), 40)?.toLowerCase()).filter(Boolean).slice(0, 12)
  };
}

async function places(request, env, url, cors) {
  const path = url.pathname.slice("/places".length), method = request.method;
  if (path === "/picks" && method === "GET") {
    const campus = str(url.searchParams.get("campus"), 120);
    if (!campus) return json({ error: "campus is required." }, 400, cors);
    const rows = (await env.DB.prepare("SELECT id, campus, data FROM pl_picks WHERE campus = ?1 OR campus = '*' ORDER BY created").bind(campus).all()).results
      .map(r => ({ id: r.id, campus: r.campus, ...JSON.parse(r.data) }));
    const picks = rows.filter(r => r.campus === campus && r.name && !r.word && !r.lot && !r.parkingRules).map(({ campus: _, ...p }) => p);
    const words = rows.filter(r => r.word).map(r => ({ word: r.word, means: r.means }));
    const mine = rows.filter(r => r.campus === campus);
    const parking = { rules: mine.find(r => r.parkingRules)?.parkingRules || null, lots: mine.filter(r => r.lot).map(r => ({ id: r.id, ...r.lot })) };
    return new Response(JSON.stringify({ picks, words, parking }),
      { headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } });
  }
  if (path === "/suggest" && method === "POST") return suggestPlace(request, env, cors);
  if (path === "/report" && method === "POST") return reportPlace(request, env, cors);
  if (!path.startsWith("/admin")) return json({ error: "Not found." }, 404, cors);
  if (!authorized(request, env, "*")) return json({ error: "Not authorized." }, 401, cors);
  if (path === "/admin" && method === "GET") return placesReport(env, url, cors);
  if (path === "/admin/pick" && method === "POST") {
    const body = await request.json().catch(() => null);
    const campus = str(body?.campus, 120), pick = cleanPick(body);
    if (!campus || !pick) return json({ error: "A pick needs a campus, a name and its latitude and longitude." }, 400, cors);
    const now = new Date().toISOString(), id = /^[a-f0-9]{16}$/.test(body.id || "") ? body.id : randomHex(8);
    await env.DB.prepare("INSERT INTO pl_picks (id, campus, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(id) DO UPDATE SET data = ?3, updated = ?4")
      .bind(id, campus, JSON.stringify(pick), now).run();
    if (/^[a-f0-9]{16}$/.test(body.suggestion || "")) await env.DB.prepare("UPDATE pl_suggestions SET status = 'added', decided = ?2 WHERE id = ?1").bind(body.suggestion, now).run();
    return json({ ok: true, id }, 200, cors);
  }
  if (path === "/admin/word" && method === "POST") {
    const body = await request.json().catch(() => null);
    const campus = str(body?.campus, 120);
    const word = str(String(body?.word || "").toLowerCase().replace(/[^a-z0-9 '&-]+/g, " ").replace(/\s+/g, " "), 40);
    const means = /^[a-z][a-z-]{1,40}$/.test(body?.means || "") ? body.means : null;
    if (!campus || !word || !means) return json({ error: "Give a campus, the word and what it means." }, 400, cors);
    // One entry per campus and word: teaching it again changes what it means.
    const id = (await sha256(`word|${campus}|${word}`)).slice(0, 16), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO pl_picks (id, campus, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(id) DO UPDATE SET data = ?3, updated = ?4")
      .bind(id, campus, JSON.stringify({ word, means }), now).run();
    return json({ ok: true, id }, 200, cors);
  }
  if (path === "/admin/parking-rules" && method === "POST") {
    const body = await request.json().catch(() => null);
    const campus = str(body?.campus, 120);
    if (!campus || campus === "*") return json({ error: "Pick one campus." }, 400, cors);
    const names = (Array.isArray(body.permits) ? body.permits : String(body.permits || "").split(",")).map(n => noLinks(str(String(n), 40))).filter(Boolean).slice(0, 12);
    const hhmm = v => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v || "") ? v : null);
    const source = str(body.source, 200);
    const rules = {
      permits: names.map(name => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "permit", name })),
      openAfter: hhmm(body.openAfter), openUntil: hhmm(body.openUntil) || "07:00", openWeekends: Boolean(body.openWeekends), anyoneAfter: Boolean(body.anyoneAfter),
      tz: /^[A-Za-z_]+\/[A-Za-z_]+$/.test(body.tz || "") ? body.tz : undefined,
      source: source && /^https:\/\/[^\s"<>]+$/.test(source) ? source : undefined
    };
    const id = (await sha256(`parking-rules|${campus}`)).slice(0, 16), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO pl_picks (id, campus, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(id) DO UPDATE SET data = ?3, updated = ?4")
      .bind(id, campus, JSON.stringify({ parkingRules: rules }), now).run();
    return json({ ok: true, id, rules }, 200, cors);
  }
  if (path === "/admin/lot" && method === "POST") {
    const body = await request.json().catch(() => null);
    const campus = str(body?.campus, 120), name = noLinks(str(body?.name, 80));
    const lat = num(body?.lat, -90, 90), lng = num(body?.lng, -180, 180);
    if (!campus || campus === "*" || !name || lat === null || lng === null) return json({ error: "A lot needs a campus, a name and its latitude and longitude." }, 400, cors);
    const permits = (Array.isArray(body.permits) ? body.permits : []).map(p => String(p)).filter(p => /^[a-z0-9-]{1,30}$/.test(p)).slice(0, 13);
    const lot = { name, lat: +lat.toFixed(6), lng: +lng.toFixed(6), permits, reserved: Boolean(body.reserved), note: noLinks(str(body.note, 80)) || undefined };
    const id = /^[a-f0-9]{16}$/.test(body.id || "") ? body.id : randomHex(8), now = new Date().toISOString();
    await env.DB.prepare("INSERT INTO pl_picks (id, campus, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?4) ON CONFLICT(id) DO UPDATE SET data = ?3, updated = ?4")
      .bind(id, campus, JSON.stringify({ lot }), now).run();
    return json({ ok: true, id }, 200, cors);
  }
  if (path === "/admin/pick" && method === "DELETE") {
    await env.DB.prepare("DELETE FROM pl_picks WHERE id = ?1").bind(String(url.searchParams.get("id") || "")).run();
    return json({ ok: true }, 200, cors);
  }
  if (path === "/admin/fixed" && method === "POST") {
    const body = await request.json().catch(() => null);
    await env.DB.prepare("UPDATE pl_suggestions SET status = 'added', decided = ?2 WHERE id = ?1").bind(String(body?.id || ""), new Date().toISOString()).run();
    return json({ ok: true }, 200, cors);
  }
  if (path === "/admin/decline" && method === "POST") {
    const body = await request.json().catch(() => null);
    await env.DB.prepare("UPDATE pl_suggestions SET status = 'declined', decided = ?2 WHERE id = ?1").bind(String(body?.id || ""), new Date().toISOString()).run();
    return json({ ok: true }, 200, cors);
  }
  return json({ error: "Not found." }, 404, cors);
}

/** A few suggestions a day from one connection; the address is only kept as a one-day hash. */
/** underLimit, but if the limits table isn't set up yet the request goes through instead of failing. */
async function softLimit(request, env, what, max) {
  try { return await underLimit(request, env, what, max); } catch { return true; }
}

async function underLimit(request, env, what, max) {
  const day = new Date().toISOString().slice(0, 10);
  const key = await sha256(`${what}|${request.headers.get("CF-Connecting-IP") || "?"}|${day}|${env.REWARDS_PEPPER || "gradway"}`);
  const row = await env.DB.prepare("INSERT INTO pl_limits (key, n, day) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET n = n + 1 RETURNING n").bind(key, day).first();
  return (row?.n || 1) <= max;
}

async function suggestPlace(request, env, cors) {
  const text = await request.text();
  if (text.length > 4000) return json({ error: "Too long." }, 400, cors);
  let body; try { body = JSON.parse(text); } catch { return json({ error: "That isn't a suggestion GradWay can use." }, 400, cors); }
  const campus = noLinks(str(body?.campus, 120)), name = noLinks(str(body?.name, 80));
  const lat = num(body?.lat, -90, 90), lng = num(body?.lng, -180, 180);
  if (!campus || !name || lat === null || lng === null) return json({ error: "Add the place's name and where it is." }, 400, cors);
  if (!(await underLimit(request, env, "suggest", 5))) return json({ error: "Thanks! That's plenty for today. Try again tomorrow." }, 429, cors);
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM pl_suggestions WHERE campus = ?1 AND status = 'new'").bind(campus).first();
  if ((waiting?.n || 0) >= 300) return json({ error: "We have a lot to look at for this campus right now. Please try again in a few days." }, 429, cors);
  await env.DB.prepare("INSERT INTO pl_suggestions (id, campus, name, category, lat, lng, note, query, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)")
    .bind(randomHex(8), campus, name, PICK_CATEGORIES.has(body.category) ? body.category : "other", +lat.toFixed(6), +lng.toFixed(6),
      noLinks(str(body.note, 200)), str(body.query, 40)?.toLowerCase() || null, new Date().toISOString()).run();
  return json({ ok: true }, 200, cors);
}

const REPORT_PROBLEMS = new Set(["hours", "closed", "location", "door", "name", "other"]);
async function reportPlace(request, env, cors) {
  const text = await request.text();
  if (text.length > 4000) return json({ error: "Too long." }, 400, cors);
  let body; try { body = JSON.parse(text); } catch { return json({ error: "That isn't a report GradWay can use." }, 400, cors); }
  const campus = noLinks(str(body?.campus, 120)), name = noLinks(str(body?.name, 80));
  const lat = num(body?.lat, -90, 90), lng = num(body?.lng, -180, 180);
  const problem = REPORT_PROBLEMS.has(body?.problem) ? body.problem : null;
  if (!campus || !name || lat === null || lng === null || !problem) return json({ error: "Pick what's wrong first." }, 400, cors);
  if (!(await underLimit(request, env, "report", 10))) return json({ error: "Thanks! That's plenty for today. Try again tomorrow." }, 429, cors);
  // The same place and problem already waiting: one report is enough (it still counts, as a note on it).
  const same = await env.DB.prepare("SELECT id FROM pl_suggestions WHERE campus = ?1 AND category = 'report' AND status = 'new' AND name = ?2 AND query = ?3").bind(campus, name, problem).first();
  if (same) return json({ ok: true, same: true }, 200, cors);
  await env.DB.prepare("INSERT INTO pl_suggestions (id, campus, name, category, lat, lng, note, query, created) VALUES (?1, ?2, ?3, 'report', ?4, ?5, ?6, ?7, ?8)")
    .bind(randomHex(8), campus, name, +lat.toFixed(6), +lng.toFixed(6), noLinks(str(body.note, 200)), problem, new Date().toISOString()).run();
  return json({ ok: true }, 200, cors);
}

/** The staff report: what people looked for and didn't find, for one campus (or every campus) and a span of days. */
async function placesReport(env, url, cors) {
  const campus = url.searchParams.get("campus") || "*";
  const from = url.searchParams.get("from"), to = url.searchParams.get("to");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) return json({ error: "from and to are required." }, 400, cors);
  const all = campus === "*";
  const where = `day BETWEEN ?1 AND ?2 AND (?3 = '*' OR campus = ?3) AND type = 'search'`;
  const q = sql => env.DB.prepare(sql).bind(from, to, campus).all().then(r => r.results);
  const [totals, missing, categories, byCampus, suggestions, picks] = await Promise.all([
    q(`SELECT COUNT(*) AS searches, SUM(results = 0) AS empty FROM events WHERE ${where}`).then(r => r[0] || {}),
    q(`SELECT query, ${all ? "campus," : ""} COUNT(*) AS count, MAX(day) AS last FROM events WHERE ${where} AND results = 0 AND query IS NOT NULL
       GROUP BY query${all ? ", campus" : ""} ORDER BY count DESC, last DESC LIMIT 200`),
    q(`SELECT category, ${all ? "campus," : ""} COUNT(*) AS count FROM events WHERE ${where} AND results = 0 AND category IS NOT NULL
       GROUP BY category${all ? ", campus" : ""} ORDER BY count DESC LIMIT 100`),
    all ? q(`SELECT campus, COUNT(*) AS searches, SUM(results = 0) AS empty FROM events WHERE ${where} GROUP BY campus ORDER BY empty DESC`) : Promise.resolve([]),
    env.DB.prepare(`SELECT * FROM pl_suggestions WHERE (?1 = '*' OR campus = ?1) AND (status = 'new' OR decided >= ?2) ORDER BY status = 'new' DESC, created DESC LIMIT 200`)
      .bind(campus, from).all().then(r => r.results),
    env.DB.prepare(`SELECT id, campus, data, updated FROM pl_picks WHERE (?1 = '*' OR campus = ?1) ORDER BY updated DESC`).bind(campus).all()
      .then(r => r.results.map(p => ({ id: p.id, campus: p.campus, updated: p.updated, ...JSON.parse(p.data) })))
  ]);
  const words = picks.filter(p => p.word), placePicks = picks.filter(p => p.name && !p.word && !p.lot && !p.parkingRules);
  const parking = { rules: all ? null : picks.find(p => p.parkingRules)?.parkingRules || null, lots: picks.filter(p => p.lot).map(p => ({ id: p.id, campus: p.campus, ...p.lot })) };
  if (!all) words.push(...(await env.DB.prepare("SELECT id, campus, data, updated FROM pl_picks WHERE campus = '*'").all()).results
    .map(p => ({ id: p.id, campus: p.campus, updated: p.updated, ...JSON.parse(p.data) })).filter(p => p.word));
  return json({ campus, from, to, totals: { searches: totals.searches || 0, empty: totals.empty || 0 }, missing, categories, byCampus, suggestions, picks: placePicks, words, parking }, 200, cors);
}

// MARK: - Leave-by push notifications (Web Push)
//   GET    /push/key                  the public key browsers subscribe with
//   POST   /push                      { subscription, schedule }: returns { id, token }
//   PUT    /push/:id                  (token) new classes or a new subscription
//   DELETE /push/:id                  (token) stop
//   POST   /push/:id/test             (token) one notification now, to check they arrive
// Keys: VAPID_KEY secret, a P-256 private key as JWK (make one on places-admin.html). VAPID_SUBJECT: a mailto: contact.
// The cron trigger (every minute) sends what's due. Stored per browser: its push address and the class list (no name or email).

const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const joinBytes = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const utf8 = s => new TextEncoder().encode(s);

function vapidKey(env) {
  try { const k = JSON.parse(env.VAPID_KEY || ""); if (k.kty === "EC" && k.crv === "P-256" && k.d && k.x && k.y) return k; } catch { /* not set */ }
  return null;
}
const vapidPublic = jwk => joinBytes(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y));

async function vapidHeader(endpoint, env) {
  const jwk = vapidKey(env);
  const part = o => b64u(utf8(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || "mailto:oaklandsoftwareco@gmail.com" })}`;
  const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, d: jwk.d }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, utf8(unsigned));
  return `vapid t=${unsigned}.${b64u(sig)}, k=${b64u(vapidPublic(jwk))}`;
}

async function hmac(key, data) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

/** The message encrypted for one browser (RFC 8291, aes128gcm), so only that browser can read it. */
async function encryptPush(p256dh, authSecret, text) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const mine = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", mine.publicKey));
  const theirs = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, mine.privateKey, 256));
  const ikm = await hmac(await hmac(auth, shared), joinBytes(utf8("WebPush: info\u0000"), uaPublic, asPublic, new Uint8Array([1])));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, joinBytes(utf8("Content-Encoding: aes128gcm\u0000"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, joinBytes(utf8("Content-Encoding: nonce\u0000"), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, joinBytes(utf8(text), new Uint8Array([2]))));
  const head = new Uint8Array(21);
  head.set(salt, 0); new DataView(head.buffer).setUint32(16, 4096); head[20] = 65;
  return joinBytes(head, asPublic, sealed);
}

async function sendPush(env, sub, message) {
  const body = await encryptPush(sub.p256dh, sub.auth, JSON.stringify(message));
  const response = await fetch(sub.endpoint, { method: "POST", body, headers: {
    Authorization: await vapidHeader(sub.endpoint, env), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "900", Urgency: "high" } });
  return response.status;
}

/** The wall-clock time in a zone, as an instant. */
function wallToInstant(wallMs, tz) {
  const first = wallMs - offsetAt(new Date(wallMs), tz) * 60_000;
  return wallMs - offsetAt(new Date(first), tz) * 60_000;
}

/** The next leave-by time after `after` (ms), with the classes that leave then. */
function nextLeave(data, after) {
  const tz = validTimeZone(data?.tz) ? data.tz : "America/Chicago";
  const today = partsIn(new Date(after), tz);
  let at = null, items = [];
  for (let d = -1; d <= 8; d++) {
    const date = new Date(Date.UTC(today.y, today.m - 1, today.d + d));
    for (const e of data.entries || []) {
      if (date.getUTCDay() !== e.day) continue;
      const when = wallToInstant(date.getTime() + (minutesOf(e.cls.time) - (e.leadMinutes ?? 15)) * 60_000, tz);
      if (when <= after) continue;
      const dated = { ...e, date: `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}-${date.getUTCDate()}` };
      if (at === null || when < at) { at = when; items = [dated]; } else if (when === at) items.push(dated);
    }
  }
  return at === null ? null : { at, items };
}

const clock12 = time => { const m = minutesOf(time); return `${(Math.floor(m / 60) + 11) % 12 + 1}:${pad(m % 60)} ${m < 720 ? "AM" : "PM"}`; };
function leaveMessage(e, campus) {
  // The campus goes in the link (c=), so tapping opens the class's campus even after switching to another one.
  const c = campus ? `&c=${encodeURIComponent(campus)}` : "";
  const where = [e.cls.building, e.cls.room].filter(Boolean).join(" ");
  return {
    title: `Time to head to ${e.cls.name}`,
    body: `Leave now${e.walkMinutes != null ? `: ${e.walkMinutes} min walk` : ""}${e.cls.building ? ` to ${e.cls.building}` : ""}. Class starts at ${clock12(e.cls.time)}.`,
    tag: `${e.cls.id}|${e.date}`,
    url: e.cls.building ? `./#/map?q=${encodeURIComponent(e.cls.building)}&exact=1${e.cls.room ? `&room=${encodeURIComponent(e.cls.room)}` : ""}${c}` : `./#/schedule${c ? `?${c.slice(1)}` : ""}`,
    where
  };
}

async function sendDuePushes(env) {
  if (!vapidKey(env)) return;
  const now = Date.now();
  const rows = (await env.DB.prepare("SELECT * FROM push_subs WHERE next_at IS NOT NULL AND next_at <= ?1 ORDER BY next_at LIMIT 400").bind(now + 30_000).all()).results;
  for (const row of rows) {
    const data = JSON.parse(row.data);
    const due = nextLeave(data, row.next_at - 1);
    let gone = false;
    if (due && due.at === row.next_at && now - due.at < 10 * 60_000) { // more than 10 minutes late: too late to be useful
      for (const e of due.items) {
        const status = await sendPush(env, row, leaveMessage(e, row.campus || data.campus)).catch(() => 0);
        if (status === 404 || status === 410) { gone = true; break; }
      }
    }
    if (gone) { await env.DB.prepare("DELETE FROM push_subs WHERE id = ?1").bind(row.id).run(); continue; }
    const next = nextLeave(data, Math.max(now + 30_000, row.next_at));
    await env.DB.prepare("UPDATE push_subs SET next_at = ?2, sent = sent + 1 WHERE id = ?1").bind(row.id, next ? next.at : null).run();
  }
}

function cleanSubscription(s) {
  try {
    const endpoint = String(s?.endpoint || "");
    const u = new URL(endpoint);
    if (u.protocol !== "https:" || !PUSH_HOSTS.test(u.hostname) || endpoint.length > 1000) return null;
    const p256dh = String(s.keys?.p256dh || ""), auth = String(s.keys?.auth || "");
    const key = unb64u(p256dh);
    if (key.length !== 65 || key[0] !== 4 || unb64u(auth).length !== 16) return null;
    return { endpoint, p256dh, auth };
  } catch { return null; }
}

async function push(request, env, url, cors) {
  const method = request.method, path = url.pathname;
  if (path === "/push/key" && method === "GET") {
    const jwk = vapidKey(env);
    const last = await env.DB.prepare("SELECT n FROM pl_limits WHERE key = 'cron:last'").first().catch(() => null);
    const timer = last?.n ? Number(last.n) : null; // when the every-minute Cron Trigger last ran (seconds)
    // The hourly campus news job: not set up, last started (seconds), or GitHub's refusal (negative status).
    const feedRow = await env.DB.prepare("SELECT n FROM pl_limits WHERE key = 'feed:last'").first().catch(() => null);
    const feed = { set: Boolean(env.GH_DISPATCH_TOKEN), last: feedRow?.n != null ? Number(feedRow.n) : null };
    return jwk ? json({ key: b64u(vapidPublic(jwk)), timer, feed }, 200, cors) : json({ error: "Notifications aren't set up yet.", timer, feed }, 503, cors);
  }
  if (!vapidKey(env)) return json({ error: "Notifications aren't set up yet." }, 503, cors);
  const read = async () => { const t = await request.text(); if (t.length > 50_000) return null; try { return JSON.parse(t); } catch { return null; } };
  if (path === "/push" && method === "POST") {
    const body = await read();
    const sub = cleanSubscription(body?.subscription), schedule = cleanSchedule(body?.schedule);
    if (!sub || !schedule) return json({ error: "That isn't something GradWay can send notifications to." }, 400, cors);
    if (!(await underLimit(request, env, "push", 20))) return json({ error: "Too many tries today." }, 429, cors);
    const id = randomHex(16), token = randomHex(24), now = new Date().toISOString();
    const data = { tz: schedule.tz, entries: schedule.entries }, next = nextLeave(data, Date.now());
    await env.DB.batch([
      env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?1").bind(sub.endpoint),
      env.DB.prepare("INSERT INTO push_subs (id, token, endpoint, p256dh, auth, campus, data, next_at, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)")
        .bind(id, await sha256(token), sub.endpoint, sub.p256dh, sub.auth, schedule.campus, JSON.stringify(data), next ? next.at : null, now)
    ]);
    return json({ id, token, next: next ? next.at : null }, 200, cors);
  }
  const m = /^\/push\/([a-f0-9]{32})(\/test)?$/.exec(path);
  if (!m) return json({ error: "Not found." }, 404, cors);
  const row = await env.DB.prepare("SELECT * FROM push_subs WHERE id = ?1").bind(m[1]).first();
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!row) return method === "DELETE" ? new Response(null, { status: 204, headers: cors }) : json({ error: "Not found." }, 404, cors);
  if (!given || !sameSecret(await sha256(given), row.token)) return json({ error: "Not authorized." }, 401, cors);
  if (method === "DELETE" && !m[2]) {
    await env.DB.prepare("DELETE FROM push_subs WHERE id = ?1").bind(row.id).run();
    return new Response(null, { status: 204, headers: cors });
  }
  if (method === "PUT" && !m[2]) {
    const body = await read();
    const schedule = cleanSchedule(body?.schedule);
    if (!schedule) return json({ error: "That isn't a class schedule GradWay can use." }, 400, cors);
    const sub = body.subscription ? cleanSubscription(body.subscription) : { endpoint: row.endpoint, p256dh: row.p256dh, auth: row.auth };
    if (!sub) return json({ error: "That isn't something GradWay can send notifications to." }, 400, cors);
    const data = { tz: schedule.tz, entries: schedule.entries }, next = nextLeave(data, Date.now());
    await env.DB.batch([
      env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?1 AND id != ?2").bind(sub.endpoint, row.id),
      env.DB.prepare("UPDATE push_subs SET endpoint = ?2, p256dh = ?3, auth = ?4, campus = ?5, data = ?6, next_at = ?7, updated = ?8 WHERE id = ?1")
        .bind(row.id, sub.endpoint, sub.p256dh, sub.auth, schedule.campus, JSON.stringify(data), next ? next.at : null, new Date().toISOString())
    ]);
    return json({ ok: true, next: next ? next.at : null }, 200, cors);
  }
  if (method === "POST" && m[2]) {
    if (!(await underLimit(request, env, "push-test", 10))) return json({ error: "Too many tries today." }, 429, cors);
    const status = await sendPush(env, row, { title: "Leave-by notifications are on", body: "GradWay will tell you when it's time to head to class, even when the app is closed.", tag: "gradway-test", url: "./#/schedule" });
    if (status === 404 || status === 410) { await env.DB.prepare("DELETE FROM push_subs WHERE id = ?1").bind(row.id).run(); return json({ error: "This browser stopped accepting notifications." }, 410, cors); }
    return json({ ok: status >= 200 && status < 300, status }, 200, cors);
  }
  return json({ error: "Not found." }, 404, cors);
}


// MARK: - Move my GradWay
// One device locks its GradWay (AES-GCM, key from the code on screen, which never comes here) and leaves it here;
// the other device, holding the same code, picks it up once. Rows are deleted on pickup's expiry: nothing stays.
//   PUT /move/:id  {wait:true}         the receiving device shows the code and waits (marks the slot as taken)
//   PUT /move/:id  {iv, data}          the sending device leaves the locked copy
//   GET /move/:id?peek=1               state only: none | waiting | ready | picked (polling; doesn't count against limits)
//   GET /move/:id                      the locked copy, once; after that the row only says "picked"
const MOVE_TTL_MS = 10 * 60 * 1000;
const MOVE_MAX_BYTES = 400_000;
let moveTableReady = false;

async function moveData(request, env, url, cors) {
  const m = /^\/move\/([a-f0-9]{64})$/.exec(url.pathname);
  if (!m) return json({ error: "Not found." }, 404, cors);
  const id = m[1], now = Date.now();
  if (!moveTableReady) {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS moves (id TEXT PRIMARY KEY, state TEXT NOT NULL, iv TEXT, data TEXT, created INTEGER NOT NULL)").run();
    moveTableReady = true;
  }
  await env.DB.prepare("DELETE FROM moves WHERE created < ?1").bind(now - MOVE_TTL_MS).run();
  const row = await env.DB.prepare("SELECT state, iv, data FROM moves WHERE id = ?1").bind(id).first();

  if (request.method === "GET") {
    if (url.searchParams.get("peek")) return json({ state: row?.state || "none" }, 200, cors);
    if (!(await underLimit(request, env, "move-get", 60))) return json({ error: "Too many tries today. Try again tomorrow." }, 429, cors);
    if (!row) return json({ state: "none" }, 404, cors);
    if (row.state !== "ready") return json({ state: row.state }, 200, cors);
    // Hand it over once, and forget the contents straight away.
    const taken = await env.DB.prepare("UPDATE moves SET state = 'picked', iv = NULL, data = NULL WHERE id = ?1 AND state = 'ready'").bind(id).run();
    if (!taken.meta?.changes) return json({ state: "picked" }, 200, cors);
    return json({ state: "ready", iv: row.iv, data: row.data }, 200, cors);
  }

  if (request.method === "PUT") {
    if (!(await underLimit(request, env, "move-put", 40))) return json({ error: "Too many tries today. Try again tomorrow." }, 429, cors);
    const text = await request.text();
    if (text.length > MOVE_MAX_BYTES) return json({ error: "That's more than GradWay can move at once." }, 413, cors);
    let body; try { body = JSON.parse(text); } catch { return json({ error: "That isn't something GradWay can move." }, 400, cors); }
    if (body?.wait === true) {
      if (row) return json({ error: "That code is already in use. Start again for a new code." }, 409, cors);
      await env.DB.prepare("INSERT INTO moves (id, state, created) VALUES (?1, 'waiting', ?2)").bind(id, now).run();
      return json({ state: "waiting" }, 200, cors);
    }
    const iv = typeof body?.iv === "string" && /^[A-Za-z0-9+/=]{12,40}$/.test(body.iv) ? body.iv : null;
    const data = typeof body?.data === "string" && /^[A-Za-z0-9+/=]+$/.test(body.data) ? body.data : null;
    if (!iv || !data) return json({ error: "That isn't something GradWay can move." }, 400, cors);
    if (row && row.state !== "waiting") return json({ error: "The other device is sending too. On one of them, choose Get my GradWay instead." }, 409, cors);
    if (row) await env.DB.prepare("UPDATE moves SET state = 'ready', iv = ?2, data = ?3 WHERE id = ?1 AND state = 'waiting'").bind(id, iv, data).run();
    else await env.DB.prepare("INSERT INTO moves (id, state, iv, data, created) VALUES (?1, 'ready', ?2, ?3, ?4)").bind(id, iv, data, now).run();
    return json({ state: "ready" }, 200, cors);
  }

  return json({ error: "Not found." }, 404, cors);
}


// MARK: - Snap your schedule
// A student's screenshot of their class schedule (portal, PDF or app) is read by a vision model on Workers AI and the
// classes come back as data for GradWay's review screen, where the student checks each one before saving it.
// Nothing is kept: the picture lives only for this request. Needs a Workers AI binding named AI.
const SCHEDULE_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";
const SCHEDULE_MAX_BYTES = 3_000_000;
const SCHEDULE_PROMPT = `You read screenshots of college class schedules. List every class meeting you can actually see.
Return ONLY a JSON object, no other words: {"classes":[{"code":"","title":"","days":[],"start":"","end":"","building":"","room":"","note":""}]}
- code: the course code exactly as shown, like "CSE 1284" or "BIO 1134-02" (empty if none).
- title: the course name, like "Intro to Programming" (empty if none).
- days: weekday names it meets, from "Mon","Tue","Wed","Thu","Fri","Sat","Sun". Letters: M=Mon, T or Tu=Tue, W=Wed, R or Th=Thu, F=Fri, S or Sa=Sat, U or Su=Sun. "TR" means Tue and Thu.
- start and end: 24-hour "HH:MM", like "14:00".
- building and room: where it meets, as shown ("McCool Hall", "215"). Empty if not shown.
- note: "online" for online or TBA classes, "lab" for a lab section, otherwise empty.
If a class meets at different times on different days (a lecture and a lab), list each meeting separately.
Never guess or invent a class, time or place that isn't in the picture. If the picture isn't a class schedule, return {"classes":[]}.`;

async function readSchedulePhoto(request, env, cors) {
  if (!env.AI) return json({ error: "Reading screenshots isn't turned on yet. Paste your schedule or use a calendar file instead." }, 503, cors);
  if (!(await underLimit(request, env, "schedule-read", 20))) return json({ error: "That's a lot of screenshots for one day. Try again tomorrow, or paste your schedule instead." }, 429, cors);
  const text = await request.text();
  if (text.length > SCHEDULE_MAX_BYTES) return json({ error: "That picture is too large. Try a screenshot of just your class list." }, 413, cors);
  let body; try { body = JSON.parse(text); } catch { return json({ error: "That picture couldn't be read." }, 400, cors); }
  const image = typeof body?.image === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.image) ? body.image : null;
  if (!image) return json({ error: "Choose a picture (a screenshot or photo of your schedule)." }, 400, cors);
  let answer;
  try {
    const result = await env.AI.run(SCHEDULE_MODEL, {
      messages: [
        { role: "system", content: SCHEDULE_PROMPT },
        { role: "user", content: [{ type: "text", text: "Read the classes in this schedule." }, { type: "image_url", image_url: { url: image } }] }
      ],
      max_tokens: 2000, temperature: 0
    });
    answer = result?.response;
  } catch (error) {
    console.log("schedule read failed", String(error).slice(0, 200));
    return json({ error: "GradWay couldn't read that picture right now. Try again, or paste your schedule instead." }, 502, cors);
  }
  const classes = cleanScheduleAnswer(answer);
  return json({ classes }, 200, cors);
}

/** Whatever the model sent (an object, or text with JSON in it), cut down to clean classes only. */
function cleanScheduleAnswer(answer) {
  let data = answer;
  if (typeof data === "string") {
    const start = data.indexOf("{"), end = data.lastIndexOf("}");
    try { data = start >= 0 && end > start ? JSON.parse(data.slice(start, end + 1)) : null; } catch { data = null; }
  }
  const list = Array.isArray(data?.classes) ? data.classes : Array.isArray(data) ? data : [];
  const DAY = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 0 };
  const hhmm = v => { const m = /^(\d{1,2}):(\d{2})/.exec(String(v || "").trim()); return m && +m[1] < 24 && +m[2] < 60 ? `${m[1].padStart(2, "0")}:${m[2]}` : ""; };
  const t = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
  return list.slice(0, 40).map(c => ({
    code: t(c?.code, 24), title: t(c?.title, 80),
    days: [...new Set((Array.isArray(c?.days) ? c.days : []).map(d => DAY[String(d).slice(0, 3).toLowerCase()]).filter(d => d !== undefined))],
    start: hhmm(c?.start), end: hhmm(c?.end),
    building: t(c?.building, 80), room: t(c?.room, 20), note: /online|tba|lab/i.test(c?.note || "") ? t(c.note, 12).toLowerCase() : ""
  })).filter(c => (c.code || c.title) && (c.start || c.note === "online"));
}

// MARK: - Campus Ambassadors
//   GET    /ambassadors/campuses            which campuses are recruiting, spots and how many are accepted (public)
//   POST   /ambassadors/apply               an application from ambassadors.html: returns { id, uploadToken }
//   PUT    /ambassadors/video/:id?t=token   the applicant's short video (needs the R2 binding AMB_VIDEOS; else students share a link)
//   POST   /ambassadors/nominate            a student government officer nominates a student
//   /ambassadors/admin/...                  the review screen (ambassadors-admin.html), with the admin key ("*")
// Each application gets a starting score (a sort aid, never a decision); see ambScore. Tables are made on first use.

const AMB = {
  spots: 3,                       // founding spots at a campus until the team sets its own number
  videoMB: 95,                    // Workers accept request bodies up to 100 MB
  perDay: 6,                      // applications or nominations a day from one connection
  notify: "oaklandsoftwareco@gmail.com",
  statuses: ["new", "shortlist", "interview", "accepted", "waitlist", "declined"],
  // Ambassadors are students who want to create content and market a brand: these interests count most.
  interests: { content: 5, social: 5, marketing: 5, branding: 5, video: 5, writing: 5 },
  orgs: { orientation: 8, sga: 6, media: 6, reslife: 4, greek: 4, clubs: 4, athletics: 4, multicultural: 4 },
  years: { freshman: 6, sophomore: 10, junior: 10, senior: 4, grad: 5 },
  hours: { "2-3": 5, "4-6": 10, "7+": 12 },
  reach: { "<500": 3, "500-2k": 6, "2k+": 8 }
};
let ambReady = false;

async function ambTables(env) {
  if (ambReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS amb_apps (id TEXT PRIMARY KEY, created TEXT NOT NULL, updated TEXT NOT NULL, campus TEXT NOT NULL,
      listed INTEGER NOT NULL DEFAULT 1, city TEXT, name TEXT NOT NULL, email TEXT NOT NULL, year TEXT, major TEXT, orgs TEXT, leader INTEGER,
      hours TEXT, reach TEXT, socials TEXT, interests TEXT, portfolio TEXT, why TEXT, idea TEXT, uses INTEGER, video_url TEXT, video_key TEXT, video_type TEXT, src TEXT,
      nominated INTEGER NOT NULL DEFAULT 0, score INTEGER NOT NULL DEFAULT 0, parts TEXT, status TEXT NOT NULL DEFAULT 'new', stars INTEGER,
      notes TEXT, decided TEXT, UNIQUE(email, campus))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS amb_campuses (campus TEXT PRIMARY KEY, open INTEGER NOT NULL DEFAULT 1, spots INTEGER NOT NULL DEFAULT 3,
      sga_name TEXT, sga_email TEXT, note TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS amb_noms (id TEXT PRIMARY KEY, created TEXT NOT NULL, campus TEXT NOT NULL, by_name TEXT NOT NULL,
      by_role TEXT, by_email TEXT NOT NULL, nominee_name TEXT NOT NULL, nominee_email TEXT NOT NULL, reason TEXT, status TEXT NOT NULL DEFAULT 'new')`)
  ]);
  ambReady = true;
}

/** The starting score, out of 100, with each part named so the team can see why. */
function ambScore(a) {
  const parts = [];
  const add = (label, pts) => { if (pts) parts.push([label, pts]); };
  const interests = (a.interests || []).filter(i => AMB.interests[i]);
  add("Content and marketing interests", Math.min(20, interests.reduce((t, i) => t + AMB.interests[i], 0)));
  add("Work they've made", a.portfolio ? 8 : 0);
  const orgs = (a.orgs || []).filter(o => AMB.orgs[o]);
  add("Campus involvement", Math.min(18, orgs.reduce((t, o) => t + AMB.orgs[o], 0)));
  add("Leadership role", a.leader ? 6 : 0);
  add("Time each week", AMB.hours[a.hours] || 0);
  add("Class year", AMB.years[a.year] || 0);
  add("Video", a.video_url || a.video_key ? 12 : 0);
  const why = (a.why || "").length, idea = (a.idea || "").length;
  add("Why GradWay", why >= 250 ? 8 : why >= 100 ? 4 : 0);
  add("Content pitch", idea >= 100 ? 6 : idea >= 40 ? 3 : 0);
  add("Already uses GradWay", a.uses ? 3 : 0);
  add("Social reach", AMB.reach[a.reach] || 0);
  add("Nominated by student government", a.nominated ? 8 : 0);
  return { score: Math.min(100, parts.reduce((t, p) => t + p[1], 0)), parts };
}

async function ambassadors(request, env, url, cors, ctx) {
  await ambTables(env);
  const path = url.pathname.replace(/^\/ambassadors/, "") || "/";
  const method = request.method;
  if (path === "/campuses" && method === "GET") {
    const rows = (await env.DB.prepare(`SELECT c.campus, c.open, c.spots, (SELECT COUNT(*) FROM amb_apps a WHERE a.campus = c.campus AND a.status = 'accepted') AS accepted
      FROM amb_campuses c`).all()).results;
    const acc = (await env.DB.prepare("SELECT campus, COUNT(*) AS n FROM amb_apps WHERE status = 'accepted' GROUP BY campus").all()).results;
    const campuses = {};
    for (const r of acc) campuses[r.campus] = { open: true, spots: AMB.spots, accepted: r.n };
    for (const r of rows) campuses[r.campus] = { open: Boolean(r.open), spots: r.spots, accepted: r.accepted };
    return json({ campuses, defaults: { open: true, spots: AMB.spots }, videoUpload: Boolean(env.AMB_VIDEOS), videoMB: AMB.videoMB }, 200, cors);
  }
  if (path === "/apply" && method === "POST") return ambApply(request, env, cors, ctx);
  if (path === "/nominate" && method === "POST") return ambNominate(request, env, cors, ctx);
  const up = /^\/video\/([a-f0-9]{32})$/.exec(path);
  if (up && method === "PUT") return ambUpload(request, env, url, up[1], cors);
  if (path.startsWith("/admin")) {
    if (!hasKey(request, env)) return json({ error: "Not authorized." }, 401, cors);
    return ambAdmin(request, env, path.slice("/admin".length) || "/", cors);
  }
  return json({ error: "Not found." }, 404, cors);
}

const ambId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
const ambEmailOK = e => Boolean(e && /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e));
const ambUploadToken = async (env, id) => (await sha256(`amb-upload|${id}|${env.REWARDS_PEPPER || "gradway"}`)).slice(0, 32);

async function ambLimit(request, env, what) {
  try { return await underLimit(request, env, what, AMB.perDay); } catch { return true; } // pl_limits not set up: no limit
}

async function ambBody(request, max) {
  const text = await request.text();
  if (text.length > max) return null;
  try { return JSON.parse(text); } catch { return null; }
}

async function ambApply(request, env, cors, ctx) {
  const e = await ambBody(request, 12000);
  if (!e) return json({ error: "Something was wrong with the form. Please try again." }, 400, cors);
  if (e.website) return json({ ok: true, id: ambId() }, 200, cors); // the hidden field only bots fill in
  const name = str(e.name, 100), email = str(e.email, 160)?.toLowerCase(), campus = str(e.campus, 160);
  if (!name || !ambEmailOK(email) || !campus) return json({ error: "Your name, email and campus are required." }, 400, cors);
  if (e.adult !== true) return json({ error: "Ambassadors need to be 18 or older." }, 400, cors);
  let video = str(e.videoURL, 500), portfolio = str(e.portfolio, 500);
  if (video && !/^https:\/\/[^\s]+$/i.test(video)) return json({ error: "The video link should start with https://" }, 400, cors);
  if (portfolio && !/^https:\/\/[^\s]+$/i.test(portfolio)) return json({ error: "The link to your work should start with https://" }, 400, cors);
  const interests = Array.isArray(e.interests) ? [...new Set(e.interests.filter(i => AMB.interests[i]))] : [];
  if (!interests.length) return json({ error: "Pick at least one: content creation, social media, marketing, branding, video or writing." }, 400, cors);
  if (!await ambLimit(request, env, "amb")) return json({ error: "Too many applications from here today. Please try again tomorrow." }, 429, cors);
  const nominated = await env.DB.prepare("SELECT 1 FROM amb_noms WHERE nominee_email = ?1 AND campus = ?2 AND status != 'removed' LIMIT 1").bind(email, campus).first();
  const a = {
    campus, listed: e.listed === false ? 0 : 1, city: str(e.city, 120), name, email,
    year: AMB.years[e.year] != null ? e.year : null, major: str(e.major, 120),
    orgs: Array.isArray(e.orgs) ? e.orgs.filter(o => AMB.orgs[o]).slice(0, 10) : [], leader: e.leader ? 1 : 0,
    hours: AMB.hours[e.hours] != null ? e.hours : null, reach: AMB.reach[e.reach] != null ? e.reach : null,
    socials: str(e.socials, 300), interests, portfolio, why: str(e.why, 1500), idea: str(e.idea, 1500), uses: e.uses ? 1 : 0,
    video_url: video, video_key: null, src: str(e.src, 40), nominated: nominated ? 1 : 0
  };
  if (e.willUpload && env.AMB_VIDEOS) a.video_key = "pending"; // counts toward the score once the upload lands; cleared if it never does
  const now = new Date().toISOString();
  const prior = await env.DB.prepare("SELECT id, video_key, video_url, status FROM amb_apps WHERE email = ?1 AND campus = ?2").bind(email, campus).first();
  const id = prior?.id || ambId();
  // Sending the form again without a video keeps the one already sent.
  if (prior?.video_key && prior.video_key !== "pending" && !a.video_key) a.video_key = prior.video_key;
  if (prior?.video_url && !a.video_url && !a.video_key) a.video_url = prior.video_url;
  const { score, parts } = ambScore(a);
  await env.DB.prepare(`INSERT INTO amb_apps (id, created, updated, campus, listed, city, name, email, year, major, orgs, leader, hours, reach, socials, why, idea, uses,
      video_url, video_key, src, nominated, score, parts, interests, portfolio) VALUES (?1, ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25)
    ON CONFLICT(email, campus) DO UPDATE SET updated = ?2, listed = ?4, city = ?5, name = ?6, year = ?8, major = ?9, orgs = ?10, leader = ?11, hours = ?12, reach = ?13,
      socials = ?14, why = ?15, idea = ?16, uses = ?17, video_url = ?18, video_key = ?19, nominated = ?21, score = ?22, parts = ?23, interests = ?24, portfolio = ?25`)
    .bind(id, now, campus, a.listed, a.city, name, email, a.year, a.major, JSON.stringify(a.orgs), a.leader, a.hours, a.reach, a.socials, a.why, a.idea, a.uses,
      a.video_url, a.video_key, a.src, a.nominated, score, JSON.stringify(parts), JSON.stringify(interests), portfolio).run();
  if (!prior) ctx?.waitUntil(ambMail(env, {
    to: env.AMB_NOTIFY || AMB.notify, subject: `New ambassador application: ${name}, ${campus} (${score})`,
    text: `${name} applied to be a GradWay Campus Ambassador at ${campus}${a.listed ? "" : " (not on GradWay yet)"}.\nStarting score: ${score}/100${a.nominated ? " · nominated by student government" : ""}\n\nReview it on ambassadors-admin.html.`
  }));
  if (!prior) ctx?.waitUntil(ambMail(env, {
    to: email, subject: "We got your GradWay Campus Ambassador application",
    text: `Hi ${name.split(" ")[0]},\n\nThanks for applying to be a GradWay Campus Ambassador at ${campus}. We read every application and reply within two weeks.\n\nQuestions? Reply to this email or write to ${AMB.notify}.\n\nTerence Williams\nFounder, GradWay · Oakland Software Co.`
  }));
  return json({ ok: true, id, updated: Boolean(prior), uploadToken: a.video_key === "pending" ? await ambUploadToken(env, id) : null }, 200, cors);
}

async function ambUpload(request, env, url, id, cors) {
  if (!env.AMB_VIDEOS) return json({ error: "Video uploads aren't turned on. Share a link instead." }, 503, cors);
  if (!sameSecret(url.searchParams.get("t") || "", await ambUploadToken(env, id))) return json({ error: "Not authorized." }, 401, cors);
  const row = await env.DB.prepare("SELECT updated, video_key FROM amb_apps WHERE id = ?1").bind(id).first();
  if (!row || row.video_key !== "pending" || Date.now() - Date.parse(row.updated) > 3_600_000) return json({ error: "This upload link has expired. Send the form again." }, 400, cors);
  const type = (request.headers.get("Content-Type") || "").split(";")[0];
  if (!/^video\/(mp4|quicktime|webm|x-m4v|3gpp)$/.test(type)) return json({ error: "Send an MP4, MOV or WebM video." }, 415, cors);
  const size = Number(request.headers.get("Content-Length") || 0);
  if (!size || size > AMB.videoMB * 1024 * 1024) return json({ error: `Videos can be up to ${AMB.videoMB} MB. Share a link instead.` }, 413, cors);
  const key = `apps/${id}`;
  await env.AMB_VIDEOS.put(key, request.body, { httpMetadata: { contentType: type } });
  await env.DB.prepare("UPDATE amb_apps SET video_key = ?2, video_type = ?3 WHERE id = ?1").bind(id, key, type).run();
  return json({ ok: true }, 200, cors);
}

async function ambNominate(request, env, cors, ctx) {
  const e = await ambBody(request, 6000);
  if (!e) return json({ error: "Something was wrong with the form. Please try again." }, 400, cors);
  if (e.website) return json({ ok: true }, 200, cors);
  const campus = str(e.campus, 160), byName = str(e.byName, 100), byEmail = str(e.byEmail, 160)?.toLowerCase();
  const nomName = str(e.nomineeName, 100), nomEmail = str(e.nomineeEmail, 160)?.toLowerCase();
  if (!campus || !byName || !ambEmailOK(byEmail) || !nomName || !ambEmailOK(nomEmail)) return json({ error: "Fill in your name and email and the student's name and email." }, 400, cors);
  if (!await ambLimit(request, env, "amb-nom")) return json({ error: "Too many nominations from here today. Please try again tomorrow." }, 429, cors);
  await env.DB.prepare(`INSERT INTO amb_noms (id, created, campus, by_name, by_role, by_email, nominee_name, nominee_email, reason) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`)
    .bind(ambId(), new Date().toISOString(), campus, byName, str(e.byRole, 100), byEmail, nomName, nomEmail, str(e.reason, 1000)).run();
  // An application that's already in gets the nomination now.
  const app = await env.DB.prepare("SELECT * FROM amb_apps WHERE email = ?1 AND campus = ?2").bind(nomEmail, campus).first();
  if (app && !app.nominated) await ambRescore(env, { ...app, nominated: 1 });
  ctx?.waitUntil(ambMail(env, {
    to: env.AMB_NOTIFY || AMB.notify, subject: `Ambassador nomination: ${nomName}, ${campus}`,
    text: `${byName}${str(e.byRole, 100) ? ` (${str(e.byRole, 100)})` : ""} nominated ${nomName} <${nomEmail}> to be a GradWay Campus Ambassador at ${campus}.${app ? "\nThey've already applied." : "\nThey haven't applied yet."}`
  }));
  return json({ ok: true }, 200, cors);
}

async function ambRescore(env, app) {
  const list = v => { try { return JSON.parse(v || "[]"); } catch { return []; } };
  const a = { ...app, orgs: list(app.orgs), interests: list(app.interests) };
  const { score, parts } = ambScore(a);
  await env.DB.prepare("UPDATE amb_apps SET nominated = ?2, score = ?3, parts = ?4, video_key = ?5 WHERE id = ?1")
    .bind(app.id, a.nominated ? 1 : 0, score, JSON.stringify(parts), app.video_key ?? null).run();
}

async function ambAdmin(request, env, path, cors) {
  const method = request.method;
  if (path === "/" && method === "GET") {
    // Uploads that never arrived stop counting toward the score.
    const stale = (await env.DB.prepare("SELECT * FROM amb_apps WHERE video_key = 'pending' AND updated < ?1").bind(new Date(Date.now() - 3_600_000).toISOString()).all()).results;
    for (const app of stale) await ambRescore(env, { ...app, video_key: null });
    const [apps, campuses, noms] = await Promise.all([
      env.DB.prepare("SELECT * FROM amb_apps ORDER BY created DESC LIMIT 3000").all(),
      env.DB.prepare("SELECT * FROM amb_campuses").all(),
      env.DB.prepare("SELECT * FROM amb_noms ORDER BY created DESC LIMIT 1000").all()
    ]);
    return json({ apps: apps.results, campuses: campuses.results, noms: noms.results, defaults: { spots: AMB.spots }, videoUpload: Boolean(env.AMB_VIDEOS) }, 200, cors);
  }
  const appM = /^\/app\/([a-f0-9]{32})$/.exec(path);
  if (appM && method === "POST") {
    const e = await ambBody(request, 6000) || {};
    const row = await env.DB.prepare("SELECT status FROM amb_apps WHERE id = ?1").bind(appM[1]).first();
    if (!row) return json({ error: "Not found." }, 404, cors);
    const status = AMB.statuses.includes(e.status) ? e.status : row.status;
    const decided = ["accepted", "declined", "waitlist"].includes(status) && status !== row.status ? new Date().toISOString() : null;
    await env.DB.prepare(`UPDATE amb_apps SET status = ?2, stars = CASE WHEN ?3 IS NULL THEN stars WHEN ?3 = 0 THEN NULL ELSE ?3 END,
        notes = CASE WHEN ?4 IS NULL THEN notes ELSE ?4 END, decided = COALESCE(?5, decided) WHERE id = ?1`)
      .bind(appM[1], status, e.stars === undefined ? null : int(e.stars, 0, 5), typeof e.notes === "string" ? e.notes.slice(0, 4000) : null, decided).run();
    return json({ ok: true }, 200, cors);
  }
  if (appM && method === "DELETE") {
    const row = await env.DB.prepare("SELECT video_key FROM amb_apps WHERE id = ?1").bind(appM[1]).first();
    if (row?.video_key && row.video_key !== "pending" && env.AMB_VIDEOS) await env.AMB_VIDEOS.delete(row.video_key);
    await env.DB.prepare("DELETE FROM amb_apps WHERE id = ?1").bind(appM[1]).run();
    return json({ ok: true }, 200, cors);
  }
  const vidM = /^\/video\/([a-f0-9]{32})$/.exec(path);
  if (vidM) {
    const row = await env.DB.prepare("SELECT * FROM amb_apps WHERE id = ?1").bind(vidM[1]).first();
    if (!row?.video_key || row.video_key === "pending" || !env.AMB_VIDEOS) return json({ error: "No video." }, 404, cors);
    if (method === "DELETE") {
      await env.AMB_VIDEOS.delete(row.video_key);
      await env.DB.prepare("UPDATE amb_apps SET video_key = NULL, video_type = NULL WHERE id = ?1").bind(row.id).run();
      return json({ ok: true }, 200, cors);
    }
    const obj = await env.AMB_VIDEOS.get(row.video_key);
    if (!obj) return json({ error: "No video." }, 404, cors);
    return new Response(obj.body, { headers: { ...cors, "Content-Type": row.video_type || "video/mp4", "Cache-Control": "no-store" } });
  }
  if (path === "/campus" && method === "POST") {
    const e = await ambBody(request, 4000) || {};
    const campus = str(e.campus, 160);
    if (!campus) return json({ error: "Which campus?" }, 400, cors);
    await env.DB.prepare(`INSERT INTO amb_campuses (campus, open, spots, sga_name, sga_email, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
      ON CONFLICT(campus) DO UPDATE SET open = ?2, spots = ?3, sga_name = ?4, sga_email = ?5, note = ?6`)
      .bind(campus, e.open === false ? 0 : 1, int(e.spots, 0, 50) ?? AMB.spots, str(e.sgaName, 160), str(e.sgaEmail, 160), str(e.note, 1000)).run();
    return json({ ok: true }, 200, cors);
  }
  const nomM = /^\/nom\/([a-f0-9]{32})$/.exec(path);
  if (nomM && method === "POST") {
    const e = await ambBody(request, 1000) || {};
    const status = ["new", "contacted", "removed"].includes(e.status) ? e.status : "new";
    await env.DB.prepare("UPDATE amb_noms SET status = ?2 WHERE id = ?1").bind(nomM[1], status).run();
    if (status === "removed") {
      const nom = await env.DB.prepare("SELECT campus, nominee_email FROM amb_noms WHERE id = ?1").bind(nomM[1]).first();
      const others = nom && await env.DB.prepare("SELECT 1 FROM amb_noms WHERE nominee_email = ?1 AND campus = ?2 AND status != 'removed' LIMIT 1").bind(nom.nominee_email, nom.campus).first();
      const app = nom && !others && await env.DB.prepare("SELECT * FROM amb_apps WHERE email = ?1 AND campus = ?2").bind(nom.nominee_email, nom.campus).first();
      if (app) await ambRescore(env, { ...app, nominated: 0 });
    }
    return json({ ok: true }, 200, cors);
  }
  return json({ error: "Not found." }, 404, cors);
}

/** Email through Resend when it's set up (the same sender as Rewards); otherwise nothing is sent. */
async function ambMail(env, { to, subject, text }) {
  if (!env.RESEND_API_KEY || !env.REWARDS_FROM) return;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.REWARDS_FROM, to: [to], reply_to: AMB.notify, subject, text })
    });
  } catch (error) { console.error("amb mail", error); }
}

/** Once a day: applications declined over a year ago, and their videos, are deleted. */
async function ambCleanup(env) {
  await ambTables(env);
  const cutoff = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const old = (await env.DB.prepare("SELECT id, video_key FROM amb_apps WHERE status = 'declined' AND decided < ?1").bind(cutoff).all()).results;
  for (const r of old) if (r.video_key && r.video_key !== "pending" && env.AMB_VIDEOS) await env.AMB_VIDEOS.delete(r.video_key);
  await env.DB.prepare("DELETE FROM amb_apps WHERE status = 'declined' AND decided < ?1").bind(cutoff).run();
  await env.DB.prepare("DELETE FROM amb_noms WHERE created < ?1").bind(new Date(Date.now() - 730 * 86_400_000).toISOString()).run();
}
