// "Create your own tour": the parts that aren't screens. Ordering, sharing and Google Maps links.
// A tour is { id, name, campus, mode: "walk" | "drive", stops: [{ name, lat, lng }], visited: [names], created, updated }.
// Walking tours are for campus; driving tours reach across town (restaurants, stadiums, weekend events).

import { distanceMeters } from "./data.js";

export const newTourId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Walking distance along paths is about 25% longer than a straight line. */
export const PATH_FACTOR = 1.25;
export const walkMinutesFor = meters => Math.max(1, Math.ceil(meters / 80));
/** Town roads are about 35% longer than a straight line; about 24 km/h with lights and stop signs. */
export const ROAD_FACTOR = 1.35;
export const driveMinutesFor = meters => Math.max(1, Math.ceil(meters / 400));
export const tourMode = tour => (tour?.mode === "drive" ? "drive" : "walk");

/** Total length of an open path through the stops in this order (straight lines). */
const pathLength = stops => stops.slice(1).reduce((sum, stop, i) => sum + distanceMeters(stops[i], stop), 0);

/**
 * The shortest order that starts at the first stop: nearest neighbor, then 2-opt swaps
 * until nothing improves. Fine for the 2 to 25 stops a tour has.
 */
export function bestOrder(stops) {
  if (stops.length < 4) return stops.length === 3 ? bestOfThree(stops) : [...stops];
  const rest = stops.slice(1);
  const order = [stops[0]];
  while (rest.length) {
    const last = order[order.length - 1];
    let best = 0;
    for (let i = 1; i < rest.length; i++) if (distanceMeters(last, rest[i]) < distanceMeters(last, rest[best])) best = i;
    order.push(rest.splice(best, 1)[0]);
  }
  let improved = true;
  for (let round = 0; improved && round < 50; round++) {
    improved = false;
    for (let i = 1; i < order.length - 1; i++) {
      for (let k = i + 1; k < order.length; k++) {
        const candidate = [...order.slice(0, i), ...order.slice(i, k + 1).reverse(), ...order.slice(k + 1)];
        if (pathLength(candidate) + 0.5 < pathLength(order)) { order.splice(0, order.length, ...candidate); improved = true; }
      }
    }
  }
  return order;
}
function bestOfThree([a, b, c]) {
  return distanceMeters(a, b) + distanceMeters(b, c) <= distanceMeters(a, c) + distanceMeters(c, b) ? [a, b, c] : [a, c, b];
}

// MARK: - Sharing

/**
 * A tour in a link: "Name~lat,lng,Stop~lat,lng,Stop…", URL-safe. Names are what the person
 * picked (campus building names), so the link stays readable and short.
 */
export function encodeTour(tour) {
  const parts = [tour.name, ...tour.stops.map(s => `${s.lat.toFixed(5)},${s.lng.toFixed(5)},${s.name}`)];
  return parts.map(p => encodeURIComponent(String(p).replace(/~/g, "-"))).join("~");
}

export function decodeTour(text) {
  try {
    const [name, ...rest] = String(text).split("~").map(decodeURIComponent);
    const stops = rest.map(part => {
      const [lat, lng, ...words] = part.split(",");
      return { lat: Number(lat), lng: Number(lng), name: words.join(",").slice(0, 120) };
    }).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng) && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180 && s.name);
    if (!stops.length || stops.length > 40) return null;
    return { name: (name || "Shared tour").slice(0, 80), stops };
  } catch {
    return null;
  }
}

/**
 * Google Maps walking directions through the stops. Google allows 3 stops in between on phone
 * browsers and 9 elsewhere, so longer tours are split into parts that continue from the last stop.
 * Returns [{ label, url }].
 */
export function googleMapsLinks(stops, { mobile = true, mode = "walking" } = {}) {
  if (!stops.length) return [];
  const perLink = (mobile ? 3 : 9) + 2;
  const at = s => `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
  if (stops.length === 1) return [{ label: stops[0].name, url: `https://www.google.com/maps/dir/?api=1&destination=${at(stops[0])}&travelmode=${mode}` }];
  const links = [];
  for (let start = 0; start < stops.length - 1; start += perLink - 1) {
    const part = stops.slice(start, start + perLink);
    const params = new URLSearchParams({ api: "1", origin: at(part[0]), destination: at(part[part.length - 1]), travelmode: mode });
    if (part.length > 2) params.set("waypoints", part.slice(1, -1).map(at).join("|"));
    links.push({ label: `Stops ${start + 1}–${start + part.length}`, url: `https://www.google.com/maps/dir/?${params}` });
  }
  return links;
}
