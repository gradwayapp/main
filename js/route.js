// Walking and driving routes from the user's location, using the free
// routing servers openstreetmap.org itself uses (OSRM first, Valhalla if that
// fails; the OSRM demo server as a last resort for driving). No API key.
//
// Stored routes, so each trip is worked out once:
//  1. This device keeps its last 60 routes for a week (a start within about 10 m counts as the same trip).
//  2. With config.routeCacheURL (the GradWay Worker), routes come through Cloudflare's edge, where
//     a trip anyone has taken is already stored. If the Worker can't answer, the routing servers are asked directly.

function timeoutSignal(parent, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
  parent?.addEventListener("abort", () => controller.abort(parent.reason), { once: true });
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

async function osrmRoute(baseURL, from, to, signal) {
  const coords = `${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}`;
  // Each server has one profile (foot or car); OSRM still expects a profile name in the path.
  const url = `${baseURL}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=true`;
  const t = timeoutSignal(signal, 9000);
  try {
    const response = await fetch(url, { signal: t.signal });
    if (!response.ok) throw new Error(`OSRM ${response.status}`);
    const json = await response.json();
    const route = json.routes?.[0];
    if (json.code !== "Ok" || !route?.geometry?.coordinates?.length) throw new Error(`OSRM ${json.code || "no route"}`);
    return { coordinates: route.geometry.coordinates, meters: route.distance, seconds: route.duration, steps: osrmSteps(route) };
  } finally {
    t.done();
  }
}

// MARK: Turn-by-turn steps, one shape for both servers:
// { type: "depart" | "turn" | "keep" | "continue" | "roundabout" | "uturn" | "arrive",
//   modifier: "left" | "slight left" | "sharp left" | "right" | ... | "straight" | null,
//   name, location: [lng, lat], meters (to the next step), text }

const CARDINALS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const cardinal = bearing => CARDINALS[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
const onto = name => (name ? ` onto ${name}` : "");

function osrmSteps(route) {
  const raw = (route.legs || []).flatMap(leg => leg.steps || []);
  if (!raw.length) return [];
  return raw.map((step, i) => {
    const m = step.maneuver || {};
    const name = (step.name || "").trim();
    const modifier = m.modifier || null;
    let type = "turn", text;
    switch (m.type) {
      case "depart":
        type = "depart";
        text = `Head ${cardinal(m.bearing_after || 0)}${name ? ` on ${name}` : ""}`;
        break;
      case "arrive":
        type = "arrive";
        text = "Arrive at your destination";
        break;
      case "roundabout": case "rotary": case "exit roundabout": case "exit rotary":
        type = "roundabout";
        text = `At the roundabout, take the ${ordinal(m.exit || 1)} exit${onto(name)}`;
        break;
      case "fork": case "merge": case "on ramp": case "off ramp":
        type = "keep";
        text = `Keep ${modifier?.includes("left") ? "left" : modifier?.includes("right") ? "right" : "straight"}${onto(name)}`;
        break;
      case "end of road":
        text = `At the end, turn ${modifier?.includes("left") ? "left" : "right"}${onto(name)}`;
        break;
      case "continue": case "new name":
        if (!modifier || modifier === "straight") { type = "continue"; text = `Continue${name ? ` onto ${name}` : " straight"}`; break; }
        // falls through: a "continue" with a real bend reads as a turn
      default:
        if (modifier === "uturn") { type = "uturn"; text = "Turn around"; break; }
        if (modifier === "straight") { type = "continue"; text = `Continue straight${onto(name)}`; break; }
        text = `${turnWord(modifier)}${onto(name)}`;
    }
    return { type, modifier, name, location: m.location, meters: step.distance || 0, text };
  }).filter((s, i, all) => !(s.type === "continue" && i > 0 && i < all.length - 1 && s.meters < 8));
}

const ordinal = n => ["first", "second", "third", "fourth", "fifth", "sixth"][n - 1] || `${n}th`;
function turnWord(modifier) {
  if (!modifier) return "Continue";
  if (modifier.startsWith("slight")) return `Bear ${modifier.split(" ")[1]}`;
  if (modifier.startsWith("sharp")) return `Turn sharp ${modifier.split(" ")[1]}`;
  return `Turn ${modifier}`;
}

// Valhalla maneuver types → the shared shape.
const VALHALLA_TYPES = {
  1: ["depart"], 2: ["depart"], 3: ["depart"], 4: ["arrive"], 5: ["arrive"], 6: ["arrive"],
  7: ["continue", "straight"], 8: ["continue", "straight"], 9: ["turn", "slight right"], 10: ["turn", "right"], 11: ["turn", "sharp right"],
  12: ["uturn", "uturn"], 13: ["uturn", "uturn"], 14: ["turn", "sharp left"], 15: ["turn", "left"], 16: ["turn", "slight left"],
  17: ["continue", "straight"], 18: ["keep", "slight right"], 19: ["keep", "slight left"], 20: ["keep", "slight right"], 21: ["keep", "slight left"],
  22: ["continue", "straight"], 23: ["keep", "straight"], 24: ["keep", "slight right"], 25: ["keep", "slight left"],
  26: ["roundabout", "right"], 27: ["roundabout", "right"], 37: ["keep", "slight right"], 38: ["keep", "slight left"]
};

function valhallaSteps(leg, coordinates) {
  return (leg.maneuvers || []).map(m => {
    const [type, modifier = null] = VALHALLA_TYPES[m.type] || ["turn", null];
    const name = (m.street_names || [])[0] || "";
    const text = String(m.instruction || "").replace(/\.$/, "") || (type === "arrive" ? "Arrive at your destination" : "Continue");
    return { type, modifier, name, location: coordinates[Math.min(m.begin_shape_index || 0, coordinates.length - 1)], meters: (m.length || 0) * 1000, text };
  });
}

/** Valhalla returns its line as an encoded polyline with 6 decimal places. */
function decodePolyline6(encoded) {
  const coordinates = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const axis of [0, 1]) {
      let result = 0, shift = 0, byte;
      do { byte = encoded.charCodeAt(index++) - 63; result |= (byte & 0x1f) << shift; shift += 5; } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (axis === 0) lat += delta; else lng += delta;
    }
    coordinates.push([lng / 1e6, lat / 1e6]);
  }
  return coordinates;
}

