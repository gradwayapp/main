// Future student mode: picking the buildings for "Walk a day as a student", the day's timeline,
// and the visit plan (calendar file and share link). No DOM here; app.js draws the pages.
import { distanceMeters } from "./data.js";
import { PATH_FACTOR, walkMinutesFor } from "./tours.js";

/** The stops of a student's day, in order, with what happens there. */
export const DAY_STOPS = [
  { key: "home", label: "Your residence hall", time: "08:00", what: "Wake up", note: "Where you'll live. Ask on your tour which halls freshmen usually get." },
  { key: "dining", label: "Breakfast", time: "08:30", what: "Breakfast", note: "Most freshmen have a meal plan. The dining hall is where you'll see the same faces every day." },
  { key: "classes", label: "Morning class", time: "09:30", what: "Class", note: "A classroom building near the middle of campus. Your real schedule will spread across several." },
  { key: "union", label: "Lunch and friends", time: "12:00", what: "Lunch", note: "The student union: food, student organizations, and where people meet up between classes." },
  { key: "library", label: "Study time", time: "14:00", what: "Study", note: "Quiet floors, group rooms, printing, and help with research and writing." },
  { key: "rec", label: "Work out or play", time: "17:00", what: "Rec center", note: "Gym, intramural sports, classes. Usually included in student fees." }
];

const NAME = {
  home: /\b(residence|res\.?\s*hall|dorm(itory)?|village|apartments?|suites|housing|residential)\b/i,
  dining: /\b(dining|cafeteria|food (company|court|hall)|marketplace|refectory|mess hall|eatery|dining commons)\b/i,
  union: /\b(union|student (center|life center|activity center|services building)|university center|campus center)\b/i,
  rec: /\b(recreation|rec(reation)? center|fitness|wellness center|natatorium|activity center)\b/i,
  library: /\blibrary\b/i,
  admissions: /\b(admissions?|welcome center|visitors? center|enrollment)\b/i
};
const NOT_HOME = /\b(admin|administration|conference|clock|water|parking|garage|stadium|arena|field|hotel|inn|comfort|hampton|marriott|hilton|holiday|courtyard|motel|lodge)\b/i;
const CLASSY = /\b(hall|building|center|college|school|science|sciences|engineering|business|arts|humanities|classroom|academic|lecture|education)\b/i;
const NOT_CLASS = /\b(stadium|arena|field|parking|garage|chapel|church|house|museum|police|plant|warehouse|services|facilities|maintenance|apartments?|residence|village)\b/i;

/**
 * The buildings for the day: { home, dining, classes, union, library, rec, admissions }, each { name, lat, lng } or null.
 * `places` is the campus places file ({ landmarks, library, gym, food, … }); `chosen` holds the person's own picks by key
 * ("home": "Moseley Hall"); `inside` says whether a point is on campus; `center` is the campus center.
 */
export function pickDayStops({ places = {}, chosen = {}, inside = () => true, center }) {
  const pool = new Map();
  const add = (item, hint) => {
    if (!item?.name || !Number.isFinite(item.lat) || !Number.isFinite(item.lng) || !inside(item)) return;
    const key = item.name.toLowerCase();
    if (!pool.has(key)) pool.set(key, { name: item.name, lat: item.lat, lng: item.lng, hints: new Set() });
    if (hint) pool.get(key).hints.add(hint);
  };
  for (const l of places.landmarks || []) add(l, /dormitory|residence/i.test(l.kind || "") ? "home" : null);
  for (const l of places.library || []) add(l, "library");
  for (const l of places.gym || []) add(l, "rec");
  for (const l of places.food || []) if (/cafeteria|food court|dining/i.test(`${l.kind} ${l.name}`)) add(l, "dining");
  const all = [...pool.values()];
  const near = p => (center ? distanceMeters(p, center) : 0);
  const byName = name => all.find(p => p.name.toLowerCase() === String(name || "").toLowerCase());
  const best = (key, extra = () => true) => all.filter(p => (p.hints.has(key) || NAME[key].test(p.name)) && extra(p)).sort((a, b) => (b.hints.has(key) - a.hints.has(key)) || near(a) - near(b))[0] || null;

  const out = {};
  out.library = byName(chosen.library) || best("library");
  out.home = byName(chosen.home) || best("home", p => !NOT_HOME.test(p.name));
  out.dining = byName(chosen.dining) || best("dining");
  out.union = byName(chosen.union) || best("union");
  out.rec = byName(chosen.rec) || best("rec");
  out.admissions = byName(chosen.admissions) || best("admissions") || out.union || null;
  // A classroom building: near the library (the academic heart of most campuses), sounding academic, not one of the others.
  const taken = new Set(Object.values(out).filter(Boolean).map(p => p.name));
  const anchor = out.library || center;
  out.classes = byName(chosen.classes) || all
    .filter(p => !taken.has(p.name) && CLASSY.test(p.name) && !NOT_CLASS.test(p.name) && !Object.values(NAME).some(re => re.test(p.name)))
    .sort((a, b) => (anchor ? distanceMeters(a, anchor) - distanceMeters(b, anchor) : 0))[0] || null;
  for (const k of Object.keys(out)) if (out[k]) out[k] = { name: out[k].name, lat: out[k].lat, lng: out[k].lng };
  return out;
}

