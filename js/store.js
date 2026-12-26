// Small wrapper around localStorage. Private browsing or blocked storage can
// make every call throw, so the site keeps working (it just forgets).

const PREFIX = "gradway.";
const memory = new Map();

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return memory.has(key) ? memory.get(key) : fallback;
  }
}

function write(key, value) {
  memory.set(key, value);
  try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

/** Lets the app react to changes (the calendar feed updates itself when classes change). */
const changed = what => { try { dispatchEvent(new CustomEvent("gradway:change", { detail: what })); } catch { /* no window */ } };

/** Every saved class. Classes saved before they belonged to a campus go to the campus where their
 *  buildings were found on the map (or the campus in use), once. */
function allClasses() {
  const list = read("classes", []);
  if (!Array.isArray(list)) return [];
  if (list.every(c => c.campus)) return list;
  const spots = read("spots", {}), loose = list.filter(c => !c.campus);
  const buildings = loose.map(c => c.building).filter(Boolean);
  let campus = read("campus", null), best = 0;
  for (const [name, found] of Object.entries(spots)) {
    const n = buildings.filter(b => found && found[b]).length;
    if (n > best || (n === best && n && name === read("campus", null))) { best = n; campus = name; }
  }
  if (!campus) return list; // no campus chosen yet: tagged when one is
  const tagged = list.map(c => (c.campus ? c : { ...c, campus }));
  write("classes", tagged);
  if (!read("classesHome", null)) write("classesHome", campus);
  return tagged;
}

export const store = {
  get campusName() { return read("campus", null); },

  /** Leave-by reminders: start ("location" or a building name), buffer minutes, notify while open. */
  get reminders() { return { start: "location", buffer: 5, notify: false, ...read("reminders", {}) }; },
  set reminders(value) { write("reminders", value); changed("reminders"); },
  /** Where each building is, found once by search: { "McCool Hall": { lat, lng } } per campus. */
  spotsFor(campusName) { return read("spots", {})[campusName] || {}; },
  saveSpot(campusName, building, spot) { const all = read("spots", {}); all[campusName] = { ...(all[campusName] || {}), [building]: spot }; write("spots", all); },
  /** "classId|YYYY-MM-DD" keys already notified (last 50). */
  get notified() { return read("notified", []); },
  markNotified(key) { write("notified", [...read("notified", []), key].slice(-50)); },

  /** "dark" (the default, like the app) or "light". */
  get theme() { return read("theme", "dark"); },
  set theme(value) { write("theme", value === "light" ? "light" : "dark"); },

  get tourSeen() { return read("tourSeen", false); },
  set tourSeen(value) { write("tourSeen", Boolean(value)); },

  /** Alert ids the person closed (kept to the last 100). */
  get dismissedAlerts() { return read("dismissedAlerts", []); },
  dismissAlert(id) { write("dismissedAlerts", [...read("dismissedAlerts", []).filter(x => x !== id), id].slice(-100)); },
  set campusName(name) { write("campus", name); },

  /** "student" | "visitor" | undefined, per campus (GradWayModeStore). */
  modeFor(campusName) { return read("modes", {})[campusName]; },
  setMode(campusName, mode) { const modes = read("modes", {}); modes[campusName] = mode; write("modes", modes); },

  /** [{ id, name, building, days: [1..5], time: "HH:MM", campus }]: the classes at the campus in use.
   *  Each class belongs to the campus it was added at, so changing campus doesn't carry classes
   *  (or their buildings) to another campus; changing back shows them again. */
  get classes() { const here = this.campusName; return allClasses().filter(c => c.campus === here); },
  set classes(list) {
    const here = this.campusName;
    write("classes", [...allClasses().filter(c => c.campus !== here), ...(list || []).map(c => ({ ...c, campus: here }))]);
    write("classesHome", here);
    changed("classes");
  },
  classesAt(campusName) { return allClasses().filter(c => c.campus === campusName); },
  /** Classes saved at other campuses: [{ campus, count }]. */
  classesElsewhere() {
    const here = this.campusName, counts = new Map();
    for (const c of allClasses()) if (c.campus !== here) counts.set(c.campus, (counts.get(c.campus) || 0) + 1);
    return [...counts].map(([campus, count]) => ({ campus, count }));
  },
  /** The campus whose classes the calendar feed and leave-by notifications follow: where classes were last changed. */
  get classesHome() { return read("classesHome", null) || allClasses()[0]?.campus || null; },

  /** Custom tours, all campuses: [{ id, name, campus, stops: [{ name, lat, lng }], visited, created, updated }]. */
  get tours() { return read("tours", []); },
  set tours(list) { write("tours", list); },

  /** The class calendar feed this device keeps up to date: { id, token, url, synced } or null. */
  /** Leave-by notifications from GradWay's server: { id, token, endpoint, synced }. */
  get pushReminders() { return read("pushReminders", null); },
  set pushReminders(value) { write("pushReminders", value); },
  get calendarFeed() { return read("calendarFeed", null); },
  set calendarFeed(value) { write("calendarFeed", value); },

  /** "walk" | "drive" for routes in the place card. */
  /** Walking routes that avoid steps and stairs (wheelchairs, strollers, crutches). */
  /** How lists of places are sorted: "you", "campus", "open" or "name" (null: by where the person is). */
  get listSort() { const v = read("listSort", null); return ["you", "campus", "open", "name"].includes(v) ? v : null; },
  set listSort(value) { write("listSort", value); },
  get kitFormat() { return read("kitFormat", "square"); },
  set kitFormat(value) { write("kitFormat", value); },
  /** Directions keep north up instead of turning the map with the person. */
  get navNorthUp() { return read("navNorthUp", false) === true; },
  set navNorthUp(value) { write("navNorthUp", Boolean(value)); },
  get stepFree() { return read("stepFree", false); },
  set stepFree(value) { write("stepFree", Boolean(value)); },
  get travelMode() { return read("travelMode", "walk"); },
  set travelMode(value) { write("travelMode", value); },

  /** "auto" | "dark" | "light" | "satellite" | "navy" | "streets" */
  // "auto" (Dark from sunset to sunrise, Streets by day) for everyone until they pick another look in
  // Map layers. A look saved without being picked (an old slow first load saved "Dark") reads as Auto.
  get mapLook() { return read("mapLookChosen", false) ? read("mapLook", "auto") || "auto" : "auto"; },
  set mapLook(value) { write("mapLook", value); },
  /** True once the person picks a look in Map layers. */
  get mapLookChosen() { return read("mapLookChosen", false); },
  set mapLookChosen(value) { write("mapLookChosen", Boolean(value)); },
  get traffic() { return read("traffic", false); },
  set traffic(value) { write("traffic", Boolean(value)); },

  /** Map details turned on, e.g. ["phones", "bus"]. */
  /** Pick your teams: sports followed, per campus ({ "Campus name": ["Football", "Women's Basketball"] }). */
  get teams() { return read("teams", {}); },
  set teams(value) { write("teams", value || {}); },

  /** "Your day" greeting: the first name the person chose to give (optional). */
  get firstName() { return read("firstName", ""); },
  set firstName(value) { write("firstName", String(value || "").trim().slice(0, 80)); }, // checkName keeps it to 24 characters, emoji counted as one

  /** Your spots: places saved with the star, for every campus ({ id, campus, name, kind, lat, lng, … }). */
  get savedSpots() { return read("savedSpots", []); },
  set savedSpots(value) { write("savedSpots", (value || []).slice(-60)); },

  /** Walks navigated with GradWay, for the weekly recap: [{ at, meters }] (60 days, this device only). */
  get walkLog() { return read("walkLog", []); },
  set walkLog(value) { write("walkLog", (value || []).filter(w => w.at > Date.now() - 60 * 86_400_000).slice(-400)); },

  /** Weekly recaps the person closed (week start dates). */
  /** The parking permit chosen per campus: { "Mississippi State University": "commuter" } ("visitor" = no permit). */
  get permits() { return read("permits", {}); },
  set permits(value) { write("permits", value && typeof value === "object" ? value : {}); },

  /** "Live buses" on the map, where the campus has a live feed (on unless turned off). */
  get mapShuttles() { return read("mapShuttles", true); },
  set mapShuttles(value) { write("mapShuttles", Boolean(value)); },

  get recapHidden() { return read("recapHidden", []); },
  set recapHidden(value) { write("recapHidden", (value || []).slice(-8)); },

  /** The map's "My spots" pins (on unless turned off in the layers menu). */
  get mapSpots() { return read("mapSpots", true); },
  set mapSpots(value) { write("mapSpots", Boolean(value)); },

  /** The map's "My classes" pins (on unless turned off in the layers menu). */
  get mapClasses() { return read("mapClasses", true); },
  set mapClasses(value) { write("mapClasses", Boolean(value)); },

  get mapDetails() { return read("mapDetails", []); },
  set mapDetails(list) { write("mapDetails", list); },

  /** Spoken turn-by-turn directions while navigating (on unless turned off). */
  get navVoice() { return read("navVoice", false); }, // spoken directions start muted; the speaker button turns them on
  set navVoice(value) { write("navVoice", Boolean(value)); },

  /** GradWay Rewards: this device's sign-in token, and the last numbers seen (shown while new ones load). */
  get rewardsToken() { return read("rewardsToken", null); },
  set rewardsToken(value) { write("rewardsToken", value); },
  get rewardsMe() { return read("rewardsMe", null); },
  set rewardsMe(value) { write("rewardsMe", value); },

  /** Campus feed: load TikTok and Facebook posts without asking first (set when the person taps Show posts). */
  get socialEmbeds() { return read("socialEmbeds", false); },
  set socialEmbeds(value) { write("socialEmbeds", Boolean(value)); },

  // Future student mode: the campuses being considered, a visit plan per campus, and the buildings picked for "a day here".
  get shortlist() { return read("shortlist", []); },
  set shortlist(list) { write("shortlist", [...new Set(list)].slice(0, 12)); },
  visitFor(campusName) { return read("visits", {})[campusName] || null; },
  saveVisit(campusName, visit) { const all = read("visits", {}); if (visit) all[campusName] = visit; else delete all[campusName]; write("visits", all); },
  dayPicksFor(campusName) { return read("dayPicks", {})[campusName] || {}; },
  saveDayPick(campusName, key, name) { const all = read("dayPicks", {}); all[campusName] = { ...(all[campusName] || {}), [key]: name }; write("dayPicks", all); },
  get installDismissed() { return read("installDismissed", false); },
  set installDismissed(value) { write("installDismissed", value); }
};