async function valhallaRoute(config, costing, from, to, signal, costingOptions = null) {
  const request = {
    locations: [{ lat: from.lat, lon: from.lng }, { lat: to.lat, lon: to.lng }],
    costing,
    ...(costingOptions ? { costing_options: { [costing]: costingOptions } } : {}),
    directions_type: "maneuvers",
    units: "kilometers"
  };
  const t = timeoutSignal(signal, 9000);
  try {
    const response = await fetch(`${config.valhallaURL}/route?json=${encodeURIComponent(JSON.stringify(request))}`, { signal: t.signal });
    if (!response.ok) throw new Error(`Valhalla ${response.status}`);
    const json = await response.json();
    const trip = json.trip;
    if (!trip?.legs?.[0]?.shape) throw new Error("Valhalla: no route");
    const coordinates = decodePolyline6(trip.legs[0].shape);
    return { coordinates, meters: trip.summary.length * 1000, seconds: trip.summary.time, steps: valhallaSteps(trip.legs[0], coordinates) };
  } finally {
    t.done();
  }
}

// MARK: - Routes kept on this device

const ROUTE_KEY = "gradway.routes";
const ROUTE_MAX = 60;
const ROUTE_TTL = 7 * 86_400_000;
let routeMemory = null;

function loadRoutes() {
  if (routeMemory) return routeMemory;
  try { routeMemory = new Map(Object.entries(JSON.parse(localStorage.getItem(ROUTE_KEY)) || {})); } catch { routeMemory = new Map(); }
  return routeMemory;
}
function saveRoutes() {
  try { localStorage.setItem(ROUTE_KEY, JSON.stringify(Object.fromEntries(routeMemory))); }
  catch { // storage full: keep the newer half
    [...routeMemory.keys()].slice(0, Math.floor(routeMemory.size / 2)).forEach(k => routeMemory.delete(k));
    try { localStorage.setItem(ROUTE_KEY, JSON.stringify(Object.fromEntries(routeMemory))); } catch { /* memory only */ }
  }
}
const routeKey = (mode, stepFree, from, to) =>
  `${mode}|${stepFree ? 1 : 0}|${from.lat.toFixed(4)},${from.lng.toFixed(4)}|${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;

function storedRoute(key) {
  const routes = loadRoutes();
  const hit = routes.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ROUTE_TTL) { routes.delete(key); return null; }
  return hit.route;
}
function storeRoute(key, route) {
  const routes = loadRoutes();
  routes.delete(key); // newest last
  routes.set(key, { at: Date.now(), route });
  while (routes.size > ROUTE_MAX) routes.delete(routes.keys().next().value);
  saveRoutes();
}
/** Forget stored routes (for testing, or after a campus's paths change). */
export function clearStoredRoutes() { routeMemory = new Map(); try { localStorage.removeItem(ROUTE_KEY); } catch {} }

/**
 * mode: "walk" | "bike" | "drive". With `stepFree` (walking), Valhalla's wheelchair profile
 * avoids steps and stairs; if it can't route, the standard walking route comes back with
 * `stepFree: false` so the card can say so.
 * Returns { coordinates: [[lng, lat], ...], meters, seconds, steps, stepFree }, or throws when no server can route.
 */
export async function travelRoute(config, mode, from, to, signal, { stepFree = false, fresh = false, moving = false } = {}) {
  const key = routeKey(mode, stepFree, from, to);
  // A drive that starts parked (no heading yet) never opens with "Turn around": see trimStartUturns.
  const tidy = route => (mode === "drive" && !moving ? trimStartSpurs(trimStartUturns(route)) : route);
  const kept = !fresh && storedRoute(key);
  if (kept) return { ...tidy(kept), stored: true };
  const route = await findRoute(config, mode, from, to, signal, stepFree);
  // A step-free request that fell back to the standard route isn't kept, so it's tried again next time.
  if (!(stepFree && !route.stepFree)) storeRoute(key, route);
  return tidy(route);
}

// MARK: - Starting a drive from a parking space
// The routing servers don't know which way a parked car faces, so a start in a parking lot often snaps to the
// wrong side of an aisle or road: the route drives a few yards the wrong way, says "Turn around" (sometimes twice),
// and comes back. From a standstill the driver can simply pull out the other way, so those out-and-back legs near
// the start are cut. Reroutes while moving keep them: a car already rolling does have a direction.

const START_UTURN_METERS = 250;
const meterDist = (a, b) => {
  const k = Math.cos(((a[1] + b[1]) / 2) * Math.PI / 180);
  return Math.hypot((a[0] - b[0]) * 111320 * k, (a[1] - b[1]) * 111320);
};

/** Returns the route without out-and-back "Turn around" legs in its first 250 m (or the route itself). */
export function trimStartUturns(route) {
  let { coordinates, steps } = route;
  if (!coordinates?.length || !steps?.length) return route;
  let trimmed = false;
  for (let guard = 0; guard < 3; guard++) {
    // How far along the line each step starts.
    const along = [0];
    for (let i = 1; i < coordinates.length; i++) along.push(along[i - 1] + meterDist(coordinates[i - 1], coordinates[i]));
    const turnIndex = steps.findIndex(st => st.type === "uturn");
    if (turnIndex < 1) break;
    const turn = steps[turnIndex];
    if (!turn.location) break;
    // The point on the line where the U-turn happens.
    let u = 0, best = Infinity;
    coordinates.forEach((c, i) => { const d = meterDist(c, turn.location); if (d < best) { best = d; u = i; } });
    if (best > 25 || along[u] > START_UTURN_METERS) break;
    // After the U-turn, the line comes back past the start: pick up from where it's closest to it.
    const start = coordinates[0];
    let back = -1, near = Infinity;
    for (let i = u + 1; i < coordinates.length && along[i] - along[u] <= along[u] * 1.6 + 40; i++) {
      const d = meterDist(coordinates[i], start);
      if (d < near) { near = d; back = i; }
    }
    if (back < 0 || near > 40) break;
    const cut = along[back];
    const rest = coordinates.slice(back);
    // Steps between the U-turn and the pick-up point fall away with the leg they belonged to.
    const indexOf = loc => { let k = u, bd = Infinity; for (let i = u; i < coordinates.length; i++) { const d = meterDist(coordinates[i], loc); if (d < bd) { bd = d; k = i; } } return k; };
    const restSteps = steps.slice(turnIndex + 1).filter(st => !st.location || indexOf(st.location) >= back - 1);
    // The new first step: pull out toward where the route goes next.
    const ahead = rest.find(c => meterDist(c, rest[0]) > 12) || rest[rest.length - 1];
    const heading = (Math.atan2((ahead[0] - rest[0][0]) * Math.cos(rest[0][1] * Math.PI / 180), ahead[1] - rest[0][1]) * 180 / Math.PI + 360) % 360;
    const CARD = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(heading / 45) % 8];
    const first = restSteps[0];
    const road = turn.name || ""; // the road the U-turn came back along is the one you pull out on
    const depart = { type: "depart", modifier: null, name: road, location: rest[0], meters: first ? Math.max(0, meterDist(rest[0], first.location || rest[0])) : 0, text: `Head ${CARD}${road ? ` on ${road}` : ""}` };
    const total = along[along.length - 1] || 1;
    const share = Math.max(0, total - cut) / total;
    route = { ...route, coordinates: rest, steps: [depart, ...restSteps], meters: route.meters * share, seconds: route.seconds * share };
    ({ coordinates, steps } = route);
    trimmed = true;
  }
  return trimmed ? { ...route, trimmedStart: true } : route;
}

/**
 * The same clean-up by shape, for detours the routing service doesn't call a U-turn: near the start of a
 * drive, the line runs out a parking aisle or side street and comes straight back (or around a small block)
 * to where it was. Those spurs are cut, so the route leaves the lot the way a driver would. Only short
 * out-and-back shapes count (never a highway loop ramp), within the first 250 m.
 */
export function trimStartSpurs(route) {
  let { coordinates, steps } = route;
  if (!coordinates?.length || coordinates.length < 4) return route;
  let trimmed = false;
  for (let guard = 0; guard < 3; guard++) {
    const along = [0];
    for (let i = 1; i < coordinates.length; i++) along.push(along[i - 1] + meterDist(coordinates[i - 1], coordinates[i]));
    let from = -1, to = -1;
    for (let j = 2; j < coordinates.length && along[j] <= 700; j++) {
      for (let i = 0; i < j - 1 && along[i] <= START_UTURN_METERS; i++) {
        const loop = along[j] - along[i];
        if (loop < 70) break;
        if (meterDist(coordinates[i], coordinates[j]) > 15) continue;
        let reach = 0;
        for (let k = i + 1; k < j; k++) reach = Math.max(reach, meterDist(coordinates[i], coordinates[k]));
        if (reach <= 160 && loop <= reach * 2.6 + 40) { from = i; to = j; }
        break;
      }
    }
    if (to < 0) break;
    const atStart = along[from] < 30;
    const kept = atStart ? coordinates.slice(to) : [...coordinates.slice(0, from + 1), ...coordinates.slice(to)];
    const indexOf = loc => { let best = 0, bd = Infinity; coordinates.forEach((c, i) => { const d = meterDist(c, loc); if (d < bd) { bd = d; best = i; } }); return best; };
    let rest = steps.filter((st, n) => n === 0 || !st.location || (() => { const k = indexOf(st.location); return k <= from || k >= to - 1; })());
    if (atStart) {
      const ahead = kept.find(c => meterDist(c, kept[0]) > 12) || kept[kept.length - 1];
      const heading = (Math.atan2((ahead[0] - kept[0][0]) * Math.cos(kept[0][1] * Math.PI / 180), ahead[1] - kept[0][1]) * 180 / Math.PI + 360) % 360;
      const card = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][Math.round(heading / 45) % 8];
      let later = rest.slice(1).filter(st => st.type !== "uturn" || indexOf(st.location) >= to);
      // A turn right where the trimmed route now starts is just the way you pull out: fold it into "Head …".
      let road = rest[0]?.name || "";
      if (later[0] && later[0].type !== "arrive" && later[0].location && meterDist(later[0].location, kept[0]) < 20) { road = later[0].name || road; later = later.slice(1); }
      rest = [{ type: "depart", modifier: null, name: road, location: kept[0], meters: later[0]?.location ? meterDist(kept[0], later[0].location) : 0, text: `Head ${card}${road ? ` on ${road}` : ""}` }, ...later];
    } else {
      rest = rest.filter(st => st.type !== "uturn" || !st.location || indexOf(st.location) <= from || indexOf(st.location) >= to);
    }
    const total = along[along.length - 1] || 1, cut = along[to] - along[from];
    route = { ...route, coordinates: kept, steps: rest, meters: route.meters * Math.max(0, total - cut) / total, seconds: route.seconds * Math.max(0, total - cut) / total };
    ({ coordinates, steps } = route);
    trimmed = true;
  }
  return trimmed ? { ...route, trimmedStart: true } : route;
}

async function findRoute(config, mode, from, to, signal, stepFree) {
  if (mode === "walk" && stepFree && config.valhallaURL) {
    try {
      return { ...(await valhallaRoute(config, "pedestrian", from, to, signal, { type: "wheelchair", step_penalty: 1800 })), stepFree: true };
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn("GradWay: no step-free route; showing the standard walking route.", error?.message || error);
    }
  }
  const edge = config.routeCacheURL?.replace(/\/$/, "");
  const viaEdge = profile => edge && (() => osrmRoute(`${edge}/osrm/${profile}`, from, to, signal));
  const providers = (mode === "drive"
    ? [
        viaEdge("car"),
        config.osrmCarURL && (() => osrmRoute(config.osrmCarURL, from, to, signal)),
        config.valhallaURL && (() => valhallaRoute(config, "auto", from, to, signal)),
        config.osrmDemoURL && (() => osrmRoute(config.osrmDemoURL, from, to, signal))
      ]
    : mode === "bike"
    ? [
        viaEdge("bike"),
        config.osrmBikeURL && (() => osrmRoute(config.osrmBikeURL, from, to, signal)),
        config.valhallaURL && (() => valhallaRoute(config, "bicycle", from, to, signal, { bicycle_type: "hybrid", use_roads: 0.3, use_hills: 0.3 }))
      ]
    : [
        viaEdge("foot"),
        config.osrmFootURL && (() => osrmRoute(config.osrmFootURL, from, to, signal)),
        config.valhallaURL && (() => valhallaRoute(config, "pedestrian", from, to, signal))
      ]).filter(Boolean);
  let lastError = new Error("No routing server configured");
  for (const provider of providers) {
    try {
      return { ...(await provider()), stepFree: false };
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
      console.warn("GradWay: routing server failed, trying the next one.", error?.message || error);
    }
  }
  throw lastError;
}

/**
 * The closest point on a street a car can drive, for aiming Street View from
 * outside a building. Returns { lat, lng, meters } or null if none is close.
 */
export async function nearestStreet(config, point, signal) {
  const coords = `${point.lng.toFixed(6)},${point.lat.toFixed(6)}`;
  const edge = config.routeCacheURL?.replace(/\/$/, "");
  for (const base of [edge && `${edge}/osrm/car`, config.osrmCarURL, config.osrmDemoURL].filter(Boolean)) {
    const t = timeoutSignal(signal, 5000);
    try {
      const response = await fetch(`${base}/nearest/v1/driving/${coords}?number=1`, { signal: t.signal });
      if (!response.ok) continue;
      const json = await response.json();
      const hit = json.code === "Ok" && json.waypoints?.[0];
      if (!hit?.location) continue;
      return { lng: hit.location[0], lat: hit.location[1], meters: hit.distance };
    } catch (error) {
      if (signal?.aborted) throw error;
    } finally {
      t.done();
    }
  }
  return null;
}
