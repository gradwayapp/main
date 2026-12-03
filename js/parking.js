// Visitor and hourly parking: pay-by-phone zones (ParkMobile), garages and their rates, per campus.
// Data is data/parking.json, checked by hand against each parking office. GradWay never takes payments:
// "Pay with ParkMobile" hands off to ParkMobile, where the person enters the zone posted in their lot.

let cache = null;

/** This campus's parking info, or null. Loads the file once. */
export async function loadParking(campusName, url = "data/parking.json") {
  if (!cache) {
    cache = fetch(url, { cache: "no-cache" }).then(r => (r.ok ? r.json() : { campuses: {} })).catch(() => ({ campuses: {} }));
  }
  return (await cache).campuses?.[campusName] || null;
}

/** Parking info already loaded for this campus (no waiting), or undefined if it hasn't loaded yet. */
let ready = {};
export function parkingNow(campusName) { return ready[campusName]; }
export async function warmParking(campusName, url) {
  const info = await loadParking(campusName, url);
  ready[campusName] = info;
  return info;
}

const minutesOf = hhmm => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const clock = minutes => {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};

/** Is it peak time on campus right now? Uses the campus's time zone, not the phone's. */
export function peakNow(info, now = new Date()) {
  if (!info?.peak) return null;
  let hour = now.getHours(), minute = now.getMinutes();
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: info.tz || undefined, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map(p => [p.type, p.value]));
    hour = +parts.hour % 24; minute = +parts.minute;
  } catch { /* phone time */ }
  const t = hour * 60 + minute;
  return { peak: t >= minutesOf(info.peak.from) && t < minutesOf(info.peak.to), time: clock(t), from: clock(minutesOf(info.peak.from)), to: clock(minutesOf(info.peak.to)) };
}

/** A parking place on the map: is it one of the campus's garages, or a lot where pay-by-phone applies? */
export function garageFor(info, name) {
  if (!info?.garages || !name) return null;
  const n = String(name).toLowerCase();
  return info.garages.find(g => {
    const words = g.name.toLowerCase().replace(/\bgarage\b/, "").trim();
    return n.includes(words) || words.includes(n.replace(/\b(parking )?garage\b/, "").trim() || "\u0000");
  }) || null;
}

/** A lot, garage or parking result (not a city park). */
export const isParkingPlace = item => item?.categoryKey === "parking" || /parking|garage/i.test(`${item?.kind || ""} ${item?.name || ""}`);
