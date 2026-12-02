// GradWay Campus Insights: a Cloudflare Worker with a D1 database.
//   POST /e          one anonymous event from the GradWay site (no IP or identifier is stored)
//   GET  /insights   a campus's numbers for insights.html, with that campus's key
//   POST /lead       a message from partners.html (a university, business or investor)
//   GET  /leads      every message, newest first, with the admin key ("*")
//   POST /calendar            a student's class calendar feed: returns { id, token }
//   PUT/DELETE /calendar/:id  update or turn off that feed (with its token)
//   GET  /calendar/:id.ics    the feed itself, which Apple, Google and Outlook calendars subscribe to
//   GET  /osrm/:profile/...   walking, biking and driving routes, kept at Cloudflare's edge so each route is worked out once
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
      if (url.pathname.startsWith("/osrm/") && request.method === "GET") return await osrm(url, env, ctx, cors);
      return new Response("GradWay Insights", { status: 404, headers: cors });
    } catch (error) {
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
