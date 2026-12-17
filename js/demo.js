// Demo data (#/demo): fills GradWay with realistic sample data for the campus in use (classes, saved spots,
// two weeks of walks, a custom tour) so QA and demos show every feature without importing anything.
// The person's own data is backed up first and put back exactly by "End demo".
// While a demo runs: no analytics or insights are sent, and the calendar feed and notifications aren't updated.

const PREFIX = "gradway.";
const FLAG = "gradway.demo";
const BACKUP = "gradway.demoBackup";
// Device caches and the demo's own keys stay as they are.
const KEEP = /^gradway\.(cache\.|routes|demo)/;

export function isDemo() {
  try { return Boolean(localStorage.getItem(FLAG)); } catch { return false; }
}
export function demoInfo() {
  try { return JSON.parse(localStorage.getItem(FLAG) || "null"); } catch { return null; }
}

const COURSES = [
  ["ENG 1113", "Composition I"], ["MA 1713", "Calculus I"], ["BIO 1134", "Biology I"],
  ["PSY 1013", "General Psychology"], ["COM 1003", "Public Speaking"], ["HIS 1063", "U.S. History"]
];
const PATTERNS = [[[1, 3, 5], "08:00"], [[1, 3, 5], "10:00"], [[2, 4], "09:30"], [[2, 4], "12:30"], [[1, 3], "14:00"], [[2, 4], "15:30"]];

// Places nobody holds a class in.
const NOT_CLASSROOMS = /residence|dorm|apartment|parking|garage|food|caf[eé]|dining|health|clinic|care\b|library|union|stadium|field|arena|fieldhouse|gym|recreation|wellness|facilities|maintenance|warehouse|police|bookstore|post office|chapel|physical plant|human resources|accounting|business services|admissions|alumni|foundation/i;
// Fraternity and sorority houses ("Sigma Chi", "Alpha Kappa Alpha") aren't class buildings.
const GREEK = /^(?:(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|omicron|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)\b\s*){2,}/i;
const pad = n => String(n).padStart(2, "0");
const norm = s => String(s || "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const pick = (list, n, seed = 7) => {
  const out = [], pool = list.slice();
  let x = seed;
  while (out.length < n && pool.length) { x = (x * 9301 + 49297) % 233280; out.push(pool.splice(x % pool.length, 1)[0]); }
  return out;
};

/** Buildings with coordinates for the campus: GradWay's places file, then the team's hand-placed picks. */
async function placesFor(campus, config, curated) {
  let byKey = {};
  try {
    const response = await fetch(`${String(config.placesURL || "data/places").replace(/\/$/, "")}/${encodeURIComponent(campus.slug)}.json`, { cache: "no-cache" });
    if (response.ok) byKey = (await response.json()).byKey || {};
  } catch { /* offline: picks only */ }
  const picks = (curated || []).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  const listed = new Map(campus.buildings.map(b => [norm(b), b]));
  // Buildings the campus lists, matched to a spot on the map, keep the campus's own name.
  const fromFile = (byKey.landmarks || []).filter(p => p.name && /building/i.test(p.kind || "Building") && !/parking/i.test(p.name));
  // Only buildings on the campus's own list (the places file also has shops, restaurants and houses nearby).
  const named = [];
  for (const p of [...picks.filter(p => p.category === "academic" && !/residence|field|court|stadium|golf|parking|terminal|aviation/i.test(`${p.kind} ${p.name}`)), ...fromFile]) {
    const key = norm(p.name);
    const name = listed.get(key) || [...listed.entries()].find(([k]) => k.length > 3 && (key.startsWith(k) || k.startsWith(key)))?.[1];
    if (name && !NOT_CLASSROOMS.test(name) && !GREEK.test(name) && !named.some(n => n.name === name)) named.push({ name, lat: p.lat, lng: p.lng });
  }
  const spot = keys => keys.flatMap(k => [...(byKey[k] || []), ...picks.filter(p => p.category === k)]).filter(p => p.name && !p.unnamed && Number.isFinite(p.lat));
  return { buildings: named, library: spot(["library"]), coffee: spot(["coffee"]), food: spot(["food"]) };
}

