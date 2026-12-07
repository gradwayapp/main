// Parking by permit: "where can I park right now?" for a student's permit.
// Each campus's rules are set by the GradWay team on places-admin.html (served by the Worker with the picks):
//   rules: { permits: [{ id, name }], openAfter: "17:00" | null, openWeekends: bool, anyoneAfter: bool, tz, source }
//   lots:  [{ id, name, lat, lng, permits: [permit ids, or "visitor"], reserved: bool, note }]
// Until a campus has rules, lots named after a permit ("Commuter Lot 4", "Visitor Parking") are labeled
// from their names, and everything else says to check the signs. GradWay never guesses a lot is allowed.

export const VISITOR = "visitor";
/** Permits most campuses sell, used until a campus's own list is set. */
export const COMMON_PERMITS = [
  { id: "commuter", name: "Commuter" },
  { id: "resident", name: "Resident" },
  { id: "faculty", name: "Faculty and staff" }
];
const NAME_WORDS = { commuter: /\bcommuter/i, resident: /\b(resident|residence|housing|dorm)/i, faculty: /\b(faculty|staff|employee)/i, [VISITOR]: /\b(visitor|guest|pay|metered|hourly)/i };

const minutesOf = hhmm => { const [h, m] = String(hhmm).split(":").map(Number); return h * 60 + (m || 0); };
const clock = minutes => { const h = Math.floor(minutes / 60) % 24, m = minutes % 60; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; };

/** The campus's local day of the week (0 Sunday) and minutes since midnight. */
export function campusClock(now = new Date(), tz) {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz || undefined, hourCycle: "h23", weekday: "short", hour: "2-digit", minute: "2-digit" })
      .formatToParts(now).map(p => [p.type, p.value]));
    return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday), minutes: (+parts.hour % 24) * 60 + +parts.minute };
  } catch { return { day: now.getDay(), minutes: now.getHours() * 60 + now.getMinutes() }; }
}

/** Is the "open to any permit" window on now? With when it ends or starts, for the line shown. */
function openWindow(rules, now) {
  if (!rules?.openAfter && !rules?.openWeekends) return { open: false };
  const { day, minutes } = campusClock(now, rules.tz);
  const weekend = day === 0 || day === 6;
  if (weekend && rules.openWeekends) return { open: true, until: "Monday morning" };
  if (!rules.openAfter) return { open: false };
  const after = minutesOf(rules.openAfter), morning = minutesOf(rules.openUntil || "07:00");
  if (minutes >= after) return { open: true, until: day === 5 && rules.openWeekends ? "Monday morning" : clock(morning) };
  if (minutes < morning) return { open: true, until: clock(morning) };
  return { open: false, opens: clock(after) };
}

/** The team's rule for this lot, matched by place (within 60 m) or name. */
export function lotRuleFor(item, lots = []) {
  if (!item || !lots.length) return null;
  const name = String(item.name || "").toLowerCase();
  const near = (a, b) => {
    const dLat = (a.lat - b.lat) * 111320, dLng = (a.lng - b.lng) * 111320 * Math.cos(a.lat * Math.PI / 180);
    return Math.hypot(dLat, dLng);
  };
  return lots.find(l => Number.isFinite(l.lat) && Number.isFinite(item.lat) && near(l, item) < 60)
    || lots.find(l => l.name && name && l.name.toLowerCase() === name) || null;
}

/** Permits a lot takes: from the team's rule, or from its name ("Commuter Lot 4"), or unknown (null). */
function lotPermits(item, rules, lots) {
  const rule = lotRuleFor(item, lots);
  if (rule) return { permits: rule.permits || [], reserved: Boolean(rule.reserved), note: rule.note, fromRule: true };
  const name = String(item?.name || "");
  const ids = [...(rules?.permits || COMMON_PERMITS).map(p => p.id), VISITOR].filter(id => NAME_WORDS[id]?.test(name));
  return ids.length ? { permits: ids, reserved: false, fromName: true } : null;
}

/**
 * Can this permit park in this lot right now?
 * Returns { state: "yes" | "later" | "no" | "visitor" | "unknown", text, rank } or null for a place that isn't a lot.
 * permitId is a permit's id, or VISITOR for no permit.
 */
export function lotStatus(item, { rules, lots, permitId, now = new Date() } = {}) {
  if (!permitId) return null;
  const permitName = (rules?.permits || COMMON_PERMITS).find(p => p.id === permitId)?.name;
  const yours = permitId === VISITOR ? "Visitors" : `Your ${permitName || "permit"} permit`;
  const lot = lotPermits(item, rules, lots);
  const win = openWindow(rules, now);
  if (lot?.permits.includes(permitId)) return { state: "yes", rank: 0, text: permitId === VISITOR ? "Visitor parking" : `${yours} works here` };
  if (lot?.permits.includes(VISITOR)) return { state: "visitor", rank: 2, text: "Visitor parking · paid or timed" };
  if (!lot) {
    // A lot nobody has described: only the campus-wide evening rule is known for sure.
    if (win.open && (permitId !== VISITOR || rules?.anyoneAfter)) return { state: "yes", rank: 1, text: `Open to any ${permitId === VISITOR ? "car" : "permit"} until ${win.until} · check the signs` };
    return { state: "unknown", rank: 3, text: "Check the signs for who can park here" };
  }
  if (lot.reserved) return { state: "no", rank: 4, text: `Reserved at all hours${lot.note ? ` · ${lot.note}` : ""}` };
  if (win.open && (permitId !== VISITOR || rules?.anyoneAfter)) return { state: "yes", rank: 1, text: `Open to any ${permitId === VISITOR ? "car" : "permit"} until ${win.until}` };
  if (win.opens && (permitId !== VISITOR || rules?.anyoneAfter)) return { state: "later", rank: 3, text: `Not with ${permitId === VISITOR ? "no permit" : `your ${permitName || ""} permit`.replace("  ", " ")} until ${win.opens}` };
  return { state: "no", rank: 4, text: permitId === VISITOR ? "Permit holders only" : `Not with your ${permitName || ""} permit`.replace("  ", " ") };
}

/** Lots the team added that the map doesn't have, shown alongside parking results. */
export function teamLots(lots = []) {
  return lots.filter(l => Number.isFinite(l.lat) && Number.isFinite(l.lng) && l.name).map(l => ({
    id: `lot-${l.id || l.name}`, name: l.name, kind: "Parking", categoryKey: "parking", lat: l.lat, lng: l.lng, curated: true
  }));
}
