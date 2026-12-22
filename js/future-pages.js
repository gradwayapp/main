// Future student mode pages: "Plan your visit" (#/visit) and "Walk a day as a student" (#/day).
// app.js passes in what these pages need (ctx), so this file holds no app state of its own.
import { pickDayStops, dayTimeline, DAY_STOPS, walkBetween, cleanVisit, arrivalPlan, visitParams, visitICS } from "./future.js";
import { distanceMeters } from "./data.js";

const DEFAULT_ITEMS = [{ label: "Information session", time: "" }, { label: "Campus tour", time: "" }];

/** Named buildings on campus, from the weekly places file, for the "Change" pickers. */
function campusBuildings(places, inside) {
  const seen = new Map();
  for (const key of ["landmarks", "library", "gym"]) for (const p of places?.[key] || []) {
    if (p?.name && Number.isFinite(p.lat) && inside(p) && !seen.has(p.name.toLowerCase())) seen.set(p.name.toLowerCase(), { name: p.name, lat: p.lat, lng: p.lng });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const mapLink = name => `#/map?q=${encodeURIComponent(name)}&exact=1`;

function picker(ctx, key, list, current) {
  const { h } = ctx;
  return `<label class="future-change"><span class="sr-only">Pick a different building</span>
    <select data-day-pick="${key}">
      <option value="">${current ? "Change…" : "Choose a building…"}</option>
      ${list.map(b => `<option value="${h(b.name)}"${b.name === current ? " selected" : ""}>${h(b.name)}</option>`).join("")}
    </select></label>`;
}

// MARK: - Walk a day as a student

export async function renderDay(ctx) {
  const { view, state, store, icon, h, formatTime, footer, prefetchCampus, isInsideCampus, feedNow, trackEvent } = ctx;
  const campus = state.campus;
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">A day as a student</h1></div>
    </header>
    <p class="lead future-lead">What a typical day could look like here, with real walking distances. Tap <b>Change</b> to try a different residence hall.</p>
    <div id="day-body" aria-busy="true"><div class="card glass"><span class="skeleton-line"></span><span class="skeleton-line short"></span></div></div>
    ${footer()}`;
  let places = {};
  try { places = await prefetchCampus() || {}; } catch {}
  if (state.campus !== campus || !document.getElementById("day-body")) return;
  const stops = pickDayStops({ places, chosen: store.dayPicksFor(campus.name), inside: isInsideCampus, center: campus.region?.center });
  const { list, total, back } = dayTimeline(stops);
  const buildings = campusBuildings(places, isInsideCampus);
  const missing = DAY_STOPS.filter(s => !stops[s.key]);
  const press = (feedNow(campus)?.press || []).slice(0, 3);
  const paper = feedNow(campus)?.pressName;
  const body = document.getElementById("day-body");
  body.removeAttribute("aria-busy");
  body.innerHTML = `
    ${list.length ? `<div class="day-summary">
      <span class="chip is-active">${icon("walk")} About ${total} min of walking</span>
      <span class="chip">${list.length} stops</span>
    </div>
    <ol class="day-timeline">
      ${list.map((s, i) => `<li class="day-stop">
        ${s.walk ? `<p class="day-walk">${icon("walk")} ${s.walk} min walk</p>` : ""}
        <div class="card glass day-card">
          <p class="day-time">${h(formatTime(s.time))} · ${h(s.what)}</p>
          <p class="day-place"><a href="${mapLink(s.place.name)}">${h(s.place.name)}</a></p>
          <p class="muted small">${h(s.note)}</p>
          ${picker(ctx, s.key, buildings, s.place.name)}
        </div></li>`).join("")}
      ${back ? `<li class="day-stop"><p class="day-walk">${icon("walk")} ${back} min walk back to ${h(stops.home.name)}</p></li>` : ""}
    </ol>
    <div class="future-actions">
      <button class="btn btn-gold btn-block" type="button" data-day-tour>${icon("flyover")} Walk it as a tour</button>
    </div>` : `<section class="card glass"><p>GradWay's map doesn't know this campus's buildings well enough to plan a day yet.</p></section>`}
    ${missing.length && buildings.length ? `<section class="section"><h2 class="section-title">Add the rest of the day</h2>
      <div class="rows">${missing.map((s, i) => `<div class="row row-${missing.length === 1 ? "only" : i === 0 ? "first" : i === missing.length - 1 ? "last" : "middle"}">
        <span class="row-icon">${icon("building")}</span><span class="row-text"><span class="row-title">${h(s.label)}</span><span class="row-sub">GradWay couldn't tell which building this is</span></span>
        ${picker(ctx, s.key, buildings, "")}</div>`).join("")}</div></section>` : ""}
    ${press.length ? `<section class="section"><h2 class="section-title">What students are writing</h2>
      <p class="muted small press-note">From ${h(paper || "the student paper")}, written by ${h(campus.name)} students.</p>
      <div class="rows">${press.map((p, i) => `<a class="row row-${press.length === 1 ? "only" : i === 0 ? "first" : i === press.length - 1 ? "last" : "middle"}" href="${h(p.link)}" target="_blank" rel="noopener"><span class="row-icon">${icon("news")}</span><span class="row-text"><span class="row-title">${h(p.title)}</span></span>${icon("chevronRight", "row-chevron")}</a>`).join("")}</div></section>` : ""}`;

  body.addEventListener("change", event => {
    const sel = event.target.closest("[data-day-pick]");
    if (!sel || !sel.value) return;
    store.saveDayPick(campus.name, sel.dataset.dayPick, sel.value);
    trackEvent("day-pick", campus.name, sel.dataset.dayPick);
    renderDay(ctx);
  });
  body.querySelector("[data-day-tour]")?.addEventListener("click", () => {
    // Saved as one of "Your tours", so the animated tour and walking directions all work as usual.
    const id = `day-${campus.slug}`;
    const tour = { id, name: `A day at ${campus.name}`, campus: campus.name, mode: "walk", stops: list.map(s => ({ name: s.place.name, lat: s.place.lat, lng: s.place.lng })), visited: [], created: Date.now(), updated: Date.now() };
    store.tours = [...store.tours.filter(t => t.id !== id), tour];
    trackEvent("day-tour", campus.name, String(list.length));
    location.hash = `#/tour/${encodeURIComponent(id)}`;
  });
}