/** Loads the demo. Returns a short summary, or throws with a plain-words reason. */
export async function loadDemo({ campus, store, config, curated, prior }) {
  if (!campus) throw new Error("Choose a campus first.");
  const places = await placesFor(campus, config, curated);
  if (places.buildings.length < 3) throw new Error(`GradWay doesn't have enough buildings with map locations at ${campus.name} for a demo yet. Try another campus.`);

  // Back up everything once (a second demo keeps the first backup: the person's real data).
  if (!isDemo()) {
    const backup = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX) && !KEEP.test(key)) backup[key] = localStorage.getItem(key);
    }
    // A demo link picked the campus (#/demo with none chosen, or ?campus=): the backup keeps the one from before.
    if (prior) for (const key of ["campus", "modes"]) {
      if (prior[key] == null) delete backup[PREFIX + key]; else backup[PREFIX + key] = prior[key];
    }
    localStorage.setItem(BACKUP, JSON.stringify(backup));
  }
  localStorage.setItem(FLAG, JSON.stringify({ campus: campus.name, at: Date.now() }));

  // Classes in real buildings, with one coming up later today so "Next class" has something to show.
  // Buildings that sound like classrooms come first ("Butler Hall", "Career-Tech Complex"), not a coliseum or greenhouse.
  const classy = places.buildings.filter(b => /\b(hall|building|complex|laborator(y|ies)|lab|institute|annex|school)\b/i.test(b.name) && !/coliseum|amphitheat|greenhouse|stadium/i.test(b.name));
  const rooms = pick(classy.length >= 6 ? classy : places.buildings, 6);
  const classes = COURSES.map(([code, title], i) => {
    const b = rooms[i % rooms.length];
    store.saveSpot(campus.name, b.name, { lat: b.lat, lng: b.lng });
    return { id: `demo-${i}`, name: code, title, building: b.name, room: String(100 + 11 * (i + 1)), days: PATTERNS[i][0], time: PATTERNS[i][1] };
  });
  const now = new Date(), today = now.getDay();
  if (today >= 1 && today <= 5 && now.getHours() >= 7 && now.getHours() < 20) {
    const start = new Date(now.getTime() + 40 * 60_000);
    start.setMinutes(start.getMinutes() < 30 ? 30 : 60, 0, 0);
    const b = rooms[0];
    classes.push({ id: "demo-next", name: "UNIV 1001", title: "First-Year Seminar", building: b.name, room: "120", days: [today], time: `${pad(start.getHours())}:${pad(start.getMinutes())}` });
  }
  store.classes = classes;

  // Saved spots: the library, a coffee shop, two places to eat and a building.
  const spots = [...places.library.slice(0, 1), ...places.coffee.slice(0, 1), ...places.food.slice(0, 2), rooms[1]].filter(Boolean);
  const kindOf = p => (places.library.includes(p) ? ["Library", "library"] : places.coffee.includes(p) ? ["Coffee", "coffee"] : places.food.includes(p) ? [p.kind || "Food", "food"] : ["Campus building", ""]);
  store.savedSpots = spots.map((p, i) => {
    const [kind, categoryKey] = kindOf(p);
    const name = String(p.name).slice(0, 80);
    return { id: `${norm(name).replace(/ /g, "-").slice(0, 40)}@${(+p.lat).toFixed(4)},${(+p.lng).toFixed(4)}`, campus: campus.name, name, kind, categoryKey, lat: +p.lat, lng: +p.lng, address: p.address || "", savedAt: Date.now() - (spots.length - i) * 86_400_000 };
  });

  // Two weeks of walks: busy weekdays, quiet weekends.
  const walks = [];
  for (let d = 14; d >= 0; d--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d);
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    const count = weekend ? (d % 3 === 0 ? 1 : 0) : 3 + ((d * 7) % 4);
    for (let w = 0; w < count; w++) {
      const at = day.getTime() + (8 + w * 2) * 3_600_000 + ((d * 13 + w * 17) % 50) * 60_000;
      if (at < now.getTime()) walks.push({ at, meters: 260 + ((d * 97 + w * 131) % 820) });
    }
  }
  store.walkLog = walks;

  // A custom tour of the class buildings.
  const stops = rooms.slice(0, 4).map(b => ({ name: b.name, lat: b.lat, lng: b.lng }));
  store.tours = [{ id: "demo-tour", name: "My first-day route", campus: campus.name, mode: "walk", stops, visited: [stops[0].name], created: Date.now() - 5 * 86_400_000, updated: Date.now() - 86_400_000 }];

  if (!store.firstName) store.firstName = "Jordan";
  store.tourSeen = true; // no welcome tour over the demo
  store.setMode(campus.name, "student");
  store.recapHidden = [];
  return { classes: classes.length, spots: spots.length, walks: walks.length, tour: stops.length };
}

/** Puts the person's own data back exactly as it was, and ends the demo. */
export function endDemo() {
  let backup = {};
  try { backup = JSON.parse(localStorage.getItem(BACKUP) || "{}"); } catch { /* nothing saved */ }
  const remove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(PREFIX) && !KEEP.test(key)) remove.push(key);
  }
  remove.forEach(key => localStorage.removeItem(key));
  for (const [key, value] of Object.entries(backup)) localStorage.setItem(key, value);
  localStorage.removeItem(BACKUP);
  localStorage.removeItem(FLAG);
}