/** Walking minutes between two points, the same estimate the tours use. */
export const walkBetween = (a, b) => walkMinutesFor(distanceMeters(a, b) * PATH_FACTOR);

/** The day: the stops that were found, in order, with the walk from the one before, and the total walking. */
export function dayTimeline(stops) {
  const list = DAY_STOPS.filter(s => stops[s.key]).map(s => ({ ...s, place: stops[s.key] }));
  let total = 0;
  list.forEach((s, i) => { s.walk = i ? walkBetween(list[i - 1].place, s.place) : 0; total += s.walk; });
  const back = list.length > 1 && stops.home ? walkBetween(list[list.length - 1].place, stops.home) : 0;
  return { list, total: total + back, back };
}

// MARK: - Visit plan

/** { date: "2026-12-12", items: [{ label, time: "10:00" }], driving } with the times in order. */
export function cleanVisit(v = {}) {
  const items = (Array.isArray(v.items) ? v.items : [])
    .map(i => ({ label: String(i.label || "").trim().slice(0, 60), time: /^\d{2}:\d{2}$/.test(i.time) ? i.time : "" }))
    .filter(i => i.label);
  items.sort((a, b) => (a.time || "99") .localeCompare(b.time || "99"));
  return { date: /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : "", items, driving: v.driving !== false };
}

const minutes = t => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/**
 * When to arrive: 15 minutes before the first thing on the schedule, and when to be at the parking (or the
 * door) given the walk from parking. { arrive: "09:45", park: "09:35" } or null without a timed item.
 */
export function arrivalPlan(visit, walkFromParking = 0) {
  const first = cleanVisit(visit).items.find(i => i.time);
  if (!first) return null;
  const arrive = minutes(first.time) - 15;
  return { first, arrive: clock(arrive), park: clock(arrive - (walkFromParking || 0)) };
}

/** A visit in a link: #/visit?c=slug&d=2026-12-12&e=Information session@10:00|Campus tour@11:00 */
export function visitParams(campusSlug, visit) {
  const v = cleanVisit(visit);
  const p = new URLSearchParams({ c: campusSlug });
  if (v.date) p.set("d", v.date);
  if (v.items.length) p.set("e", v.items.map(i => `${i.label}@${i.time}`).join("|"));
  if (!v.driving) p.set("car", "0");
  return p;
}
export function visitFromParams(params) {
  return cleanVisit({
    date: params.get("d") || "",
    items: (params.get("e") || "").split("|").filter(Boolean).map(x => { const [label, time] = x.split("@"); return { label, time }; }),
    driving: params.get("car") !== "0"
  });
}

const icsText = s => String(s || "").replace(/[\\;,]/g, m => `\\${m}`).replace(/\n/g, "\\n");
/**
 * An .ics calendar file for the visit: one event per timed item, at the admissions building, each with a reminder
 * an hour before (and the first one a reminder when to leave), in the campus's time zone as floating local time.
 */
export function visitICS({ visit, campusName, where, link, leaveNote }) {
  const v = cleanVisit(visit);
  if (!v.date) return "";
  const day = v.date.replace(/-/g, "");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const events = v.items.filter(i => i.time).map((i, n) => {
    const start = minutes(i.time), end = start + (n + 1 < v.items.length && v.items[n + 1].time ? Math.max(30, minutes(v.items[n + 1].time) - start) : 60);
    const t = m => `${day}T${clock(m).replace(":", "")}00`;
    return [
      "BEGIN:VEVENT",
      `UID:gradway-visit-${day}-${n}-${Math.random().toString(36).slice(2, 8)}@gradwayapp.com`,
      `DTSTAMP:${stamp}`, `DTSTART:${t(start)}`, `DTEND:${t(end)}`,
      `SUMMARY:${icsText(`${i.label} · ${campusName}`)}`,
      where ? `LOCATION:${icsText(where)}` : "",
      `DESCRIPTION:${icsText([n === 0 && leaveNote, link && `Your visit plan in GradWay: ${link}`].filter(Boolean).join("\n"))}`,
      link ? `URL:${link}` : "",
      "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsText(i.label)}`, `TRIGGER:-PT${n === 0 ? 60 : 15}M`, "END:VALARM",
      "END:VEVENT"
    ].filter(Boolean).join("\r\n");
  });
  if (!events.length) return "";
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GradWay//Visit plan//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR"].join("\r\n") + "\r\n";
}