// MARK: - Plan your visit

export async function renderVisit(ctx) {
  const { view, state, store, icon, h, formatTime, footer, prefetchCampus, isInsideCampus, preferredParking, parkingCost, parkingNow, feedNow, qrSVG, trackEvent, driveURL, mapsApp } = ctx;
  const campus = state.campus;
  const saved = store.visitFor(campus.name);
  const visit = cleanVisit(saved || { items: DEFAULT_ITEMS });
  // Unsaved default rows keep their empty times (cleanVisit drops nothing with a label).
  const save = v => store.saveVisit(campus.name, cleanVisit(v));
  const today = new Date(); today.setMinutes(today.getMinutes() - today.getTimezoneOffset());
  const link = `${location.origin}${location.pathname}#/visit?${visitParams(campus.slug, visit)}`;

  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">Plan your visit</h1></div>
    </header>
    ${campus.links.visit ? `<a class="card glass future-card" href="${h(campus.links.visit)}" target="_blank" rel="noopener"><span class="future-icon">${icon("calendar")}</span><span class="future-text"><span class="future-title">Book an official visit</span><span class="muted small">Tours and info sessions are scheduled by ${h(campus.name)}. Book there, then add the times below.</span></span>${icon("chevronRight", "row-chevron")}</a>` : ""}

    <section class="section"><h2 class="section-title">When</h2>
      <div class="card glass visit-form">
        <label class="visit-field"><span>Visit date</span><input type="date" data-visit="date" min="${today.toISOString().slice(0, 10)}" value="${h(visit.date)}"></label>
        <label class="visit-check"><input type="checkbox" data-visit="driving" ${visit.driving ? "checked" : ""}> <span>I'm driving (show visitor parking)</span></label>
      </div>
    </section>

    <section class="section"><h2 class="section-title">Your schedule</h2>
      <div class="card glass visit-form">
        ${visit.items.map((it, i) => `<div class="visit-item">
          <input class="visit-label" data-visit-label="${i}" value="${h(it.label)}" aria-label="What">
          <input type="time" data-visit-time="${i}" value="${h(it.time)}" aria-label="${h(it.label)} time">
          <button class="icon-btn icon-btn-small" type="button" data-visit-remove="${i}" aria-label="Remove ${h(it.label)}">${icon("close")}</button>
        </div>`).join("")}
        <div class="chips wrap visit-add">
          ${["Information session", "Campus tour", "Meet with a department", "Lunch"].filter(l => !visit.items.some(i => i.label === l)).map(l => `<button class="chip" type="button" data-visit-add="${h(l)}">${icon("plus")} ${h(l)}</button>`).join("")}
        </div>
        <p class="muted small">Add the times from your booking. GradWay works out when to arrive.</p>
      </div>
    </section>

    <div id="visit-plan" aria-live="polite"></div>

    <section class="section"><h2 class="section-title">Take it with you</h2>
      <div class="card glass visit-share">
        <div class="visit-share-actions">
          <button class="btn btn-gold" type="button" data-visit-ics ${visit.date && visit.items.some(i => i.time) ? "" : "disabled"}>${icon("calendar")} Add to calendar</button>
          <button class="btn btn-glass" type="button" data-visit-share>${icon("share")} Share with family</button>
        </div>
        <p class="muted small" id="visit-status" role="status">${visit.date ? "" : "Pick a date and times to add the visit to your calendar."}</p>
        <div class="visit-qr" aria-label="QR code for this visit plan">${qrSVG(link)}</div>
      </div>
    </section>
    ${footer()}`;

  // Edits save as you go; changes to the list redraw the page.
  view.addEventListener("change", function onChange(event) {
    if (!document.body.contains(event.target) || state.campus !== campus) return view.removeEventListener("change", onChange);
    const v = cleanVisit(store.visitFor(campus.name) || visit);
    const t = event.target;
    if (t.dataset.visit === "date") v.date = t.value;
    else if (t.dataset.visit === "driving") v.driving = t.checked;
    else if (t.dataset.visitLabel) v.items[+t.dataset.visitLabel].label = t.value;
    else if (t.dataset.visitTime) v.items[+t.dataset.visitTime].time = t.value;
    else return;
    save(v);
    view.removeEventListener("change", onChange);
    renderVisit(ctx);
  });
  view.querySelectorAll("[data-visit-add]").forEach(b => b.addEventListener("click", () => {
    const v = cleanVisit(store.visitFor(campus.name) || visit); v.items.push({ label: b.dataset.visitAdd, time: "" }); save(v); renderVisit(ctx);
  }));
  view.querySelectorAll("[data-visit-remove]").forEach(b => b.addEventListener("click", () => {
    const v = cleanVisit(store.visitFor(campus.name) || visit); v.items.splice(+b.dataset.visitRemove, 1); save(v); renderVisit(ctx);
  }));
  const status = view.querySelector("#visit-status");
  view.querySelector("[data-visit-share]")?.addEventListener("click", async () => {
    const text = `My visit to ${campus.name}${visit.date ? ` on ${new Date(`${visit.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}` : ""}`;
    trackEvent("visit-share", campus.name, "");
    try {
      if (navigator.share) { await navigator.share({ title: "Campus visit plan", text, url: link }); return; }
      await navigator.clipboard.writeText(link); status.textContent = "Link copied. Send it to family.";
    } catch { /* closed */ }
  });

  // Where to go: admissions, parking near it, when to arrive, and lunch after. Found once the places file is in.
  let places = {};
  try { places = await prefetchCampus() || {}; } catch {}
  if (state.campus !== campus || !document.getElementById("visit-plan")) return;
  const stops = pickDayStops({ places, chosen: store.dayPicksFor(campus.name), inside: isInsideCampus, center: campus.region?.center });
  const admissions = stops.admissions;
  const spot = visit.driving && admissions ? await Promise.race([preferredParking(admissions), new Promise(r => setTimeout(() => r(null), 4000))]).catch(() => null) : null;
  if (state.campus !== campus || !document.getElementById("visit-plan")) return;
  const walkFromParking = spot ? walkBetween(spot.at, admissions) : 0;
  const plan = arrivalPlan(visit, walkFromParking);
  const lunch = admissions ? [...(places.food || []).filter(isInsideCampus), ...(places["town.food"] || [])]
    .filter(f => f?.name && Number.isFinite(f.lat)).map(f => ({ ...f, m: distanceMeters(f, admissions) })).filter(f => f.m < 1600)
    .sort((a, b) => a.m - b.m).filter((f, i, all) => all.findIndex(x => x.name === f.name) === i).slice(0, 3) : [];
  const games = visit.date ? [...(feedNow(campus)?.upcoming || [])].filter(g => g.home && String(g.start).slice(0, 10) === visit.date).slice(0, 2) : [];
  const info = parkingNow(campus.name);
  const buildings = campusBuildings(places, isInsideCampus);

  document.getElementById("visit-plan").innerHTML = `
    <section class="section"><h2 class="section-title">Getting there</h2>
      <div class="rows">
        ${admissions ? `<div class="row row-first"><span class="row-icon">${icon("building")}</span><span class="row-text"><span class="row-title">Start at <a href="${mapLink(admissions.name)}">${h(admissions.name)}</a></span><span class="row-sub">Where admissions visits usually begin. Check your booking email.</span></span>${picker(ctx, "admissions", buildings, admissions.name)}</div>`
          : `<div class="row row-first"><span class="row-icon">${icon("building")}</span><span class="row-text"><span class="row-title">Where does your visit start?</span><span class="row-sub">Your booking email says. Pick the building:</span></span>${picker(ctx, "admissions", buildings, "")}</div>`}
        ${spot ? `<a class="row row-middle" href="${mapLink(spot.name)}"><span class="row-icon">${icon("parking")}</span><span class="row-text"><span class="row-title">Park at ${h(spot.name)}</span><span class="row-sub">${h([info && parkingCost(info, spot), `then a ${walkFromParking} min walk`].filter(Boolean).join(" · "))}</span></span>${icon("chevronRight", "row-chevron")}</a>`
          : visit.driving ? `<a class="row row-middle" href="#/parking"><span class="row-icon">${icon("parking")}</span><span class="row-text"><span class="row-title">Visitor parking</span><span class="row-sub">See where visitors can park at ${h(campus.name)}</span></span>${icon("chevronRight", "row-chevron")}</a>` : ""}
        ${visit.driving && (spot || admissions) && driveURL ? `<a class="row row-middle" href="${h(driveURL(spot ? { lat: spot.at.lat, lng: spot.at.lng } : admissions))}" target="_blank" rel="noopener" data-visit-drive="1"><span class="row-icon">${icon("car")}</span><span class="row-text"><span class="row-title">Drive to ${h(spot ? spot.name : admissions.name)}</span><span class="row-sub">Opens ${h(mapsApp)} with directions${spot ? " to the parking, not the building" : ""}</span></span>${icon("chevronRight", "row-chevron")}</a>` : ""}
        <div class="row row-last"><span class="row-icon">${icon("clock")}</span><span class="row-text"><span class="row-title">${plan ? (spot ? `Get to ${h(spot.name)} by ${h(formatTime(plan.park))}` : `Be at ${h(admissions?.name || "admissions")} by ${h(formatTime(plan.arrive))}`) : "When to arrive"}</span><span class="row-sub">${plan ? `15 minutes before your ${h(plan.first.label.toLowerCase())} at ${h(formatTime(plan.first.time))}` : "Add your schedule times above"}</span></span></div>
      </div>
    </section>
    <section class="section"><h2 class="section-title">After your tour</h2>
      <div class="rows">
        <a class="row row-first" href="#/day"><span class="row-icon">${icon("walk")}</span><span class="row-text"><span class="row-title">Walk a day as a student</span><span class="row-sub">Residence hall, dining, class, library and rec, with walk times</span></span>${icon("chevronRight", "row-chevron")}</a>
        ${games.map(g => `<a class="row row-middle" href="#/campus?tab=athletics"><span class="row-icon">${icon("sports")}</span><span class="row-text"><span class="row-title">Home game that day: ${h(g.sport || "")}</span><span class="row-sub">vs ${h(g.opponent || "")} · ${h(new Date(g.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }))}</span></span>${icon("chevronRight", "row-chevron")}</a>`).join("")}
        ${lunch.map(f => `<a class="row row-middle" href="${mapLink(f.name)}"><span class="row-icon">${icon("food")}</span><span class="row-text"><span class="row-title">${h(f.name)}</span><span class="row-sub">${h([f.kind, `${walkBetween(admissions, f)} min walk from ${admissions.name}`].filter(Boolean).join(" · "))}</span></span>${icon("chevronRight", "row-chevron")}</a>`).join("")}
        <a class="row row-last" href="#/tours"><span class="row-icon">${icon("flyover")}</span><span class="row-text"><span class="row-title">Make your own tour</span><span class="row-sub">Pick buildings you want to see on your own</span></span>${icon("chevronRight", "row-chevron")}</a>
      </div>
    </section>`;

  document.getElementById("visit-plan").addEventListener("change", event => {
    const sel = event.target.closest("[data-day-pick]");
    if (!sel?.value) return;
    store.saveDayPick(campus.name, sel.dataset.dayPick, sel.value);
    renderVisit(ctx);
  });
  view.querySelector("[data-visit-ics]")?.addEventListener("click", () => {
    const ics = visitICS({ visit, campusName: campus.name, where: admissions ? `${admissions.name}, ${campus.name}` : campus.name, link,
      leaveNote: plan ? (spot ? `Park at ${spot.name} by ${formatTime(plan.park)}, then walk ${walkFromParking} min to ${admissions.name}.` : `Be at ${admissions?.name || "admissions"} by ${formatTime(plan.arrive)}.`) : "" });
    if (!ics) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    a.download = `${campus.slug}-visit.ics`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    status.textContent = "Calendar file saved. Open it to add the visit, with reminders.";
    trackEvent("visit-calendar", campus.name, "");
  });
}
