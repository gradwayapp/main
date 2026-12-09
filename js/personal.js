// The dashboard's personal touches: the "Your day" greeting, Your spots (saved places) and the
// weekly walking recap. Everything here stays on the phone (store.js); nothing is sent anywhere.

const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// MARK: - Your day

export function partOfDay(now = new Date()) {
  const hour = now.getHours();
  return hour < 5 ? "Up late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

/**
 * Today's classes in one line: "3 classes today, first at 9:00 AM in Harned Hall",
 * "Next: MA 1713 at 11:00 AM in Allen Hall · 1 more after", "Classes are done for today", "No classes today".
 * classes: [{ name, building, time "HH:MM", days [0–6] }]
 */
export function daySummary(classes, now = new Date(), { minutesOf, formatTime }) {
  const today = now.getDay(), nowMin = now.getHours() * 60 + now.getMinutes();
  const list = classes.filter(c => (c.days || []).includes(today)).sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  if (!list.length) return { text: classes.length ? "No classes today." : "", count: 0 };
  // A class that started less than 10 minutes ago still counts as "next".
  const ahead = list.filter(c => minutesOf(c.time) > nowMin - 10);
  const where = c => (c.building ? ` in ${c.building}` : "");
  if (!ahead.length) return { text: `Classes are done for today. Nice work.`, count: list.length };
  if (ahead.length === list.length) {
    const first = list[0];
    return { text: list.length === 1 ? `One class today: ${first.name} at ${formatTime(first.time)}${where(first)}.` : `${list.length} classes today, first at ${formatTime(first.time)}${where(first)}.`, count: list.length };
  }
  const next = ahead[0], after = ahead.length - 1;
  return { text: `Next: ${next.name} at ${formatTime(next.time)}${where(next)}${after ? ` · ${after} more after` : ""}.`, count: list.length };
}

/** A few words about the weather when it matters: "Grab a jacket.", "Bring an umbrella." */
export function weatherTip(w) {
  if (!w || w.temp == null) return "";
  if ((w.rainChance ?? 0) >= 50 || /rain|storm|shower|drizzle/i.test(w.text || "")) return "Bring an umbrella.";
  if (/snow|sleet|ice/i.test(w.text || "")) return "Bundle up, it's icy out.";
  if (w.temp <= 45) return "Grab a jacket.";
  if (w.temp >= 92) return "Stay cool and drink some water.";
  return "";
}

export function greetingHTML({ name, visitor, future, campusName, summary, editIcon }) {
  const hello = `${partOfDay()}${name ? `, ${h(name)}` : ""}.`;
  return `<section class="greeting" aria-live="polite">
    <h2 class="greet-hello"><button type="button" class="greet-name" data-action="greet-name" aria-label="${name ? "Change your name" : "Add your name"}">${hello}${editIcon}</button></h2>
    <p class="greet-line">${future ? `Thinking about ${h(campusName)}? Here's how to get to know it.` : visitor ? `Welcome to ${h(campusName)}.` : h(summary)} <span id="greet-weather"></span></p>
    <form class="greet-form" data-form="greet-name" hidden>
      <label class="sr-only" for="greet-input">Your first name</label>
      <input id="greet-input" name="name" maxlength="24" autocomplete="given-name" placeholder="Your first name" value="${h(name || "")}">
      <button class="btn btn-gold btn-small" type="submit">Save</button>
      ${name ? `<button class="btn btn-glass btn-small" type="button" data-action="greet-clear">Remove</button>` : ""}
    </form>
  </section>`;
}

// MARK: - Your spots

/** Walking minutes between two points: straight line × 1.3 for paths, at 80 m a minute. */
export function walkMinutes(a, b) {
  if (!a || !b) return null;
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  const meters = 2 * 6371000 * Math.asin(Math.sqrt(x));
  return Math.max(1, Math.round(meters * 1.3 / 80));
}

export const spotId = item => `${String(item.name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}@${(+item.lat).toFixed(4)},${(+item.lng).toFixed(4)}`;

/** What a saved place keeps: enough to put it back on the map without searching. */
export function spotFrom(item, campusName) {
  return { id: spotId(item), campus: campusName, name: String(item.name).slice(0, 80), kind: String(item.kind || "").slice(0, 40),
    categoryKey: item.categoryKey || "", lat: +item.lat, lng: +item.lng, address: item.address || "", savedAt: Date.now() };
}

// MARK: - Weekly walking recap

/** Monday 00:00 of the week `date` falls in. */
export function weekStart(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

/**
 * The recap to show, or null: on Sundays "this week" (Monday through today); on Mondays "last week".
 * log: [{ at (ms), meters }] from walks navigated with GradWay.
 */
export function weeklyRecap(log, now = new Date()) {
  const day = now.getDay();
  if (day !== 0 && day !== 1) return null;
  const start = day === 0 ? weekStart(now) : new Date(weekStart(now).getTime() - 7 * 86_400_000);
  const end = new Date(start.getTime() + 7 * 86_400_000);
  const walks = (log || []).filter(w => w.at >= +start && w.at < +end);
  const meters = walks.reduce((sum, w) => sum + (w.meters || 0), 0);
  if (meters < 200) return null;
  const byDay = Array.from({ length: 7 }, (_, i) => walks.filter(w => Math.floor((w.at - +start) / 86_400_000) === i).reduce((s, w) => s + w.meters, 0));
  return { key: start.toISOString().slice(0, 10), label: day === 0 ? "This week" : "Last week", meters, walks: walks.length, steps: Math.round(meters / 0.762), byDay };
}

export function recapHTML(recap, { closeIcon }) {
  const miles = recap.meters / 1609.34;
  const max = Math.max(...recap.byDay, 1);
  const days = ["M", "T", "W", "T", "F", "S", "S"];
  return `<section class="card glass recap" aria-label="${recap.label} you walked ${miles.toFixed(1)} miles">
    <button type="button" class="icon-btn subtle recap-close" data-action="recap-dismiss" data-week="${recap.key}" aria-label="Hide this recap">${closeIcon}</button>
    <p class="eyebrow accent">${recap.label} on foot</p>
    <p class="recap-big"><b>${miles >= 10 ? Math.round(miles) : miles.toFixed(1)}</b> miles</p>
    <p class="recap-sub">About ${recap.steps.toLocaleString()} steps across ${recap.walks} ${recap.walks === 1 ? "walk" : "walks"} with GradWay.</p>
    <div class="recap-bars" aria-hidden="true">${recap.byDay.map((m, i) => `<span class="recap-bar"><span style="height:${Math.max(m ? 8 : 3, Math.round(m / max * 100))}%" class="${m ? "has" : ""}"></span><i>${days[i]}</i></span>`).join("")}</div>
  </section>`;
}
