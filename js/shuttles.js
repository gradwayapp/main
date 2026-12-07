// Live campus buses on the map, for campuses whose bus system publishes GTFS Realtime (data/shuttles.json).
// Positions come through GradWay's Worker (/shuttles/vehicles), which reads the feed and keeps it 10 seconds;
// GradWay asks every 15 seconds, only while the map is open, the page is visible and "Live buses" is on.

let configPromise = null;
export function loadShuttleConfig(url = "data/shuttles.json") {
  return (configPromise ||= fetch(url, { cache: "no-cache" }).then(r => (r.ok ? r.json() : {})).catch(() => ({})));
}
export async function shuttleSystemFor(campusName) {
  return (await loadShuttleConfig()).campuses?.[campusName] || null;
}
const sourceQuery = system => (system.passio ? `passio=${encodeURIComponent(system.passio)}` : system.feed ? `feed=${encodeURIComponent(system.feed)}` : null);

const routeCache = new Map();
/** Route id -> { name, long, color, text } for a system (asked once a session). */
export async function shuttleRoutes(base, system) {
  const q = sourceQuery(system);
  if (!q || !base) return new Map();
  if (!routeCache.has(q)) {
    routeCache.set(q, fetch(`${base}/shuttles/routes?${q}`).then(r => (r.ok ? r.json() : { routes: [] }))
      .then(j => new Map((j.routes || []).map(r => [r.id, r]))).catch(() => { routeCache.delete(q); return new Map(); }));
  }
  return routeCache.get(q);
}

/** The buses running now: [{ id, label, route, lat, lng, bearing, at, short, routeName, color, textColor }], or null if the feed didn't answer. */
export async function shuttleVehicles(base, system, signal) {
  const q = sourceQuery(system);
  if (!q || !base) return null;
  const [response, routes] = await Promise.all([fetch(`${base}/shuttles/vehicles?${q}`, { signal }), shuttleRoutes(base, system)]);
  if (!response.ok) return null;
  const { at, vehicles = [] } = await response.json();
  const now = Number.isFinite(at) ? at : Date.now() / 1000;
  // A bus that hasn't reported for 5 minutes is parked or off duty: leave it off the map.
  return vehicles.filter(v => !Number.isFinite(v.at) || now - v.at < 300).map(v => {
    const r = routes.get(v.route);
    const short = (r?.name || "").length <= 4 ? r?.name : (r?.name || "").split(/\s+/).map(w => w[0]).join("").slice(0, 3).toUpperCase();
    return { ...v, routeName: r?.name || r?.long || null, short: short || "", color: r?.color || null, textColor: r?.text || null };
  });
}

/** "12 s ago", "3 min ago". */
export function reportedAgo(at, now = Date.now() / 1000) {
  if (!Number.isFinite(at)) return null;
  const s = Math.max(0, Math.round(now - at));
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
}
