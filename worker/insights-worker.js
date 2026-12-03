// GradWay Campus Insights: a Cloudflare Worker with a D1 database.
//   POST /e          one anonymous event from the GradWay site (no IP or identifier is stored)
//   GET  /insights   a campus's numbers for insights.html, with that campus's key
//   POST /lead       a message from partners.html (a university, business or investor)
//   GET  /leads      every message, newest first, with the admin key ("*")
//   POST /calendar            a student's class calendar feed: returns { id, token }
//   PUT/DELETE /calendar/:id  update or turn off that feed (with its token)
//   GET  /calendar/:id.ics    the feed itself, which Apple, Google and Outlook calendars subscribe to
//   GET  /osrm/:profile/...   walking, biking and driving routes, kept at Cloudflare's edge so each route is worked out once
//   /rewards/...              GradWay Rewards: school-email sign-in, the points ledger, trip checks, redeeming at the bookstore
//                             (tables in rewards.sql; see "GradWay Rewards" below and in README.md)
// Keys live in the KEYS secret as JSON: {"Mississippi State University": "long-random-key", "*": "admin-key"}.

const SMALL_GROUP = 10;   // destinations, grid squares and searches seen fewer times than this are left out
const CELL_LAT = 0.00135, CELL_LNG = 0.0016;
const TYPES = new Set(["visit", "route", "search", "place", "action", "nav"]);
const MODES = ["walk", "bike", "drive"];
const ACTIONS = new Set(["schedule-import", "leave-notify-on", "leave-calendar", "calendar-feed-on", "tour-finish", "route-preview", "street-view",
  "safety-open", "share-location", "map-place", "hours-lookup", "recenter", "sponsor-click", "alert-view", "alert-click"]);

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
      if (url.pathname.startsWith("/rewards/")) return await rewards(request, env, url, cors);
      if (url.pathname.startsWith("/osrm/") && request.method === "GET") return await osrm(url, env, ctx, cors);
      return new Response("GradWay Insights", { status: 404, headers: cors });
    } catch (error) {
      console.error(error);
      return json({ error: "Something went wrong." }, 500, cors);
    }
  }
};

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

const json = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const str = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const int = (v, min, max) => (Number.isFinite(+v) && v !== null && v !== "" ? Math.min(max, Math.max(min, Math.round(+v))) : null);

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
  await env.DB.prepare(`INSERT INTO events (day, hour, dow, campus, type, role, mode, meters, minutes, dest, kind, cell, on_campus, category, results, query, name, detail, is_returning, arrived, rerouted)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)`).bind(
    e.day, int(e.hour, 0, 23) ?? 0, int(e.dow, 0, 6) ?? 0, str(e.campus, 120), e.type,
    ["student", "visitor"].includes(e.role) ? e.role : "unknown",
    MODES.includes(e.mode) ? e.mode : null,
    int(e.meters, 0, 200_000), int(e.minutes, 0, 600), str(e.dest, 80), str(e.kind, 40),
    /^-?\d{1,6}:-?\d{1,6}$/.test(e.cell || "") ? e.cell : null, int(e.onCampus, 0, 1),
    str(e.category, 20), int(e.results, 0, 1000), e.type === "search" && +e.results === 0 ? str(e.query, 40)?.toLowerCase() ?? null : null,
    e.type === "place" ? str(e.name, 80) : e.type === "action" ? e.name : null,
    e.type === "action" && String(e.name).startsWith("alert") ? str(e.detail, 120) : null,
    int(e.returning, 0, 1),
    e.type === "nav" ? int(e.arrived, 0, 1) : null,
    e.type === "nav" ? int(e.rerouted, 0, 20) : null
  ).run();
  return new Response(null, { status: 204, headers: cors });
}

// MARK: - Insights

function authorized(request, env, campus) {
  let keys = {};
  try { keys = JSON.parse(env.KEYS || "{}"); } catch {}
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  return Boolean(given) && (given === keys["*"] || given === keys[campus]);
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
  const name = str(e?.name, 100), email = str(e?.email, 160), org = str(e?.organization, 160), message = str(e?.message, 3000);
  if (!name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Name and a valid email are required." }, 400, cors);
  await env.DB.prepare(`INSERT INTO leads (created, kind, name, email, organization, role, campus, students, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`).bind(
    new Date().toISOString(), LEAD_KINDS.includes(e.kind) ? e.kind : "other", name, email, org, str(e.role, 100), str(e.campus, 120), int(e.students, 0, 1_000_000), message
  ).run();
  return json({ ok: true }, 200, cors);
}

async function leads(request, env, cors) {
  let keys = {};
  try { keys = JSON.parse(env.KEYS || "{}"); } catch {}
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!given || given !== keys["*"]) return json({ error: "Not authorized." }, 401, cors);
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
  const id = randomHex(16), token = randomHex(24), now = new Date().toISOString();
  await env.DB.prepare("INSERT INTO calendars (id, token, campus, data, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?5)")
    .bind(id, await sha256(token), schedule.campus, JSON.stringify({ tz: schedule.tz, entries: schedule.entries }), now).run();
  return json({ id, token }, 200, cors);
}

async function owns(id, request, env) {
  const given = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const row = await env.DB.prepare("SELECT token FROM calendars WHERE id = ?1").bind(id).first();
  if (!row) return "missing";
  return given && row.token === (await sha256(given)) ? "yes" : "no";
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

async function osrm(url, env, ctx, cors) {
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
  let keys = {};
  try { keys = JSON.parse(env.KEYS || "{}"); } catch {}
  const given = bearer(request);
  return Boolean(given && keys["*"] && given === keys["*"]);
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
  const okKey = rwAdmin(request, env) || (key && s?.registerKeyHash && (await sha256(key)) === s.registerKeyHash);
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
