// GradWay for the web: campus picker, student/visitor dashboard, schedule,
// building directory and a campus map with the app's search behaviour.

import { loadCampuses, resolveBuildings, regionAround, formatDistance, walkMinutes, distanceMeters } from "./data.js";
import { cleanVisit, visitFromParams } from "./future.js";
import { renderVisit as visitPage, renderDay as dayPage } from "./future-pages.js";
import { isBlockedQuery } from "./screen.js";
import { runSearch, sortByDistance, bestNameMatch, nameMatchScore, prefetchCampus, placesFileKey, placeDetails, buildingEntrances, buildingSite, chooseEntrance, chooseDriveEntrance, intentFor, understand, CATEGORIES, QUICK_CATEGORIES, DETAIL_LAYERS, SEARCH_RADIUS_MILES } from "./search.js";
import { parseOpeningHours, openStatus, formatWeek } from "./hours.js";
import { initAnalytics, trackPage, trackEvent as countEvent, totalVisits } from "./analytics.js";
import { initInsights, record, recordVisit, cellOf } from "./insights-client.js";

// Actions that also count toward Campus Insights (anonymous; see insights-client.js).
const INSIGHT_ACTIONS = new Set(["schedule-import", "leave-notify-on", "leave-calendar", "tour-finish",
  "route-preview", "street-view", "safety-open", "share-location", "map-place", "hours-lookup", "recenter", "sponsor-click"]);
function trackEvent(name, ...rest) {
  countEvent(name, ...rest);
  if (INSIGHT_ACTIONS.has(name)) record("action", { name });
}
import { CampusMap, MAP_STYLES, escapeHTML as h, prefetchMapLibrary } from "./map.js";
import { currentWeather, weatherDetails } from "./weather.js";
import { travelRoute, nearestStreet } from "./route.js";
import { createNavigation } from "./nav.js";
import { store } from "./store.js";
import { loadStates, stateAt } from "./states.js";
import { parseICS, parsePasted } from "./schedule-import.js";
import { ALERT_TYPES, alertsFor, loadAlerts } from "./alerts.js";
import { leaveInfo, walkMinutesBetween, previousClass, buildICS } from "./reminders.js";
import { playTour } from "./tour.js";
import { storyPages } from "./story.js";
import { initTips, queueTips, dismissTip } from "./tips.js";
import { newTourId, bestOrder, encodeTour, decodeTour, googleMapsLinks, PATH_FACTOR, walkMinutesFor, ROAD_FACTOR, driveMinutesFor, tourMode } from "./tours.js";
import { loadOfficialCodes, buildCodeIndex, resolveBuilding, matchLocation, roomLine } from "./building-codes.js";
import { icon } from "./icons.js";
import { isDemo, demoInfo, loadDemo, endDemo } from "./demo.js";
import { loadHistory, storiesFor, storyOfTheDay, featuredStories, loadInventors, inventorsFor } from "./history.js";
import { greetingHTML, checkName, daySummary, weatherTip, spotFrom, spotId, weeklyRecap, recapHTML } from "./personal.js";
import { rectOf, animateConfirmIn, animateConfirmOut, washFrom } from "./confirm-motion.js";
import { forgetFeed, loadFeed, feedNow, feedCardHTML, feedPageHTML, mountEmbeds, eventsStripHTML, gameDayHTML, tickCountdowns } from "./feed.js";
import { qrSVG, qrPNG, qrCardPNG, stickerPNG } from "./qr.js";
import { renderShareKit } from "./sharekit.js";
import { warmParking, parkingNow, peakNow, garageFor, isParkingPlace } from "./parking.js";
import { lotStatus, teamLots, COMMON_PERMITS, VISITOR } from "./permits.js";
import { shuttleSystemFor, shuttleVehicles, reportedAgo } from "./shuttles.js";
import { watchConnection, onConnectionChange, connectionStatus } from "./connection.js";
import { saveCampusMap, savedCampusMap, removeCampusMap } from "./offline-map.js";
import { renderMove, leaveMove } from "./transfer.js";
import { setupLargeTitles } from "./large-title.js";
import { setupRewards, warmRewards, rewardsNow, rewardsCard, renderRewards, refreshMe, tripStarted, tripArrived, signedIn as rewardsSignedIn } from "./rewards.js";

const config = window.GRADWAY_CONFIG;
// "auto": the Campus Insights Worker also stores routes and serves calendar feeds.
for (const key of ["routeCacheURL", "calendarFeedURL", "rewardsURL", "picksURL", "placeInfoURL"]) if (config[key] === "auto" || config[key] === undefined) config[key] = config.insightsEndpoint || null;
setupRewards(config.rewardsURL);
const desktop = matchMedia("(min-width: 1000px)");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(navigator.userAgent);

const state = {
  campuses: [],
  isSample: false,
  campus: null,
  userPosition: null,
  map: null,
  searchGeneration: 0,
  searchAbort: null,
  lastSearchKey: null,
  results: [],
  selected: null,
  installPrompt: null
};

const $ = selector => document.querySelector(selector);
const view = $("#view");
setupLargeTitles(view);
const mapPane = $("#map-pane");
const sheet = $("#map-sheet");
const statusEl = $("#map-status");
const searchInput = $("#map-q");

// MARK: - Boot

async function boot() {
  applyTheme(themeNow().mode);
  // Light by day, dark from sunset to sunrise: check each minute and whenever GradWay comes back on screen.
  setInterval(followSky, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) followSky(); });
  view.innerHTML = `<div class="loading" role="status"><div class="spinner"></div><p>Loading campuses…</p></div>`;
  const [{ campuses, isSample }] = await Promise.all([loadCampuses(config), loadSponsors(), loadDeals(), loadCurated()]);
  state.campuses = campuses;
  state.isSample = isSample;
  const saved = campuses.find(c => c.name === store.campusName);
  if (saved) applyCampus(saved);

  initAnalytics(config);
  initTips({
    // Tips wait for the welcome screen, the tour, any dialog and turn-by-turn navigation to finish.
    blocked: () => Boolean(state.arriving || navigation?.active || document.querySelector(".tour, .arrival")),
    onEvent: (name, detail) => trackEvent(name, state.campus?.name, detail)
  });
  initInsights(config, () => ({ campus: state.campus?.name, role: state.campus ? (isFuture() ? "future" : isVisitor() ? "visitor" : store.modeFor(state.campus.name) ? "student" : "unknown") : null }));
  if (state.campus) recordVisit();
  buildMapChrome();
  // The Confirm page runs its own motion (js/confirm-motion.js), so no cross-fade into or out of it.
  window.addEventListener("hashchange", () => {
    const own = parseRoute().name === "confirm" || state.skipTransition;
    state.skipTransition = false;
    own ? render() : transition(render);
  });
  desktop.addEventListener("change", render);
  document.addEventListener("click", onClick);
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    state.installPrompt = event;
    if (routeName() === "dashboard") render();
  });
  render();
  // The map library loads when a map first opens; meanwhile, fetch it quietly so that's instant.
  prefetchMapLibrary();
  startReminderLoop();
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
    keepUpToDate();
  }
}

/**
 * A home-screen app is usually resumed, not reopened, so it can run last week's code for days: the browser only
 * looks for a new version when a page loads. So look again whenever GradWay comes back to the screen, and when
 * a new version has taken over, reload right then (within a few seconds of coming back, never mid-navigation),
 * or else the next time it comes back.
 */
function keepUpToDate() {
  const sw = navigator.serviceWorker;
  const hadController = Boolean(sw.controller);
  let pending = false, shownAt = Date.now();
  const reloadIfSafe = () => {
    if (!pending || navigation?.active || document.hidden) return;
    if (Date.now() - shownAt > 8000) return; // they're using it now: wait for the next return
    pending = false;
    location.reload();
  };
  sw.addEventListener("controllerchange", () => { if (hadController) { pending = true; reloadIfSafe(); } });
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) return;
    shownAt = Date.now();
    reloadIfSafe();
    try { await (await sw.getRegistration())?.update(); } catch { /* offline: try next time */ }
  });
}

/** "Version 231" in the footer, read from the offline copy's name, so testers can tell which build they're on. */
async function showAppVersion() {
  try {
    const name = (await caches.keys()).find(key => /^gradway-web-v\d+$/.test(key));
    if (name) document.querySelectorAll(".app-version").forEach(el => { el.textContent = `GradWay web version ${name.replace(/\D+/g, "")}`; });
  } catch { /* no offline copy yet */ }
}

/** Sponsored places (data/sponsors.json), keyed by campus name. Optional: a missing file means none. */
async function loadSponsors() {
  state.sponsors = {};
  if (!config.sponsorsURL) return;
  try {
    const response = await fetch(config.sponsorsURL, { cache: "no-store" });
    if (!response.ok) return;
    const json = await response.json();
    state.sponsors = json.campuses || {};
  } catch { /* no sponsors */ }
}

/** Campus picks (data/curated.json): places a campus or the GradWay team adds by hand, Bully Walk style,
 * for what the map is missing (a cafeteria inside a building, the coffee counter in the student center). */
async function loadCurated() {
  state.curated = {};
  state.buildingSpots = {};
  const load = async (url, apply) => {
    if (!url) return;
    try {
      const response = await fetch(url, { cache: "no-cache" });
      if (response.ok) apply((await response.json()).campuses || {});
    } catch { /* none */ }
  };
  await Promise.all([load(config.curatedURL, c => { state.curated = c; }), load(config.buildingSpotsURL, c => { state.buildingSpots = c; })]);
}
/** Listed buildings the weekly lookup placed (data/building-spots.json), as picks. A hand-made campus pick always wins. */
function buildingSpotsFor(campus, taken) {
  const spots = state.buildingSpots?.[campus?.name]?.spots || {};
  return Object.entries(spots).filter(([name]) => !taken.has(normalizeName(name))).map(([name, s]) => ({
    name, lat: s.lat, lng: s.lng, category: "academic", kind: s.kind && s.kind !== "Place" ? s.kind : "Campus building",
    aliases: s.found && normalizeName(s.found) !== normalizeName(name) ? [s.found] : [], auto: true
  }));
}
/** A listed building the weekly lookup couldn't find on the map: no point making someone wait on a search. */
function knownMissing(campus, name) {
  const q = normalizeName(name);
  return (state.buildingSpots?.[campus?.name]?.missing || []).some(n => normalizeName(n) === q);
}
/** Places the GradWay team approved on places-admin.html (often from students' suggestions), served by the Worker. */
const picksLoading = {};
function loadServerPicks(campus) {
  state.serverPicks = state.serverPicks || {};
  state.campusWords = state.campusWords || {};
  if (!config.picksURL || !campus || state.serverPicks[campus.name]) return Promise.resolve();
  return (picksLoading[campus.name] ||= (async () => {
    try {
      const response = await fetch(`${String(config.picksURL).replace(/\/$/, "")}/places/picks?campus=${encodeURIComponent(campus.name)}`);
      if (response.ok) {
        const json = await response.json();
        state.serverPicks[campus.name] = json.picks || [];
        // Words the GradWay team taught on places-admin.html ("cups" means coffee here).
        state.campusWords[campus.name] = new Map((json.words || []).map(w => [normalizeName(w.word), w.means]));
        // Parking by permit: the campus's permits and lot rules (set on places-admin.html).
        state.campusParking = state.campusParking || {};
        state.campusParking[campus.name] = json.parking || null;
      }
    } catch { /* offline: data/curated.json still works */ }
    finally { delete picksLoading[campus.name]; }
  })());
}
/** What a word taught for this campus (or every campus) means: a category key, or null. */
function taughtMeaning(campus, query) {
  const words = state.campusWords?.[campus?.name];
  if (!words?.size) return null;
  const q = normalizeName(query);
  const means = words.get(q) || words.get(q.replace(/^(where (is|are|can i (get|find|buy)) |the |a |an )+/, "").replace(/ (near me|nearby|on campus)$/, ""));
  return means && CATEGORIES[means] ? { key: means, reason: CATEGORIES[means].reason || null, alert: null, taught: true } : null;
}
function curatedFor(campus) {
  const hand = [...(state.curated?.[campus?.name] || []), ...(state.serverPicks?.[campus?.name] || [])];
  const taken = new Set(hand.flatMap(c => [c.name, ...(c.aliases || [])]).map(normalizeName));
  return [...hand, ...buildingSpotsFor(campus, taken)].filter(c => c.name && Number.isFinite(c.lat) && Number.isFinite(c.lng));
}
/** Campus picks for a quick search (by category) or a typed search (by name, alias or category word). */
function curatedMatches(campus, categoryKey, query, { exact = false } = {}) {
  const q = query ? normalizeName(query) : "";
  return curatedFor(campus).map((c, i) => ({ c, i })).filter(({ c }) => {
    const cats = [c.category, ...(c.categories || [])].filter(Boolean);
    if (exact) return Boolean(q) && [c.name, ...(c.aliases || [])].some(n => normalizeName(n) === q); // a building tapped in the list: only its own pick
    if (q.length < 3) return false;
    return [c.name, ...(c.aliases || [])].some(n => normalizeName(n).includes(q)) || cats.some(k => normalizeName(CATEGORIES[k]?.label || k) === q);
  }).map(({ c, i }) => ({
    id: `pick-${i}-${c.name}`, name: c.name, lat: c.lat, lng: c.lng,
    kind: c.kind || CATEGORIES[c.category]?.label || (c.category === "academic" ? "Academic building" : "Campus place"),
    address: c.where || null,
    info: (c.hours || c.phone || c.url) ? { phone: c.phone || null, hours: c.hours || null, website: c.url || null } : null,
    curated: true, ...(c.auto ? { auto: true } : {})
  }));
}

/** Deals of the Month (data/deals.json): national student discounts plus campus-only ones. */
async function loadDeals() {
  state.deals = null;
  try {
    const response = await fetch(config.dealsURL || "data/deals.json", { cache: "no-cache" });
    if (response.ok) state.deals = await response.json();
  } catch { /* no deals */ }
}

const today = () => new Date().toISOString().slice(0, 10);
function sponsorsFor(campus) {
  return (state.sponsors?.[campus?.name] || []).filter(s =>
    s.name && Number.isFinite(s.lat) && Number.isFinite(s.lng) && (!s.ends || s.ends >= today()));
}

function sponsorPlace(s, i) {
  return {
    id: `sponsor-${i}-${s.name}`,
    name: s.name,
    lat: s.lat, lng: s.lng,
    kind: "Sponsored",
    address: s.address || null,
    offer: s.offer || null,
    url: s.url || null,
    info: (s.phone || s.hours) ? { phone: s.phone || null, hours: s.hours || null, website: null } : null,
    sponsored: true
  };
}

function transition(update) {
  if (document.startViewTransition && !reducedMotion.matches) {
    const t = document.startViewTransition(update);
    // A skipped or slow transition is harmless; don't report it as an error.
    [t.ready, t.finished, t.updateCallbackDone].forEach(p => p?.catch(() => {}));
  } else {
    update();
  }
}

/**
 * A short welcome after confirming a campus: the campus badge, its name and three
 * real setup steps (buildings, weather, nearby places), then it fades into the
 * dashboard. About two seconds; tap to skip. Quicker and still with reduced motion.
 */
function playArrival(campus) {
  document.querySelector(".arrival")?.remove();
  const quick = reducedMotion.matches;
  const mode = store.modeFor(campus.name);
  const overlay = document.createElement("div");
  overlay.className = `arrival${quick ? " is-quick" : ""}`;
  overlay.setAttribute("role", "status");
  overlay.style.cssText = `--campus:${campus.theme};--campus-rgb:${campus.themeRGB};--accent:${campus.accent}`;
  const steps = [
    ["building", campus.buildings.length ? `Loading ${campus.buildings.length} buildings` : "Loading campus buildings"],
    ["sun", "Checking the weather on campus"],
    ["pin", "Finding places within 6 miles"]
  ];
  overlay.innerHTML = `
    <div class="arrival-glow"></div>
    <div class="arrival-inner">
      <div class="arrival-badge"><span class="arrival-ring"></span><span class="arrival-ring two"></span>${badge(campus)}</div>
      <p class="eyebrow gold">${mode === "visitor" ? "Welcome, visitor" : "Welcome to"}</p>
      <h1 class="arrival-name">${h(campus.name)}</h1>
      <ul class="arrival-steps">${steps.map(([ic, text], i) => `<li data-step="${i}"><span class="arrival-dot">${icon(ic)}</span><span>${h(text)}</span><span class="arrival-check">${icon("chevronRight")}</span></li>`).join("")}</ul>
      <p class="arrival-skip">Tap to skip</p>
    </div>`;
  document.body.append(overlay);
  requestAnimationFrame(() => overlay.classList.add("is-in"));

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const capped = (promise, ms) => Promise.race([Promise.resolve(promise).catch(() => {}), wait(ms)]);
  const work = [
    capped(resolveBuildings(campus), 2200),
    capped(campus.region ? currentWeather(config, campus.region.center) : null, 2200),
    wait(quick ? 300 : 900) // nearby places keep loading in the background
  ];
  const pace = quick ? 150 : 450;
  let closed = false, finished;
  state.arriving = new Promise(resolve => { finished = resolve; });
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.classList.add("is-out");
    setTimeout(async () => {
      overlay.remove();
      // First campus on this device: the walkthrough comes next, then the Student or Visitor question.
      if (!store.tourSeen) {
        store.tourSeen = true;
        await startTour(campus);
      }
      state.arriving = null;
      finished();
    }, quick ? 150 : 520);
  };
  overlay.addEventListener("click", close);
  (async () => {
    for (let i = 0; i < work.length; i++) {
      await Promise.all([work[i], wait(pace)]);
      overlay.querySelector(`[data-step="${i}"]`)?.classList.add("is-done");
    }
    await wait(quick ? 200 : 550);
    close();
  })();
  // Never hold anyone up for more than four seconds.
  setTimeout(close, 4000);
}

/** Someone tapped one of the map's own place icons (a café, a statue, a shop). */
/** A long press on an empty spot: drop a pin, and offer directions to it or to suggest what's there. */
function pressedMap(spot) {
  if (!state.campus || navigation?.active || state.map?.isTourPlaying || $("#suggest-picker")) return;
  const miles = distanceMeters(state.campus.region.center, spot) / 1609.34;
  if (miles > SUGGEST_MAX_MILES) return;
  try { navigator.vibrate?.(15); } catch { /* not on every phone */ }
  if ($("#sg-name") && state.suggest) { // the suggestion form is open: move its spot here
    state.pressedSpot = spot;
    state.map.dropPin(spot);
    setSuggestSpot(spot, "press");
    return;
  }
  resetSearch();
  state.map.dropPin(spot);
  state.pressedSpot = spot;
  sheet.hidden = false;
  expandSheet();
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="sheet-head"><p class="sheet-title">Dropped pin</p>
      <button class="icon-btn sheet-close" data-action="pin-dismiss" aria-label="Close">${icon("close")}</button></div>
    <div class="pressed-spot">
      <button class="btn btn-gold" type="button" data-action="directions-here-pin">${icon("directions")} Get directions here</button>
      ${config.picksURL ? `<p class="muted">Is something missing here? If there's a building, place or entrance GradWay doesn't show, tell us and we'll add it for everyone.</p>
      <button class="btn btn-glass" type="button" data-action="suggest-here-pin">${icon("plus")} Suggest a place here</button>` : ""}
      <p class="muted small">${spot.lat.toFixed(5)}, ${spot.lng.toFixed(5)} · ${formatDistance(distanceMeters(state.campus.region.center, spot))} from the middle of campus</p>
    </div>`;
  trackEvent("map-long-press", state.campus.name);
}

function pickMapPlace(place) {
  if (!state.campus) return;
  const already = state.results.find(r => r.name === place.name && Math.abs(r.lat - place.lat) < 0.0005 && Math.abs(r.lng - place.lng) < 0.0005);
  if (already) { selectItem(already); return; }
  resetSearch();
  const kind = place.kind ? place.kind.replace(/_/g, " ").replace(/^./, c => c.toUpperCase()) : "Place";
  const item = { id: `map-${place.name}-${place.lat.toFixed(5)}`, name: place.name, lat: place.lat, lng: place.lng, kind, findByName: true };
  state.results = [item];
  state.map.setPins([item], selectItem);
  searchInput.value = place.name;
  $("#map-clear").hidden = false;
  document.querySelectorAll("#map-chips .chip").forEach(chip => chip.classList.remove("is-active"));
  showStatus("");
  // Leave the old search in the address bar's history, so tapping its chip again searches again.
  state.lastSearchKey = null;
  try { history.replaceState(null, "", "#/map"); } catch {}
  selectItem(item);
  trackEvent("map-place", state.campus.name, place.name);
}

/** "The GradWay story": from Bully Walk at Mississippi State to GradWay. */
const storyLook = () => state.campus || state.campuses?.find(c => /Mississippi State/.test(c.name)) || state.campuses?.[0];
function startStory(campus = storyLook()) {
  if (!campus || document.querySelector(".tour")) return Promise.resolve();
  trackEvent("story-start", campus.name);
  return playTour({
    campus, reducedMotion: reducedMotion.matches, className: "is-story",
    list: storyPages(state.campuses || []), label: "The GradWay story", closeLabel: "Close the story", lastLabel: "Explore GradWay",
    track: (event, detail) => trackEvent(event.replace(/^tour/, "story"), campus.name, detail)
  });
}

function startTour(campus = state.campus) {
  if (!campus || document.querySelector(".tour")) return Promise.resolve();
  trackEvent("tour-start", campus.name);
  return playTour({
    campus,
    visitor: store.modeFor(campus.name) === "visitor",
    reducedMotion: reducedMotion.matches,
    track: (event, detail) => trackEvent(event, campus.name, detail)
  });
}

function applyCampus(campus) {
  state.campus = campus;
  store.campusName = campus.name;
  // The theme follows this campus's sunrise and sunset.
  if (campus.center) { try { localStorage.setItem("gradway.sunAt", JSON.stringify([campus.center.lat, campus.center.lng])); } catch { /* private mode */ } followSky(); }
  recordVisit();
  // Visitor and hourly parking (rates, ParkMobile zones), for the dashboard row and parking place cards.
  warmParking(campus.name, config.parkingURL).then(info => { if (info && state.campus?.name === campus.name) fillParkingSlot(); });
  // GradWay Rewards: whether this campus has it (a small, cached request), for the dashboard card and arrivals.
  loadServerPicks(campus);
  warmRewards(campus.name).then(() => { if (state.campus?.name === campus.name) fillRewardsSlot(); });
  if (store.calendarFeed && store.calendarFeed.v !== 2) queueFeedUpdate(); // add the time zone to feeds made before it was sent
  setTimeout(checkPush, 2500); // leave-by notifications from the server: turn on for students who already allowed them, keep the class list fresh
  const root = document.documentElement.style;
  root.setProperty("--campus", campus.theme);
  root.setProperty("--campus-rgb", campus.themeRGB);
  root.setProperty("--accent", campus.accent);
  $('meta[name="theme-color"]').setAttribute("content", "#0d1322");
  document.title = `${campus.name} · GradWay`;
  state.lastSearchKey = null;
  if (state.map) {
    resetSearch();
    state.map.setCampus(campus);
  }
  resolveBuildings(campus).then(() => { if (routeName() === "buildings") render(); });
  state.weather = null;
  // Fetch every quick category and map detail for this campus once a week, in the background.
  if (campus.region) setTimeout(() => prefetchCampus(config, campus.region, campus.slug).then(() => applyOverlays()).catch(() => {}), 1200);
}

// MARK: - Routing

function parseRoute(hash = location.hash) {
  const raw = String(hash).replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  return { name: parts[0] || "dashboard", arg: parts[1] ? decodeURIComponent(parts[1]) : null, params: new URLSearchParams(query) };
}

const routeName = () => parseRoute().name;

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

/** Render again after a change, redrawing the page beside the map too (it's normally kept as is). */
function rerender() {
  state.renderedLeft = null;
  render();
}

function render() {
  // On phones the building list lives on the Map tab; laptops keep it beside the map.
  if (parseRoute().name === "buildings" && !desktop.matches) history.replaceState(null, "", "#/map?list=buildings");
  const route = parseRoute();
  trackTrail();
  if (route.name !== "map") closeBuildingList();

  // Leaving the map while picking tour stops (back button, swipe, anything but Done) finishes
  // the same way Done does, so the "Adding to … tour" bar doesn't linger.
  if (state.addingToTour && route.name !== "map") {
    state.addingToTour = null;
    state.bestOrderTipPending = true;
    $("#tour-adding")?.remove();
    mapPane.classList.remove("is-adding-tour");
  }

  // Campus deep link: #/c/mississippi-state-university opens its confirmation page
  // (or the dashboard if it's already the chosen campus).
  if (route.name === "c") {
    const campus = state.campuses.find(c => c.slug === route.arg);
    const target = !campus ? "#/campuses" : state.campus?.name === campus.name ? "#/" : `#/confirm/${campus.slug}`;
    history.replaceState(null, "", target);
    return render();
  }

  // Directions link: #/go?c=<campus>&to=<name>&at=<lat,lng>&m=walk|bike|drive&sf=1&from=<name>&fat=<lat,lng>
  // (from orientation emails, event pages and QR codes on signs). It picks the campus, then opens the route.
  // Class reminders add the same c= to map and schedule links (by slug, or by name from the server), so a
  // reminder tapped after switching to another campus opens the class's campus first.
  if (route.name === "go" || (["map", "schedule"].includes(route.name) && route.params.get("c"))) {
    const wanted = route.params.get("c");
    const campus = state.campuses.find(c => c.slug === wanted || c.name === wanted) || state.campus;
    if (!campus) { history.replaceState(null, "", "#/campuses"); return render(); }
    const switched = state.campus && state.campus.name !== campus.name;
    if (state.campus?.name !== campus.name) applyCampus(campus);
    if (switched) setTimeout(() => toast(`Switched to ${campus.name} for this class`), 600);
    const params = new URLSearchParams(route.params);
    params.delete("c");
    const rest = params.toString();
    history.replaceState(null, "", route.name === "schedule" ? `#/schedule${rest ? `?${rest}` : ""}` : `#/map?${rest}`);
    return render();
  }

  // The GradWay story link (#/story), for the partners page, emails and pitches. Works before a campus is picked.
  if (route.name === "story") {
    const look = storyLook();
    history.replaceState(null, "", state.campus ? "#/" : "#/welcome");
    render();
    if (look) startStory(look);
    return;
  }

  // Demo link: #/demo works before a campus is picked (Mississippi State), and #/demo?campus=<slug> picks one.
  // The campus in use before is remembered, so ending the demo goes back to it (or to no campus).
  if (route.name === "demo" && (!state.campus || route.params.get("campus"))) {
    const wanted = route.params.get("campus");
    const campus = state.campuses.find(c => c.slug === wanted || c.name === wanted)
      || (!state.campus && (state.campuses.find(c => c.name === "Mississippi State University") || state.campuses[0]));
    if (campus && state.campus?.name !== campus.name) {
      if (!isDemo() && !state.demoPrior) state.demoPrior = { campus: rawSetting("campus"), modes: rawSetting("modes") };
      applyCampus(campus);
      if (!store.modeFor(campus.name)) store.setMode(campus.name, "student");
    }
    history.replaceState(null, "", "#/demo");
  }

  // Share-kit link: #/join/<campus>?d=<design>, on every post and flyer from Help GradWay grow. Counts the visit
  // for that design, then lets a newcomer confirm the campus (someone already on GradWay just goes home).
  if (route.name === "join") {
    const campus = state.campuses.find(c => c.slug === route.arg);
    trackEvent("share-kit-visit", campus?.name || route.arg || "", route.params.get("d") || "");
    history.replaceState(null, "", !campus ? (state.campus ? "#/" : "#/welcome") : state.campus?.name === campus.name ? "#/" : `#/confirm/${campus.slug}`);
    return render();
  }

  if (!state.campus && !["campuses", "welcome", "confirm", "move"].includes(route.name)) {
    history.replaceState(null, "", "#/welcome");
    return render();
  }
  if (state.campus && route.name === "welcome") {
    history.replaceState(null, "", "#/");
    return render();
  }

  document.body.dataset.route = route.name;
  syncDemoBadge();
  // On the dashboard our pull to refresh takes over from the browser's own (Android), so there's one.
  document.documentElement.classList.toggle("own-pull-refresh", route.name === "dashboard");
  // WCAG 2.4.2: the tab title names the screen, so a screen reader (and the tab bar) says where you are.
  const screenTitles = { map: "Map", buildings: "Buildings", schedule: "My classes", import: "Import classes", tours: "Your tours", tour: "Tour", parking: (state.campus && parkingNow(state.campus.name)?.title) || "Visitor & hourly parking", rewards: "Rewards", visit: "Plan your visit", day: "A day as a student", feed: "Campus feed", campuses: "Choose your campus", welcome: "Welcome", confirm: "Your campus", move: "Move to another device", data: "Your data on this device", grow: "Help GradWay grow" };
  document.title = [screenTitles[route.name], state.campus?.name, "GradWay"].filter(Boolean).join(" · ");
  const showsMap = route.name === "map" || (desktop.matches && state.campus && route.name !== "confirm");
  mapPane.hidden = !showsMap;
  showsMap ? startShuttles() : stopShuttles();
  // Leaving the map ends the trip; the place card is back, with its route, on return.
  if (!showsMap && navigation?.active) navigation.stop();
  document.body.classList.toggle("no-map", !showsMap);

  // The list the person came from (dashboard, buildings, classes) stays where it was:
  // beside the map on a wide screen, and one tap back on a phone.
  const renderers = { dashboard: renderDashboard, deals: renderDeals, campuses: renderCampuses, schedule: renderSchedule, import: renderImport, buildings: renderBuildings, welcome: renderWelcome, confirm: () => renderConfirm(route.arg), tours: renderTours, feed: renderFeed, campus: renderFeed, data: renderData, tour: () => renderTour(route.name === "tour" ? route.arg : parseRoute(state.leftHash || "").arg), parking: renderParking,
    visit: () => renderVisitRoute(route.params), day: () => dayPage(futureCtx()),
    demo: renderDemo,
    history: renderHistory,
    grow: () => renderShareKit({ view, campus: state.campus, icon, h, footer, track: trackEvent, toast, store }),
    move: () => renderMove({ view, footer, track: trackEvent, endpoint: config.insightsEndpoint, code: route.arg, isCurrent: () => state.renderedLeft === "move" }),
    rewards: () => renderRewards({ view, campus: state.campus, footer, track: trackEvent, isCurrent: () => state.renderedLeft === "rewards" && state.campus?.name === store.campusName }) };
  trackPage(route.name === "confirm" ? state.campuses.find(c => c.slug === route.arg) : state.campus,
    route.name === "map" ? (route.params.get("cat") ? `map/${route.params.get("cat")}` : route.params.get("q") ? "map/search" : "map") : route.name);
  const cameFrom = state.lastRouteName;
  if (cameFrom === "move" && route.name !== "move") leaveMove(); // the camera and the waiting stop
  if (cameFrom && cameFrom !== "map" && route.name === "map") saveScroll(cameFrom);
  if (route.name !== "map" && renderers[route.name]) { state.leftRoute = route.name; state.leftHash = location.hash || "#/"; }
  const leftRoute = route.name === "map" ? (desktop.matches ? (state.leftRoute || "dashboard") : null) : route.name;
  const alreadyShowing = route.name === "map" && state.renderedLeft === leftRoute && view.childElementCount;
  if (leftRoute && !alreadyShowing) {
    (renderers[leftRoute] || renderDashboard)();
    state.renderedLeft = leftRoute;
    if (cameFrom === "map" && leftRoute === state.leftRoute) restoreScroll(leftRoute);
    else if (route.name !== "map") scrollPage(0);
  }
  if (route.name !== "map" && !leftRoute) state.renderedLeft = null;
  showVisitCount();
  state.lastRouteName = route.name;
  markActiveBuilding(route);

  if (showsMap) showMap(route);
  if (state.campus && route.name !== "campuses") promptForModeIfNeeded();
  if (state.campus && leftRoute === "dashboard") queueHomeTips();
  if (state.campus && showsMap) queueMapTips();
  if (showsMap && state.pendingSuggest) { const ask = state.pendingSuggest; state.pendingSuggest = null; setTimeout(() => showSuggestForm(ask), 500); }
  rememberTab(route);
  updateTabbar();
}

// MARK: - Tab bar (phones): Home · Map · Campus

const TAB_OF = { dashboard: "home", data: "home", move: "home", deals: "home", grow: "home", schedule: "home", import: "home", buildings: "map", parking: "home", rewards: "home", visit: "home", day: "home",
  map: "map", campus: "campus", feed: "campus", tours: "campus", tour: "campus", history: "campus" };
const TAB_ROOT = { home: "#/", map: "#/map", campus: "#/campus" };
const tabbar = $("#tabbar");
tabbar.querySelector('[data-tab="home"]').innerHTML = `${icon("home")}<span>Home</span>`;
tabbar.querySelector('[data-tab="map"]').innerHTML = `${icon("map")}<span>Map</span>`;
tabbar.querySelector('[data-tab="campus"]').innerHTML = `${icon("university")}<span>Campus</span>`;

/** Each tab comes back to where you left it (a page under Home, a feed tab). The map keeps its own place. */
function rememberTab(route) {
  const tab = TAB_OF[route.name];
  if (tab && tab !== "map") (state.tabHash ||= {})[tab] = location.hash || TAB_ROOT[tab];
}

function updateTabbar() {
  const name = routeName(), tab = TAB_OF[name];
  const busyMap = name === "map" && (!sheet.hidden || mapPane.matches(".is-navigating, .is-touring") || state.addingToTour);
  const off = !state.campus || !tab || desktop.matches || busyMap || document.body.classList.contains("is-typing");
  tabbar.hidden = off;
  document.body.classList.toggle("has-tabbar", !off);
  for (const a of tabbar.querySelectorAll(".tab")) {
    const on = a.dataset.tab === tab;
    a.classList.toggle("is-on", on);
    if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    a.href = on ? TAB_ROOT[a.dataset.tab] : state.tabHash?.[a.dataset.tab] || TAB_ROOT[a.dataset.tab];
  }
}

tabbar.addEventListener("click", event => {
  const a = event.target.closest(".tab");
  if (!a) return;
  const tab = a.dataset.tab;
  trackEvent("tab", state.campus?.name, tab);
  // Tapping the tab you're on goes to its first page, back at the top.
  if (TAB_OF[routeName()] === tab) {
    event.preventDefault();
    if (tab !== "map") { if (location.hash !== TAB_ROOT[tab] && !(tab === "home" && !location.hash)) go(TAB_ROOT[tab]); else scrollPage(0, true); }
  }
});
// The bar steps aside while a building card, directions, navigation or a tour has the screen, and while typing.
new MutationObserver(updateTabbar).observe(sheet, { attributes: true, attributeFilter: ["hidden"] });
new MutationObserver(updateTabbar).observe(mapPane, { attributes: true, attributeFilter: ["class"] });
desktop.addEventListener?.("change", () => { if (desktop.matches) closeBuildingList(); updateTabbar(); });
document.addEventListener("focusin", event => {
  if (event.target.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select") && !desktop.matches) { document.body.classList.add("is-typing"); updateTabbar(); }
});
// MARK: - Back buttons go back to where you came from (Tours opened from the Campus tab goes back to Campus)

/**
 * The pages visited in this session, by their place in the browser's own history: each history entry is
 * numbered (history.state.gw), so state.trail[n] is the page n steps in, and going back and forward keeps
 * the trail true. replaceState/pushState keep the number on the entry.
 */
let navIndex = history.state?.gw ?? 0;
const rawReplace = history.replaceState.bind(history), rawPush = history.pushState.bind(history);
history.replaceState = (st, title, url) => rawReplace(st ?? { gw: navIndex }, title, url);
history.pushState = (st, title, url) => { navIndex++; rawPush(st ?? { gw: navIndex }, title, url); };
function trackTrail() {
  const trail = (state.trail ||= []);
  const n = history.state?.gw;
  if (n == null) { if (trail.length) navIndex++; rawReplace({ gw: navIndex }, "", location.href); } // a new page
  else navIndex = n; // back, forward, or a page already numbered
  trail.length = navIndex;
  trail[navIndex] = location.hash || "#/";
}

// Back always goes up a level, to the page you came down from: Tours → wherever you opened Tours from
// (Home or Campus), never back down into a tour you just left. Pages by level; the map isn't a level.
const PAGE_LEVEL = { dashboard: 0, campus: 0, feed: 0, data: 1, move: 1, tours: 1, history: 1, schedule: 1, deals: 1, buildings: 1, parking: 1, rewards: 1, visit: 1, day: 1, tour: 2, import: 2 };
document.addEventListener("click", event => {
  const back = event.target.closest('#view .page-header a.icon-btn[aria-label^="Back"]');
  if (!back || event.defaultPrevented || event.metaKey || event.ctrlKey) return;
  const here = PAGE_LEVEL[routeName()];
  if (here == null) return; // laptop with the map in front: the button's own page
  const trail = state.trail || [];
  for (let i = navIndex - 1; i >= 0; i--) {
    if (!trail[i]) break; // before this visit (or a reload): the button's own page
    const name = parseRoute(trail[i]).name;
    if (name === "map" || PAGE_LEVEL[name] == null || PAGE_LEVEL[name] >= here) continue;
    event.preventDefault();
    history.go(i - navIndex); // real back steps, so the browser's back button agrees
    return;
  }
  // Nothing above it in this visit (opened from a link): the button's own page.
}, true);

// MARK: - The building list on the map (phones: the Map tab; laptops: also beside the map at #/buildings)

const buildingPanel = $("#map-buildings");

function setupBuildingList() {
  buildingPanel.addEventListener("click", event => {
    if (event.target.closest("[data-mb-close]")) { closeBuildingList(); return; }
    const row = event.target.closest("[data-building]");
    if (!row) return;
    const name = row.dataset.building;
    closeBuildingList();
    searchInput.blur();
    trackEvent("building-list-pick", state.campus?.name, "map");
    go(`#/map?q=${encodeURIComponent(name)}&exact=1`);
  });
  $("#map-chips").addEventListener("click", event => {
    if (!event.target.closest('[data-action="building-list"]')) return;
    if (desktop.matches) { go("#/buildings"); return; }
    openBuildingList();
    searchInput.focus({ preventScroll: true });
  });
  searchInput.addEventListener("focus", () => { if (!searchInput.value.trim()) openBuildingList(); });
  searchInput.addEventListener("input", () => { if (state.buildingListOpen) filterBuildingList(); else if (!searchInput.value.trim()) openBuildingList(); });
  $("#map-search").addEventListener("submit", () => closeBuildingList());
  $("#map").addEventListener("pointerdown", () => closeBuildingList());
  document.addEventListener("keydown", event => { if (event.key === "Escape" && !buildingPanel.hidden) closeBuildingList(); });
}

/** Shows the chip only where there's a list to open. */
function updateBuildingChip() {
  const chip = document.querySelector('#map-chips [data-action="building-list"]');
  if (chip) chip.hidden = !state.campus?.buildings?.length;
}

function openBuildingList() {
  const campus = state.campus, names = campus?.buildings || [];
  // Laptops already list buildings in the card beside the search and on the left, so no pop-up there.
  if (!names.length || desktop.matches) return;
  if (buildingPanel.dataset.mbCampus !== campus.name) {
    buildingPanel.dataset.mbCampus = campus.name;
    buildingPanel.innerHTML = `
      <div class="mb-head"><p class="sheet-title">Buildings</p><span class="muted small" id="mb-count"></span>
        <button class="icon-btn subtle" type="button" data-mb-close aria-label="Close the building list">${icon("close")}</button></div>
      <div class="mb-list" id="mb-list">${names.map(name => `<button class="mb-row" type="button" data-building="${h(name)}" data-search="${h(name.toLowerCase())}">${icon("building")}<span>${h(name)}</span></button>`).join("")}</div>
`;
  }
  state.buildingListOpen = true;
  searchInput.placeholder = "Type a building, or search anything";
  filterBuildingList();
}

function closeBuildingList() {
  state.buildingListOpen = false;
  buildingPanel.hidden = true;
  document.body.classList.remove("building-list-open");
}

function filterBuildingList() {
  const term = searchInput.value.trim().toLowerCase();
  let shown = 0;
  for (const row of buildingPanel.querySelectorAll(".mb-row")) { row.hidden = Boolean(term) && !row.dataset.search.includes(term); if (!row.hidden) shown++; }
  const total = state.campus?.buildings?.length || 0;
  $("#mb-count").textContent = term ? `${shown} of ${total}` : `${total} on campus`;
  // A search that isn't a building ("coffee", "printer") steps the list aside instead of saying "no match".
  const show = shown > 0 || !term;
  buildingPanel.hidden = !show;
  document.body.classList.toggle("building-list-open", show);
}

document.addEventListener("focusout", () => setTimeout(() => {
  if (!document.activeElement?.matches?.("input, textarea, select")) { document.body.classList.remove("is-typing"); updateTabbar(); }
}, 50));

// MARK: - First-time tips (js/tips.js)

function queueHomeTips() {
  queueTips("home", [
    { target: ".dash-search", title: "Search anything", body: "Tap here to find a building, or type what you need, like <b>printer</b>, <b>headache</b> or <b>flat tire</b>." },
    { target: ".next-card", when: () => !isVisitor(), title: "Add your class schedule", body: "Tap here to add your classes. Your next class shows up top with the walk time and a reminder to leave." },
    { target: ".next-card", when: () => isVisitor(), title: "Start with parking", body: "Tap here to find parking on the map. Pick a lot and GradWay gets you there, then walks you to where you're headed." },
    { target: 'button.pill[data-action="mode"]', title: "Student or visiting?", body: "Switch here anytime. Student mode adds your student portal, class schedule and leave-by reminders.", pad: 5 },
    { target: "a[data-change-campus]", title: "Visiting another school?", body: "Change campus here, at the bottom of your dashboard. GradWay works at dozens of universities across the South.", pad: 5 }
  ], {
    ...(config.universityURL ? { done: { title: "You're all set", body: "Replay these tips anytime in GradWay University." } } : {}),
    // The last tip sits at the bottom of the dashboard: take them back to the top when the tips close.
    onEnd: () => (document.querySelector(".dash-hero") || document.querySelector("#view"))?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
  });
  // Its own tip, so people who already saw the dashboard tour still get it once.
  queueTips("theme", [
    { target: ".theme-btn", title: "Light or dark", pad: 2, body: "GradWay turns dark at sunset and light again at sunrise. Tap here to switch now; it goes back to automatic at the next sunrise or sunset." }
  ]);
}

function queueMapTips() {
  queueTips("map-style", [
    { target: "#map-layers", title: "Map style and details", body: "Tap here to switch to satellite or light, and show <b>bus stops</b>, <b>emergency phones</b> and <b>accessible entrances</b>.", pad: 5 }
  ]);
}

const scrollPositions = {};
const pageScroller = () => (desktop.matches ? view : document.scrollingElement);
function saveScroll(name) { scrollPositions[name] = pageScroller().scrollTop; }
function scrollPage(top) { pageScroller().scrollTop = top; }
function restoreScroll(name) { requestAnimationFrame(() => scrollPage(scrollPositions[name] || 0)); }

/** Highlights the building that's open on the map, when the building list is showing. */
function markActiveBuilding(route) {
  const query = route.name === "map" ? route.params.get("q") : null;
  document.querySelectorAll("#building-list .row").forEach(row => {
    row.classList.toggle("is-active", Boolean(query) && row.dataset.name === query);
  });
}

// MARK: - Dashboard

// Future students (choosing a college) see the campus as visitors do: no classes or class reminders.
const isFuture = () => store.modeFor(state.campus.name) === "future";
const isVisitor = () => ["visitor", "future"].includes(store.modeFor(state.campus.name));

/** Always the school's initials, never a university logo (campus.json's Logo field is ignored here). */
function badge(campus, size = "") {
  return `<span class="badge ${size}" style="--badge:${campus.theme}"><span class="${campus.initials.length > 3 ? "long" : ""}">${h(campus.initials)}</span></span>`;
}

function minutesOf(time) {
  const [hh, mm] = String(time).split(":").map(Number);
  return hh * 60 + mm;
}

function formatTime(time) {
  const [hh, mm] = String(time).split(":").map(Number);
  const suffix = hh >= 12 ? "PM" : "AM";
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${suffix}`;
}

/** Same rules as GradWayDashboardViewController.loadNextClass. */
function nextClass() {
  if (isVisitor()) return { eyebrow: "Visiting", text: "Find parking", href: "#/map?cat=parking", walk: true };
  const classes = store.classes;
  if (!classes.length) return { eyebrow: "Next class", text: "Add your classes", href: "#/schedule", add: true };
  const now = new Date();
  const day = now.getDay();
  if (day === 0 || day === 6) return { eyebrow: "Next class", text: "No classes today", href: "#/schedule" };
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const next = classes
    .filter(c => c.days.includes(day))
    .sort((a, b) => minutesOf(a.time) - minutesOf(b.time))
    .find(c => minutesOf(c.time) >= nowMinutes);
  if (!next) return { eyebrow: "Next class", text: "No more classes today", href: "#/schedule" };
  return {
    eyebrow: "Next class",
    text: `${next.name} · ${formatTime(next.time)}`,
    href: next.building ? classMapHref(next) : "#/schedule",
    walk: Boolean(next.building),
    cls: next
  };
}

/** "Starts now", "Starts in 13 min", "Starts in 2 hr 5 min". */
function startsIn(mins) {
  if (mins <= 0) return "Starts now";
  if (mins < 60) return `Starts in ${mins} min`;
  return `Starts in ${Math.floor(mins / 60)} hr${mins % 60 ? ` ${mins % 60} min` : ""}`;
}

/** Today's classes in time order, and how many haven't started yet. */
function todaysClasses(now = new Date()) {
  const day = now.getDay();
  const items = store.classes.filter(c => c.days.includes(day)).sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
  const mins = now.getHours() * 60 + now.getMinutes();
  return { day, items, left: items.filter(c => minutesOf(c.time) >= mins).length };
}

/** The map link for a class's building, with its room for the floor hint. */
function classMapHref(cls) {
  const campus = state.campuses?.find(c => c.name === cls.campus);
  // The class's campus rides along (c=), so a reminder tapped after switching campus still finds the building.
  return `#/map?q=${encodeURIComponent(cls.building)}&exact=1${cls.room ? `&room=${encodeURIComponent(cls.room)}` : ""}${campus ? `&c=${campus.slug}` : ""}`;
}

// MARK: - Visitor and hourly parking: js/parking.js

// 2.4.11 Focus not obscured: a focused chip in a sideways-scrolling row moves out from under the edge fade.
document.addEventListener("focusin", event => {
  const chip = event.target.closest?.(".scroller > *, .scroller .chip");
  if (chip && event.target.matches(":focus-visible")) chip.scrollIntoView({ inline: "center", block: "nearest", behavior: reducedMotion.matches ? "auto" : "smooth" });
});

// Taps on "Pay with ParkMobile" are counted (no plate, zone or payment details ever reach GradWay).
document.addEventListener("click", event => {
  const pay = event.target.closest("[data-parkmobile]");
  if (pay) trackEvent("parkmobile-open", state.campus?.name || "", pay.dataset.parkmobile || "");
});

/** The dashboard row for parking: filled in once the campus's parking info has loaded (it's a small file). */
function parkingSlot() {
  const info = parkingNow(state.campus.name);
  return `<span id="parking-slot" class="parking-slot">${info ? parkingRow(info) : ""}</span>`;
}
function parkingRow(info) {
  const pay = info.payByPhone;
  const parts = [pay && (pay.zones ? `${pay.provider} zones ${pay.zones}` : `Pay with ${pay.provider}`),
    info.garages?.length && `${info.garages.length} ${info.garages.length === 1 ? "garage" : (info.garageTitle || "").toLowerCase().includes("deck") ? "decks" : "garages"}`,
    pay?.zoneList && `zones for ${pay.zoneList.length} locations`,
    info.places?.items?.length && `${info.places.items.length} visitor ${info.places.items.length === 1 ? "location" : "locations"}`,
    info.summary,
    info.permit && "day permits",
    (pay?.rates?.length || info.permit?.rates?.length || info.garages?.some(g => g.rates || g.rateRows?.length)) && "rates"].filter(Boolean);
  const sub = parts.join(", ");
  return `<a class="row row-middle" href="#/parking"><span class="row-icon">${icon("parking")}</span><span class="row-text"><span class="row-title">${h(info.title || "Visitor & hourly parking")}</span><span class="row-sub">${h(sub.charAt(0).toUpperCase() + sub.slice(1))}</span></span>${icon("chevronRight", "row-chevron")}</a>`;
}
/** The Rewards card: shown once the campus's Rewards settings are in, with fresh points when signed in. */
let meCheckedAt = 0;
function fillRewardsSlot() {
  const slot = document.getElementById("rewards-slot");
  if (!slot || !state.campus) return;
  slot.innerHTML = rewardsCard(state.campus.name);
  if (rewardsNow(state.campus.name)?.enabled && rewardsSignedIn() && Date.now() - meCheckedAt > 60_000) {
    meCheckedAt = Date.now();
    refreshMe().then(() => { const again = document.getElementById("rewards-slot"); if (again && state.campus) again.innerHTML = rewardsCard(state.campus.name); }).catch(() => {});
  }
}

function fillParkingSlot() {
  const slot = document.getElementById("parking-slot");
  const info = parkingNow(state.campus?.name);
  if (slot && info && !slot.childElementCount) slot.innerHTML = parkingRow(info);
}

const payLabel = pay => pay.payLabel || `Pay with ${pay.provider}`;
const payButton = (pay, label = payLabel(pay)) =>
  `<a class="btn btn-gold" href="${h(pay.payURL)}" target="_blank" rel="noopener" data-parkmobile="${h(pay.provider)}">${icon("parking")} ${h(label)}</a>`;
const rateGrid = rows => rows?.length ? `<dl class="parking-rates">${rows.map(([k, v]) => `<div><dt>${h(k)}</dt><dd>${h(v)}</dd></div>`).join("")}</dl>` : "";
// The map already searches around the campus, so the campus name isn't added: "North Parking Garage,
// Mississippi State University" kept the map from finding the garage itself.
const mapSearch = name => `#/map?q=${encodeURIComponent(name)}`;
const zoneFor = (info, name) => {
  const n = String(name || "").toLowerCase();
  return n ? info.payByPhone?.zoneList?.find(([place]) => n.includes(place.toLowerCase()) || place.toLowerCase().includes(n.replace(/\b(parking )?garage\b/, "").trim() || "\u0000")) : null;
};

/** On a parking place's card: this garage's rates, its zone, or the campus's pay-by-phone basics. */
function parkingNote(item) {
  const info = parkingNow(state.campus?.name);
  if (!info || !isParkingPlace(item) || !isInsideCampus(item)) return "";
  const pay = info.payByPhone;
  const garage = garageFor(info, item.name);
  if (garage?.rates) {
    const now = peakNow(info);
    const r = garage.rates;
    const [first, extra] = now?.peak ? [r.peakFirst, r.peakExtra] : [r.offFirst, r.offExtra];
    return `<a class="parking-note" href="#/parking"><span>${icon("parking")}</span><span><b>${now ? (now.peak ? "Peak" : "Off-peak") + " now:" : ""} ${h(first)} first hour, ${h(extra)} each extra hour</b><span class="muted small">${garage.spaces} spaces · ${h(r.max)} a day max · cards only · all rates</span></span></a>`;
  }
  if (garage?.rateRows?.length) {
    const [k, v] = garage.rateRows[0];
    return `<a class="parking-note" href="#/parking"><span>${icon("parking")}</span><span><b>${h(k)}: ${h(v)}</b><span class="muted small">${garage.note ? `${h(garage.note)} · ` : ""}all rates</span></span></a>`;
  }
  if (!pay) return "";
  const zone = zoneFor(info, item.name);
  const headline = zone ? `${pay.provider} zone ${zone[1]}` : pay.zones ? `Timed parking: ${pay.provider} zones ${pay.zones}` : `Pay with ${pay.provider}`;
  const detail = [pay.rates?.[0] && `${pay.rates[0][1]} ${pay.rates[0][0].toLowerCase()}`, zone ? "" : pay.zoneNote].filter(Boolean).join(" · ");
  return `<div class="parking-note"><span>${icon("parking")}</span><span><b>${h(headline)}</b><span class="muted small">${h(detail)} <a href="#/parking">Rates</a></span></span>${payButton(pay, pay.payLabel || "Pay")}</div>`;
}

function renderParking() {
  const campus = state.campus;
  const info = parkingNow(campus.name);
  if (info === undefined) { // still loading: show the page once it's in
    view.innerHTML = `<header class="page-header"><a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a><div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">Parking</h1></div></header><p class="muted">Loading…</p>`;
    warmParking(campus.name, config.parkingURL).then(() => { if (parseRoute().name === "parking") renderParking(); });
    return;
  }
  const header = `<header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">${h(info?.title || "Visitor & hourly parking")}</h1></div>
    </header>`;
  if (!info) {
    view.innerHTML = `${header}<section class="card glass"><p>GradWay doesn't have ${h(campus.name)}'s parking rates yet. Search <b>Parking</b> on the map to find lots and garages.</p><a class="btn btn-glass btn-block" href="#/map?cat=parking">${icon("parking")} Parking on the map</a></section>${footer()}`;
    return;
  }
  const pay = info.payByPhone;
  const now = peakNow(info);
  const checked = new Date(`${info.checked}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
  const office = info.office?.name || "the parking office";
  const garageCard = g => `<article class="card glass garage">
        <div class="garage-head"><span class="row-icon">${icon("parking")}</span><div><p class="garage-name">${h(g.name)}${g.code ? ` <span class="garage-code">${h(g.code)}</span>` : ""}</p>${g.where || g.spaces ? `<p class="muted small">${[g.where && h(g.where), g.spaces && `${g.spacesAbout ? "About " : ""}${g.spaces.toLocaleString()} spaces`].filter(Boolean).join(" · ")}</p>` : ""}</div></div>
        ${g.rates ? `<table class="garage-rates"><thead><tr><th></th><th scope="col">First hour</th><th scope="col">Each extra hour</th></tr></thead><tbody>
          <tr class="${now?.peak ? "is-now" : ""}"><th scope="row">Peak</th><td>${h(g.rates.peakFirst)}</td><td>${h(g.rates.peakExtra)}</td></tr>
          <tr class="${now && !now.peak ? "is-now" : ""}"><th scope="row">Off-peak</th><td>${h(g.rates.offFirst)}</td><td>${h(g.rates.offExtra)}</td></tr>
        </tbody></table><p class="muted small">${h(g.rates.max)} for 24 hours.</p>` : ""}
        ${g.rateRows?.length ? `<table class="garage-rates"><tbody>${g.rateRows.map(([k, v]) => `<tr><th scope="row">${h(k)}</th><td>${h(v)}</td></tr>`).join("")}</tbody></table>` : ""}
        ${g.note ? `<p class="muted small">${h(g.note)}</p>` : ""}
        <a class="btn btn-glass btn-block" href="${mapSearch(g.search || g.name)}">${icon("directions")} Directions</a>
      </article>`;
  view.innerHTML = `${header}
    <p class="muted parking-intro">${h(info.intro)}</p>
    ${pay ? `<section class="card glass parking-card">
      <p class="eyebrow accent">${pay.zones || pay.zoneList ? "Pay by phone" : "Hourly parking · pay by phone"}</p>
      ${pay.zones ? `<p class="parking-zone"><span class="muted small">${h(pay.provider)} zones</span><b>${h(pay.zones)}</b></p>` : `<p class="parking-zone"><span class="muted small">Pay with</span><b>${h(pay.provider)}</b></p>`}
      <p class="muted small">${h(pay.zoneNote)}</p>
      ${pay.zoneList ? `<details class="zone-list" ${pay.zoneList.length <= 8 ? "open" : ""}><summary>${pay.zoneList.length} zones by location</summary><table class="garage-rates"><tbody>${pay.zoneList.map(([place, zone]) => `<tr><th scope="row">${h(place)}</th><td class="zone-num">${h(zone)}</td></tr>`).join("")}</tbody></table></details>` : ""}
      ${rateGrid(pay.rates)}
      ${pay.hours ? `<p class="muted small">${h(pay.hours)}.</p>` : ""}
      ${pay.where?.length ? `<p class="small parking-where-title">Where</p><ul class="parking-notes">${pay.where.map(w => `<li>${h(w)}</li>`).join("")}</ul>` : ""}
      <div class="parking-actions">${payButton(pay)}${pay.appURL ? `<a class="btn btn-glass" href="${h(pay.appURL)}" target="_blank" rel="noopener">Get the app</a>` : ""}</div>
      <p class="muted small">Opens ${h(pay.provider)}${pay.payLabel ? "'s instructions" : ""}. GradWay never handles payments.</p>
    </section>` : ""}
    ${info.permit ? `<section class="card glass parking-card">
      <p class="eyebrow accent">${h(info.permit.title)}</p>
      ${rateGrid(info.permit.rates)}
      ${info.permit.note ? `<p class="muted small">${h(info.permit.note)}</p>` : ""}
      ${info.permit.buyURL ? `<a class="btn btn-glass btn-block" href="${h(info.permit.buyURL)}" target="_blank" rel="noopener">${h(info.permit.buyLabel || "Buy a permit")}</a>` : ""}
    </section>` : ""}
    ${info.places?.items?.length ? `<section class="section">
      <h2 class="section-title">${h(info.places.title)}</h2>
      <div class="rows">${info.places.items.map((p, i, all) => `<a class="row ${all.length === 1 ? "row-only" : i === 0 ? "row-first" : i === all.length - 1 ? "row-last" : "row-middle"}" href="${mapSearch(p.name)}"><span class="row-icon">${icon("parking")}</span><span class="row-text"><span class="row-title">${h(p.name)}</span>${p.note ? `<span class="row-sub">${h(p.note)}</span>` : ""}</span>${icon("directions", "row-chevron")}</a>`).join("")}</div>
      ${info.places.footnote ? `<p class="muted small parking-checked">${h(info.places.footnote)}</p>` : ""}
    </section>` : ""}
    ${info.garages?.length ? `<section class="section">
      <h2 class="section-title">${h(info.garageTitle || "Parking garages")}</h2>
      ${now ? `<p class="parking-peak ${now.peak ? "is-peak" : ""}">${icon("clock")} ${now.peak ? "Peak rates now" : "Off-peak rates now"} · it's ${h(now.time)} on campus (peak ${h(now.from)}–${h(now.to)})</p>` : ""}
      ${info.garages.map(garageCard).join("")}
      ${info.garageNotes?.length ? `<ul class="parking-notes">${info.garageNotes.map(n => `<li>${h(n)}</li>`).join("")}</ul>` : ""}
    </section>` : ""}
    <section class="section">
      <h2 class="section-title">From ${h(office)}</h2>
      <div class="rows">${info.links.map(([title, url], i) => `<a class="row ${i === 0 ? "row-first" : !info.office?.phone && i === info.links.length - 1 ? "row-last" : "row-middle"}" href="${h(url)}" target="_blank" rel="noopener"><span class="row-icon">${icon("globe")}</span><span class="row-text"><span class="row-title">${h(title)}</span></span>${icon("chevronRight", "row-chevron")}</a>`).join("")}
      ${info.office?.phone ? `<a class="row row-last" href="tel:${h(info.office.phone.replace(/[^\d+]/g, ""))}"><span class="row-icon">${icon("phone")}</span><span class="row-text"><span class="row-title">Call ${h(info.office.phone)}</span>${info.office.email ? `<span class="row-sub">${h(info.office.email)}</span>` : ""}</span>${icon("chevronRight", "row-chevron")}</a>` : ""}</div>
      <p class="muted small parking-checked">Checked ${h(checked)} with ${h(office)}. Signs in the lot are final.</p>
    </section>
    ${footer()}`;
  trackEvent("parking-view", campus.name, pay?.provider || "");
}

// MARK: - Preferred parking: driving to a campus building goes to the best visitor lot or garage, then walks

/** The places a visitor can pay to park, from the campus's parking info. */
function parkingCandidates(info) {
  const list = [];
  for (const g of info.garages || []) list.push({ name: g.name, search: g.search, garage: g });
  for (const p of info.places?.items || []) list.push({ name: p.name, note: p.note });
  for (const [place, zone] of info.payByPhone?.zoneList || []) if (/garage/i.test(place)) list.push({ name: place, zone });
  if (info.preferWhere) for (const w of info.payByPhone?.where || []) list.push({ name: w.split(/[,(]/)[0].trim(), note: w });
  return list;
}

/** Where a parking place is: searched once on the campus map, checked by name, then remembered on this device. */
async function parkingSpot(candidate, campus) {
  const key = `parking:${candidate.name}`;
  const known = store.spotsFor(campus.name)[key];
  if (known !== undefined) return known; // null means it isn't on the map
  const { items } = await runSearch(config, { query: candidate.search || candidate.name, campusRegion: campus.region, isExactLookup: true });
  const match = items
    .filter(i => isInsideCampus(i) && nameMatchScore(i.name, candidate.name) >= 0.8)
    .sort((x, y) => nameMatchScore(y.name, candidate.name) - nameMatchScore(x.name, candidate.name))[0];
  const spot = match ? { lat: +match.lat.toFixed(6), lng: +match.lng.toFixed(6) } : null;
  store.saveSpot(campus.name, key, spot);
  return spot;
}

/**
 * The visitor parking to use for a campus building: the school's own choice for that building if it has one
 * ("preferredParking" in the parking data), otherwise the nearest visitor lot or garage within about a 10-minute walk.
 */
async function preferredParking(item) {
  const campus = state.campus;
  const info = parkingNow(campus?.name);
  if (!info || !campus.region || !isInsideCampus(item) || isParkingPlace(item)) return null;
  const candidates = parkingCandidates(info);
  if (!candidates.length) return null;
  const chosen = Object.entries(info.preferredParking || {}).find(([building]) => sameBuilding(building, item.name))?.[1];
  const pool = chosen ? candidates.filter(c => c.name === chosen) : candidates;
  const located = await Promise.race([
    Promise.all(pool.map(async c => ({ ...c, at: await parkingSpot(c, campus).catch(() => null) }))),
    new Promise(resolve => setTimeout(() => resolve([]), 3500))
  ]);
  const best = located.filter(c => c.at).map(c => ({ ...c, meters: distanceMeters(c.at, item) })).sort((x, y) => x.meters - y.meters)[0];
  return best && (chosen || best.meters <= 900) ? best : null;
}

/** What parking here costs, in a few words. */
function parkingCost(info, spot) {
  const g = spot.garage;
  if (g?.rates) { const now = peakNow(info); return `${now?.peak === false ? g.rates.offFirst : g.rates.peakFirst} first hour`; }
  if (g?.rateRows?.length) return `${g.rateRows[0][1]} ${g.rateRows[0][0].toLowerCase()}`;
  const pay = info.payByPhone;
  if (spot.zone) return `${pay.provider} zone ${spot.zone}`;
  return pay ? [pay.rates?.[0] && `${pay.rates[0][1]} ${pay.rates[0][0].toLowerCase()}`, `pay with ${pay.provider}`].filter(Boolean).join(", ") : "";
}

// MARK: - Starting point: "From Your location · Change". Lets students check walks and drives ahead of time.

function fromRow(item) {
  const start = state.linkStart?.item === item ? state.linkStart : null;
  return `<div class="from-row" id="from-row">
    <span class="from-icon">${icon(start ? "pin" : "locate")}</span>
    <span class="from-text"><span class="muted small">From</span> <b>${h(start ? start.name : "Your location")}</b></span>
    <button type="button" class="link-btn small" data-action="from-change" aria-expanded="false" aria-controls="from-picker">Change</button>
  </div>
  <div class="from-picker" id="from-picker" hidden></div>`;
}

function openFromPicker(button) {
  const box = $("#from-picker");
  const item = state.selected;
  if (!box || !item) return;
  if (!box.hidden) { box.hidden = true; button?.setAttribute("aria-expanded", "false"); return; }
  const spots = spotsHere().filter(s => Number.isFinite(s.lat) && s.name !== item.name);
  const buildings = (state.campus.buildings || []).filter(n => n !== item.name);
  const row = (attrs, glyph, title, sub = "") => `<button type="button" class="from-option" data-action="from-pick" ${attrs}>${icon(glyph)}<span><span class="from-option-title">${h(title)}</span>${sub ? `<span class="muted small">${h(sub)}</span>` : ""}</span></button>`;
  box.innerHTML = `
    <input type="search" class="from-filter" placeholder="Start from a building" aria-label="Start from a building" autocomplete="off">
    <div class="from-options" role="list">
      ${row('data-from="me"', "locate", "Your location", "Where you are now")}
      ${spots.map(s => row(`data-from="spot" data-lat="${s.lat}" data-lng="${s.lng}" data-name="${h(s.name)}" data-search="${h(s.name.toLowerCase())}"`, "star", s.name, "Your spot")).join("")}
      ${buildings.map(n => row(`data-from="building" data-name="${h(n)}" data-search="${h(n.toLowerCase())}"`, "building", n)).join("")}
    </div>
    <p class="muted small from-note" aria-live="polite"></p>`;
  box.hidden = false;
  button?.setAttribute("aria-expanded", "true");
  const filter = box.querySelector(".from-filter");
  filter.addEventListener("input", () => {
    const term = filter.value.trim().toLowerCase();
    box.querySelectorAll(".from-option[data-search]").forEach(o => { o.hidden = Boolean(term) && !o.dataset.search.includes(term); });
  });
  expandSheet();
  if (!isPhone()) filter.focus();
}

/** Redraws "From …" after the start changes (a pick, or "Walk from there"). */
function refreshFromRow(item) {
  const row = $("#from-row");
  if (row && state.selected === item) row.outerHTML = fromRow(item).replace(/<div class="from-picker"[\s\S]*$/, "").trim();
}

async function pickFrom(option) {
  const item = state.selected;
  if (!item) return;
  const box = $("#from-picker");
  const note = box?.querySelector(".from-note");
  let start = null;
  if (option.dataset.from === "spot") start = { lat: +option.dataset.lat, lng: +option.dataset.lng, name: option.dataset.name };
  else if (option.dataset.from === "building") {
    if (note) note.textContent = `Finding ${option.dataset.name}…`;
    const spot = await spotFor(option.dataset.name);
    if (state.selected !== item) return;
    if (!spot) { if (note) note.textContent = `${option.dataset.name} isn't on the map yet. Try another building.`; return; }
    start = { ...spot, name: option.dataset.name };
  }
  state.chosenStart = start;
  state.linkStart = start ? { ...start, item } : null;
  trackEvent("route-from", state.campus.name, start ? option.dataset.from : "me");
  refreshFromRow(item);
  if (box) box.hidden = true;
  if (start) {
    $(".route-me")?.remove();
    requestRoute(item);
    return pointMapsAt(state.parkingPlan?.item === item ? state.parkingPlan.lot : item);
  }
  // Back to Your location: the route from the old start (and its pins) goes away until a new one is drawn.
  cancelRoute();
  setStartButton(false);
  setPreviewButton(false);
  const line = $("#route-line");
  if (line) { line.dataset.kind = "place"; showPlaceLine(item); }
  if (state.userPosition) requestRoute(item);
  else routeFromMyLocation();
  pointMapsAt(state.parkingPlan?.item === item ? state.parkingPlan.lot : item);
}

/** Points the Apple Maps / Google Maps button and the small links under it (Waze too) at a place. */
function pointMapsAt(place) {
  document.querySelector(".directions-btn")?.setAttribute("href", directionsURL(place, isIOS, travelMode()));
  const alt = document.querySelector(".maps-links");
  if (alt) alt.innerHTML = altMapsLinks(place);
}

/**
 * Driving: the maps apps go to the visitor parking GradWay picked for this building, not its front door.
 * Needs no location, so it works before "See driving route" and when location is off.
 */
async function aimMapsAtParking(item) {
  const stillWanted = () => state.selected === item && travelMode() === "drive" && state.driveToDoor !== item && state.parkingPlan?.item !== item;
  if (!item || !state.campus || !stillWanted()) return;
  const parking = await preferredParking(item).catch(() => null);
  if (!parking || !stillWanted()) return;
  const lot = { name: parking.name, lat: parking.at.lat, lng: parking.at.lng };
  state.parkingPlan = { item, lot, spot: parking };
  pointMapsAt(lot);
  if (!document.querySelector(".parking-plan")) showParkingPlan(item, parking, walkMinutes(distanceMeters(lot, item)));
  trackEvent("maps-to-parking", state.campus.name, parking.name);
}

/** Back to the building itself (walking, biking, or "Drive to the door instead"). */
function dropParkingPlan(item) {
  if (!state.parkingPlan) return;
  state.parkingPlan = null;
  document.querySelector(".parking-plan")?.remove();
  if (item) pointMapsAt(item);
}

function showParkingPlan(item, spot, walkMinutes) {
  document.querySelector(".parking-plan")?.remove();
  const info = parkingNow(state.campus.name);
  const line = document.querySelector("#route-line");
  if (!line || !info) return;
  line.insertAdjacentHTML("afterend", `<div class="parking-plan" role="group" aria-label="Parking for this trip">
    <span class="parking-plan-icon">${icon("parking")}</span>
    <span class="parking-plan-text"><b>Park at ${h(spot.name)}</b><span class="muted small">${h([parkingCost(info, spot), `then a ${walkMinutes} min walk`].filter(Boolean).join(" · "))}</span></span>
    <span class="parking-plan-actions">
      <button type="button" class="btn btn-glass btn-small" data-action="walk-from-parking">${icon("walk")} Walk from there</button>
      <button type="button" class="link-btn" data-action="drive-to-door">Drive to the door instead</button>
    </span>
  </div>`);
  // The first time GradWay plans parking, point out the other way to go.
  queueTips("drive-to-door", [{ target: '.parking-plan [data-action="drive-to-door"]', title: "Parking, or the door", pad: 4,
    body: "When you drive, GradWay picks a lot or garage near the building and walks you the rest of the way. Dropping someone off or making a quick stop? Tap here for a route that drives right to the building." }]);
}

// MARK: - Building codes ("MCCL 214"): js/building-codes.js

/** The campus's code index, built once its buildings and the registrar's codes are in. */
async function codeIndexFor(campus) {
  if (state.codeIndex?.campus === campus.name && state.codeIndex.count === campus.buildings.length) return state.codeIndex.index;
  await Promise.race([resolveBuildings(campus).catch(() => {}), new Promise(r => setTimeout(r, 2500))]);
  const official = await loadOfficialCodes(campus.name, config.buildingCodesURL || "data/building-codes.json");
  const index = buildCodeIndex(campus.buildings, official);
  state.codeIndex = { campus: campus.name, count: campus.buildings.length, index };
  return index;
}

/** True when a map result is the building a room belongs to. */
function sameBuilding(a, b) {
  const x = normalizeName(a), y = normalizeName(b);
  return Boolean(x && y) && (x === y || x.includes(y) || y.includes(x));
}

/** "Which building is MCC?" when a code fits several buildings. */
function showCodeChoices(hit) {
  showStatus(`Which building is ${hit.code}?`);
  sheet.hidden = false;
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="idle">
      <p class="eyebrow accent">Building code</p>
      <h2 class="detail-name">${h(hit.code)}${hit.room ? ` ${h(hit.room)}` : ""}</h2>
      <p class="muted small">That code could mean more than one building. Pick yours.</p>
      <ol class="result-list">${hit.choices.map(name => `
        <li><a class="result" href="#/map?q=${encodeURIComponent(name)}&exact=1${hit.room ? `&room=${encodeURIComponent(hit.room)}` : ""}">
          <span class="row-icon">${icon("building")}</span>
          <span class="result-text"><span class="result-name">${h(name)}</span></span>
          ${icon("chevronRight", "row-chevron")}
        </a></li>`).join("")}</ol>
    </div>`;
  expandSheet();
}

// MARK: - Light and dark

// Auto by default: light from sunrise to sunset at the campus, dark after (js/theme-boot.js does the sky math).
// Tapping the button switches to the other look until the next sunrise or sunset.
const themeNow = () => window.gradwayTheme?.current() || { mode: "dark", auto: true, nextName: "sunrise" };
function themeLabel(c = themeNow()) {
  const other = c.mode === "light" ? "dark" : "light";
  return c.auto ? `Switch to ${other} theme until ${c.nextName}` : `Switch back to automatic ${other === "light" ? "light" : "dark"} theme`;
}
/** Tells screen readers about a change that has no other text on screen. */
/** A short message at the top of the screen that fades after a few seconds (also read out to screen readers). */
function toast(text, ms = 3500) {
  document.querySelector(".gw-toast")?.remove();
  const el = document.createElement("div");
  el.className = "gw-toast glass";
  el.textContent = text;
  document.body.append(el);
  announce(text);
  requestAnimationFrame(() => el.classList.add("is-shown"));
  setTimeout(() => { el.classList.remove("is-shown"); setTimeout(() => el.remove(), 400); }, ms);
}

function announce(text) {
  let live = document.getElementById("gw-announce");
  if (!live) { live = document.createElement("p"); live.id = "gw-announce"; live.className = "sr-only"; live.setAttribute("role", "status"); document.body.append(live); }
  live.textContent = "";
  setTimeout(() => { live.textContent = text; }, 50);
}
function followSky() {
  const mode = themeNow().mode;
  // Auto map style: Dark after sunset, Streets after sunrise (checked each minute, like the app theme).
  if (state.map && store.mapLook === "auto" && state.map.styleName !== lookFor() && !document.querySelector(".is-navigating")) state.map.setStyleName(lookFor());
  if ((document.documentElement.dataset.theme === "light" ? "light" : "dark") !== mode) applyTheme(mode, true);
  else document.querySelectorAll(".theme-btn").forEach(b => { b.setAttribute("aria-label", themeLabel()); b.title = themeLabel(); });
}

function themeButton() {
  const label = themeLabel();
  return `<button class="theme-btn" data-action="theme" aria-label="${label}" title="${label}">
    <span class="icon theme-moon">${icon("moon")}</span><span class="icon theme-sun">${icon("sun")}</span></button>`;
}

function applyTheme(theme, animate = false) {
  const root = document.documentElement;
  if (animate && !reducedMotion.matches) {
    root.classList.add("theme-switching");
    setTimeout(() => root.classList.remove("theme-switching"), 450);
  }
  if (theme === "light") root.dataset.theme = "light"; else delete root.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#fbf9f4" : "#0d1322");
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme === "light" ? "light" : "dark");
  document.querySelectorAll(".theme-btn").forEach(b => { b.setAttribute("aria-label", themeLabel()); b.title = themeLabel(); });
}

/** "Find breakfast" in the morning, "Find lunch" at midday, and so on. */
function mealCall(date = new Date()) {
  const minutes = date.getHours() * 60 + date.getMinutes();
  if (minutes < 5 * 60) return "Find a late-night bite";
  if (minutes < 10 * 60 + 30) return "Find breakfast";
  if (minutes < 14 * 60 + 30) return "Find lunch";
  if (minutes < 16 * 60 + 30) return "Grab a snack";
  if (minutes < 21 * 60) return "Find dinner";
  return "Find a late-night bite";
}

function linkRow(item, index, count) {
  const pos = count === 1 ? "only" : index === 0 ? "first" : index === count - 1 ? "last" : "middle";
  return `<a class="row row-${pos}" href="${h(item.url)}" target="_blank" rel="noopener">
    <span class="row-icon">${icon(item.icon)}</span><span class="row-text"><span class="row-title">${h(item.title)}</span>${item.sub ? `<span class="row-sub">${h(item.sub)}</span>` : ""}</span>${icon("chevronRight", "row-chevron")}
  </a>`;
}

/** The dashboard row for custom tours (Student Help for students, Campus Info for visitors). */
function tourRow(pos, title, sub) {
  return `<a class="row row-${pos}" href="#/tours"><span class="row-icon">${icon("flyover")}</span><span class="row-text"><span class="row-title">${h(title)}</span><span class="row-sub">${h(sub)}</span></span>${icon("chevronRight", "row-chevron")}</a>`;
}

function section(title, body, extraClass = "") {
  return body ? `<section class="section ${extraClass}">${title ? `<h2 class="section-title">${h(title)}</h2>` : ""}${body}</section>` : "";
}

function installCard() {
  if (store.installDismissed) return "";
  const close = `<button class="card-close" data-action="dismiss-install" aria-label="Hide this">${icon("close")}</button>`;
  if (isIOS && !config.showAppStore) {
    // iPhone and iPad: Safari's Share › Add to Home Screen (GradWay University shows the steps).
    return `<div class="card install">${close}
      <span class="install-icon">${icon("install")}</span>
      <div><p class="eyebrow">On iPhone or iPad?</p>
      <p class="install-title">Add GradWay to your Home Screen</p>
      <p class="muted">It opens full screen like an app, and can remind you when to leave for class.</p>
      <a class="btn btn-gold" href="university.html#install-app/safari">${icon("play")} Show me how</a></div></div>`;
  }
  if (isIOS) {
    return `<div class="card install">${close}
      <span class="install-icon">${icon("apple")}</span>
      <div><p class="eyebrow">GradWay for iPhone</p>
      <p class="install-title">Get the full app</p>
      <p class="muted">Walk With Me, Campus Camera and your parked car, on your phone.</p>
      <a class="btn btn-gold" href="${h(config.appStoreURL)}" target="_blank" rel="noopener">${icon("apple")} App Store</a></div></div>`;
  }
  if (state.installPrompt) {
    return `<div class="card install">${close}
      <span class="install-icon">${icon("install")}</span>
      <div><p class="eyebrow">No app store needed</p>
      <p class="install-title">Add GradWay to your home screen</p>
      <p class="muted">It opens full screen like an app. The Android app is on the way.</p>
      <div class="install-actions"><button class="btn btn-gold" data-action="install">${icon("install")} Install</button><a class="btn btn-glass" href="university.html#install-app">How it works</a></div></div></div>`;
  }
  if (isAndroid) {
    return `<div class="card install">${close}
      <span class="install-icon">${icon("install")}</span>
      <div><p class="eyebrow">Using Android?</p>
      <p class="install-title">Keep GradWay on your home screen</p>
      <p class="muted">It takes a few taps in your browser's menu, and it's a little different in each browser.</p>
      <a class="btn btn-gold" href="university.html#install-app">${icon("play")} Show me how</a></div></div>`;
  }
  if (!config.showAppStore) return "";
  return `<div class="card install">${close}
    <span class="install-icon">${icon("apple")}</span>
    <div><p class="eyebrow">On iPhone?</p>
    <p class="install-title">GradWay is on the App Store</p>
    <a class="btn btn-gold" href="${h(config.appStoreURL)}" target="_blank" rel="noopener">${icon("apple")} App Store</a></div></div>`;
}

/** Future student mode, top of the dashboard: plan a visit, walk a day here, and the campuses on the shortlist. */
function futureCards(campus) {
  const visit = store.visitFor(campus.name) ? cleanVisit(store.visitFor(campus.name)) : null;
  const when = visit?.date ? new Date(`${visit.date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "";
  const first = visit?.items.find(i => i.time);
  const shortlist = store.shortlist.map(name => state.campuses.find(c => c.name === name)).filter(Boolean);
  return `<section class="future-cards" aria-label="Get to know ${h(campus.name)}">
    <a class="card glass future-card" href="#/visit">
      <span class="future-icon">${icon("calendar")}</span>
      <span class="future-text"><span class="eyebrow accent">${visit?.date ? "Your visit" : "Plan your visit"}</span>
        <span class="future-title">${visit?.date ? h(when) : "Visit day, sorted"}</span>
        <span class="muted small">${visit?.date ? h(first ? `${first.label} at ${formatTime(first.time)}` : "Add your info session and tour times") : "Where to park, where admissions is, your schedule, lunch after"}</span></span>
      ${icon("chevronRight", "row-chevron")}</a>
    <a class="card glass future-card" href="#/day">
      <span class="future-icon">${icon("walk")}</span>
      <span class="future-text"><span class="eyebrow accent">A day here</span>
        <span class="future-title">Walk a day as a student</span>
        <span class="muted small">Residence hall to dining to class to the library, with real walk times</span></span>
      ${icon("chevronRight", "row-chevron")}</a>
    <div class="shortlist">
      <p class="eyebrow">Your shortlist</p>
      <div class="chips scroller">
        ${shortlist.map(c => c.name === campus.name
          ? `<span class="chip is-active" aria-current="true">${h(c.initials)} · Here now</span>`
          : `<button class="chip" type="button" data-campus="${h(c.name)}">${h(c.initials)} · ${h(c.name)}</button>`).join("")}
        <a class="chip" href="#/campuses">${icon("plus")} Add a campus</a>
      </div>
    </div>
  </section>`;
}

/** What the Future student pages (future-pages.js) use from the app. */
function futureCtx() {
  return { view, state, store, icon, h, formatTime, footer, trackEvent, qrSVG, isInsideCampus, preferredParking, parkingCost, parkingNow,
    driveURL: place => directionsURL(place, isIOS, "drive"), mapsApp: isIOS ? "Apple Maps" : "Google Maps",
    feedNow: campus => feedNow(campus), prefetchCampus: () => state.campus?.region ? prefetchCampus(config, state.campus.region, state.campus.slug) : Promise.resolve({}) };
}

/** #/visit — a shared plan (?c=&d=&e=) is saved for that campus first, so family opening the link sees the same plan. */
function renderVisitRoute(params) {
  const slug = params?.get("c");
  if (slug && params.get("e")) {
    const campus = state.campuses.find(c => c.slug === slug);
    if (campus) {
      store.saveVisit(campus.name, visitFromParams(params));
      if (campus.name !== state.campus?.name) { go(`#/confirm/${campus.slug}`); return; }
      history.replaceState(null, "", "#/visit");
    }
  }
  return visitPage(futureCtx());
}

function renderDashboard() {
  const campus = state.campus;
  const visitor = isVisitor();
  const future = isFuture();
  const next = nextClass();
  const links = campus.links;

  // Each card says what you can do there, not just where it goes.
  const academic = (future
    ? [["Book an official visit", "calendar", links.visit, "Campus tours and admissions events"], ["Explore the university", "globe", links.website, "Majors, costs and applying"], ["Check important dates", "calendar", links.academic, "When the semester starts and ends"]]
    : visitor
    ? [["Explore the university", "globe", links.website, "Admissions, tours and more"], ["Check important dates", "calendar", links.academic, "Breaks, events and the term calendar"], ["Shop the bookstore", "book", links.bookstore, "Gear, gifts and books"]]
    : [["Open your student portal", "portal", links.student, "Registration, grades and fees"], ["Check important dates", "calendar", links.academic, "Drop deadlines, breaks and finals"], ["Get your books", "book", links.bookstore, "Textbooks, supplies and gear"]]
  ).filter(([, , url]) => url).map(([title, iconName, url, sub]) => ({ title, icon: iconName, url, sub }));

  const tiles = [[mealCall(), "food", links.dining, "Dining halls and menus"], ["See what's happening", "events", links.events, "Campus events this week"],
    ["Stay safe on campus", "shield", links.emergency, "Campus police and alerts"], ["Catch a game", "sports", links.sports, "Schedules and tickets"]]
    .filter(([, , url]) => url);

  const socials = [["Facebook", "facebook", campus.socials.facebook], ["Instagram", "instagram", campus.socials.instagram], ["TikTok", "tiktok", campus.socials.tiktok]]
    .filter(([, , url]) => url);

  const buildingCount = campus.buildings.length;

  view.innerHTML = `
    <div class="dash-hero">
      ${dashHeroBackground(campus)}
      <header class="dash-header">
        ${badge(campus)}
        <div class="dash-titles">
          <p class="eyebrow accent">GradWay</p>
          <h1 class="campus-name">${h(campus.name)}</h1>
        </div>
        ${themeButton()}
      </header>
      <div class="header-actions">
        <button class="pill" data-action="mode">${icon(future ? "star" : visitor ? "visitor" : "student")} ${future ? "Future student" : visitor ? "Visiting" : "Student"}</button>
        <button type="button" class="pill weather-pill" id="weather-pill" data-action="weather" aria-haspopup="dialog" hidden></button>
      </div>
    </div>

    ${greetingHTML({ name: store.firstName, visitor, future, campusName: campus.name, summary: daySummary(store.classes, new Date(), { minutesOf, formatTime }).text, editIcon: icon("pencil") })}

    <div class="alerts" id="campus-alerts" aria-live="polite"></div>

    <div id="gameday-slot">${config.feedsURL ? gameDayHTML(campus, feedNow(campus), parkingNow(campus.name), new Date(), teamsHere(campus)) : ""}</div>

    ${recapCard()}

    ${future ? futureCards(campus) : (() => {
      const card = `<a class="card glass next-card" href="${next.href}" ${next.walk ? `aria-label="${h(next.eyebrow)}. ${h(next.text)}. Walk there"` : ""}>
      <span><span class="eyebrow">${h(next.eyebrow)}</span><span class="next-text">${h(next.text)}</span>${next.cls ? `<span class="leave-line" id="leave-line" hidden></span>` : ""}</span>
      ${next.walk ? `<span class="walk-glyph">${icon("walk")}</span>` : next.add ? `<span class="walk-glyph">${icon("plus")}</span>` : ""}
    </a>`;
      const day = todaysClasses();
      if (visitor || !store.classes.length) return card;
      // "View today's classes": the whole day at a glance, one tap from the dashboard.
      const label = day.items.length ? "View today's classes" : "View my classes";
      const sub = day.items.length ? `${day.items.length} today${day.left && day.left < day.items.length ? ` · ${day.left} left` : !day.left ? " · all done" : ""}` : "";
      return `<div class="next-group">${card}
      <a class="next-day-link glass" href="#/schedule${day.items.length ? "?day=today" : ""}">${icon("calendar")}<span>${label}</span>${sub ? `<span class="muted small">${h(sub)}</span>` : ""}${icon("chevronRight", "row-chevron")}</a></div>`;
    })()}

    <form class="dash-search glass" data-form="dash-search" role="search">
      ${icon("search")}
      <input name="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="Search buildings, ATMs, coffee…" aria-label="Search ${h(campus.name)}">
    </form>
    <div class="chips scroller" role="list">
      ${QUICK_CATEGORIES.map(key => `<a class="chip" role="listitem" href="#/map?cat=${key}">${icon(CATEGORIES[key].icon)}${CATEGORIES[key].label}</a>`).join("")}
    </div>

    ${yourSpotsSection(campus)}

    ${section("", buildingCount ? `<a class="card glass building-card" href="#/buildings">
        <span class="row-icon">${icon("building")}</span>
        <span><span class="card-title">Find Buildings</span><span class="muted">${buildingCount} buildings at ${h(campus.name)}</span></span>
        ${icon("chevronRight", "row-chevron")}</a>` : "")}

    ${state.isSample ? `<p class="notice">Preview data: the live campus list couldn't be reached, so two sample campuses are showing.</p>` : ""}

    ${installCard()}

    ${visitor ? "" : `<div id="rewards-slot" class="rewards-slot">${rewardsCard(campus.name)}</div>`}

    ${dealsOfMonthCard()}

    ${dealsSection(campus)}

    ${future
      ? section(`Get to know ${campus.name}`, `<div class="rows">${tourRow(academic.length ? "first" : "only", "Take a campus tour", "Pick the buildings you want to see; GradWay walks you through them")}${academic.map((item, i) => linkRow(item, i + 1, academic.length + 1)).join("")}</div>`, "section-academic")
      : visitor
      // Visitors: the custom tour leads Campus Info.
      ? section("Campus Info", `<div class="rows">${tourRow(academic.length ? "first" : "only", "Take a campus tour", "Pick the buildings you want to see; GradWay walks you through them")}${parkingSlot()}${academic.map((item, i) => linkRow(item, i + 1, academic.length + 1)).join("")}</div>`, "section-academic")
      : section("Academic", academic.length ? `<div class="rows">${academic.map((item, i) => linkRow(item, i, academic.length)).join("")}</div>` : "", "section-academic")}

    ${section("Campus", tiles.length ? `<div class="grid">${tiles.map(([title, iconName, url, sub]) => `
      <a class="tile glass" href="${h(url)}" target="_blank" rel="noopener"><span class="tile-icon">${icon(iconName)}</span><span class="tile-text"><span class="tile-title">${h(title)}</span><span class="tile-sub">${h(sub)}</span></span></a>`).join("")}</div>` : "")}

    ${campusFeedSection(campus)}

    ${section(visitor ? "Help" : "Student Help", `<div class="rows">
      ${visitor ? "" : tourRow("first", "Create your own tour", "Pick buildings, play an animated walking or driving tour, share it")}
      ${!visitor ? `<a class="row row-middle" href="#/schedule"><span class="row-icon">${icon("clock")}</span><span class="row-text"><span class="row-title">Plan your class day</span><span class="row-sub">My classes, imports and leave-by reminders</span></span>${icon("chevronRight", "row-chevron")}</a>` : ""}
      ${visitor ? "" : parkingSlot()}
      <button class="row ${visitor ? "row-only" : "row-last"}" data-action="safety"><span class="row-icon">${icon("help")}</span><span class="row-text"><span class="row-title">Get help fast</span><span class="row-sub">Call 911, campus safety, share your location</span></span>${icon("chevronRight", "row-chevron")}</button>
    </div>`)}

    ${section("About GradWay", `<div class="rows">
      <button class="row row-first" data-action="tour"><span class="row-icon">${icon("play")}</span><span class="row-text"><span class="row-title">See how GradWay works</span><span class="row-sub">A one-minute tour of the dashboard and map</span></span>${icon("chevronRight", "row-chevron")}</button>
      <button class="row row-middle" data-action="story"><span class="row-icon">${icon("sparkle")}</span><span class="row-text"><span class="row-title">The GradWay story</span><span class="row-sub">From Bully Walk at Mississippi State to GradWay, made in Mississippi</span></span>${icon("chevronRight", "row-chevron")}</button>
      ${config.universityURL ? `<a class="row row-middle" href="${h(config.universityURL)}"><span class="row-icon">${icon("book")}</span><span class="row-text"><span class="row-title">GradWay University</span><span class="row-sub">Short animated lessons for students and parents</span></span>${icon("chevronRight", "row-chevron")}</a>` : ""}
      <a class="row row-middle" href="#/grow"><span class="row-icon">${icon("share")}</span><span class="row-text"><span class="row-title">Help GradWay grow</span><span class="row-sub">Posts and flyers made for ${h(campus.initials || campus.name)} to share</span></span>${icon("chevronRight", "row-chevron")}</a>
      <a class="row row-middle" href="ambassadors.html${state.campus?.slug ? `?campus=${encodeURIComponent(state.campus.slug)}&src=app` : "?src=app"}"><span class="row-icon">${icon("star")}</span><span class="row-text"><span class="row-title">Become a Campus Ambassador</span><span class="row-sub">Help new students on your campus and build your résumé</span></span>${icon("chevronRight", "row-chevron")}</a>
      <a class="row row-last" href="${h(config.feedbackURL)}" target="_blank" rel="noopener"><span class="row-icon">${icon("feedback")}</span><span class="row-text"><span class="row-title">Tell us what to improve</span><span class="row-sub">Send feedback to the GradWay team</span></span>${icon("chevronRight", "row-chevron")}</a>
    </div>`, "section-about")}

    <div id="history-slot">${historyCard(campus)}</div>

    <section class="section change-campus" aria-label="Campus">
      <div class="rows"><a class="row row-only" href="#/campuses" data-change-campus><span class="row-icon">${icon("swap")}</span><span class="row-text"><span class="row-title">Change campus</span><span class="row-sub">You're on ${h(campus.name)}. Switch to another school anytime.</span></span>${icon("chevronRight", "row-chevron")}</a></div>
      <div class="rows"><a class="row row-only" href="#/move" data-move-row><span class="row-icon">${icon("devices")}</span><span class="row-text"><span class="row-title">Move to another device</span><span class="row-sub">Copy your GradWay to your phone or laptop with a QR code</span></span>${icon("chevronRight", "row-chevron")}</a></div>
      <div class="rows"><a class="row row-only" href="#/data"><span class="row-icon">${icon("storage")}</span><span class="row-text"><span class="row-title">Your data on this device</span><span class="row-sub">See what GradWay keeps on this phone, and delete any of it</span></span>${icon("chevronRight", "row-chevron")}</a></div>
    </section>

    ${section("Follow", socials.length && !config.feedsURL ? `<div class="chips wrap">${socials.map(([title, iconName, url]) => `<a class="chip" href="${h(url)}" target="_blank" rel="noopener">${icon(iconName)}Follow on ${title}</a>`).join("")}</div>` : "")}

    ${footer()}
  `;
  showWeather();
  showAlerts();
  if (next.cls) updateLeaveLine(next.cls);
  if (!visitor) fillRewardsSlot();
  fillCampusFeed(campus);
  // Tapping the search box opens the map with its search field ready to type. The focus has to
  // move inside this same tap, or iPhones won't show the keyboard.
  view.querySelector(".dash-search input")?.addEventListener("focus", openMapSearch);
}

function openMapSearch() {
  // On a wide screen the map is already beside the dashboard: just move to its search field.
  if (parseRoute().name !== "map") { history.pushState(null, "", "#/map"); render(); }
  searchInput.focus({ preventScroll: true });
  searchInput.select();
  trackEvent("dash-search-open");
}

// MARK: - Campus feed (js/feed.js)

function campusFeedSection(campus) {
  if (!config.feedsURL) return section("News", feedCardHTML(campus, null));
  const events = eventsStripHTML(feedNow(campus));
  return `<section class="section"><div class="section-head"><h2 class="section-title">Campus feed</h2><a class="section-link" href="#/campus">See all</a></div>
    <div id="feed-slot" class="feed-slot">${feedCardHTML(campus, feedNow(campus), teamsHere(campus))}</div></section>
    <section class="section" id="events-section" ${events ? "" : "hidden"}><h2 class="section-title">This week on campus</h2>
    <div id="events-slot" class="feed-slot">${events}</div></section>`;
}

/** Fill the dashboard's Campus feed once its file is in (or show the plain News link if there isn't one). */
function fillCampusFeed(campus) {
  if (!config.feedsURL) return;
  loadFeed(config, campus).then(feed => {
    const slot = $("#feed-slot");
    if (!slot || state.campus?.name !== campus.name) return;
    const html = feedCardHTML(campus, feed, teamsHere(campus));
    if (slot.dataset.shown !== html) { slot.innerHTML = html; slot.dataset.shown = html; }
    if (!html.trim()) slot.closest(".section")?.remove();
    const events = eventsStripHTML(feed), eventsSlot = $("#events-slot");
    if (eventsSlot && eventsSlot.innerHTML !== events) { eventsSlot.innerHTML = events; $("#events-section").hidden = !events; }
    fillGameDay(campus, feed);
  });
}

// MARK: - Pull to refresh (the dashboard)
// Android browsers have their own; iPhones (and the installed app everywhere) don't. This one works the
// same everywhere: pull down at the top of the dashboard and let go to get fresh news, scores,
// weather and alerts, and the newest GradWay if one is out.

const PULL_TRIGGER = 72, PULL_MAX = 120;
let pull = null;
const pullEl = (() => {
  const el = document.createElement("div");
  el.className = "pull-refresh";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `<span class="pull-dot">${icon("refresh")}</span>`;
  document.body.append(el);
  return el;
})();
const pullStatus = (() => {
  const el = document.createElement("p");
  el.className = "sr-only";
  el.setAttribute("role", "status");
  document.body.append(el);
  return el;
})();

function setPull(distance, { animate = false } = {}) {
  pullEl.style.transition = animate ? "transform .3s cubic-bezier(.2,.8,.3,1), opacity .3s" : "none";
  pullEl.style.transform = `translate(-50%, ${Math.round(distance - 56)}px)`;
  pullEl.style.opacity = distance > 4 ? String(Math.min(1, distance / 40)) : "0";
  pullEl.querySelector(".pull-dot").style.transform = `rotate(${Math.round(distance * 3)}deg)`;
  pullEl.classList.toggle("is-ready", distance >= PULL_TRIGGER);
  // The page follows the finger a little, like the browser's own.
  view.style.transition = animate ? "transform .3s cubic-bezier(.2,.8,.3,1)" : "none";
  view.style.transform = distance > 0 ? `translateY(${Math.round(distance * 0.55)}px)` : "";
}

document.addEventListener("touchstart", event => {
  if (document.body.dataset.route !== "dashboard" || scrollY > 0 || event.touches.length !== 1 || pullEl.classList.contains("is-busy")) return;
  pull = { y: event.touches[0].clientY, distance: 0 };
}, { passive: true });

document.addEventListener("touchmove", event => {
  if (!pull) return;
  const dy = event.touches[0].clientY - pull.y;
  if (dy <= 0 || scrollY > 0) { pull.distance = 0; setPull(0); return; }
  // Resistance: the further you pull, the harder it gets.
  pull.distance = Math.min(PULL_MAX, dy * 0.5);
  setPull(pull.distance);
}, { passive: true });

document.addEventListener("touchend", () => {
  if (!pull) return;
  const ready = pull.distance >= PULL_TRIGGER;
  pull = null;
  if (!ready) { setPull(0, { animate: true }); return; }
  setPull(PULL_TRIGGER - 10, { animate: true });
  pullEl.classList.add("is-busy");
  pullStatus.textContent = "Refreshing";
  refreshDashboard().finally(() => {
    pullEl.classList.remove("is-busy");
    setPull(0, { animate: true });
    pullStatus.textContent = "Updated";
  });
});

async function refreshDashboard() {
  const started = Date.now();
  trackEvent("pull-refresh");
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.update();
      // A new GradWay is out: load it (the service worker takes over as soon as it's installed).
      if (reg.installing || reg.waiting) { location.reload(); return; }
    }
  } catch { /* offline or no service worker */ }
  state.weather = null;
  state.alerts = null;
  forgetFeed(state.campus);
  rerender();
  if (state.campus && config.feedsURL) await loadFeed(config, state.campus).catch(() => {});
  // Long enough to see that something happened.
  await new Promise(resolve => setTimeout(resolve, Math.max(0, 650 - (Date.now() - started))));
}

// MARK: - Your day, Your spots, weekly recap (js/personal.js)

// MARK: - Campus photos

/**
 * Campus photos come from other sites, and a slow one can stop partway, which left half a picture showing.
 * A photo now stays hidden (the campus-color artwork shows) until it has fully loaded and decoded, then fades
 * in. After 10 seconds the confirm page centers the badge as it does with no photo; if the photo still
 * arrives later, it fades in then. A photo that fails is removed.
 */
const PHOTO_WAIT_MS = 10_000;
function watchPhoto(img) {
  if (img.dataset.watched) return;
  img.dataset.watched = "1";
  const stage = img.closest(".confirm-stage");
  const slow = img.dataset.slow;
  const timer = setTimeout(() => { if (slow && img.isConnected && img.classList.contains("photo-wait")) stage?.classList.add(slow); }, PHOTO_WAIT_MS);
  const show = () => {
    clearTimeout(timer);
    if (!img.isConnected) return;
    img.classList.remove("photo-wait");
    if (slow) stage?.classList.remove(slow);
  };
  const fail = () => {
    // GradWay's own copy didn't load: try the original link once before giving up.
    if (img.dataset.fallback && !img.dataset.fellBack) { img.dataset.fellBack = "1"; img.src = img.dataset.fallback; return; }
    clearTimeout(timer); if (slow) stage?.classList.add(slow); img.remove();
  };
  const loaded = () => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()).then(() => (img.naturalWidth ? show() : fail()));
  img.addEventListener("load", loaded);
  img.addEventListener("error", fail);
  if (img.complete) { if (img.naturalWidth) loaded(); else fail(); } // already loaded (or failed) from the browser's cache
}
new MutationObserver(() => document.querySelectorAll("img.photo-wait:not([data-watched])").forEach(watchPhoto))
  .observe(document.body, { childList: true, subtree: true });

// MARK: - Dashboard header photo

/** A real campus photo (not missing, and not GradWay's own icon standing in as a placeholder). */
function campusPhoto(campus) {
  const url = campus.photoURL;
  if (!url || /gradwayapp\.github\.io|\/icons?\/|icon-\d+\.png|logo/i.test(url)) return null;
  return url;
}

/**
 * Behind the dashboard header: the campus photo with a slow drift, or, when there's no photo (or it
 * won't load), artwork made from the school's colors and initials. Both fade into the page.
 */
function dashHeroBackground(campus) {
  const photo = campusPhoto(campus);
  return `<div class="dash-hero-bg" aria-hidden="true">
    <span class="dash-art"><span class="dash-art-glow"></span><span class="dash-art-stripes"></span><span class="dash-art-mark">${h(campus.initials || "")}</span></span>
    ${photo ? `<img class="dash-photo photo-wait" src="${h(photo)}" alt="" decoding="async" referrerpolicy="no-referrer"${campus.photoSource ? ` data-fallback="${h(campus.photoSource)}"` : ""}>` : ""}
    <span class="dash-scrim"></span>
  </div>`;
}

const teamsHere = (campus = state.campus) => store.teams[campus?.name] || [];

function spotsHere(campus = state.campus) { return store.savedSpots.filter(s => s.campus === campus?.name); }
const isSaved = item => item && store.savedSpots.some(s => s.id === spotId(item));

function spotIcon(spot) {
  const key = spot.categoryKey && CATEGORIES[spot.categoryKey] ? CATEGORIES[spot.categoryKey].icon : null;
  return icon(key || (/building|hall|academic/i.test(spot.kind) ? "building" : "pin"));
}

function yourSpotsSection(campus) {
  const spots = spotsHere(campus);
  if (!spots.length) return "";
  const here = state.userPosition && Date.now() - (state.userPositionAt || 0) < 15 * 60_000 ? state.userPosition : null;
  return `<section class="section"><h2 class="section-title">Your spots</h2>
    <div class="spots scroller" role="list">${spots.slice().reverse().map(spot => {
      const minutes = walkMinutesBetween(here, spot);
      return `<a class="spot" role="listitem" href="#/map?spot=${encodeURIComponent(spot.id)}">
        <span class="spot-icon">${spotIcon(spot)}</span>
        <span class="spot-text"><span class="spot-name">${h(spot.name)}</span><span class="spot-sub">${minutes != null && minutes < 60 ? `${minutes} min walk` : h(spot.kind || "Saved place")}</span></span>
      </a>`;
    }).join("")}</div></section>`;
}

function recapCard() {
  // In a demo the recap shows any day (normally Sunday and Monday only), counting this week so far.
  const sunday = () => { const d = new Date(); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return d; };
  const recap = weeklyRecap(store.walkLog, isDemo() && ![0, 1].includes(new Date().getDay()) ? sunday() : new Date());
  if (!recap || store.recapHidden.includes(recap.key)) return "";
  return recapHTML(recap, { closeIcon: icon("close") });
}

/** The weather tip in the greeting, once the forecast is in. */
function fillGreetingWeather(w) {
  const slot = $("#greet-weather");
  if (slot) slot.textContent = weatherTip(w) ? `${w.temp}° now. ${weatherTip(w)}` : "";
}

function toggleSaved(item) {
  if (!item || !state.campus) return;
  const id = spotId(item);
  const saved = store.savedSpots.some(s => s.id === id);
  store.savedSpots = saved ? store.savedSpots.filter(s => s.id !== id) : [...store.savedSpots, spotFrom(item, state.campus.name)];
  trackEvent("spot", saved ? "remove" : "save", state.campus.name);
  applySpotPins();
  if (!saved) document.querySelector(".sticker-welcome")?.remove();
  const btn = $(".save-spot");
  if (btn) { btn.classList.toggle("is-saved", !saved); btn.setAttribute("aria-pressed", String(!saved)); btn.setAttribute("aria-label", saved ? "Save to Your spots" : "Saved to Your spots. Tap to remove"); }
  // A note right in the card, under the name (not the map's status bar), that fades on its own.
  const head = $(".detail-head");
  if (head) {
    document.querySelectorAll(".save-note").forEach(el => el.remove());
    const note = document.createElement("p");
    note.className = `save-note ${saved ? "" : "is-saved"}`;
    note.setAttribute("role", "status");
    note.innerHTML = `${icon("star")}<span>${saved ? "Removed from Your spots" : "Saved to Your spots on your dashboard"}</span>`;
    head.after(note); // its own row under the title, full width, so it stays on one line
    setTimeout(() => { note.classList.add("is-leaving"); setTimeout(() => note.remove(), 400); }, 3200);
  }
  if (btn && !saved) btn.animate?.([{ transform: "scale(1)" }, { transform: "scale(1.35) rotate(-12deg)" }, { transform: "scale(1)" }], { duration: 420, easing: "cubic-bezier(.34,1.56,.64,1)" });
}

/** The game day banner, and a ticking "Kickoff in …" while the dashboard is open. */
let gameDayTimer = 0;
function fillGameDay(campus, feed) {
  const slot = $("#gameday-slot");
  if (!slot) return;
  const html = gameDayHTML(campus, feed, parkingNow(campus.name), new Date(), teamsHere(campus));
  if (slot.dataset.shown !== html) { slot.innerHTML = html; slot.dataset.shown = html; }
  clearInterval(gameDayTimer);
  if (!html) return;
  if (!parkingNow(campus.name) && !slot.dataset.parkingAsked) {
    slot.dataset.parkingAsked = "1"; // once: a campus without parking info would ask forever
    warmParking(campus.name, config.parkingURL).then(info => { if (info && slot.isConnected) fillGameDay(campus, feed); }).catch(() => {});
  }
  gameDayTimer = setInterval(() => {
    if (!slot.isConnected) { clearInterval(gameDayTimer); return; }
    if (!tickCountdowns(slot)) fillGameDay(campus, feed); // it started: switch to "Live now"
  }, 30_000);
}

function renderFeed() {
  const campus = state.campus;
  const tab = parseRoute().params.get("tab") || "all";
  const draw = feed => {
    view.innerHTML = feedPageHTML({ campus, feed, tab, allowEmbeds: store.socialEmbeds, privacyURL: config.privacyURL, teams: teamsHere(campus) }) + footer();
    if (store.socialEmbeds) mountEmbeds(view);
    showWeather(); // the weather pill beside the title opens the full forecast
  };
  draw(feedNow(campus));
  if (feedNow(campus) === undefined || tab !== "social") loadFeed(config, campus).then(feed => {
    if (["feed", "campus"].includes(parseRoute().name) && state.campus?.name === campus.name && (parseRoute().params.get("tab") || "all") === tab && ["feed", "campus"].includes(state.renderedLeft)) draw(feed);
  });
  trackEvent("feed-view", campus.name, tab);
}

// MARK: - Leave-by reminders

/** Where a building is (searched once, then remembered on this device). */
async function spotFor(building) {
  const campus = state.campus;
  if (!building || !campus?.region) return null;
  const known = store.spotsFor(campus.name)[building];
  if (known) return known;
  // The campus list sometimes names a building differently from the map ("J.D. Williams Library"): a campus pick links them.
  const pick = curatedMatches(campus, null, building, { exact: true })[0];
  if (pick) return { lat: pick.lat, lng: pick.lng };
  state.spotLookups ||= new Map();
  const key = `${campus.name}|${building}`;
  if (!state.spotLookups.has(key)) {
    state.spotLookups.set(key, runSearch(config, { query: building, campusRegion: campus.region, isExactLookup: true })
      .then(({ items }) => {
        const best = items.length ? bestNameMatch(items, building) : null;
        if (!best) return null;
        const spot = { lat: +best.lat.toFixed(6), lng: +best.lng.toFixed(6) };
        store.saveSpot(campus.name, building, spot);
        return spot;
      })
      .catch(() => { state.spotLookups.delete(key); return null; }));
  }
  return state.spotLookups.get(key);
}

/** Walking minutes to a class today: from the class before it, else where you are, else your start building. */
async function walkForClass(cls, day, { useLocation = true } = {}) {
  const to = await spotFor(cls.building);
  if (!to) return { minutes: null };
  const before = previousClass(store.classes, cls, day);
  if (before?.building && before.building !== cls.building) {
    const from = await spotFor(before.building);
    if (from) return { minutes: walkMinutesBetween(from, to), fromLabel: before.building };
  } else if (before?.building === cls.building) {
    return { minutes: 2, fromLabel: before.building };
  }
  const settings = store.reminders;
  if (useLocation && settings.start === "location" && state.userPosition && distanceMeters(state.userPosition, to) < 8000) {
    return { minutes: walkMinutesBetween(state.userPosition, to), fromLabel: "where you are" };
  }
  if (settings.start && settings.start !== "location") {
    const from = await spotFor(settings.start);
    if (from) return { minutes: walkMinutesBetween(from, to), fromLabel: settings.start };
  }
  return { minutes: null };
}

const clock = date => date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Leave by 1:47 PM · 8 min walk", counting down on the dashboard. */
async function updateLeaveLine(cls) {
  const line = $("#leave-line");
  if (!line || !cls.building) return;
  clearInterval(state.leaveTimer);
  if (store.reminders.start === "location") await locateIfAllowed().catch(() => {});
  const walk = await walkForClass(cls, new Date().getDay());
  const draw = () => {
    if (!document.body.contains(line)) { clearInterval(state.leaveTimer); return; }
    const info = leaveInfo(cls, walk.minutes, store.reminders.buffer);
    const walkText = walk.minutes != null ? `${walk.minutes} min walk` : "about a 10 min walk";
    line.dataset.state = info.state;
    line.innerHTML = info.state === "late" ? `${icon("clock")}<span>Class has started</span>`
      : info.state === "now" ? `${icon("walk")}<span><b>Leave now</b> · ${walkText}</span>`
      : info.state === "soon" ? `${icon("clock")}<span><b>Leave in ${info.minutesLeft} min</b> · by ${clock(info.leaveAt)} · ${walkText}</span>`
      : `${icon("clock")}<span>Leave by ${clock(info.leaveAt)} · ${walkText}</span>`;
    line.hidden = false;
  };
  draw();
  state.leaveTimer = setInterval(draw, 30_000);
}

/** While GradWay is open (or installed and running), a notification at each leave-by time. */
function startReminderLoop() {
  const tick = async () => {
    const settings = store.reminders;
    if (!settings.notify || !state.campus || isVisitor() || !("Notification" in window) || Notification.permission !== "granted") return;
    const now = new Date();
    const day = now.getDay();
    const today = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
    for (const cls of store.classes.filter(c => c.days.includes(day))) {
      const key = `${cls.id}|${today}`;
      if (store.notified.includes(key)) continue;
      const walk = await walkForClass(cls, day);
      const info = leaveInfo(cls, walk.minutes, settings.buffer, now);
      if (info.state !== "now") continue;
      store.markNotified(key);
      const title = `Time to head to ${cls.name}`;
      const body = `Leave now${walk.minutes != null ? `: ${walk.minutes} min walk` : ""}${cls.building ? ` to ${cls.building}` : ""}. Class starts at ${formatTime(cls.time)}.`;
      const home = state.campuses?.find(c => c.name === cls.campus);
      const data = { url: cls.building ? `./${classMapHref(cls)}` : `./#/schedule${home ? `?c=${home.slug}` : ""}` };
      try {
        const reg = await navigator.serviceWorker?.getRegistration();
        if (reg) await reg.showNotification(title, { body, tag: key, icon: "icons/icon-192.png", badge: "icons/badge-96.png", data });
        else new Notification(title, { body, tag: key, icon: "icons/icon-192.png", badge: "icons/badge-96.png" });
        trackEvent("leave-notify", state.campus.name);
      } catch { /* notifications blocked */ }
    }
  };
  tick();
  setInterval(tick, 30_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(); });
}

function remindersCard() {
  const s = store.reminders;
  const canNotify = "Notification" in window;
  const permission = canNotify ? Notification.permission : "unsupported";
  const on = s.notify && permission === "granted";
  return `<section class="card glass reminders-card">
    <div class="reminders-head"><span class="row-icon gold-icon">${icon("clock")}</span><div>
      <p class="card-title">Leave-by reminders</p>
      <p class="muted small">GradWay works out when to leave for each class from the walk there, plus a few minutes to spare.</p></div></div>
    <label class="field"><span>Usually leaving from</span>
      <select id="rem-start">
        <option value="location" ${s.start === "location" ? "selected" : ""}>Wherever I am (uses my location)</option>
        ${state.campus.buildings.map(b => `<option value="${h(b)}" ${s.start === b ? "selected" : ""}>${h(b)}</option>`).join("")}
      </select></label>
    <div class="field"><span>Extra minutes to spare</span>
      <div class="segmented" role="radiogroup" aria-label="Extra minutes">${[0, 5, 10, 15].map(n => `<button type="button" role="radio" aria-checked="${s.buffer === n}" class="${s.buffer === n ? "is-on" : ""}" data-buffer="${n}">${n} min</button>`).join("")}</div></div>
    <div class="reminder-actions">
      ${canNotify ? `<button class="btn ${on ? "btn-glass" : "btn-gold"}" data-action="toggle-notify">${icon("bell")} ${on ? "Notifications on · turn off" : "Notify me when it's time to leave"}</button>` : ""}
      ${config.calendarFeedURL ? "" : `<button class="btn btn-glass" data-action="calendar-reminders">${icon("calendar")} Add reminders to my calendar</button>`}
    </div>
    ${config.calendarFeedURL ? calendarFeedHTML() : ""}
    ${on ? `<button class="link-btn muted small" data-action="test-notify">Send a test notification</button>` : ""}
    <p class="muted small" id="rem-note">${permission === "denied" ? "Notifications are blocked for this site in your browser settings. The calendar reminders still work." :
      on && store.pushReminders ? "Notifications arrive at each leave-by time, even when GradWay is closed. Only your class list is sent, with no name or email."
      : !canPush() && isIOS && feedBase() ? iosPushNote()
      : canPush() ? "Notifications arrive at each leave-by time, even when GradWay is closed. You can also add your classes to your calendar."
      : "Notifications come while GradWay is open or installed on your home screen. For reminders that always arrive, add them to your calendar: each class gets an alarm at its leave-by time."}</p>
  </section>`;
}

/** Every class meeting with its leave-by time, for a calendar file or the calendar feed. */
async function calendarEntries() {
  const settings = store.reminders;
  const entries = [];
  for (const cls of store.classes) {
    for (const day of cls.days) {
      const walk = await walkForClass(cls, day, { useLocation: false });
      const lead = (walk.minutes ?? 10) + (settings.buffer || 0);
      entries.push({ cls, day, leadMinutes: lead, walkMinutes: walk.minutes, fromLabel: walk.fromLabel });
    }
  }
  return entries;
}

async function downloadCalendarReminders(button) {
  const campus = state.campus;
  const classes = store.classes;
  if (!classes.length) return;
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = "Working out walking times…";
  const entries = await calendarEntries();
  const text = buildICS(entries, campus.name, { tz: deviceTimeZone() });
  const blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `GradWay classes - ${campus.name}.ics`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  button.disabled = false;
  button.innerHTML = original;
  const note = $("#rem-note");
  if (note) note.innerHTML = `<b>Calendar file ready.</b> Open it to add your ${classes.length} ${classes.length === 1 ? "class" : "classes"} with leave-by alarms. On Android, open the download with your calendar app. If you change your classes later, add the new file and delete the old events.`;
  trackEvent("leave-calendar", campus.name, String(entries.length));
}

// MARK: - Class calendar feed (the GradWay Worker's /calendar)
// Subscribe once in Apple, Google or Outlook Calendar; the feed changes when the classes here change.

const feedBase = () => String(config.calendarFeedURL || "").replace(/\/$/, "");
const feedLinks = feed => {
  const webcal = feed.url.replace(/^https?:/, "webcal:");
  return { webcal, google: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}` };
};

function calendarFeedHTML() {
  const feed = store.calendarFeed;
  if (!feed) return `
    <div class="cal-feed">
      <p class="cal-feed-title">${icon("calendar")} Put your classes in your calendar</p>
      <p class="muted small">Every class with an alert when it's time to leave. It updates itself when you change your classes here.</p>
      <div class="cal-feed-actions">
        <button class="btn btn-gold" data-action="calendar-feed" ${store.classes.length ? "" : "disabled"}>${icon("calendar")} Add my classes to my calendar</button>
      </div>
      <button class="link-btn muted small" data-action="calendar-reminders">Or download a one-time calendar file</button>
    </div>`;
  const links = feedLinks(feed);
  return `
    <div class="cal-feed is-on">
      <p class="cal-feed-title">${icon("calendar")} Your class calendar is ready</p>
      <p class="muted small">Add it once. It updates itself when you change your classes${feed.synced ? ` (last updated ${h(new Date(feed.synced).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))})` : ""}.</p>
      <div class="cal-feed-actions">
        <a class="btn btn-gold btn-small" href="${h(links.webcal)}">${icon("apple")} Apple Calendar</a>
        <a class="btn btn-glass btn-small" href="${h(links.google)}" target="_blank" rel="noopener">${icon("calendar")} Google Calendar</a>
        <button class="btn btn-glass btn-small" data-action="copy-calendar">${icon("share")} Copy link</button>
      </div>
      <p class="muted small cal-feed-note">On iPhone, iPad and Mac the leave-by alerts come with it: when your Mac asks, untick <b>Remove: Alerts</b> and set <b>Auto-refresh</b> to every hour. Google Calendar refreshes subscribed calendars only every 12 to 24 hours and may not show the alerts, so on Android also turn on GradWay's notifications above. For Outlook, paste the link under <b>Add calendar › Subscribe from web</b>.</p>
      <p class="muted small cal-feed-link" id="cal-feed-link">${h(feed.url)}</p>
      <button class="link-btn muted small" data-action="calendar-feed-off">Stop updating this calendar</button>
    </div>`;
}

/** The phone's time zone ("America/Chicago"), so class times land at the right hour in every calendar. */
const deviceTimeZone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Chicago"; } catch { return "America/Chicago"; } };

/** The class list the Worker builds the feed from (no name, email or location of the student). */
async function feedPayload() {
  const entries = await calendarEntries();
  return JSON.stringify({ v: 2, tz: deviceTimeZone(), campus: state.campus.name, classes: entries.map(e => ({
    id: e.cls.id, name: e.cls.name, building: e.cls.building || "", room: e.cls.room || "", time: e.cls.time,
    day: e.day, lead: e.leadMinutes, walk: e.walkMinutes, from: e.fromLabel || null })) });
}

async function startCalendarFeed(button) {
  if (!store.classes.length || !feedBase()) return;
  const original = button.innerHTML;
  button.disabled = true;
  button.textContent = "Setting up your calendar…";
  try {
    const response = await fetch(`${feedBase()}/calendar`, { method: "POST", headers: { "Content-Type": "application/json" }, body: await feedPayload() });
    if (!response.ok) throw new Error(`calendar ${response.status}`);
    const { id, token } = await response.json();
    store.calendarFeed = { id, token, url: `${feedBase()}/calendar/${id}.ics`, synced: Date.now(), v: 2 };
    trackEvent("calendar-feed-on", state.campus.name, String(store.classes.length));
    rerender();
  } catch (error) {
    console.warn("GradWay calendar feed:", error);
    button.disabled = false;
    button.innerHTML = original;
    const note = $("#rem-note");
    if (note) note.innerHTML = "<b>Couldn't set up the calendar right now.</b> Try again in a minute, or download a one-time calendar file instead.";
  }
}

let feedTimer = null;
/** Sends the latest classes to the feed, a moment after they change. */
/** The calendar feed and notifications follow the campus the classes belong to, so looking at another campus leaves them alone. */
const atClassesCampus = () => Boolean(state.campus) && !isDemo() && (!store.classesHome || store.classesHome === state.campus.name);

function queueFeedUpdate() {
  if (!store.calendarFeed || !feedBase() || !state.campus || !atClassesCampus()) return;
  clearTimeout(feedTimer);
  feedTimer = setTimeout(updateCalendarFeed, 1500);
}

async function updateCalendarFeed() {
  const feed = store.calendarFeed;
  if (!feed || !state.campus) return;
  try {
    const response = await fetch(`${feedBase()}/calendar/${feed.id}`, { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${feed.token}` }, body: await feedPayload() });
    if (response.status === 404 || response.status === 401) { store.calendarFeed = null; return; } // turned off elsewhere
    if (response.ok) store.calendarFeed = { ...feed, synced: Date.now(), v: 2 };
  } catch (error) {
    console.warn("GradWay calendar feed: will try again later.", error);
  }
}

async function stopCalendarFeed(button) {
  const feed = store.calendarFeed;
  if (!feed) return;
  button.disabled = true;
  try { await fetch(`${feedBase()}/calendar/${feed.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${feed.token}` } }); } catch { /* offline: it stops updating either way */ }
  store.calendarFeed = null;
  rerender();
}

async function copyCalendarLink(button) {
  const feed = store.calendarFeed;
  if (!feed) return;
  try { await navigator.clipboard.writeText(feed.url); button.textContent = "Link copied"; }
  catch {
    const el = $("#cal-feed-link");
    if (el) { const range = document.createRange(); range.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(range); }
    button.textContent = "Select and copy the link below";
  }
}

addEventListener("gradway:change", event => { if (["classes", "reminders"].includes(event.detail)) { queueFeedUpdate(); queuePushUpdate(); } });

// MARK: - Leave-by notifications from GradWay's server (Web Push, sent by the Worker's cron trigger)
// They arrive even when GradWay is closed. Only the class list goes to the server (as for the calendar feed),
// with the browser's push address. Needs the Worker's VAPID_KEY; without it, the open-app reminders above still work.

/**
 * Why an iPhone or iPad can't get leave-by notifications yet, and the one thing to do about it.
 * Apple allows web notifications only in a GradWay added to the Home Screen and opened from its icon, on iOS 16.4 or later.
 */
function iosPushNote() {
  const installed = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  const ua = navigator.userAgent;
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Ddg\/|GSA\//.test(ua);
  const version = /OS (\d+)_(\d+)/.exec(ua);
  const tooOld = version && (+version[1] < 16 || (+version[1] === 16 && +version[2] < 4));
  if (tooOld) return `Leave-by notifications need iOS 16.4 or later, and this ${/iPad/.test(ua) ? "iPad" : "iPhone"} has iOS ${version[1]}.${version[2]}. Update in Settings › General › Software Update, or add your classes to your calendar for alarms that always arrive.`;
  if (installed) return "Notifications aren't turned on for GradWay on this device. Delete the GradWay icon, then in Safari open campus.gradwayapp.com, tap Share › Add to Home Screen, keep “Open as Web App” on, and open GradWay from the new icon.";
  if (otherBrowser) return "On iPhone and iPad, notifications work only in Safari's Home Screen apps. Open campus.gradwayapp.com in Safari, tap Share › Add to Home Screen (keep “Open as Web App” on), then open GradWay from that icon and turn this on there.";
  return "On iPhone and iPad, add GradWay to your Home Screen first (Share › Add to Home Screen, with “Open as Web App” on), then open it from that icon and turn this on there, so notifications arrive even when GradWay is closed.";
}

const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && Boolean(feedBase());
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const sameBytes = (a, b) => a && b && a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === b[i]);
/** The service worker, or null if it isn't running (it never registers on plain http, and can fail). */
const swRegistration = async () => (await navigator.serviceWorker.getRegistration().catch(() => null))
  || Promise.race([navigator.serviceWorker.ready, new Promise(resolve => setTimeout(() => resolve(null), 4000))]);
const pushOptions = token => ({ "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) });

/** Subscribes this browser (or refreshes its class list). True when the server has it. */
let pushProblem = "";
async function startPush() {
  pushProblem = "";
  if (!canPush()) { pushProblem = "This browser can't receive notifications while GradWay is closed. Safari, Chrome, Edge and Firefox can (DuckDuckGo can't yet)."; return false; }
  if (!state.campus || !store.classes.length || Notification.permission !== "granted") { pushProblem = "Add a class and allow notifications first."; return false; }
  try {
    const reg = await swRegistration();
    if (!reg?.pushManager) { pushProblem = "GradWay's offline helper isn't running in this browser. Reload the page and try again."; return false; }
    const keyResponse = await fetch(`${feedBase()}/push/key`);
    if (!keyResponse.ok) { pushProblem = "GradWay's server isn't set up for notifications yet (VAPID_KEY)."; return false; } // not set up on the server yet
    const key = keyBytes((await keyResponse.json()).key);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options?.applicationServerKey && !sameBytes(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }
    sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const body = JSON.stringify({ subscription: sub.toJSON(), schedule: JSON.parse(await feedPayload()) });
    const saved = store.pushReminders;
    let response = saved ? await fetch(`${feedBase()}/push/${saved.id}`, { method: "PUT", headers: pushOptions(saved.token), body }) : null;
    if (!response || response.status === 404 || response.status === 401) {
      response = await fetch(`${feedBase()}/push`, { method: "POST", headers: pushOptions(), body });
      if (!response.ok) { pushProblem = (await response.json().catch(() => ({}))).error || `GradWay's server said no (${response.status}).`; return false; }
      const { id, token } = await response.json();
      store.pushReminders = { id, token, endpoint: sub.endpoint, synced: Date.now() };
      return true;
    }
    if (response.ok) store.pushReminders = { ...saved, endpoint: sub.endpoint, synced: Date.now() };
    return response.ok;
  } catch (error) {
    console.warn("GradWay notifications:", error);
    pushProblem = error?.name === "NotAllowedError" ? "This browser blocked the sign-up for notifications. Check its notification settings for this site."
      : "This browser couldn't sign up for notifications" + (error?.message ? ` (${error.message})` : "") + ".";
    return false;
  }
}

async function stopPush() {
  const saved = store.pushReminders;
  store.pushReminders = null;
  if (saved && feedBase()) { try { await fetch(`${feedBase()}/push/${saved.id}`, { method: "DELETE", headers: pushOptions(saved.token) }); } catch { /* offline: it's removed when the browser stops accepting */ } }
  try { await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe(); } catch { /* nothing to undo */ }
}

let pushTimer = null;
function queuePushUpdate() {
  if (!store.pushReminders || !atClassesCampus()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { if (!store.classes.length || !store.reminders.notify) stopPush(); else startPush(); }, 1600);
}

/** On opening: students who allowed notifications get the server's too; visitors and turned-off reminders stop them. */
async function checkPush() {
  if (!state.campus || !canPush() || !atClassesCampus()) return;
  const wanted = store.reminders.notify && Notification.permission === "granted" && !isVisitor() && store.classes.length > 0;
  const saved = store.pushReminders;
  if (!wanted) { if (saved) stopPush(); return; }
  let current = null;
  try { current = await (await navigator.serviceWorker.getRegistration())?.pushManager?.getSubscription(); } catch { /* none */ }
  if (!saved || !current || current.endpoint !== saved.endpoint || Date.now() - (saved.synced || 0) > 3 * 86_400_000) {
    if (await startPush()) rerender();
  }
}

async function testPush(button) {
  const note = $("#rem-note");
  const say = html => { if (note) note.innerHTML = html; };
  button.disabled = true;
  try {
    if (!store.pushReminders && !(await startPush())) { say(`<b>Couldn't turn on notifications here.</b> ${h(pushProblem)}`); return; }
    let saved = store.pushReminders;
    let response = await fetch(`${feedBase()}/push/${saved.id}/test`, { method: "POST", headers: pushOptions(saved.token) });
    if (response.status === 410 || response.status === 404) {
      // This browser's sign-up was dropped: sign up again once and retry.
      store.pushReminders = null;
      if (!(await startPush())) { say(`<b>Couldn't turn on notifications here.</b> ${h(pushProblem)}`); return; }
      saved = store.pushReminders;
      response = await fetch(`${feedBase()}/push/${saved.id}/test`, { method: "POST", headers: pushOptions(saved.token) });
    }
    const out = await response.json().catch(() => ({}));
    if (!response.ok) { say(`<b>Couldn't send a test.</b> ${h(out.error || `GradWay's server answered ${response.status}.`)}`); return; }
    if (out.ok === false) {
      // The browser's push service (Apple, Google or Mozilla) turned it down.
      const why = out.status === 403 || out.status === 401 ? "It didn't accept GradWay's signing key. Turn notifications off and on again here, then retry."
        : out.status === 413 ? "The message was too large." : out.status === 429 ? "Too many in a short time. Try again in a few minutes." : "Try again in a minute.";
      say(`<b>The notification service turned it down (${out.status || "no answer"}).</b> ${why}`);
      return;
    }
    say("<b>Sent.</b> It should show up in a few seconds. If it doesn't, check that notifications are allowed for this browser in your device's settings, and that Focus or Do Not Disturb is off.");
  } catch { say("<b>You're offline.</b> Try again when you're connected."); }
  finally { button.disabled = false; }
}

// MARK: - Campus alerts (data/alerts.json)

/** Fills the alert banners at the top of the dashboard. Fetched at most every 2 minutes. */
async function showAlerts() {
  const campus = state.campus;
  const box = $("#campus-alerts");
  if (!box || !config.alertsURL) return;
  const fresh = state.alerts && Date.now() - state.alerts.at < 120_000;
  if (!fresh) {
    try { state.alerts = { data: await loadAlerts(config.alertsURL), at: Date.now() }; }
    catch { state.alerts = { data: state.alerts?.data || null, at: Date.now() }; }
  }
  if (state.campus !== campus || !document.body.contains(box)) return;
  const list = alertsFor(state.alerts.data, campus.name, new Date(), store.dismissedAlerts);
  box.innerHTML = list.map(a => {
    const type = ALERT_TYPES[a.type] ? a.type : "info";
    return `<div class="alert alert-${type}" data-alert="${h(a.id)}" role="${type === "safety" ? "alert" : "status"}">
      <span class="alert-icon">${icon(ALERT_TYPES[type].icon)}</span>
      <div class="alert-body">
        <span class="alert-kind">${h(ALERT_TYPES[type].label)}</span>
        <p class="alert-text">${h(a.text)}</p>
        ${a.link ? `<a class="alert-link" href="${h(a.link)}" target="_blank" rel="noopener" data-alert-link="${h(a.id)}">${h(a.linkLabel || "Learn more")} ${icon("chevronRight")}</a>` : ""}
      </div>
      <button class="alert-close" data-action="dismiss-alert" aria-label="Hide this alert">${icon("close")}</button>
    </div>`;
  }).join("");
  if (list.length) trackEvent("alert-view", campus.name, list.map(a => a.id).join(","));
  // Each alert's text is public, so Insights can show how each one did.
  for (const a of list) record("action", { name: "alert-view", detail: String(a.text).slice(0, 120) });
}

/** The public visit count in the footer, when GoatCounter is set up to share it. */
async function showVisitCount() {
  showAppVersion();
  if (state.visits === undefined) state.visits = await totalVisits();
  document.querySelectorAll(".visit-count").forEach(el => {
    if (!state.visits) return;
    el.textContent = `${state.visits} visits`;
    el.hidden = false;
  });
}

/** Current weather in the header row (National Weather Service). Hidden if it can't load. */
async function showWeather() {
  const campus = state.campus;
  const pill = $("#weather-pill");
  if (!pill || !campus?.region) return;
  const fill = w => {
    if (!w) { pill.hidden = true; return; }
    const range = w.high != null && w.low != null ? ` · H ${w.high}° L ${w.low}°` : w.low != null ? ` · Low ${w.low}°` : "";
    pill.innerHTML = `${icon(w.icon)} <strong>${w.temp}°</strong> <span class="weather-text">${h(w.text)}</span><span class="weather-range">${range}</span>`;
    pill.title = `${w.text}${w.rainChance != null ? ` · ${w.rainChance}% chance of rain` : ""} · National Weather Service`;
    pill.setAttribute("aria-label", `Weather: ${w.temp} degrees, ${w.text}${range.replace(/·/g, ",")}. Tap for the full forecast.`);
    pill.hidden = false;
    fillGreetingWeather(w);
  };
  if (state.weather?.campus === campus.name) return fill(state.weather.value);
  const value = await currentWeather(config, campus.region.center);
  if (state.campus !== campus) return;
  state.weather = { campus: campus.name, value };
  fill(value);
}

// MARK: - Offline campus map (js/offline-map.js) and the connection banner (js/connection.js)

const VECTOR_STYLES = () => [config.streetsStyleURL, config.mapStyleURL, config.navyStyleURL];
const mb = bytes => bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;

function offlineMapHTML() {
  const campus = state.campus;
  if (!campus) return "";
  if (state.offlineSaving?.campus === campus.name) {
    const { done, total } = state.offlineSaving;
    return `<div class="offline-row">${icon("download")}<div><b>Saving the campus map…</b><span class="muted small">${total ? Math.round((done / total) * 100) : 0}%</span></div></div>`;
  }
  const saved = savedCampusMap(campus.name);
  if (saved) {
    const when = new Date(saved.at).toLocaleDateString([], { month: "short", day: "numeric" });
    return `<div class="offline-row">${icon("checkmark")}<div><b>Saved for offline use</b><span class="muted small">${mb(saved.bytes)} · updated ${h(when)}. The map works with no signal.</span></div></div>
      <div class="offline-actions"><button type="button" class="link-btn" data-offline="update">Update</button><button type="button" class="link-btn" data-offline="remove">Remove</button></div>`;
  }
  return `<button type="button" class="btn btn-glass btn-small" data-offline="save">${icon("download")} Save campus map for offline</button>
    <p class="muted small">A few MB. The map of campus and the area around it then works with no signal.</p>`;
}
function refreshOfflineMap() { const slot = $("#offline-map"); if (slot) slot.innerHTML = offlineMapHTML(); }

async function saveCampusMapNow({ quiet }) {
  const campus = state.campus;
  if (!campus?.region || state.offlineSaving || connectionStatus() === "offline") { if (!quiet) refreshOfflineMap(); return; }
  state.offlineSaving = { campus: campus.name, done: 0, total: 0 };
  refreshOfflineMap();
  try {
    const result = await saveCampusMap(campus, VECTOR_STYLES(), { onProgress: (done, total) => { state.offlineSaving = { campus: campus.name, done, total }; if (done % 5 === 0 || done === total) refreshOfflineMap(); } });
    trackEvent("offline-map-save", campus.name, quiet ? "auto" : "manual");
    state.offlineSaving = null;
    refreshOfflineMap();
    if (!quiet) showStatus(`Campus map saved for offline use (${mb(result.bytes)})`);
  } catch (error) {
    state.offlineSaving = null;
    refreshOfflineMap();
    if (!quiet) showStatus(error?.message || "The map couldn't be saved. Try again on a better connection.");
  }
}

/** The first time a campus map opens (and every 30 days after), save it quietly, unless the phone asks to save data. */
function autoSaveCampusMap() {
  const campus = state.campus;
  if (!campus || navigator.connection?.saveData || connectionStatus() !== "online") return;
  const saved = savedCampusMap(campus.name);
  if (saved && !saved.stale) return;
  (state.autoSaved ||= new Set());
  if (state.autoSaved.has(campus.name)) return;
  state.autoSaved.add(campus.name);
  setTimeout(() => saveCampusMapNow({ quiet: true }), 4000); // after the map itself has loaded
}

const netBanner = $("#net-banner");
function showNetBanner(now, before) {
  clearTimeout(showNetBanner.timer);
  if (now === "online") {
    if (before !== "online" && !netBanner.hidden) {
      netBanner.className = "net-banner is-ok";
      netBanner.innerHTML = `${icon("checkmark")}<span><b>Back online.</b></span>`;
      showNetBanner.timer = setTimeout(() => { netBanner.hidden = true; }, 2500);
    } else netBanner.hidden = true;
    return;
  }
  const saved = state.campus && savedCampusMap(state.campus.name);
  netBanner.className = `net-banner is-${now}`;
  netBanner.innerHTML = now === "offline"
    ? `${icon("globe")}<span><b>You're offline.</b> ${saved ? "The saved campus map and your classes still work." : "Showing what's saved on this phone."}</span><button type="button" class="icon-btn subtle" data-net-close aria-label="Hide">${icon("close")}</button>`
    : `${icon("globe")}<span><b>Weak connection.</b> Searches and directions may be slow.</span><button type="button" class="icon-btn subtle" data-net-close aria-label="Hide">${icon("close")}</button>`;
  netBanner.hidden = false;
}
netBanner.addEventListener("click", event => { if (event.target.closest("[data-net-close]")) netBanner.hidden = true; });
onConnectionChange((now, before) => { showNetBanner(now, before); if (now === "online" && state.campus && !savedCampusMap(state.campus.name) && routeName() === "map") autoSaveCampusMap(); });
watchConnection();
if (connectionStatus() !== "online") showNetBanner(connectionStatus(), "online");

// MARK: - Weather details (tap the weather pill)

async function openWeather() {
  const campus = state.campus;
  if (!campus?.region) return;
  let dialog = document.getElementById("weather-dialog");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "weather-dialog";
    dialog.className = "sheet-dialog weather-dialog";
    dialog.setAttribute("aria-labelledby", "weather-title");
    document.body.append(dialog);
    dialog.addEventListener("click", event => { if (event.target === dialog || event.target.closest("[data-weather-close]")) dialog.close(); });
  }
  const head = `<div class="dialog-head"><div><p class="eyebrow accent">${h(campus.name)}</p><h2 class="dialog-title" id="weather-title">Weather on campus</h2></div>
    <button class="icon-btn subtle" type="button" data-weather-close aria-label="Close">${icon("close")}</button></div>`;
  dialog.innerHTML = `${head}<p class="muted">Getting the forecast…</p>`;
  if (!dialog.open) dialog.showModal();
  trackEvent("weather-details", campus.name);
  const w = await weatherDetails(config, campus.region.center);
  if (!dialog.open || state.campus !== campus) return;
  if (!w) { dialog.innerHTML = `${head}<p class="muted">The forecast isn't available right now. Try again in a few minutes.</p>`; return; }
  const today = w.days[0];
  const facts = [
    today?.high != null ? `High ${today.high}°` : null, today?.low != null ? `Low ${today.low}°` : null,
    w.now.wind ? `Wind ${w.now.wind}` : null, w.now.humidity != null ? `Humidity ${w.now.humidity}%` : null,
    w.now.rain ? `${w.now.rain}% chance of rain` : null
  ].filter(Boolean);
  const until = iso => { if (!iso) return ""; const hr = Number(iso.slice(11, 13)), min = iso.slice(14, 16); return ` · until ${hr % 12 || 12}${min !== "00" ? `:${min}` : ""} ${hr < 12 ? "AM" : "PM"}`; };
  const temps = w.days.flatMap(d => [d.high, d.low]).filter(t => t != null);
  const lo = Math.min(...temps), hi = Math.max(...temps), span = Math.max(1, hi - lo);
  const bar = d => { const a = d.low ?? d.high, b = d.high ?? d.low; return `<span class="wx-bar" aria-hidden="true"><span style="left:${((a - lo) / span) * 100}%;width:${Math.max(6, ((b - a) / span) * 100)}%"></span></span>`; };
  const updated = new Date(w.updated).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const { lat, lng } = campus.region.center;
  dialog.innerHTML = `${head}
    <div class="wx-now">${icon(w.now.icon)}<div><p class="wx-temp">${w.now.temp}°</p><p class="wx-text">${h(w.now.text)}</p></div></div>
    ${facts.length ? `<p class="wx-facts">${facts.map(f => `<span>${h(f)}</span>`).join("")}</p>` : ""}
    ${w.alerts.map(a => `<div class="wx-alert" role="alert">${icon("bell")}<div><b>${h(a.event)}</b><span>${h(a.headline || "")}${h(until(a.ends))}</span></div></div>`).join("")}
    ${w.summary ? `<p class="wx-summary"><b>${h(w.summary.name)}:</b> ${h(w.summary.text)}</p>` : ""}
    <h3 class="section-title">Next 12 hours</h3>
    <div class="wx-hours" role="list">${w.hours.map(x => `<div class="wx-hour" role="listitem"><span class="muted small">${h(x.label)}</span>${icon(x.icon)}<b>${x.temp}°</b><span class="wx-rain">${x.rain >= 20 ? `${x.rain}%` : ""}</span></div>`).join("")}</div>
    ${w.days.length ? `<h3 class="section-title">This week</h3><div class="wx-days">${w.days.map(d => `<div class="wx-day"><span class="wx-day-name">${h(d.name)}</span>${icon(d.icon)}<span class="wx-day-text">${h(d.text)}${d.rain >= 20 ? ` <span class="wx-rain">${d.rain}%</span>` : ""}</span><span class="wx-day-temps"><span class="muted">${d.low != null ? `${d.low}°` : ""}</span>${bar(d)}<b>${d.high != null ? `${d.high}°` : ""}</b></span></div>`).join("")}</div>` : ""}
    <p class="muted small wx-source">From the National Weather Service · updated ${h(updated)} · <a href="https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}" target="_blank" rel="noopener">Full forecast</a></p>`;
}

function dealsSection(campus) {
  const deals = sponsorsFor(campus);
  if (!deals.length) return "";
  deals.forEach(d => trackEvent("sponsor-view", campus.name, d.name));
  return section("Local deals", `<div class="rows">${deals.map((d, i) => `
    <button class="row deal-row ${deals.length === 1 ? "row-only" : i === 0 ? "row-first" : i === deals.length - 1 ? "row-last" : "row-middle"}" data-deal="${i}">
      <span class="row-icon gold-icon">${icon("tag")}</span>
      <span class="deal-text"><span class="row-title">${h(d.name)}</span>${d.offer ? `<span class="muted small">${h(d.offer)}</span>` : ""}</span>
      <span class="sponsored-tag">Sponsored</span>
    </button>`).join("")}</div>`);
}

function footer() {
  const legal = [
    config.privacyURL && `<a href="${h(config.privacyURL)}" target="_blank" rel="noopener">Privacy Policy</a>`,
    config.termsURL && `<a href="${h(config.termsURL)}" target="_blank" rel="noopener">Terms of Use</a>`,
    config.accessibilityURL && `<a href="${h(config.accessibilityURL)}" target="_blank" rel="noopener">Accessibility</a>`,
    config.showAppStore && `<a href="${h(config.appStoreURL)}" target="_blank" rel="noopener">GradWay on the App Store</a>`
  ].filter(Boolean).join("<span aria-hidden=\"true\"> · </span>");
  return `<footer class="footer">
    <p>${legal}</p>
    <p>© ${new Date().getFullYear()} Oakland Software Co. All rights reserved. GradWay is a trademark of Oakland Software Co. · Not affiliated with any university.</p>
    <p class="footer-tribute">In honor of <a href="gladys-west.html">Dr. Gladys West</a> (1930–2026), the mathematician whose model of the Earth helped make GPS, and every route in GradWay, possible.</p>
    <p>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors · <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · Imagery: Esri, USGS · Weather: National Weather Service</p>
    ${config.universityURL ? `<p><a href="${h(config.universityURL)}">GradWay University: learn the app</a></p>` : ""}
    ${state.campus ? `<p><a href="#/grow">Help GradWay grow: posts and flyers to share</a></p>` : ""}
    <p><a href="ambassadors.html${state.campus ? `?campus=${encodeURIComponent(state.campus.slug)}&src=footer` : ""}">Become a Campus Ambassador</a></p>
    ${config.partnersURL ? `<p><a href="${h(config.partnersURL)}${state.campus ? `?campus=${encodeURIComponent(state.campus.slug)}` : ""}">Partner with GradWay</a></p>` : ""}
    ${config.advertiseURL ? `<p><a href="${h(config.advertiseURL)}${state.campus && !/^mailto:/.test(config.advertiseURL) ? `?campus=${encodeURIComponent(state.campus.slug)}` : ""}">Advertise on GradWay</a></p>` : ""}
    <p><a href="#/data">Your data on this device</a> · <button class="link-btn" data-action="reset-data">Reset all data</button></p>
    <p class="visit-count" hidden></p>
    <p class="app-version"></p>
  </footer>`;
}

// MARK: - Custom tours: pick buildings, play a flyover, walk them in any order, share (js/tours.js)

const toursHere = () => store.tours.filter(t => t.campus === state.campus?.name).sort((a, b) => (b.updated || 0) - (a.updated || 0));
const findTour = id => (id === "shared" ? state.sharedTour : store.tours.find(t => t.id === id) || (state.draftTour?.id === id ? state.draftTour : null)) || null;

/** Saves a tour. A new tour stays a draft (not saved) until it has its first stop, so backing out leaves nothing behind. */
function saveTour(tour) {
  if (tour.shared) return;
  tour.updated = Date.now();
  if (!tour.stops.length && !store.tours.some(t => t.id === tour.id)) { state.draftTour = tour; return; }
  if (state.draftTour?.id === tour.id) state.draftTour = null;
  store.tours = [...store.tours.filter(t => t.id !== tour.id), tour];
}

function createTour() {
  const short = state.campus.name.replace(/^(The )?University of /i, "").replace(/ University$/i, "");
  const tour = { id: newTourId(), name: `My ${short} tour`, campus: state.campus.name, stops: [], visited: [], created: Date.now() };
  saveTour(tour);
  return tour;
}

// The walk or drive between two stops: the real route once it's loaded (stored like any route), a straight-line estimate until then.
const legCache = new Map();
const legKey = (a, b, mode) => `${mode}:${a.lat.toFixed(5)},${a.lng.toFixed(5)}>${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
function straightLeg(a, b, mode) {
  const meters = distanceMeters(a, b) * (mode === "drive" ? ROAD_FACTOR : PATH_FACTOR);
  return { coords: [[a.lng, a.lat], [b.lng, b.lat]], meters, minutes: mode === "drive" ? driveMinutesFor(meters) : walkMinutesFor(meters), estimate: true };
}
const knownLegs = (stops, mode = "walk") => stops.slice(1).map((stop, i) => legCache.get(legKey(stops[i], stop, mode)) || straightLeg(stops[i], stop, mode));

/** Loads real walking or driving routes for every leg, one at a time (gentle on the shared routing servers). */
async function loadLegs(stops, mode = "walk") {
  for (let i = 1; i < stops.length; i++) {
    const key = legKey(stops[i - 1], stops[i], mode);
    if (legCache.get(key)?.estimate === false) continue;
    try {
      const route = await travelRoute(config, mode, stops[i - 1], stops[i]);
      legCache.set(key, { coords: route.coordinates, meters: route.meters, minutes: Math.max(1, Math.round(route.seconds / 60)), estimate: false });
    } catch { /* keep the estimate */ }
  }
  return knownLegs(stops, mode);
}
const tourLegs = tour => knownLegs(tour.stops, tourMode(tour));
const legWords = (leg, mode) => `${formatDistance(leg.meters)} · ${leg.minutes} min ${mode === "drive" ? "drive" : "walk"}`;

function tourSummary(tour, legs) {
  const n = tour.stops.length;
  if (!n) return "No stops yet · add buildings below";
  if (n === 1) return "1 stop · add another to make a route";
  const meters = legs.reduce((sum, leg) => sum + leg.meters, 0);
  const minutes = legs.reduce((sum, leg) => sum + leg.minutes, 0);
  return `${n} stops · ${formatDistance(meters)} · about ${minutes} min ${tourMode(tour) === "drive" ? "drive" : "walk"}${legs.some(l => l.estimate) ? " (estimate)" : ""}`;
}

// Driving tours add "&m=drive"; links without it (and older links) are walking tours.
const tourLink = tour => `${location.origin}${location.pathname}#/tour/shared?d=${encodeTour(tour)}${tourMode(tour) === "drive" ? "&m=drive" : ""}`;

/** Walk / Drive for a tour. */
const tourModeToggle = tour => `<div class="travel-toggle tour-mode" role="radiogroup" aria-label="Tour type">
    ${[["walk", "Walking tour"], ["drive", "Driving tour"]].map(([m, label]) => `<button role="radio" aria-checked="${tourMode(tour) === m}" class="${tourMode(tour) === m ? "is-on" : ""}" data-action="tour-mode" data-tour-mode="${m}" data-travel-look="${m}">${icon(m === "drive" ? "car" : "walk")} ${label}</button>`).join("")}
  </div>`;
const isPhone = () => /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

// MARK: Your tours

function renderTours() {
  // Tours with no stops aren't tours (older versions saved them on "Create a tour"); clear them out.
  if (store.tours.some(t => !t.stops?.length)) store.tours = store.tours.filter(t => t.stops?.length);
  state.draftTour = null;
  const tours = toursHere();
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/campus" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(state.campus.name)}</p><h1 class="page-title">Your tours</h1></div>
    </header>
    <section class="card glass tour-intro">
      <p class="tour-intro-title">${icon("flyover")} Create your own guided tour</p>
      <p class="muted">Pick the buildings you want to see. GradWay plays an animated tour, shows the walk or drive between each stop, and gets you to them in any order. Save it, or share it with family.</p>
      <button class="btn btn-gold btn-block" data-action="tour-create">${icon("plus")} Create a tour</button>
    </section>
    ${tours.length ? `<div class="rows">${tours.map((t, i) => `
      <a class="row ${i === 0 ? "row-first" : ""} ${i === tours.length - 1 ? "row-last" : "row-middle"}" href="#/tour/${encodeURIComponent(t.id)}">
        <span class="row-icon">${icon("flyover")}</span>
        <span class="row-text"><span class="row-title">${h(t.name)}</span><span class="row-sub">${tourMode(t) === "drive" ? "Driving · " : ""}${t.stops.length} stop${t.stops.length === 1 ? "" : "s"}${t.visited?.length ? ` · ${t.visited.length} visited` : ""}</span></span>
        ${icon("chevronRight", "row-chevron")}
      </a>`).join("")}</div>` : ""}
    ${footer()}`;
}

// MARK: One tour

function renderTour(id) {
  if (id === "shared") {
    const shared = decodeTour(parseRoute().params.get("d") || "");
    state.sharedTour = shared ? { id: "shared", shared: true, campus: state.campus.name, visited: [], ...shared, mode: parseRoute().params.get("m") === "drive" ? "drive" : "walk" } : null;
  }
  const tour = findTour(id);
  if (!tour) {
    view.innerHTML = `
      <header class="page-header"><a class="icon-btn" href="#/tours" aria-label="Back">${icon("chevronLeft")}</a><div><h1 class="page-title">Tour not found</h1></div></header>
      <p class="muted">This tour isn't saved on this device. <a href="#/tours">See your tours</a>.</p>`;
    return;
  }
  const editable = !tour.shared;
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/tours" aria-label="Back to your tours">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(state.campus.name)}${tour.shared ? " · shared with you" : ""}</p><h1 class="page-title" id="tour-title">${h(tour.name)}</h1></div>
    </header>
    ${tour.shared ? `<div class="card glass tour-shared"><p>Someone shared this tour with you.</p><button class="btn btn-gold" data-action="tour-save-shared">${icon("plus")} Save to my tours</button></div>`
      : `<label class="tour-name-field"><span class="muted small">Tour name</span><input id="tour-name" maxlength="60" value="${h(tour.name)}" autocomplete="off"></label>`}
    ${tourModeToggle(tour)}
    <p class="tour-summary" id="tour-summary">${h(tourSummary(tour, tourLegs(tour)))}</p>
    <div class="tour-actions">
      <button class="btn btn-gold" data-action="tour-play" ${tour.stops.length < 2 ? "disabled" : ""}>${icon("play")} Play tour</button>
      <a class="btn btn-glass tour-map-btn" href="#/map?tour=${encodeURIComponent(tour.id)}" ${tour.stops.length ? "" : "hidden"}>${icon("pin")} Map</a>
      <button class="btn btn-glass" data-action="tour-share" ${tour.stops.length ? "" : "disabled"}>${icon("share")} Share</button>
      <button class="btn btn-glass" data-action="tour-google" ${tour.stops.length ? "" : "disabled"}>${icon("directions")} Google Maps</button>
    </div>
    <div class="tour-google" id="tour-google" hidden></div>
    <ol class="tour-stops" id="tour-stops"></ol>
    ${editable ? `
    <section class="tour-add">
      <div class="section-head"><h2 class="section-title">Add stops</h2>
        <div class="tour-add-tools">
          <button class="btn btn-glass btn-small" data-action="tour-best" ${tour.stops.length < 3 ? "hidden" : ""}>${icon("swap")} Best order</button>
          <button class="btn btn-glass btn-small" data-action="tour-from-map">${icon("search")} Find on the map</button>
        </div>
      </div>
      <p class="muted small tour-order-note" id="tour-order-note" aria-live="polite" hidden></p>
      <form class="dash-search glass" role="search">
        ${icon("search")}
        <input id="tour-filter" type="search" autocomplete="off" placeholder="Filter ${state.campus.buildings.length} buildings" aria-label="Filter buildings">
      </form>
      <div class="rows" id="tour-picker">${state.campus.buildings.map((name, i, all) => `
        <button class="row ${i === 0 ? "row-first" : i === all.length - 1 ? "row-last" : "row-middle"} tour-pick" data-action="tour-toggle" data-name="${h(name)}" data-search="${h(name.toLowerCase())}">
          <span class="row-icon">${icon("building")}</span><span class="row-title">${h(name)}</span><span class="tour-pick-mark"></span>
        </button>`).join("") || `<p class="muted">No building list for this campus yet. Use Find on the map.</p>`}
      </div>
      <p class="muted small tour-pick-note" id="tour-pick-note" aria-live="polite"></p>
      <div class="tour-done-bar" id="tour-done-bar" ${tour.stops.length ? "" : "hidden"}>
        <span id="tour-done-count">${tour.stops.length} stop${tour.stops.length === 1 ? "" : "s"} added</span>
        <button class="btn btn-gold btn-small" data-action="tour-done">${icon("checkmark")} Done</button>
      </div>
      <button class="link-btn muted small" data-action="tour-delete">Delete this tour</button>
    </section>` : ""}
    ${footer()}`;
  drawTourStops(tour);
  $("#tour-name")?.addEventListener("input", event => {
    // Read the saved tour again: stops may have been added since this page opened.
    const latest = findTour(tour.id);
    if (!latest) return;
    latest.name = event.target.value.trim().slice(0, 60) || "My tour";
    $("#tour-title").textContent = latest.name;
    saveTour(latest);
  });
  $("#tour-filter")?.addEventListener("input", event => {
    const term = event.target.value.trim().toLowerCase();
    document.querySelectorAll("#tour-picker .row").forEach(row => { row.hidden = Boolean(term) && !row.dataset.search.includes(term); });
  });
  refreshTourLegs(tour);
  if (state.bestOrderTipPending) { state.bestOrderTipPending = false; offerBestOrderTip(tour); }
}

/**
 * After the person finishes picking stops (Done), point out Best order: once per device,
 * only with three or more stops, and never after they've used it.
 */
function offerBestOrderTip(tour) {
  if (!tour || tour.shared || tour.stops.length < 3) return;
  const button = document.querySelector('[data-action="tour-best"]');
  if (!button) return;
  button.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  queueTips("best-order", [{ target: '[data-action="tour-best"]', eyebrow: "Quick tip", title: "Let GradWay plan the route",
    body: `Tap <b>Best order</b> to put your ${tour.stops.length} stops in the shortest ${tourMode(tour) === "drive" ? "driving" : "walking"} order. You can still visit them in any order you like.`, pad: 5 }]);
}

/** The stop list with the walk or drive between each pair, plus the picker's ✓ marks. */
function drawTourStops(tour) {
  const list = $("#tour-stops");
  if (!list) return;
  const mode = tourMode(tour);
  const legs = tourLegs(tour);
  const editable = !tour.shared;
  list.innerHTML = tour.stops.map((stop, i) => {
    const visited = tour.visited?.includes(stop.name);
    const leg = legs[i];
    return `
      <li class="tour-stop${visited ? " is-visited" : ""}">
        <span class="tour-num" aria-hidden="true">${visited ? "✓" : i + 1}</span>
        <button class="tour-stop-name" data-action="tour-go" data-i="${i}">
          <span class="tour-stop-title">${h(stop.name)}</span>
          <span class="muted small">${visited ? "Visited · " : ""}Get directions</span>
        </button>
        ${editable ? `<span class="tour-stop-tools">
          <button class="icon-btn subtle" data-action="tour-up" data-i="${i}" aria-label="Move ${h(stop.name)} up" ${i === 0 ? "disabled" : ""}>${icon("chevronDown", "flip")}</button>
          <button class="icon-btn subtle" data-action="tour-down" data-i="${i}" aria-label="Move ${h(stop.name)} down" ${i === tour.stops.length - 1 ? "disabled" : ""}>${icon("chevronDown")}</button>
          <button class="icon-btn subtle" data-action="tour-remove" data-i="${i}" aria-label="Remove ${h(stop.name)}">${icon("close")}</button>
        </span>` : ""}
      </li>
      ${leg ? `<li class="tour-leg is-${mode}" aria-label="${mode === "drive" ? "Drive" : "Walk"} to the next stop">${icon(mode === "drive" ? "car" : "walk")} ${legWords(leg, mode)}</li>` : ""}`;
  }).join("") || `<li class="tour-empty muted">Add at least two buildings to make a tour.</li>`;
  const names = new Set(tour.stops.map(s => s.name));
  document.querySelectorAll("#tour-picker .tour-pick").forEach(row => {
    const on = names.has(row.dataset.name);
    row.classList.toggle("is-on", on);
    row.querySelector(".tour-pick-mark").innerHTML = on ? `${icon("checkmark", "tour-check")} Added` : `${icon("plus")} Add`;
    row.setAttribute("aria-pressed", String(on));
  });
  const summary = $("#tour-summary");
  if (summary) summary.textContent = tourSummary(tour, legs);
  document.querySelectorAll(".tour-mode [data-tour-mode]").forEach(b => { const on = b.dataset.tourMode === mode; b.classList.toggle("is-on", on); b.setAttribute("aria-checked", String(on)); });
  document.querySelector('[data-action="tour-play"]')?.toggleAttribute("disabled", tour.stops.length < 2);
  document.querySelector('[data-action="tour-share"]')?.toggleAttribute("disabled", !tour.stops.length);
  document.querySelector('[data-action="tour-google"]')?.toggleAttribute("disabled", !tour.stops.length);
  const mapBtn = document.querySelector(".tour-map-btn");
  if (mapBtn) mapBtn.hidden = !tour.stops.length;
  const best = document.querySelector('[data-action="tour-best"]');
  if (best) best.hidden = tour.stops.length < 3;
  const doneBar = $("#tour-done-bar");
  if (doneBar) { doneBar.hidden = !tour.stops.length; $("#tour-done-count").textContent = `${tour.stops.length} stop${tour.stops.length === 1 ? "" : "s"} added`; }
}

/** Loads the real walks or drives, then redraws the list (and the map beside it on a wide screen). */
function refreshTourLegs(tour) {
  const order = tourMode(tour) + tour.stops.map(s => s.name).join("|");
  loadLegs(tour.stops, tourMode(tour)).then(() => {
    if (tourMode(tour) + tour.stops.map(s => s.name).join("|") !== order) return;
    if (findTour(parseRoute().arg)?.id === tour.id) drawTourStops(tour);
    if (state.tourView === tour.id) showTourOnMap(tour, { fit: false });
  });
}

function tourEdited(tour) {
  const note = $("#tour-order-note");
  if (note) note.hidden = true;
  saveTour(tour);
  drawTourStops(tour);
  if (state.tourView === tour.id || (desktop.matches && state.map)) showTourOnMap(tour, { fit: true });
  refreshTourLegs(tour);
}

async function toggleTourStop(tour, name, button) {
  const at = tour.stops.findIndex(s => s.name === name);
  if (at >= 0) { tour.stops.splice(at, 1); tourEdited(tour); return; }
  if (tour.stops.length >= 25) { $("#tour-pick-note").textContent = "A tour can have up to 25 stops."; return; }
  const mark = button.querySelector(".tour-pick-mark");
  mark.textContent = "Finding…";
  const spot = await spotFor(name);
  if (!spot) {
    // Say so in the row itself, where the person is looking.
    mark.textContent = "Not found · try Find on the map";
    setTimeout(() => { if (!mark.closest(".is-on")) mark.innerHTML = `${icon("plus")} Add`; }, 5000);
    return;
  }
  tour.stops.push({ name, lat: spot.lat, lng: spot.lng });
  $("#tour-pick-note").textContent = "";
  tourEdited(tour);
}

function addPlaceToTour(item) {
  const tour = findTour(state.addingToTour);
  if (!tour || tour.stops.some(s => s.name === item.name)) return;
  tour.stops.push({ name: item.name, lat: +item.lat.toFixed(6), lng: +item.lng.toFixed(6) });
  saveTour(tour);
  const button = document.querySelector('[data-action="tour-add-place"]');
  if (button) { button.innerHTML = `${icon("checkmark")} Added to ${h(tour.name)}`; button.disabled = true; }
  showTourAddingChip();
}

/** "Adding to My tour · 3 stops · Done" while the person picks places on the map. */
function showTourAddingChip() {
  let chip = $("#tour-adding");
  const tour = findTour(state.addingToTour);
  mapPane.classList.toggle("is-adding-tour", Boolean(tour)); // the place card leaves room for the bar
  if (!tour) { chip?.remove(); return; }
  if (!chip) {
    chip = document.createElement("div");
    chip.id = "tour-adding";
    chip.className = "tour-adding";
    mapPane.append(chip);
  }
  chip.innerHTML = `${icon("flyover")}<span>Adding to <b>${h(tour.name)}</b> · ${tour.stops.length} stop${tour.stops.length === 1 ? "" : "s"}</span><a class="btn btn-gold btn-small" href="#/tour/${encodeURIComponent(tour.id)}" data-action="tour-adding-done">Done</a>`;
}

async function shareTour(tour, button) {
  const url = tourLink(tour);
  try {
    if (navigator.share) { await navigator.share({ title: tour.name, text: `${tour.name}: a ${tourMode(tour) === "drive" ? "driving" : "walking"} tour of ${state.campus.name} on GradWay`, url }); return; }
    await navigator.clipboard.writeText(url);
    button.innerHTML = `${icon("checkmark")} Link copied`;
  } catch (error) {
    if (error?.name === "AbortError") return; // closed the share sheet
    const box = $("#tour-google");
    box.hidden = false;
    box.innerHTML = `<p class="muted small">Copy this link to share the tour:</p><p class="cal-feed-link">${h(url)}</p>`;
  }
}

function showGoogleLinks(tour) {
  const links = googleMapsLinks(tour.stops, { mobile: isPhone(), mode: tourMode(tour) === "drive" ? "driving" : "walking" });
  if (links.length === 1) { window.open(links[0].url, "_blank", "noopener"); return; }
  const box = $("#tour-google") || sheet.querySelector(".tour-google");
  if (!box) return;
  box.hidden = false;
  box.innerHTML = `<p class="muted small">Google Maps takes ${isPhone() ? "5" : "11"} stops at a time, so this tour opens in parts:</p>
    <div class="tour-google-links">${links.map(l => `<a class="btn btn-glass btn-small" href="${h(l.url)}" target="_blank" rel="noopener">${icon("directions")} ${h(l.label)}</a>`).join("")}</div>`;
}

// MARK: The tour on the map

/** Draws the tour on the map and puts its stop list in the map's card. */
function showTourOnMap(tour, { fit = true, play = false } = {}) {
  if (!state.map || !tour) return;
  state.tourView = tour.id;
  mapPane.classList.add("is-touring"); // the tour is the page: no search bar or category chips
  const legs = tourLegs(tour);
  const stops = tour.stops.map(s => ({ ...s, visited: tour.visited?.includes(s.name) }));
  // The card first, so the map fits the stops into the space above it.
  if (parseRoute().name === "map") showTourSheet(tour, legs);
  state.map.showTour(stops, legs.map(l => l.coords), { onSelect: (stop, i) => openTourStop(tour, i), padding: sheetPadding(), fit, mode: tourMode(tour) });
  if (fit && !play) setTimeout(() => { if (state.tourView === tour.id && !state.map?.isTourPlaying) { const pad = sheetPadding(); state.map?.fitTour({ ...pad, bottom: pad.bottom + 50 }); } }, 350);
  if (play) playTourOnMap(tour);
}

function showTourSheet(tour, legs = tourLegs(tour)) {
  sheet.hidden = false;
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="tour-sheet">
      <div class="detail-head">
        <div class="detail-titles"><p class="eyebrow accent">Your ${tourMode(tour) === "drive" ? "driving " : ""}tour</p><h2 class="detail-name">${h(tour.name)}</h2><p class="muted small">${h(tourSummary(tour, legs))}</p></div>
        <a class="icon-btn subtle" href="#/tour/${encodeURIComponent(tour.id)}" aria-label="Edit tour">${icon("pencil")}</a>
      </div>
      <button class="btn btn-gold btn-block" data-action="tour-play" ${tour.stops.length < 2 ? "disabled" : ""}>${icon("play")} Play tour</button>
      <ol class="tour-mini">${tour.stops.map((s, i) => `
        <li><button class="tour-mini-stop${tour.visited?.includes(s.name) ? " is-visited" : ""}" data-action="tour-go" data-i="${i}">
          <span class="tour-num">${tour.visited?.includes(s.name) ? "✓" : i + 1}</span>
          <span class="tour-mini-text"><span>${h(s.name)}</span>${legs[i] ? `<span class="muted small">then ${legWords(legs[i], tourMode(tour))}</span>` : ""}</span>
          ${icon("chevronRight", "row-chevron")}
        </button></li>`).join("")}</ol>
      <div class="detail-actions is-compact">
        <button class="btn btn-glass" data-action="tour-share">${icon("share")} Share</button>
        <button class="btn btn-glass" data-action="tour-google">${icon("directions")} Google Maps</button>
        <a class="btn btn-glass" href="#/tour/${encodeURIComponent(tour.id)}">${icon("pencil")} Edit</a>
      </div>
      <div class="tour-google" hidden></div>
    </div>`;
  expandSheet();
}

/** Opens one stop's place card (Start, Preview, Street View), keeping the tour on the map. */
function openTourStop(tour, i) {
  const stop = tour.stops[i];
  if (!stop) return;
  state.map?.stopTour();
  state.map?.markTourStop(i);
  if (parseRoute().name !== "map") { state.pendingTourStop = { id: tour.id, i }; go(`#/map?tour=${encodeURIComponent(tour.id)}`); return; }
  state.results = [];
  if (travelMode() !== tourMode(tour) && !(tourMode(tour) === "walk" && travelMode() === "bike")) store.travelMode = tourMode(tour); // a driving tour's stops open with driving directions
  selectItem({ id: `tour:${tour.id}:${i}`, name: stop.name, lat: stop.lat, lng: stop.lng, kind: `Tour stop ${i + 1} of ${tour.stops.length}`, tourId: tour.id });
}

async function playTourOnMap(tour) {
  if (tour.stops.length < 2) return;
  if (parseRoute().name !== "map" && !desktop.matches) { go(`#/map?tour=${encodeURIComponent(tour.id)}&play=1`); return; }
  if (!state.map) return;
  cancelRoute();
  state.selected = null;
  // Real paths first (a few seconds at most), so the flyover follows the sidewalks or the roads.
  const mode = tourMode(tour);
  await Promise.race([loadLegs(tour.stops, mode), new Promise(r => setTimeout(r, 4000))]);
  const legs = knownLegs(tour.stops, mode);
  state.map.showTour(tour.stops.map(s => ({ ...s, visited: tour.visited?.includes(s.name) })), legs.map(l => l.coords), { onSelect: (stop, i) => openTourStop(tour, i), fit: false, mode });
  collapseSheet();
  let caption = $("#tour-caption");
  if (!caption) { caption = document.createElement("div"); caption.id = "tour-caption"; caption.className = "tour-caption"; caption.setAttribute("aria-live", "polite"); mapPane.append(caption); }
  const describe = i => {
    const stop = tour.stops[i];
    const from = i > 0 ? legs[i - 1] : null;
    caption.innerHTML = `
      <span class="tour-num">${i + 1}</span>
      <span class="tour-caption-text"><span class="eyebrow">Stop ${i + 1} of ${tour.stops.length}</span><b>${h(stop.name)}</b>
        <span class="muted small">${from ? `${legWords(from, mode)} from ${h(tour.stops[i - 1].name)}` : "Start here"}</span></span>
      <span class="tour-caption-btns">
        <button class="icon-btn tour-pause" data-action="tour-pause-play" aria-pressed="${state.tourPaused ? "true" : "false"}" aria-label="${state.tourPaused ? "Resume tour" : "Pause tour"}" title="${state.tourPaused ? "Resume" : "Pause"}">${icon(state.tourPaused ? "play" : "pause")}</button>
        <button class="btn btn-glass btn-small" data-action="tour-stop-play">Stop</button>
      </span>`;
    document.querySelectorAll(".tour-mini-stop").forEach((b, k) => b.classList.toggle("is-current", k === i));
    document.querySelectorAll("#tour-stops .tour-stop").forEach((row, k) => row.classList.toggle("is-current", k === i));
  };
  trackEvent("tour-play", state.campus.name, String(tour.stops.length));
  state.tourPaused = false;
  state.map.playTour({
    padding: sheetPadding(),
    onStop: describe,
    onPause: paused => {
      state.tourPaused = paused;
      const button = $("#tour-caption .tour-pause");
      if (button) {
        button.innerHTML = icon(paused ? "play" : "pause");
        button.setAttribute("aria-pressed", String(paused));
        button.setAttribute("aria-label", paused ? "Resume tour" : "Pause tour");
        button.title = paused ? "Resume" : "Pause";
      }
      $("#tour-caption")?.classList.toggle("is-paused", paused);
    },
    onEnd: () => {
      $("#tour-caption")?.remove();
      if (parseRoute().params.get("play")) history.replaceState(null, "", `#/map?tour=${encodeURIComponent(tour.id)}`);
      state.lastSearchKey = `tour|${tour.id}|`;
      state.map?.markTourStop(-1);
      document.querySelectorAll("#tour-stops .tour-stop.is-current").forEach(row => row.classList.remove("is-current"));
      if (parseRoute().name === "map") { showTourSheet(tour, legs); expandSheet(); }
    }
  });
}

/** When navigation arrives at a tour stop, it gets a ✓. */
function markTourVisit(item) {
  const tour = item?.tourId && findTour(item.tourId);
  if (!tour || tour.shared) return;
  tour.visited = [...new Set([...(tour.visited || []), item.name])];
  saveTour(tour);
}

function handleTourAction(action, target) {
  const route = parseRoute();
  const tour = findTour(route.name === "tour" ? route.arg : state.tourView);
  switch (action) {
    case "tour-create": { const t = createTour(); trackEvent("tour-create", state.campus.name); go(`#/tour/${encodeURIComponent(t.id)}`); return; }
    case "tour-save-shared": {
      if (!state.sharedTour) return;
      const t = { ...state.sharedTour, id: newTourId(), shared: undefined, created: Date.now(), visited: [] };
      delete t.shared;
      saveTour(t);
      trackEvent("tour-save-shared", state.campus.name);
      go(`#/tour/${encodeURIComponent(t.id)}`);
      return;
    }
  }
  if (!tour) return;
  const i = Number(target.dataset.i);
  switch (action) {
    case "tour-toggle": toggleTourStop(tour, target.dataset.name, target); break;
    case "tour-remove": tour.stops.splice(i, 1); tourEdited(tour); break;
    case "tour-up": if (i > 0) { [tour.stops[i - 1], tour.stops[i]] = [tour.stops[i], tour.stops[i - 1]]; tourEdited(tour); } break;
    case "tour-down": if (i < tour.stops.length - 1) { [tour.stops[i + 1], tour.stops[i]] = [tour.stops[i], tour.stops[i + 1]]; tourEdited(tour); } break;
    case "tour-best": {
      dismissTip("best-order");
      tour.stops = bestOrder(tour.stops);
      tourEdited(tour);
      const note = $("#tour-order-note");
      if (note) { note.hidden = false; note.innerHTML = `${icon("checkmark")} Reordered for the shortest ${tourMode(tour) === "drive" ? "drive" : "walk"} from ${h(tour.stops[0].name)}.`; }
      break;
    }
    case "tour-mode": {
      const mode = target.dataset.tourMode === "drive" ? "drive" : "walk";
      if (mode === tourMode(tour)) break;
      tour.mode = mode;
      trackEvent("tour-mode", state.campus.name, mode);
      if (tour.shared) { drawTourStops(tour); refreshTourLegs(tour); if (state.tourView === tour.id) showTourOnMap(tour, { fit: true }); }
      else tourEdited(tour);
      break;
    }
    case "tour-play": playTourOnMap(tour); break;
    case "tour-stop-play": state.map?.stopTour(); $("#tour-caption")?.remove(); showTourOnMap(tour, { fit: true }); break;
    case "tour-pause-play": state.map?.pauseTour(!state.tourPaused); trackEvent("tour-pause", state.campus?.name, state.tourPaused ? "pause" : "resume"); break;
    case "tour-go": openTourStop(tour, i); break;
    case "tour-share": shareTour(tour, target); break;
    case "tour-google": showGoogleLinks(tour); break;
    case "tour-from-map": state.addingToTour = tour.id; go("#/map"); break;
    case "tour-done":
      // Back to the top, where Play tour is.
      scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      offerBestOrderTip(tour);
      break;
    case "tour-delete":
      if (target.dataset.armed) { store.tours = store.tours.filter(t => t.id !== tour.id); state.map?.clearTour(); go("#/tours"); }
      else { target.dataset.armed = "1"; target.textContent = "Tap again to delete this tour"; }
      break;
  }
}

// MARK: - Your data on this device (#/data): what GradWay keeps in this browser, by kind, with a delete for each

// Which saved keys (gradway.<key>) belong to which kind. Anything not listed is a setting.
const DATA_KINDS = [
  { id: "classes", title: "Your classes", why: "Your schedule, reminders and calendar link, for the next-class card and leave-by alerts.", color: "#e4b463",
    keys: ["classes", "classesHome", "reminders", "notified", "calendarFeed", "pushReminders"], confirm: true },
  { id: "saved", title: "Saved spots and tours", why: "Places you starred, tours you made and your shortlist.", color: "#5cb8ff",
    keys: ["savedSpots", "tours", "shortlist"], confirm: true },
  { id: "activity", title: "Your walks", why: "Walks GradWay helped with, for your weekly recap.", color: "#4ade80",
    keys: ["walkLog", "recapHidden"], confirm: true },
  { id: "results", title: "Saved search and weather results", why: "Keeps searches and the weather instant, and working offline. It refills itself.", color: "#a78bfa",
    prefixes: ["cache.", "weather."], keys: ["spots"] },
  { id: "settings", title: "Settings", why: "Your campus, theme, map style, tips you've seen and GradWay University progress.", color: "#94a3b8" }
];
const KEEP_ON_SETTINGS_RESET = ["campus", "modes", "mode", "firstName", "rewardsToken", "rewardsMe", "movedFrom", "demo"];

function savedKeys() {
  try { return Object.keys(localStorage).filter(k => k.startsWith("gradway.")).map(k => ({ key: k.slice(8), bytes: (k.length + (localStorage.getItem(k) || "").length) * 2 })); } catch { return []; }
}
function kindOf(key) {
  for (const kind of DATA_KINDS) if (kind.keys?.includes(key) || kind.prefixes?.some(p => key.startsWith(p))) return kind.id;
  return key === "offlineMaps" ? "maps" : "settings";
}
const sizeText = bytes => (bytes < 1000 ? "under 1 KB" : bytes < 1e6 ? `about ${Math.round(bytes / 1e3)} KB` : `about ${(bytes / 1e6).toFixed(1)} MB`);

async function appFilesBytes() {
  try {
    let total = 0;
    for (const name of await caches.keys()) {
      if (name.startsWith("gradway-map")) continue;
      const cache = await caches.open(name);
      for (const request of await cache.keys()) { const r = await cache.match(request); total += r ? (await r.clone().blob()).size : 0; }
    }
    return total;
  } catch { return 0; }
}

async function renderData() {
  const keys = savedKeys();
  const by = Object.fromEntries([...DATA_KINDS.map(k => [k.id, 0]), ["maps", 0]]);
  for (const { key, bytes } of keys) by[kindOf(key)] += bytes;
  let maps = {};
  try { maps = JSON.parse(localStorage.getItem("gradway.offlineMaps")) || {}; } catch { /* none */ }
  by.maps = Object.values(maps).reduce((sum, m) => sum + (m.bytes || 0), 0);
  const counts = {
    classes: (() => { try { return (JSON.parse(localStorage.getItem("gradway.classes")) || []).length; } catch { return 0; } })(),
    saved: store.savedSpots.length + store.tours.length + store.shortlist.length,
    activity: store.walkLog.length
  };
  const appBytes = await appFilesBytes();
  if (state.renderedLeft && !["data"].includes(parseRoute().name)) return; // left the page while measuring
  const segments = [
    ...DATA_KINDS.filter(k => k.id !== "settings").map(k => ({ id: k.id, title: k.title, color: k.color, bytes: by[k.id] })),
    { id: "maps", title: "Offline campus maps", color: "#f97362", bytes: by.maps },
    { id: "settings", title: "Settings", color: "#94a3b8", bytes: by.settings },
    { id: "app", title: "GradWay's own files", color: "#3a4559", bytes: appBytes }
  ];
  const total = segments.reduce((s, x) => s + x.bytes, 0) || 1;
  const kindRow = kind => {
    const n = counts[kind.id];
    const sub = kind.id === "classes" ? (n ? `${n} class${n === 1 ? "" : "es"} · ${sizeText(by.classes)}` : "None saved")
      : kind.id === "saved" ? (n ? `${n} item${n === 1 ? "" : "s"} · ${sizeText(by.saved)}` : "None saved")
      : kind.id === "activity" ? (n ? `${n} walk${n === 1 ? "" : "s"} · ${sizeText(by.activity)}` : "None saved")
      : by[kind.id] ? sizeText(by[kind.id]) : "Nothing saved";
    const empty = kind.id === "settings" ? false : !by[kind.id];
    const label = kind.id === "results" ? "Clear" : kind.id === "settings" ? "Reset" : "Delete";
    return `<div class="data-row" data-kind="${kind.id}"><span class="data-dot" style="background:${kind.color}"></span>
      <div class="data-text"><b>${h(kind.title)}</b><span class="muted small">${h(kind.why)}</span><span class="small">${h(sub)}</span></div>
      <button type="button" class="btn btn-glass btn-small" data-data-delete="${kind.id}" ${empty ? "disabled" : ""}>${label}</button></div>`;
  };
  const mapRows = Object.entries(maps).sort((a, b) => b[1].at - a[1].at).map(([name, m]) => `<div class="data-row data-sub" data-map="${h(name)}"><span class="data-dot" style="background:#f97362"></span>
      <div class="data-text"><b>${h(name)}</b><span class="small">${sizeText(m.bytes || 0)} · saved ${h(new Date(m.at).toLocaleDateString([], { month: "short", day: "numeric" }))}</span></div>
      <button type="button" class="btn btn-glass btn-small" data-data-map="${h(name)}">Remove</button></div>`).join("");
  view.innerHTML = `
    <header class="page-header"><a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(state.campus?.name || "GradWay")}</p><h1 class="page-title">Your data on this device</h1></div></header>
    <p class="muted data-lead">Everything here stays in this browser on this device. GradWay doesn't keep a copy, and deleting it here removes it for good.</p>
    <section class="card glass data-usage" aria-label="Storage used">
      <p class="data-total"><b>${h(sizeText(total).replace("about ", "About "))}</b> <span class="muted">used by GradWay</span></p>
      <div class="data-bar" role="img" aria-label="${h(segments.filter(s => s.bytes).map(s => `${s.title} ${Math.round((s.bytes / total) * 100)}%`).join(", "))}">${segments.filter(s => s.bytes).map(s => `<span style="flex:${Math.max(s.bytes / total, 0.012)};background:${s.color}" title="${h(s.title)}"></span>`).join("")}</div>
      <ul class="data-legend">${segments.filter(s => s.bytes).map(s => `<li><span class="data-dot" style="background:${s.color}"></span>${h(s.title)} <span class="muted">${h(sizeText(s.bytes))}</span></li>`).join("")}</ul>
      <p class="muted small">Sizes are close, not exact: browsers only report storage roughly.</p>
    </section>
    <section class="section"><div class="data-list">
      ${DATA_KINDS.filter(k => k.id !== "settings").map(kindRow).join("")}
      <div class="data-row" data-kind="maps"><span class="data-dot" style="background:#f97362"></span>
        <div class="data-text"><b>Offline campus maps</b><span class="muted small">Lets the map work with no signal, and load faster on campus. Saved by itself when you open a campus map.</span>${mapRows ? "" : `<span class="small">None saved</span>`}</div></div>
      ${mapRows}
      ${kindRow(DATA_KINDS.find(k => k.id === "settings"))}
      <div class="data-row" data-kind="app"><span class="data-dot" style="background:#3a4559"></span>
        <div class="data-text"><b>GradWay's own files</b><span class="muted small">The app itself, kept so it opens instantly and offline. Updated automatically.</span>${appBytes ? `<span class="small">${h(sizeText(appBytes))}</span>` : ""}</div></div>
    </div></section>
    <section class="section data-more">
      <a class="btn btn-glass" href="#/move">${icon("devices")} Move to another device</a>
      <button type="button" class="btn btn-danger" data-action="reset-data">Reset everything</button>
    </section>
    ${footer()}`;
  trackEvent("data-page", state.campus?.name);
}

async function deleteDataKind(id, button) {
  const kind = DATA_KINDS.find(k => k.id === id);
  if (!kind) return;
  if (kind.confirm && !(await confirmInPage(button, `Delete ${kind.title.toLowerCase()}? This can't be undone.`))) return;
  if (id === "classes") {
    if (store.calendarFeed) { try { await fetch(`${feedBase()}/calendar/${store.calendarFeed.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${store.calendarFeed.token}` } }); } catch { /* offline */ } }
    if (store.pushReminders) await Promise.race([stopPush(), new Promise(r => setTimeout(r, 3000))]);
  }
  try {
    for (const { key } of savedKeys()) {
      const mine = kindOf(key) === id;
      if (mine && !(id === "settings" && KEEP_ON_SETTINGS_RESET.includes(key))) localStorage.removeItem(`gradway.${key}`);
    }
  } catch { /* storage blocked */ }
  trackEvent("data-delete", state.campus?.name, id);
  if (id === "settings") { location.reload(); return; }
  renderData();
}

/** A yes/no inside the page (the app can't use the browser's confirm box everywhere). */
function confirmInPage(button, question) {
  return new Promise(resolve => {
    const row = button.closest(".data-row");
    const ask = document.createElement("div");
    ask.className = "data-confirm";
    ask.innerHTML = `<span>${h(question)}</span><button type="button" class="btn btn-danger btn-small" data-yes>Delete</button><button type="button" class="link-btn" data-no>Cancel</button>`;
    row.after(ask);
    button.disabled = true;
    ask.addEventListener("click", event => {
      if (event.target.closest("[data-yes]")) { ask.remove(); resolve(true); }
      if (event.target.closest("[data-no]")) { ask.remove(); button.disabled = false; resolve(false); }
    });
    ask.querySelector("[data-yes]").focus();
  });
}

document.addEventListener("change", event => {
  const pick = event.target.closest?.("[data-list-sort]");
  if (!pick) return;
  store.listSort = pick.value;
  trackEvent("list-sort", state.campus?.name, pick.value);
  showResultsList();
});

document.addEventListener("click", event => {
  const del = event.target.closest("[data-data-delete]");
  if (del && routeName() === "data") { deleteDataKind(del.dataset.dataDelete, del); return; }
  const map = event.target.closest("[data-data-map]");
  if (map && routeName() === "data") { map.disabled = true; removeCampusMap(map.dataset.dataMap).then(() => { trackEvent("offline-map-remove", map.dataset.dataMap, "data-page"); renderData(); }); }
});

// MARK: - Reset all data

/**
 * Forgets everything GradWay saved in this browser and starts the first-time flow again:
 * turns off the calendar feed, removes every "gradway." key, the offline copy and the service worker.
 */
async function resetAllData(button) {
  button.disabled = true;
  button.textContent = "Resetting…";
  const feed = store.calendarFeed;
  if (feed && config.calendarFeedURL) {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 3000);
    try { await fetch(`${String(config.calendarFeedURL).replace(/\/$/, "")}/calendar/${feed.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${feed.token}` }, signal: stop.signal }); } catch { /* offline: the feed just stops updating */ }
  }
  if (store.pushReminders) { await Promise.race([stopPush(), new Promise(r => setTimeout(r, 3000))]); }
  navigation?.stop?.();
  try {
    Object.keys(localStorage).filter(key => key.startsWith("gradway.")).forEach(key => localStorage.removeItem(key));
    sessionStorage.clear();
  } catch { /* storage blocked: nothing saved anyway */ }
  try { for (const key of await caches.keys()) await caches.delete(key); } catch { /* no Cache Storage */ }
  try { for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.unregister(); } catch { /* no service worker */ }
  trackEvent("reset-data");
  location.replace(`${location.pathname}#/`);
  location.reload();
}

// MARK: - Campus picker

function renderCampuses() {
  const current = state.campus;
  view.innerHTML = `
    <div class="picker${current ? "" : " is-first"}">
    <div class="picker-main">
    <header class="page-header">
      <a class="icon-btn" href="${current ? "#/" : "#/welcome"}" aria-label="Back">${icon("chevronLeft")}</a>
      <div>
        <p class="eyebrow gold">GradWay</p>
        <h1 class="page-title">${current ? "Change campus" : "Choose your campus"}</h1>
      </div>
    </header>
    ${current ? "" : `<p class="lead">Pick your school to see its buildings, dining, parking and campus links.</p>`}
    <form class="dash-search glass" role="search">
      ${icon("search")}
      <input id="campus-filter" type="search" autocomplete="off" placeholder="Search ${state.campuses.length || ""} campuses" aria-label="Search campuses">
    </form>
    ${state.isSample ? `<p class="notice">Preview data: the live campus list couldn't be reached, so two sample campuses are showing.</p>` : ""}
    ${state.campuses.some(c => c.hbcu) ? `<div class="campus-filters">
      <button type="button" class="state-chip filter-chip${state.hbcuOnly ? " is-on" : ""}" id="hbcu-filter" aria-pressed="${Boolean(state.hbcuOnly)}">${state.hbcuOnly ? icon("checkmark") : ""}HBCUs <span class="count">${state.campuses.filter(c => c.hbcu).length}</span></button>
    </div>` : ""}
    <nav class="state-jump" id="state-jump" aria-label="Jump to a state" hidden></nav>
    <div class="campus-list" id="campus-list">
      ${state.campuses.length ? campusRows(state.campuses) : `<div class="empty"><p>Campuses couldn't load. Check your connection and try again.</p><button class="btn btn-gold" data-action="reload">Try again</button></div>`}
    </div>
    <p class="muted center small" id="campus-none" hidden>No campus matches. GradWay adds new campuses every semester.</p>
    </div>
    </div>
    ${footer()}
  `;
  const filter = $("#campus-filter");
  const applyFilter = () => {
    const term = filter.value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll(".campus-row").forEach(row => {
      const match = (!term || row.dataset.search.includes(term)) && (!state.hbcuOnly || row.dataset.hbcu === "1");
      row.hidden = !match;
      if (match) shown++;
    });
    // Hide a state's heading when none of its campuses match.
    document.querySelectorAll(".campus-group").forEach(group => {
      const count = group.querySelectorAll(".campus-row:not([hidden])").length;
      group.hidden = !count;
      const badge = group.querySelector(".campus-state .count");
      if (badge) badge.textContent = count;
    });
    const jump = $("#state-jump");
    if (jump) {
      jump.classList.toggle("is-filtered", Boolean(term));
      // With HBCUs on, only states that have one keep their chip.
      jump.querySelectorAll("[data-state-jump]").forEach(chip => { chip.hidden = Boolean(document.getElementById(`state-${chip.dataset.stateJump}`)?.hidden); });
    }
    $("#campus-none").hidden = shown > 0;
  };
  filter.addEventListener("input", applyFilter);
  $("#hbcu-filter")?.addEventListener("click", event => {
    state.hbcuOnly = !state.hbcuOnly;
    const chip = event.currentTarget;
    chip.classList.toggle("is-on", state.hbcuOnly);
    chip.setAttribute("aria-pressed", String(state.hbcuOnly));
    chip.innerHTML = `${state.hbcuOnly ? icon("checkmark") : ""}HBCUs <span class="count">${state.campuses.filter(c => c.hbcu).length}</span>`;
    applyFilter();
    trackEvent("campus-filter", state.hbcuOnly ? "hbcu-on" : "hbcu-off");
  });
  if (state.hbcuOnly) applyFilter();
  // Group by state once the state outlines load (from cache after the first visit).
  if (state.campuses.length) groupCampusesByState().then(() => { if (routeName() === "campuses") applyFilter(); });
}

function campusRow(c) {
  const current = state.campus;
  const where = (c.state ? ` ${c.state.name.toLowerCase()} ${c.state.abbr.toLowerCase()}` : "") + (c.city ? ` ${c.city.toLowerCase()}` : "") + (c.hbcu ? " hbcu" : "");
  return `
    <button class="campus-row ${current?.name === c.name ? "is-current" : ""}" data-campus="${h(c.name)}" data-search="${h(c.name.toLowerCase() + where)}" data-hbcu="${c.hbcu ? 1 : 0}">
      ${badge(c, "small")}<span class="campus-row-text"><span class="campus-row-name">${h(c.name)}</span>${c.city || c.hbcu ? `<span class="campus-row-meta">${c.hbcu ? `<span class="hbcu-badge" title="Historically Black college or university">HBCU</span>` : ""}${c.city ? `<span class="campus-row-city">${h(c.city)}</span>` : ""}</span>` : ""}</span>${current?.name === c.name ? `<span class="tag">Current</span>` : icon("chevronRight", "row-chevron")}
    </button>`;
}

function campusRows(campuses) {
  if (!campuses.some(c => c.state)) return campuses.map(campusRow).join("");
  const groups = new Map();
  for (const c of campuses) {
    const name = c.state?.name || "Other";
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(c);
  }
  const names = [...groups.keys()].sort((a, b) => (a === "Other") - (b === "Other") || a.localeCompare(b));
  return names.map(name => `
    <section class="campus-group" id="state-${slugState(name)}" aria-label="${h(name)}">
      <h2 class="campus-state"><span>${h(name)}</span><span class="count">${groups.get(name).length}</span></h2>
      ${groups.get(name).sort((a, b) => a.name.localeCompare(b.name)).map(campusRow).join("")}
    </section>`).join("");
}

const slugState = name => name.toLowerCase().replace(/[^a-z]+/g, "-");

/** Works out each campus's state from its center (once per visit) and redraws the list in groups. */
async function groupCampusesByState() {
  try {
    if (!state.campuses.every(c => "state" in c)) {
      const states = await loadStates();
      for (const c of state.campuses) c.state = stateAt(states, c.region?.center || c.center);
    }
  } catch {
    return; // keep the plain list
  }
  const list = $("#campus-list");
  if (!list || routeName() !== "campuses") return;
  list.innerHTML = campusRows(state.campuses);
  const names = [...new Set(state.campuses.map(c => c.state?.name).filter(Boolean))].sort();
  const jump = $("#state-jump");
  if (jump && names.length > 1) {
    jump.innerHTML = names.map(name => {
      const abbr = state.campuses.find(c => c.state?.name === name).state.abbr;
      return `<a class="state-chip" href="#/campuses" data-state-jump="${slugState(name)}" title="${h(name)}">${h(abbr || name)}</a>`;
    }).join("");
    jump.hidden = false;
  }
}

// MARK: - Campus confirmation

/** After picking a campus: its photo, what GradWay has for it, and Continue. */
function renderConfirm(slugArg) {
  const campus = state.campuses.find(c => c.slug === slugArg);
  if (!campus) { history.replaceState(null, "", "#/campuses"); return renderCampuses(); }
  const links = campus.links;
  const features = [
    campus.buildings.length && ["building", `${campus.buildings.length} buildings`],
    ["search", "Campus map and search"],
    links.dining && ["food", "Dining"],
    links.events && ["events", "Events"],
    links.sports && ["sports", "Sports"],
    links.news && ["news", "News"],
    links.academic && ["calendar", "Academic calendar"],
    links.student && ["portal", "Student portal"],
    links.emergency && ["shield", "Public safety"]
  ].filter(Boolean);
  const vars = `--campus:${campus.theme};--campus-rgb:${campus.themeRGB};--accent:${campus.accent}`;
  view.innerHTML = `
    <section class="confirm" style="${vars}">
      <header class="page-header">
        <a class="icon-btn" href="#/campuses" aria-label="Back to campuses">${icon("chevronLeft")}</a>
        <div><p class="eyebrow gold">Confirm your campus</p></div>
      </header>
      <div class="confirm-stage">
        <div class="confirm-hero">
          ${campus.photoURL ? `<img class="confirm-photo photo-wait" src="${h(campus.photoURL)}" alt="${h(campus.name)} campus" loading="eager" referrerpolicy="no-referrer" data-slow="no-photo"${campus.photoSource ? ` data-fallback="${h(campus.photoSource)}"` : ""}>` : ""}
          <div class="confirm-shade"></div>
        </div>
        <div class="confirm-badge">${badge(campus)}</div>
      </div>
      <h1 class="confirm-name">${h(campus.name)}</h1>
      <span class="pill weather-pill" id="confirm-weather" hidden></span>
      <p class="eyebrow">What you'll find</p>
      <ul class="confirm-features">${features.map(([iconName, text]) => `<li>${icon(iconName)}<span>${h(text)}</span></li>`).join("")}</ul>
      <div class="confirm-actions">
        <button class="btn btn-gold btn-big" data-confirm="${h(campus.slug)}">Continue to ${h(shortName(campus))}</button>
        <a class="btn btn-glass btn-big" href="#/campuses">Choose a different campus</a>
      </div>
    </section>
  `;
  // Motion in, and back out to the campus list (js/confirm-motion.js).
  const page = view.querySelector(".confirm");
  scrollPage(0);
  animateConfirmIn(page, { from: state.confirmFrom });
  state.confirmFrom = null;
  page.addEventListener("click", event => {
    const back = event.target.closest('a[href="#/campuses"]');
    if (!back || event.defaultPrevented || page.dataset.leaving) return;
    event.preventDefault();
    page.dataset.leaving = "1";
    animateConfirmOut(page).then(() => { state.skipTransition = true; go("#/campuses"); });
  });
  if (!campus.photoURL) view.querySelector(".confirm-stage")?.classList.add("no-photo");
  if (campus.region) currentWeather(config, campus.region.center).then(w => {
    const pill = $("#confirm-weather");
    if (!w || !pill) return;
    pill.innerHTML = `${icon(w.icon)} <strong>${w.temp}°</strong> ${h(w.text)} on campus now`;
    pill.hidden = false;
  });
}

/** "Mississippi State University" stays whole; very long names use initials ("SIUE"). */
const shortName = campus => campus.name.length > 28 ? campus.initials : campus.name;

// MARK: - Welcome (first visit, no campus yet)

function renderWelcome() {
  const features = [
    ["search", "Find any building", "Search halls, libraries, coffee and parking on a campus map, then walk or drive there with a live arrival time."],
    ["clock", "Your day at a glance", "Add your classes and the next one is always on top, one tap from its building."],
    ["visitor", "Visiting? Start here", "Tours, game days and move-in: parking, the university website and campus info in one place."],
    ["shield", "Safety built in", "Call 911, find campus police and emergency phones, and share your location with a friend."]
  ];
  const campusCount = state.campuses.length;
  view.innerHTML = `
    <section class="welcome">
      <div class="welcome-copy">
        <p class="eyebrow gold">GradWay</p>
        <h1 class="welcome-title">Find your way on campus.</h1>
        <p class="lead">Class buildings, dining, parking and campus links for students and visitors. Free on any phone, no download needed.</p>
        <div class="welcome-cta">
          <a class="btn btn-gold btn-big" href="#/campuses">${icon("search")} Find my campus</a>
          ${config.showAppStore ? `<a class="btn btn-glass btn-big" href="${h(config.appStoreURL)}" target="_blank" rel="noopener">${icon("apple")} iPhone app</a>` : ""}
        </div>
        <p class="welcome-move"><a href="#/move">${icon("devices")} Already use GradWay on another device? Move it here</a></p>
        <div class="stats welcome-stats">
          <div><span class="stat">${campusCount > 15 ? campusCount : "15+"}</span><span class="muted small">campuses</span></div>
          <div><span class="stat">1.3M+</span><span class="muted small">routes walked</span></div>
          <div><span class="stat">2016</span><span class="muted small">helping since</span></div>
        </div>
        <button class="story-cta" type="button" data-action="story">
          <span class="story-cta-play">${icon("play")}</span>
          <span class="story-cta-text"><strong>Watch the GradWay story</strong><span class="muted small">From Bully Walk at MSU to today · 1½ min</span></span>
        </button>
      </div>
      <div class="welcome-art" aria-hidden="true">${welcomeArt()}</div>
    </section>
    <ul class="welcome-features">${features.map(([iconName, title, text]) => `
      <li class="glass"><span class="row-icon gold-icon">${icon(iconName)}</span><strong>${title}</strong><span class="muted small">${text}</span></li>`).join("")}
    </ul>
    <p class="muted small center">Using Android? <a href="university.html#install-app">See how to put GradWay on your home screen</a> in Chrome, Samsung Internet, Firefox, Edge or DuckDuckGo.</p>
    ${footer()}
  `;
}

/** A small campus drawn in the app's style: blocks, a quad and a dotted walk to class. */
function welcomeArt() {
  return `<svg viewBox="0 0 360 300" class="campus-art">
    <defs>
      <radialGradient id="artGlow" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="rgb(var(--campus-rgb))" stop-opacity=".55"/><stop offset="1" stop-color="rgb(var(--campus-rgb))" stop-opacity="0"/></radialGradient>
      <clipPath id="artFrame"><rect x="0" y="0" width="360" height="300" rx="28"/></clipPath>
    </defs>
    <g clip-path="url(#artFrame)">
    <rect x="0" y="0" width="360" height="300" rx="28" fill="url(#artGlow)"/>
    <g class="art-roads"><path d="M0 92 H360 M0 214 H360 M118 0 V300 M262 0 V300"/></g>
    <g class="art-blocks">
      <rect x="18" y="16" width="82" height="56" rx="8"/><rect x="136" y="16" width="108" height="56" rx="8"/><rect x="280" y="16" width="64" height="56" rx="8"/>
      <rect x="18" y="232" width="82" height="52" rx="8"/><rect x="136" y="232" width="108" height="52" rx="8"/><rect x="280" y="232" width="64" height="52" rx="8"/>
      <rect x="18" y="110" width="82" height="86" rx="8"/><rect x="280" y="110" width="64" height="86" rx="8"/>
    </g>
    <rect class="art-quad" x="136" y="110" width="108" height="86" rx="14"/>
    <path class="art-path" d="M58 196 C 70 160, 110 150, 150 152 S 230 160, 250 128 S 300 92, 312 70"/>
    <g class="art-you"><circle cx="58" cy="196" r="11"/><circle cx="58" cy="196" r="5"/></g>
    <g class="art-pin"><circle cx="312" cy="62" r="13"/><circle cx="312" cy="62" r="5"/></g>
    <g class="art-label"><rect x="234" y="24" width="118" height="26" rx="13"/><text x="293" y="42">Lee Hall · 9:00</text></g>
    </g>
  </svg>`;
}

// MARK: - Black history at the campus (data/black-history.json, js/history.js)

/** Dashboard card: one story a day, opening the full list. A campus without stories yet features
 * an inventor from its state instead; empty until either file has loaded. */
function historyCard(campus) {
  // For now the Legacy section shows on HBCU dashboards only; other campuses get it back later.
  if (!campus?.hbcu) return "";
  const list = storiesFor(campus.name), state_ = inventorsFor(campus);
  if (!list.length && !state_) {
    Promise.all([loadHistory(config.historyURL), loadInventors(config.inventorsURL)]).then(() => {
      const slot = document.getElementById("history-slot");
      if (slot && !slot.childElementCount && state.campus?.name === campus.name && (storiesFor(campus.name).length || inventorsFor(campus))) slot.innerHTML = historyCard(campus);
    });
    return "";
  }
  const trim = text => (text.length > 150 ? `${text.slice(0, text.lastIndexOf(" ", 147))}…` : text);
  const eyebrow = `<span class="eyebrow gold">Black American History at ${h(campus.initials || campus.name)}</span>`;
  if (!list.length) {
    const person = storyOfTheDay(state_.items);
    return legacy(`<a class="card glass history-card" href="#/history?inventor=${encodeURIComponent(inventorId(person))}">
      ${eyebrow}
      <span class="history-card-title">${h(person.name)}</span>
      <span class="history-meta">${h(person.year)} · Inventor from ${h(state_.name)}</span>
      <span class="muted history-card-text">${h(trim(person.text))}</span>
      <span class="history-more">See ${state_.items.length > 1 ? `all ${state_.items.length} inventors` : "the inventor"} from ${h(state_.name)} ${icon("chevronRight")}</span>
    </a>`);
  }
  const story = storyOfTheDay(featuredStories(list));
  return legacy(`<a class="card glass history-card" href="#/history?story=${encodeURIComponent(story.id)}">
    ${eyebrow}
    <span class="history-card-title">${h(story.title)}</span>
    <span class="history-meta">${h(story.year)} · ${h(story.kind)}</span>
    <span class="muted history-card-text">${h(trim(story.text))}</span>
    <span class="history-more">Read all ${list.length} stories ${icon("chevronRight")}</span>
  </a>`);
}

/** The dashboard's "Legacy" section around the Black American History card. */
const legacy = card => `<section class="section section-legacy"><h2 class="section-title">Legacy</h2>${card}</section>`;

const inventorId = person => person.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The "Black American inventors from {State}" section at the bottom of #/history. */
function inventorsSection(campus) {
  const found = inventorsFor(campus);
  if (!found) return "";
  return `<section class="inventors" aria-labelledby="inventors-title">
    <p class="eyebrow gold">${h(found.name)}</p>
    <h2 class="inventors-title" id="inventors-title">Black American inventors from ${h(found.name)}</h2>
    <p class="muted">Black inventors' work has often gone uncredited, and some were refused patents outright. These people were born, raised or did their work in ${h(found.name)}.</p>
    <div class="history-list">
      ${found.items.map(p => `<article class="card glass history-story inventor" id="inventor-${h(inventorId(p))}">
        <p class="history-meta"><span class="history-year">${h(p.year)}</span> ${h(p.invention)}</p>
        <h3 class="history-title">${h(p.name)}</h3>
        ${p.tie ? `<p class="inventor-tie">${icon("pin")} ${h(p.tie)}</p>` : ""}
        <p class="history-text">${h(p.text)}</p>
        <div class="history-actions"><a class="history-source" href="${h(p.source.url)}" target="_blank" rel="noopener">Source: ${h(p.source.title)} ↗</a></div>
      </article>`).join("")}
    </div>
  </section>`;
}

function renderHistory() {
  const campus = state.campus;
  const list = storiesFor(campus.name), found = inventorsFor(campus);
  const header = `<header class="page-header"><a class="icon-btn" href="#/campus" aria-label="Back">${icon("chevronLeft")}</a><div><p class="eyebrow gold">${h(campus.name)}</p><h1 class="page-title">Black American History</h1></div></header>`;
  if (!list.length && !found) {
    view.innerHTML = `${header}<p class="muted" id="history-wait">Loading…</p>${footer()}`;
    Promise.all([loadHistory(config.historyURL), loadInventors(config.inventorsURL)]).then(() => {
      if (routeName() !== "history") return;
      if (storiesFor(campus.name).length || inventorsFor(campus)) renderHistory();
      else { const w = $("#history-wait"); if (w) w.textContent = `GradWay doesn't have Black American History stories for ${campus.name} yet. They're coming to more campuses soon.`; }
    });
    return;
  }
  // One file may have loaded before the other; fill in the rest when it arrives.
  if (!list.length || !found) Promise.all([loadHistory(config.historyURL), loadInventors(config.inventorsURL)]).then(() => {
    if (routeName() === "history" && state.campus?.name === campus.name && (storiesFor(campus.name).length !== list.length || !!inventorsFor(campus) !== !!found)) renderHistory();
  });
  const params = parseRoute().params;
  const wanted = params?.get?.("story"), wantedInventor = params?.get?.("inventor");
  view.innerHTML = `
    ${header}
    ${list.length ? `<p class="lead">People and moments that shaped ${h(campus.name)}. Each story links to where you can read more.</p>
    <div class="history-list">
      ${list.map(s => `<article class="card glass history-story" id="story-${h(s.id)}">
        <p class="history-meta"><span class="history-year">${h(s.year)}</span> ${h(s.kind)}</p>
        <h2 class="history-title">${h(s.title)}</h2>
        <p class="history-text">${h(s.text)}</p>
        <div class="history-actions">
          ${s.place ? `<a class="btn btn-glass btn-small" href="${mapSearch(s.place)}">${icon("pin")} See it on the map</a>` : ""}
          <a class="history-source" href="${h(s.source.url)}" target="_blank" rel="noopener">Source: ${h(s.source.title)} ↗</a>
        </div>
      </article>`).join("")}
    </div>` : `<p class="lead" id="history-wait">Stories from ${h(campus.name)}'s own history are coming soon. Meanwhile, meet Black American inventors from ${h(found.name)}.</p>`}
    ${inventorsSection(campus)}
    <p class="muted small center">Know a story or an inventor that belongs here, or see something to correct? <a href="${h(config.feedbackURL || "#/")}" target="_blank" rel="noopener">Tell us</a>.</p>
    ${footer()}`;
  if (wanted) document.getElementById(`story-${wanted}`)?.scrollIntoView({ block: "start" });
  else if (wantedInventor) document.getElementById(`inventor-${wantedInventor}`)?.scrollIntoView({ block: "start" });
  trackEvent("history-open", campus.name);
}

// MARK: - Demo data (#/demo, for QA and showing GradWay to others)

function renderDemo() {
  const campus = state.campus, info = demoInfo();
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">Demo data</h1></div>
    </header>
    <section class="card glass demo-card">
      ${info ? `<p class="card-title">${icon("sparkle")} The demo is on</p>
        <p class="muted">GradWay is showing sample data for ${h(info.campus)}. Your own classes, spots and settings are saved and come back exactly as they were when you end the demo.</p>
        <div class="empty-actions">
          <button class="btn btn-gold" data-action="demo-end">${icon("checkmark")} End demo and restore my data</button>
          <button class="btn btn-glass" data-action="demo-load">${icon("sparkle")} Load fresh demo data${info.campus !== campus.name ? ` for ${h(campus.name)}` : ""}</button>
        </div>`
      : `<p class="card-title">Show GradWay with sample data</p>
        <p class="muted">Fills GradWay with realistic data at ${h(campus.name)}, so every feature has something to show:</p>
        <ul class="demo-list">
          <li>A week of classes in real campus buildings, with one coming up later today</li>
          <li>Five saved spots: the library, coffee, food and a building</li>
          <li>Two weeks of walks, for the weekly recap</li>
          <li>A custom tour of the class buildings</li>
        </ul>
        <p class="muted">Your own data is backed up first and comes back exactly when you end the demo.</p>
        <button class="btn btn-gold btn-block" data-action="demo-load">${icon("sparkle")} Load demo data</button>`}
      <p class="muted small">While the demo is on, GradWay sends no usage stats, and your calendar feed and leave-by notifications aren't changed.</p>
      <p class="muted small" id="demo-status" role="status" aria-live="polite"></p>
    </section>
    ${footer()}`;
}

/** While a demo runs, a small floating pill on every screen says so and links to End demo. */
function syncDemoBadge() {
  let badge = document.getElementById("demo-float");
  document.body.classList.toggle("is-demo", isDemo());
  if (!isDemo()) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement("a");
    badge.id = "demo-float";
    badge.className = "demo-float";
    badge.href = "#/demo";
    badge.innerHTML = `${icon("sparkle")}<span>Demo data</span><span class="demo-float-end">End demo</span>`;
    badge.setAttribute("aria-label", "Showing demo data. End demo");
    document.body.append(badge);
  }
}

/** A saved setting exactly as stored (or null), so the demo's backup can be put back as it was. */
function rawSetting(key) { try { return localStorage.getItem(`gradway.${key}`); } catch { return null; } }

async function runDemoAction(action, button) {
  const status = $("#demo-status");
  button.disabled = true;
  try {
    if (action === "demo-load") {
      if (status) status.textContent = "Loading demo data…";
      const done = await loadDemo({ campus: state.campus, store, config, curated: state.curated?.[state.campus.name], prior: state.demoPrior });
      state.demoPrior = null;
      if (status) status.textContent = `Loaded ${done.classes} classes, ${done.spots} spots, ${done.walks} walks and a tour.`;
    } else {
      endDemo();
    }
    location.hash = "#/";
    location.reload();
  } catch (error) {
    button.disabled = false;
    if (status) status.textContent = error.message || "Couldn't load the demo.";
  }
}

// MARK: - Schedule

const DAY_NAMES = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

function renderSchedule() {
  // Walking times can change (new start building, extra minutes); refresh the calendar feed now and then.
  // Feeds made before time zones (v1) are sent again once, so their classes move to the right hour.
  if (store.calendarFeed && (store.calendarFeed.v !== 2 || Date.now() - (store.calendarFeed.synced || 0) > 3 * 86_400_000)) queueFeedUpdate();
  const classes = store.classes;
  const days = [1, 2, 3, 4, 5].map(day => ({
    day,
    items: classes.filter(c => c.days.includes(day)).sort((a, b) => minutesOf(a.time) - minutesOf(b.time))
  })).filter(group => group.items.length);

  const now = new Date(), today = now.getDay(), nowMins = now.getHours() * 60 + now.getMinutes();
  const nextToday = days.find(g => g.day === today)?.items.find(c => minutesOf(c.time) >= nowMins);
  // Today's day goes first, so "View today's classes" lands on it.
  days.sort((a, b) => (b.day === today) - (a.day === today) || a.day - b.day);
  // From "View today's classes": the day comes first and the reminder settings move below it.
  const dayFirst = parseRoute().params.get("day") === "today" && days[0]?.day === today;
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(state.campus.name)}</p><h1 class="page-title">My classes</h1></div>
      <a class="btn btn-glass btn-small" href="#/import" aria-label="Import schedule">${icon("calendar")}<span class="btn-label">Import</span></a>
      <button class="btn btn-gold btn-small" data-action="add-class" aria-label="Add a class">${icon("plus")}<span class="btn-label">Add</span></button>
    </header>
    ${days.length && !dayFirst ? remindersCard() : ""}
    ${days.length ? days.map(group => `
      <section class="section${group.day === today ? " is-today" : ""}" ${group.day === today ? `id="today-classes"` : ""}>
        <h2 class="section-title">${group.day === today ? `Today · ${DAY_NAMES[group.day]}` : DAY_NAMES[group.day]}</h2>
        <div class="rows">${group.items.map((c, i) => `
          <div class="row class-row row-${group.items.length === 1 ? "only" : i === 0 ? "first" : i === group.items.length - 1 ? "last" : "middle"}${group.day === today && minutesOf(c.time) < nowMins ? " is-done" : ""}${group.day === today && c === nextToday ? " is-next" : ""}">
            <span class="class-time">${formatTime(c.time)}${group.day === today && c === nextToday ? `<span class="class-next-tag">Up next</span>` : group.day === today && minutesOf(c.time) < nowMins ? `<span class="sr-only"> (started)</span>` : ""}</span>
            <a class="class-main" href="${c.building ? classMapHref(c) : "#/schedule"}">
              <span class="row-title">${h(c.name)}${c.title ? ` <span class="class-title-text">${h(c.title)}</span>` : ""}</span>
              ${group.day === today && c === nextToday ? `<span class="class-next-when">${icon("clock")} ${startsIn(minutesOf(c.time) - nowMins)}</span>` : ""}
              <span class="muted small">${c.building ? `${icon("walk")} ${h(c.building)}${c.room ? ` · Room ${h(c.room)}` : ""}` : "No building yet"}</span>
            </a>
            <button class="icon-btn subtle" data-action="edit-class" data-id="${h(c.id)}" aria-label="Edit ${h(c.name)}">${icon("pencil")}</button>
            <button class="icon-btn subtle" data-delete-class="${h(c.id)}" aria-label="Delete ${h(c.name)}">${icon("trash")}</button>
          </div>`).join("")}</div>
      </section>`).join("") : `
      <div class="empty card glass">
        <p class="card-title">Add your first class${store.classesElsewhere().length ? ` at ${h(state.campus.name)}` : ""}</p>
        ${store.classesElsewhere().map(o => `<p class="muted classes-elsewhere">Your ${o.count} ${o.count === 1 ? "class" : "classes"} at <b>${h(o.campus)}</b> ${o.count === 1 ? "is" : "are"} saved there. <a href="#/campuses">Change campus</a> to see ${o.count === 1 ? "it" : "them"} again.</p>`).join("")}
        <p class="muted">Your next class shows on the dashboard. Tap it to see the building on the map. Fastest way: snap a screenshot of your schedule and GradWay reads it for you.</p>
        <div class="empty-actions">
          <a class="btn btn-gold" href="#/import">${icon("camera")} Snap or import my schedule</a>
          <button class="btn btn-glass" data-action="add-class">${icon("plus")} Add one class</button>
        </div>
      </div>`}
    ${dayFirst ? remindersCard() : ""}
    <p class="muted small center">Classes are saved in this browser only.</p>
  ` + footer();
}

// MARK: - Import a schedule

const IMPORT_DAYS = [[1, "M"], [2, "T"], [3, "W"], [4, "Th"], [5, "F"]];

function renderImport() {
  const draft = state.importDraft;
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/schedule" aria-label="Back to my classes">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(state.campus.name)}</p><h1 class="page-title">Import your schedule</h1></div>
    </header>
    ${draft ? importReview(draft) : importStart()}
    <p class="muted small center">Your classes stay in this browser. A screenshot is read once by GradWay's AI and never stored.</p>`;
}

function importStart() {
  const reading = state.photoReading;
  return `
    <section class="card glass import-card import-snap">
      <div class="import-step"><span class="import-num import-num-gold">${icon("camera")}</span><div>
        <p class="card-title">Snap your schedule <span class="import-new">New</span></p>
        <p class="muted small">Take a screenshot of your class schedule in your student portal (or a photo of a printout) and GradWay's AI will read your classes. You'll check each one before it's added.</p>
      </div></div>
      <label class="drop-zone drop-zone-gold ${reading ? "is-busy" : ""}" id="photo-drop" aria-busy="${reading ? "true" : "false"}">
        <input type="file" id="photo-file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif" hidden ${reading ? "disabled" : ""}>
        ${reading ? `<span class="spinner" aria-hidden="true"></span><span><b>Reading your schedule…</b><span class="muted small">This takes a few seconds</span></span>`
          : `${icon("upload")}<span><b>Choose a screenshot</b><span class="muted small">or drop it here</span></span>`}
      </label>
    </section>
    <section class="card glass import-card">
      <div class="import-step"><span class="import-num">1</span><div>
        <p class="card-title">From a calendar file</p>
        <p class="muted small">Most student portals, Canvas and Google Calendar can export your class schedule as a calendar file (.ics). Look for <b>Export</b>, <b>Download</b> or <b>Add to calendar</b> on your schedule page.</p>
      </div></div>
      <label class="drop-zone" id="ics-drop">
        <input type="file" id="ics-file" accept=".ics,text/calendar" hidden>
        ${icon("calendar")}<span><b>Choose a .ics file</b><span class="muted small">or drop it here</span></span>
      </label>
    </section>
    <section class="card glass import-card">
      <div class="import-step"><span class="import-num">2</span><div>
        <p class="card-title">Or paste it from your portal</p>
        <p class="muted small">Open your class schedule, select the list of classes, copy it and paste it here. Each class needs its course code (like BIO 1134), days and start time.</p>
      </div></div>
      <label class="field"><span class="sr-only">Your schedule</span>
        <textarea id="import-text" rows="7" placeholder="BIO 1134  Biology I  TR  2:00 PM - 3:15 PM  McCool Hall 215&#10;EN 1103  English Comp I  MWF  9:00-9:50am  Lee Hall 302"></textarea>
      </label>
      <button class="btn btn-gold btn-block" data-action="import-read">${icon("search")} Read my schedule</button>
    </section>
    <p class="form-error center" id="import-error" role="alert" hidden></p>`;
}

function importReview(draft) {
  const chosen = draft.classes.filter(c => c.include);
  const matched = draft.classes.filter(c => c.match === "matched").length;
  const unsure = draft.classes.filter(c => c.include && !c.building).length;
  return `
    <section class="import-summary card glass">
      <p class="card-title">Found ${draft.classes.length} ${draft.classes.length === 1 ? "class" : "classes"} in ${h(draft.source)}</p>
      <p class="muted small">${matched} matched to a building${unsure ? ` · ${unsure} still ${unsure === 1 ? "needs" : "need"} a building (you can add it later)` : ""}. Check each one, then add them.${draft.skipped ? ` ${draft.skipped} online or no-set-time ${draft.skipped === 1 ? "class was" : "classes were"} left out.` : ""}${draft.source === "your screenshot" ? " AI can misread a picture, so check the days and times." : ""}</p>
    </section>
    <datalist id="import-buildings">${state.campus.buildings.map(b => `<option value="${h(b)}">`).join("")}</datalist>
    <div class="import-list">
      ${draft.classes.map((c, i) => `
        <article class="import-item ${c.include ? "" : "is-off"}" data-i="${i}">
          <label class="import-include"><input type="checkbox" data-field="include" ${c.include ? "checked" : ""}><span class="sr-only">Include ${h(c.name)}</span></label>
          <div class="import-body">
            <div class="import-top">
              <input class="import-name" data-field="name" value="${h(c.name)}" aria-label="Class name">
              ${c.note ? `<span class="import-note">${h(c.note)}</span>` : ""}
            </div>
            ${c.title ? `<p class="muted small import-title">${h(c.title)}</p>` : ""}
            <div class="import-when">
              <div class="import-days" role="group" aria-label="Days">${IMPORT_DAYS.map(([d, label]) => `<button type="button" class="${c.days.includes(d) ? "is-on" : ""}" data-day="${d}" aria-pressed="${c.days.includes(d)}">${label}</button>`).join("")}</div>
              <input type="time" class="import-time" data-field="time" value="${h(c.time)}" aria-label="Start time">
            </div>
            <div class="import-where">
              ${icon("building")}
              <input data-field="building" list="import-buildings" value="${h(c.building)}" placeholder="Pick a building" aria-label="Building">
              <span class="match-tag match-${c.building ? c.match : "none"}">${c.building ? (c.match === "matched" ? "Matched" : c.match === "guess" ? "Best guess" : "Chosen") : "Pick one"}</span>
            </div>
            ${c.location ? `<p class="muted small import-from">From: ${h(c.location.replace(/\s+/g, " ").slice(0, 90))}</p>` : ""}
          </div>
        </article>`).join("")}
    </div>
    <div class="import-actions">
      <button class="btn btn-glass" data-action="import-reset">Start over</button>
      <button class="btn btn-gold" data-action="import-save" ${chosen.length ? "" : "disabled"}>${icon("plus")} Add ${chosen.length} ${chosen.length === 1 ? "class" : "classes"}</button>
    </div>`;
}

async function readSchedule(text, source) {
  let classes = [];
  try {
    classes = /BEGIN:VCALENDAR|BEGIN:VEVENT/.test(text) ? parseICS(text) : parsePasted(text);
  } catch (e) {
    console.warn("GradWay: schedule import", e);
  }
  return draftFromClasses(classes, source, text);
}

// MARK: - Snap your schedule (a screenshot read by GradWay's Worker with Workers AI)

/** A phone photo can be 12 MB: shrink it to what's readable (1600 px on the long side) as a JPEG. */
async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error("unreadable")); i.src = url; });
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale); canvas.height = Math.round(img.naturalHeight * scale);
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}

async function readSchedulePhoto(file) {
  if (state.photoReading) return;
  const fail = message => { state.photoReading = false; renderImport(); const error = $("#import-error"); if (error) { error.textContent = message; error.hidden = false; } };
  const base = String(config.insightsEndpoint || "").replace(/\/$/, "");
  if (!base) return fail("Reading screenshots isn't available right now. Paste your schedule or use a calendar file instead.");
  if (!/^image\//.test(file.type) && !/\.(png|jpe?g|webp|heic|heif)$/i.test(file.name)) return fail("Choose a picture: a screenshot or photo of your class schedule.");
  state.photoReading = true;
  renderImport();
  let image;
  try { image = await shrinkPhoto(file); } catch { return fail("That picture couldn't be opened. Try a PNG or JPEG screenshot."); }
  trackEvent("schedule-photo", state.campus.name, "sent");
  let result;
  try {
    const response = await fetch(`${base}/schedule/read`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image, campus: state.campus.name }) });
    result = await response.json().catch(() => ({}));
    if (!response.ok) return fail(result.error || "GradWay couldn't read that picture. Try again, or paste your schedule instead.");
  } catch { return fail("You're offline, or GradWay couldn't be reached. Try again, or paste your schedule instead."); }
  state.photoReading = false;
  const found = Array.isArray(result.classes) ? result.classes : [];
  const skipped = found.filter(c => !c.start || !c.days?.length).length;
  const classes = found.filter(c => c.start && c.days?.length).map(c => ({
    name: (c.code || c.title || "Class").slice(0, 40),
    title: c.code ? c.title || "" : "",
    days: c.days, time: c.start,
    location: [c.building, c.room].filter(Boolean).join(" "), room: c.room || "",
    oneTime: false, lab: c.note === "lab"
  }));
  trackEvent("schedule-photo", state.campus.name, `found ${classes.length}`);
  if (!classes.length) return fail(found.length
    ? "The classes in that picture are online or have no set time, so there's nothing to add to a walking schedule."
    : "No classes were found in that picture. Try a clearer screenshot that shows each class's days, time and room.");
  await draftFromClasses(classes, "your screenshot");
  if (skipped && state.importDraft) { state.importDraft.skipped = skipped; renderImport(); }
}

async function draftFromClasses(classes, source, text = "") {
  const error = $("#import-error");
  if (!classes.length) {
    if (error) {
      error.textContent = /BEGIN:V/.test(text)
        ? "That calendar file has no weekly classes in it. Try exporting your class schedule (not the term calendar)."
        : "Couldn't find classes in that. Each class needs a course code (like BIO 1134), days (like MWF or TR) and a start time.";
      error.hidden = false;
    }
    return;
  }
  await resolveBuildings(state.campus).catch(() => {});
  const codes = await codeIndexFor(state.campus);
  const existing = store.classes;
  state.importDraft = {
    source,
    classes: classes.map(c => {
      const found = matchLocation(c.location, state.campus.buildings, codes, { ignore: c.name });
      const duplicate = existing.some(e => e.name.toLowerCase() === c.name.toLowerCase() && e.time === c.time);
      const weekdays = c.days.filter(d => d >= 1 && d <= 5);
      return {
        ...c, days: weekdays, building: found.building, match: found.match, room: c.room || found.room,
        include: !duplicate && !c.oneTime && weekdays.length > 0,
        note: duplicate ? "Already added" : c.oneTime ? "One-time event" : !weekdays.length ? "Weekend only" : ""
      };
    })
  };
  trackEvent("schedule-import-read", state.campus.name, `${source}: ${classes.length}`);
  renderImport();
  scrollPage(0);
}

function saveImport() {
  const draft = state.importDraft;
  if (!draft) return;
  const add = draft.classes.filter(c => c.include && c.name.trim() && c.days.length && c.time).map(c => ({
    id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    name: c.name.trim(), title: (c.title || "").trim(), building: c.building.trim(), room: c.room || roomFrom(c.location, c.building),
    days: [...c.days].sort(), time: c.time
  }));
  if (!add.length) return;
  store.classes = [...store.classes, ...add];
  trackEvent("schedule-import", state.campus.name, String(add.length));
  state.importDraft = null;
  go("#/schedule");
}

// Edits on the review list (name, time, building, include, days)
document.addEventListener("input", event => {
  const item = event.target.closest(".import-item");
  if (!item || !state.importDraft) return;
  const c = state.importDraft.classes[+item.dataset.i];
  const field = event.target.dataset.field;
  if (field === "include") {
    c.include = event.target.checked;
    item.classList.toggle("is-off", !c.include);
    updateImportButton();
  } else if (field === "building") {
    c.building = event.target.value;
    c.match = state.campus.buildings.includes(c.building) ? (c.match === "none" ? "chosen" : c.match) : "none";
    const tag = item.querySelector(".match-tag");
    if (tag) { tag.className = `match-tag match-${c.building ? c.match : "none"}`; tag.textContent = c.building ? (c.match === "matched" ? "Matched" : c.match === "guess" ? "Best guess" : "Chosen") : "Pick one"; }
  } else if (field) {
    c[field] = event.target.value;
  }
});

function updateImportButton() {
  const n = state.importDraft.classes.filter(c => c.include).length;
  const button = document.querySelector('[data-action="import-save"]');
  if (button) { button.disabled = !n; button.innerHTML = `${icon("plus")} Add ${n} ${n === 1 ? "class" : "classes"}`; }
}

document.addEventListener("change", event => {
  if (event.target.id === "rem-start") { store.reminders = { ...store.reminders, start: event.target.value }; return; }
  if (event.target.id === "photo-file" && event.target.files?.[0]) { readSchedulePhoto(event.target.files[0]); return; }
  if (event.target.id !== "ics-file" || !event.target.files?.[0]) return;
  const file = event.target.files[0];
  file.text().then(text => readSchedule(text, file.name));
});
document.addEventListener("dragover", event => { const snap = event.target.closest?.("#photo-drop"); if (snap) { event.preventDefault(); snap.classList.add("is-over"); return; } if (event.target.closest?.("#ics-drop")) { event.preventDefault(); event.target.closest("#ics-drop").classList.add("is-over"); } });
document.addEventListener("dragleave", event => { event.target.closest?.("#ics-drop, #photo-drop")?.classList.remove("is-over"); });
document.addEventListener("drop", event => {
  const snap = event.target.closest?.("#photo-drop");
  if (snap) { event.preventDefault(); snap.classList.remove("is-over"); const file = event.dataTransfer?.files?.[0]; if (file) readSchedulePhoto(file); return; }
  const zone = event.target.closest?.("#ics-drop");
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove("is-over");
  const file = event.dataTransfer?.files?.[0];
  if (file) file.text().then(text => readSchedule(text, file.name));
});

/** The room number at the end of a location ("McCool Hall 215" → "215"), when there is one. */
function roomFrom(location, building) {
  if (!location) return "";
  const m = /(?:\b(?:room|rm)\.?\s*)?([A-Z]?\d{1,4}[A-Z]?)\s*$/i.exec(String(location).trim());
  return m && m[1] && !String(building || "").includes(m[1]) ? m[1].toUpperCase() : "";
}

/** Opens the class form, empty to add a class or filled in to edit one. */
function openClassDialog(cls = null) {
  const dialog = $("#class-dialog");
  codeIndexFor(state.campus).catch(() => {}); // so "MCCL 214" typed in the building box can be understood
  const form = dialog.querySelector("form");
  form.reset();
  form.querySelector(".form-error").hidden = true;
  $("#building-options").innerHTML = state.campus.buildings.map(b => `<option value="${h(b)}">`).join("");
  dialog.dataset.editing = cls?.id || "";
  $("#class-title").textContent = cls ? "Edit class" : "Add a class";
  $("#class-save").textContent = cls ? "Save changes" : "Save class";
  if (cls) {
    form.elements.name.value = cls.name || "";
    form.elements.title.value = cls.title || "";
    form.elements.building.value = cls.building || "";
    form.elements.room.value = cls.room || "";
    form.elements.time.value = cls.time || "";
    form.querySelectorAll('input[name="days"]').forEach(box => { box.checked = cls.days.includes(Number(box.value)); });
  }
  dialog.showModal();
  if (!cls) form.elements.name.focus();
}

function saveClass(form) {
  const data = new FormData(form);
  const days = data.getAll("days").map(Number);
  const name = String(data.get("name") || "").trim();
  const time = String(data.get("time") || "");
  const error = form.querySelector(".form-error");
  if (!name || !time || !days.length) {
    error.textContent = !name ? "Add the class name." : !time ? "Add the start time." : "Pick at least one day.";
    error.hidden = false;
    return false;
  }
  const editing = $("#class-dialog").dataset.editing;
  // A code or "Building 214" typed in the building box becomes the building's name and its room.
  let building = String(data.get("building") || "").trim(), room = String(data.get("room") || "").trim();
  if (building && !state.campus.buildings.includes(building) && state.codeIndex?.campus === state.campus.name) {
    const hit = resolveBuilding(building, state.campus.buildings, state.codeIndex.index, { strict: false });
    if (hit?.building) { building = hit.building; room = room || hit.room; }
  }
  const entry = {
    id: editing || (crypto.randomUUID?.() ?? String(Date.now())), name,
    title: String(data.get("title") || "").trim(), building,
    room, days: days.sort(), time
  };
  const existing = editing && store.classes.find(c => c.id === editing);
  store.classes = existing ? store.classes.map(c => (c.id === editing ? { ...c, ...entry } : c)) : [...store.classes, entry];
  if (existing) trackEvent("class-edit", state.campus.name);
  error.hidden = true;
  return true;
}

// MARK: - Deals of the Month

const DEAL_CATEGORIES = [
  ["all", "All", "sparkle"], ["local", "Near campus", "pin"], ["food", "Food & delivery", "food"], ["desserts", "Desserts", "coffee"],
  ["books", "Books & study", "book"], ["tools", "Digital tools", "portal"], ["shopping", "Shopping", "tag"], ["entertainment", "Entertainment", "play"]
];

/** National deals plus this campus's own, minus any that have ended. Links to the bookstore and library follow the campus. */
function dealsForCampus(campus) {
  const data = state.deals;
  if (!data) return [];
  const live = d => d && d.brand && d.url && (!d.ends || d.ends >= today());
  const fillURL = url => url === "{bookstore}" ? (campus.links.bookstore || "#/map?cat=books")
    : url === "{library}" ? "#/map?cat=library" : url;
  const local = (data.campuses?.[campus.name] || []).filter(live).map(d => ({ ...d, local: true }));
  const sponsors = sponsorsFor(campus).filter(s => s.offer).map((s, i) => ({
    id: `sponsor-${i}`, brand: s.name, category: "local", headline: s.offer, details: s.address || "", url: s.url || "", sponsored: true, local: true, sponsorIndex: i
  }));
  return [...sponsors, ...local, ...(data.deals || []).filter(live)].map(d => ({ ...d, url: fillURL(d.url) }));
}

function dealsOfMonthCard() {
  const deals = state.campus && dealsForCampus(state.campus);
  if (!deals?.length) return "";
  return section("", `<a class="card glass deals-card" href="#/deals">
    <span class="row-icon gold-icon">${icon("tag")}</span>
    <span><span class="card-title">Deals of the Month</span><span class="muted">${deals.length} student discounts${state.deals.month ? ` for ${h(state.deals.month)}` : ""}</span></span>
    ${icon("chevronRight", "row-chevron")}</a>`);
}

const initialsOf = name => name.replace(/[^A-Za-z0-9 ]/g, "").split(/\s+/).filter(w => w && !/^(for|the|your|of|and)$/i.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join("");

function renderDeals() {
  const campus = state.campus;
  const deals = dealsForCampus(campus);
  const filter = state.dealFilter || "all";
  const counts = Object.fromEntries(DEAL_CATEGORIES.map(([key]) => [key, key === "all" ? deals.length : deals.filter(d => (key === "local" ? d.local : d.category === key)).length]));
  const shown = filter === "all" ? deals : deals.filter(d => (filter === "local" ? d.local : d.category === filter));
  const checked = state.deals?.checked ? new Date(`${state.deals.checked}T12:00:00`).toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" }) : "";
  const card = d => {
    const internal = d.url.startsWith("#");
    const link = d.url ? `<a class="btn ${d.local ? "btn-gold" : "btn-glass"} btn-small deal-go" href="${h(d.url)}" ${internal ? "" : `target="_blank" rel="noopener${d.sponsored ? " sponsored" : ""}"`} data-deal-link="${h(d.id)}">${d.sponsorIndex != null ? "Open" : internal ? "Find it" : "Get deal"} ${icon("chevronRight")}</a>` : "";
    return `<article class="deal-card glass" data-category="${h(d.category)}">
      <div class="deal-top">
        <span class="deal-mark" style="--mark:${h(/^#[0-9a-f]{6}$/i.test(d.color || "") ? d.color : "var(--accent)")}" aria-hidden="true">${h(initialsOf(d.brand))}</span>
        <div class="deal-names"><p class="deal-brand">${h(d.brand)}${d.sponsored ? ` <span class="sponsored-tag">Sponsored</span>` : ""}</p><p class="deal-headline">${h(d.headline)}</p></div>
      </div>
      ${d.details ? `<p class="deal-details">${h(d.details)}</p>` : ""}
      <div class="deal-foot">${d.how ? `<p class="muted small deal-how">${icon("student")} ${h(d.how)}</p>` : "<span></span>"}${d.sponsorIndex != null ? `<button class="btn btn-gold btn-small deal-go" data-deal="${d.sponsorIndex}">On the map ${icon("chevronRight")}</button>` : link}</div>
    </article>`;
  };
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">Deals of the Month</h1></div>
    </header>
    <p class="deals-intro">${state.deals?.month ? `<strong>${h(state.deals.month)}.</strong> ` : ""}Student discounts on food, books, tools and fun, from national brands and spots near campus.</p>
    <div class="chips deal-chips" role="tablist" aria-label="Deal categories">
      ${DEAL_CATEGORIES.filter(([key]) => counts[key] || key === "all").map(([key, label, ic]) => `<button class="chip ${filter === key ? "is-active" : ""}" role="tab" aria-selected="${filter === key}" data-deal-filter="${key}">${icon(ic)}${label}</button>`).join("")}
    </div>
    ${shown.length ? `<div class="deal-grid">${shown.map(card).join("")}</div>` : `<div class="empty card glass"><p class="card-title">No deals here yet</p><p class="muted">Check back next month, or pick another category.</p></div>`}
    ${!deals.some(d => d.local) ? `<a class="card glass deals-local-cta" href="${h(config.advertiseURL || "advertise.html")}" target="_blank" rel="noopener"><span class="row-icon">${icon("pin")}</span><span><span class="card-title">Own a business near ${h(campus.name)}?</span><span class="muted">Offer a student deal on GradWay.</span></span>${icon("chevronRight", "row-chevron")}</a>` : ""}
    <p class="muted small center deals-fine">${checked ? `Checked ${h(checked)}. ` : ""}Prices and terms change, and most offers need student verification. Confirm on the brand's site before you buy. GradWay isn't affiliated with these brands unless a deal is marked Sponsored.</p>
  ` + footer();
  trackEvent("deals-view", campus.name, filter);
}

// MARK: - Buildings

function renderBuildings() {
  const campus = state.campus;
  view.innerHTML = `
    <header class="page-header">
      <a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">Find Buildings</h1></div>
      <a class="pill" href="#/tours">${icon("flyover")} Make a tour</a>
    </header>
    <form class="dash-search glass" role="search">
      ${icon("search")}
      <input id="building-filter" type="search" autocomplete="off" placeholder="Filter ${campus.buildings.length} buildings" aria-label="Filter buildings" value="${h(state.buildingFilter || "")}">
    </form>
    <div class="rows" id="building-list">
      ${campus.buildings.map((name, i) => `
        <a class="row ${i === 0 ? "row-first" : i === campus.buildings.length - 1 ? "row-last" : "row-middle"}" href="#/map?q=${encodeURIComponent(name)}&exact=1" data-search="${h(name.toLowerCase())}" data-name="${h(name)}">
          <span class="row-icon">${icon("building")}</span><span class="row-title">${h(name)}</span>${icon("pin", "row-chevron")}
        </a>`).join("") || `<p class="muted">No building list for this campus yet. Search the map instead.</p>`}
    </div>
    <p class="muted building-empty" id="building-empty" role="status" hidden></p>
    ${config.picksURL ? `<div class="suggest-cta buildings-suggest"><p class="muted small">Missing a building? Tell us where it is and we'll add it for everyone.</p>
      <button class="btn btn-glass btn-small" type="button" data-action="suggest-place" data-category="academic" id="building-suggest">${icon("plus")} Suggest a building</button></div>` : ""}
  ` + footer();
  const applyFilter = value => {
    state.buildingFilter = value;
    const term = value.trim().toLowerCase();
    let shown = 0;
    document.querySelectorAll("#building-list .row").forEach(row => { row.hidden = Boolean(term) && !row.dataset.search.includes(term); if (!row.hidden) shown++; });
    const empty = $("#building-empty"), suggest = $("#building-suggest");
    if (empty) {
      empty.hidden = !(term && !shown);
      empty.innerHTML = term && !shown ? `No building matches “${h(value.trim())}”. <a href="#/map?q=${encodeURIComponent(value.trim())}">Search the map</a>${suggest ? ", or suggest it below." : "."}` : "";
    }
    if (suggest) suggest.dataset.query = term && !shown ? value.trim() : "";
  };
  $("#building-filter").addEventListener("input", event => applyFilter(event.target.value));
  applyFilter(state.buildingFilter || "");
}

// MARK: - Mode (Student / Visitor), like GradWayModePicker

function promptForModeIfNeeded() {
  const dialog = $("#mode-dialog");
  if (!store.modeFor(state.campus.name) && !dialog.open && !$("#class-dialog").open && !$("#safety-dialog").open) {
    openModeDialog();
  }
}

function openModeDialog() {
  // The welcome screen sits under dialogs, so ask Student or Visitor once it has finished.
  if (state.arriving) { state.arriving.then(() => { if (state.campus && !$("#mode-dialog").open) openModeDialog(); }); return; }
  const dialog = $("#mode-dialog");
  dialog.querySelector(".mode-campus").textContent = state.campus.name;
  const current = store.modeFor(state.campus.name);
  dialog.querySelectorAll("[data-mode]").forEach(b => b.classList.toggle("is-current", b.dataset.mode === current));
  dialog.showModal();
}

// MARK: - Safety

function openSafetyDialog() {
  const campus = state.campus;
  $("#safety-body").innerHTML = `
    <a class="btn btn-danger btn-block" href="tel:911">${icon("phone")} Call 911</a>
    <div class="rows">
      ${campus.links.emergency ? `<a class="row row-first" href="${h(campus.links.emergency)}" target="_blank" rel="noopener"><span class="row-icon">${icon("shield")}</span><span class="row-title">${h(campus.name)} public safety</span>${icon("chevronRight", "row-chevron")}</a>` : ""}
      <a class="row ${campus.links.emergency ? "row-middle" : "row-first"}" href="#/map?cat=police" data-close-dialog><span class="row-icon">${icon("shield")}</span><span class="row-title">Police near campus</span>${icon("pin", "row-chevron")}</a>
      <a class="row row-middle" href="#/map?cat=health" data-close-dialog><span class="row-icon">${icon("health")}</span><span class="row-title">Clinics and hospitals</span>${icon("pin", "row-chevron")}</a>
      <button class="row row-last" data-action="share-location"><span class="row-icon">${icon("share")}</span><span class="row-title">Share my location</span>${icon("chevronRight", "row-chevron")}</button>
    </div>
    <p class="muted small" id="share-status" role="status"></p>
    <p class="muted small">Walking home late? The iPhone app's Walk With Me lets a friend watch the clock until you arrive.</p>`;
  $("#safety-dialog").showModal();
}

async function shareLocation() {
  const status = $("#share-status");
  status.textContent = "Finding your location…";
  try {
    const position = await locate();
    const url = `https://maps.google.com/?q=${position.lat.toFixed(6)},${position.lng.toFixed(6)}`;
    const text = `I'm here right now: ${url}`;
    if (navigator.share) {
      await navigator.share({ title: "My location", text });
      status.textContent = "";
    } else {
      await navigator.clipboard.writeText(text);
      status.textContent = "Location link copied. Paste it into a text.";
    }
  } catch (error) {
    if (error?.name === "AbortError") { status.textContent = ""; return; }
    status.textContent = "Location isn't available. Check that location is allowed for this site.";
  }
}

function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("unsupported"));
    navigator.geolocation.getCurrentPosition(
      p => { state.userPosition = { lat: p.coords.latitude, lng: p.coords.longitude }; state.userPositionAt = Date.now(); resolve(state.userPosition); },
      reject,
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  });
}

// MARK: - Map screen

const PLACEHOLDERS = ["Find your way", "Libraries", "Cafe", "Building names", "Breakfast", "Tacos",
  "Bookstores", "Starbucks", "Post office", "Gyms", "Parking lots", "Pharmacy"];

let navigation = null;

/** Classes today in the building someone just walked to, for the arrival card. */
function classesAt(destination) {
  const today = new Date().getDay();
  const name = normalizeName(destination.name);
  return store.classes
    .filter(c => c.days?.includes(today) && name && (normalizeName(c.building) === name || normalizeName(c.building).includes(name) || name.includes(normalizeName(c.building))))
    .sort((a, b) => a.time.localeCompare(b.time))
    .map(c => {
      const [hh, mm] = c.time.split(":").map(Number);
      return { name: c.name, when: new Date(2000, 0, 1, hh, mm).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) };
    });
}

function setupNavigation() {
  navigation = createNavigation({
    pane: mapPane,
    getMap: () => state.map,
    footprintAt: place => place.outline || state.map?.buildingOutline?.(place.center || place),
    store,
    track: (...args) => trackEvent(...args),
    record,
    classesAt,
    reroute: (from, signal) => {
      const plan = state.navPlan;
      state.userPosition = from;
      return travelRoute(config, plan.mode, from, plan.target || plan.item, signal, { stepFree: plan.stepFree, moving: true });
    },
    onStart: info => tripStarted({ ...info, campusName: state.campus?.name }),
    onArrive: info => tripArrived({ ...info, campusName: state.campus?.name }),
    onWalked: ({ mode, meters }) => { if (mode === "walk" && meters >= 50) store.walkLog = [...store.walkLog, { at: Date.now(), meters: Math.round(meters) }]; },
    onEnd: ({ arrived, position }) => {
      const item = state.navPlan?.item;
      if (position) { state.userPosition = position; state.userPositionAt = Date.now(); state.map?.showUser(position); }
      state.navPlan = null;
      if (!item || state.selected !== item) return;
      expandSheet();
      if (arrived) {
        markTourVisit(item);
        cancelRoute();
        setStartButton(false);
        setPreviewButton(false);
        setRouteLine(state.room && sameBuilding(item.name, state.room.building) ? `You're here · ${roomLine(state.room.room)}` : "You're here");
        requestAnimationFrame(() => state.map?.setRegion(regionAround(item, 400), sheetPadding()));
      } else {
        requestRoute(item);
      }
    }
  });
  window.__gwNav = navigation;
  window.__gwNavMap = () => state.map;
}

function buildMapChrome() {
  setupNavigation();
  $("#map-chips").innerHTML = `<button class="chip" type="button" data-action="building-list" hidden>${icon("building")}Buildings</button>` + QUICK_CATEGORIES.map(key =>
    `<a class="chip" href="#/map?cat=${key}" data-cat="${key}">${icon(CATEGORIES[key].icon)}${CATEGORIES[key].label}</a>`).join("");
  setupBuildingList();
  $("#map-search-icon").innerHTML = icon("search");
  $("#map-back").innerHTML = icon("chevronLeft");
  $("#map-clear").innerHTML = icon("close");
  $("#map-locate").innerHTML = icon("locate");
  $("#map-layers").innerHTML = icon("layers");
  $("#map-campus").innerHTML = icon("building");
  $("#map-zoom-in").innerHTML = icon("plus");
  $("#map-zoom-out").innerHTML = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>`;
  // Compass: shows only while the map is turned away from north; a tap turns it back.
  $("#map-compass").innerHTML = icon("compass");
  $("#map-compass").addEventListener("click", () => { state.map?.resetNorth(); trackEvent("compass-north", state.campus?.name); });
  $("#map-zoom-in").addEventListener("click", () => state.map?.zoomBy(1));
  $("#map-zoom-out").addEventListener("click", () => state.map?.zoomBy(-1));
  $("#map-campus").addEventListener("click", () => {
    const campus = state.campus;
    if (!campus?.region || !state.map) return;
    // Back to the whole campus, centered on its center point.
    // Keep the campus center clear of the search bar and of the list or card, wherever it sits.
    const card = !sheet.hidden && sheet.offsetHeight ? sheet.getBoundingClientRect() : null;
    const padding = desktop.matches
      ? { top: 140, bottom: 40, left: card ? card.right + 16 - $("#map").getBoundingClientRect().left : 40, right: 80 }
      : { top: 190, bottom: card && !sheet.classList.contains("is-collapsed") ? Math.min(card.height + 24, innerHeight * 0.55) : 40 };
    state.map.recenter(campus.region, padding);
    trackEvent("recenter", campus.name);
  });
  buildLayersPanel();
  $("#map-layers").addEventListener("click", event => {
    event.stopPropagation();
    const panel = $("#map-layers-panel");
    if (panel.hidden) buildLayersPanel();
    panel.hidden = !panel.hidden;
    $("#map-layers").setAttribute("aria-expanded", String(!panel.hidden));
  });
  document.addEventListener("click", event => {
    const panel = $("#map-layers-panel");
    if (!panel.hidden && !panel.contains(event.target)) { panel.hidden = true; $("#map-layers").setAttribute("aria-expanded", "false"); }
  });

  $("#map-search").addEventListener("submit", event => {
    event.preventDefault();
    const query = searchInput.value.trim();
    if (!query) return;
    searchInput.blur();
    go(`#/map?q=${encodeURIComponent(query)}`);
  });
  searchInput.addEventListener("input", () => { $("#map-clear").hidden = !searchInput.value; });
  $("#map-clear").addEventListener("click", () => { endSearch(); searchInput.focus(); });
  $("#map-locate").addEventListener("click", async () => {
    try {
      const position = await locate();
      state.map?.showUser(position);
      const far = state.campus.region && distanceMeters(position, state.campus.region.center) > 25_000;
      if (far) {
        state.map?.relaxLimits();
        showStatus(`You're ${formatDistance(distanceMeters(position, state.campus.region.center))} from campus`);
      }
      if (state.selected) requestRoute(state.selected);
      else state.map?.flyTo(position);
    } catch {
      showStatus("Location isn't available. Allow location for this site to see where you are.");
    }
  });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && state.selected) closeSelection(); });
  animatePlaceholder();
}

function animatePlaceholder() {
  if (reducedMotion.matches) return;
  let index = 0, char = 0, deleting = false;
  const tick = () => {
    if (document.activeElement !== searchInput && !searchInput.value && !state.buildingListOpen) {
      const word = PLACEHOLDERS[index];
      char += deleting ? -1 : 1;
      searchInput.placeholder = word.slice(0, char); // empty between words, not the long placeholder flashing in
      if (!deleting && char >= word.length) { deleting = true; return setTimeout(tick, 1400); }
      if (deleting && char <= 0) { deleting = false; index = (index + 1) % PLACEHOLDERS.length; }
    }
    setTimeout(tick, deleting ? 45 : 90);
  };
  setTimeout(tick, 1200);
}

const LOOK_LABELS = { auto: "Auto", dark: "Dark", light: "Light", satellite: "Satellite", navy: "Navy", streets: "Streets" };
const LOOK_CHOICES = ["auto", ...MAP_STYLES];
/** The map style to show for a saved look: Auto is Dark from sunset to sunrise on campus, Streets by day. */
const lookFor = (look = store.mapLook) => look === "auto" ? (themeNow().mode === "dark" ? "dark" : "streets") : (MAP_STYLES.includes(look) ? look : "streets");

function buildLayersPanel() {
  const look = LOOK_CHOICES.includes(store.mapLook) ? store.mapLook : "auto";
  const on = new Set(store.mapDetails);
  const panel = $("#map-layers-panel");
  // Rebuilt each time it opens (campus, student/visitor and classes may have changed); keep the counts.
  const counts = Object.fromEntries([...panel.querySelectorAll("[data-count]")].map(el => [el.dataset.count, el.textContent]));
  panel.innerHTML = `
    <p class="eyebrow">Map style</p>
    <div class="look-toggle" role="radiogroup" aria-label="Map style">
      ${LOOK_CHOICES.map(name => `<button role="radio" aria-checked="${name === look}" class="look-${name} ${name === look ? "is-on" : ""}" data-look="${name}"${name === "auto" ? ' title="Dark after sunset, Streets after sunrise"' : ""}><span class="look-swatch"></span>${LOOK_LABELS[name]}</button>`).join("")}
    </div>
    ${look === "satellite" && state.map?.imageryNote ? `<p class="muted small imagery-note">Photos: ${h(state.map.imageryNote)}</p>` : ""}
    ${state.campus ? `<p class="eyebrow">Offline map</p><div class="offline-map" id="offline-map">${offlineMapHTML()}</div>` : ""}
    <p class="eyebrow">Show on map</p>
    <div class="detail-toggles">
      ${!state.campus || isVisitor() ? "" : `
        <label class="detail-toggle"><input type="checkbox" data-classes="1" ${store.mapClasses ? "checked" : ""}>
          <span class="detail-dot detail-classes">${icon("book")}</span><span>My classes</span><span class="muted small" data-count="classes">${classPinsNote()}</span></label>`}
      ${!state.campus ? "" : `
        <label class="detail-toggle"><input type="checkbox" data-spots="1" ${store.mapSpots ? "checked" : ""}>
          <span class="detail-dot detail-spots">${icon("star")}</span><span>My spots</span><span class="muted small" data-count="spots">${spotsHere().length ? `${spotsHere().length} saved` : "Star places to save them"}</span></label>`}
      ${state.shuttleSystem ? `
        <label class="detail-toggle"><input type="checkbox" data-shuttles="1" ${store.mapShuttles ? "checked" : ""}>
          <span class="detail-dot detail-shuttle">${icon("bus")}</span><span>Live buses</span><span class="muted small" data-count="shuttles">${h(shuttleNote())}</span></label>` : ""}
      ${config.trafficTilesURL ? `
        <label class="detail-toggle"><input type="checkbox" data-traffic="1" ${store.traffic ? "checked" : ""}>
          <span class="detail-dot detail-traffic">${icon("car")}</span><span>Live traffic</span><span class="muted small">TomTom</span></label>` : ""}
      ${Object.entries(DETAIL_LAYERS).filter(([, d]) => !d.group).map(([key, d]) => detailToggle(key, d, on)).join("")}
    </div>
    <p class="eyebrow">Accessibility</p>
    <div class="detail-toggles">
      <label class="detail-toggle"><input type="checkbox" data-step-free="1" ${store.stepFree ? "checked" : ""}>
        <span class="detail-dot detail-stepfree">${icon("walk")}</span><span>Step-free walking routes</span><span class="muted small">Avoids stairs</span></label>
      ${Object.entries(DETAIL_LAYERS).filter(([, d]) => d.group === "Accessibility").map(([key, d]) => detailToggle(key, d, on)).join("")}
    </div>
    <p class="muted small layers-note">Details come from OpenStreetMap and may be incomplete on some campuses.</p>`;
  for (const [key, text] of Object.entries(counts)) { const el = panel.querySelector(`[data-count="${key}"]`); if (el && key !== "classes" && key !== "spots" && key !== "shuttles") el.textContent = text; } // those two are worked out fresh
  if (panel.dataset.wired) return;
  panel.dataset.wired = "1";
  panel.addEventListener("click", event => {
    const act = event.target.closest("[data-offline]")?.dataset.offline;
    if (act === "save" || act === "update") saveCampusMapNow({ quiet: false });
    if (act === "remove") removeCampusMap(state.campus.name).then(() => { refreshOfflineMap(); trackEvent("offline-map-remove", state.campus.name); });
  });
  panel.addEventListener("change", event => {
    if (event.target.dataset.traffic) {
      store.traffic = event.target.checked;
      state.map?.setTraffic(event.target.checked);
      if (event.target.checked) trackEvent("traffic-on", state.campus?.name);
      return;
    }
    if (event.target.dataset.shuttles) {
      store.mapShuttles = event.target.checked;
      event.target.checked ? startShuttles(true) : stopShuttles();
      trackEvent("shuttles", event.target.checked ? "on" : "off");
      return;
    }
    if (event.target.dataset.spots) {
      store.mapSpots = event.target.checked;
      applySpotPins();
      trackEvent("spot-pins", event.target.checked ? "on" : "off");
      return;
    }
    if (event.target.dataset.classes) {
      store.mapClasses = event.target.checked;
      state.classPinsKey = null;
      applyClassPins();
      trackEvent("class-pins", event.target.checked ? "on" : "off");
      return;
    }
    if (event.target.dataset.stepFree) {
      store.stepFree = event.target.checked;
      document.querySelectorAll(".step-free").forEach(b => { b.classList.toggle("is-on", store.stepFree); b.setAttribute("aria-pressed", String(store.stepFree)); const st = b.querySelector(".step-free-state"); if (st) st.textContent = store.stepFree ? "On" : "Off"; });
      if (routeShowing(state.selected)) requestRoute(state.selected);
      return;
    }
    const key = event.target.dataset.detail;
    if (!key) return;
    const set = new Set(store.mapDetails);
    event.target.checked ? set.add(key) : set.delete(key);
    store.mapDetails = [...set];
    applyOverlays();
  });
}

function detailToggle(key, d, on) {
  return `<label class="detail-toggle"><input type="checkbox" data-detail="${key}" ${on.has(key) ? "checked" : ""}>
    <span class="detail-dot detail-${key}">${icon(d.icon)}</span><span>${d.label}</span><span class="muted small detail-count" data-count="${key}"></span></label>`;
}

async function setLook(name) {
  const previous = store.mapLook;
  const mark = look => document.querySelectorAll("[data-look]").forEach(b => {
    const on = b.dataset.look === look;
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-checked", String(on));
  });
  mark(name);
  const ok = state.map ? await state.map.setStyleName(lookFor(name)) : true;
  if (ok) {
    store.mapLook = name; store.mapLookChosen = true;
    // Which photos satellite is using (Esri or USGS, and why), under the style buttons.
    document.querySelector(".imagery-note")?.remove();
    const note = name === "satellite" && state.map?.imageryNote;
    if (note) document.querySelector(".look-toggle")?.insertAdjacentHTML("afterend", `<p class="muted small imagery-note">Photos: ${h(note)}</p>`);
    return;
  }
  mark(previous);
  showStatus(`The ${LOOK_LABELS[name]} style isn't available right now. Try another one.`);
}

/** Draws the chosen map details (emergency phones, bus stops, ...) from the campus prefetch. */
async function applyOverlays() {
  const map = state.map;
  const campus = state.campus;
  if (!map || !campus?.region) return;
  const on = new Set(store.mapDetails);
  for (const key of Object.keys(DETAIL_LAYERS)) if (!on.has(key)) map.clearOverlay(key);
  if (!on.size) return;
  let byKey;
  try {
    if (!prefetchReady(campus)) showStatus("Loading map details…");
    byKey = await prefetchCampus(config, campus.region, campus.slug);
  } catch {
    // Nothing saved, no weekly file and the servers are busy: say so, and try once more on our own.
    showStatus("Map details couldn't load right now. Trying again shortly…");
    if (!state.overlayRetry) state.overlayRetry = setTimeout(() => { state.overlayRetry = null; if (state.campus === campus && store.mapDetails.length) applyOverlays(); }, 20000);
    return;
  }
  if (state.campus !== campus) return;
  if (statusEl.textContent === "Loading map details…") showStatus("");
  for (const key of on) {
    const d = DETAIL_LAYERS[key];
    const items = byKey[key] || [];
    map.setOverlay(key, items, { icon: icon(d.icon), label: d.label.replace(/s$/, ""), onSelect: item => selectItem({ ...item, id: `detail-${item.id}` }) });
    const count = document.querySelector(`[data-count="${key}"]`);
    if (count) count.textContent = items.length ? String(items.length) : "none mapped";
  }
}

const prefetchReady = campus => { try { return Boolean(localStorage.getItem(`gradway.cache.poi4.${placesFileKey(campus.region)}`)); } catch { return false; } };

async function ensureMap() {
  if (!state.map) {
    const wanted = lookFor();
    state.map = new CampusMap($("#map"), config, { look: wanted });
    await state.map.ready;
    // Satellite (or a style that didn't load at first) switches once the map exists.
    // A slow connection can miss it the first time: show what loaded, keep the saved look (only a pick
    // in Map layers changes it), and try the wanted look again shortly.
    const markLook = () => document.querySelectorAll("[data-look]").forEach(b => {
      const on = b.dataset.look === state.map.styleName;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-checked", String(on));
    });
    if (state.map.styleName !== wanted && !(await state.map.setStyleName(wanted))) {
      markLook();
      setTimeout(async () => { if (state.map && state.map.styleName !== lookFor() && await state.map.setStyleName(lookFor())) markLook(); }, 15000);
    }
    state.map.enablePlacePicking(pickMapPlace);
    // Every compass needle points north as the map turns; the map's compass hides when it already faces north.
    state.map.onRotate(bearing => {
      document.querySelectorAll(".compass-needle").forEach(n => n.setAttribute("transform", `rotate(${(-bearing).toFixed(1)} 12 12)`));
      const off = Math.abs(((bearing % 360) + 540) % 360 - 180) > 0.5;
      const button = document.getElementById("map-compass");
      if (button && button.hidden === off) button.hidden = !off;
    });
    state.map.enableLongPress(pressedMap);
    if (config.trafficTilesURL && store.traffic) state.map.setTraffic(true);
    if (state.campus) state.map.setCampus(state.campus);
    applyOverlays();
    // A drag, pinch or scroll by the person (not our own camera moves) shrinks the bottom card.
    for (const type of ["dragstart", "zoomstart", "rotatestart", "pitchstart"]) {
      state.map.map?.on(type, event => { if (event.originalEvent) collapseSheet(); });
    }
    sheet.addEventListener("click", event => {
      if (!sheet.classList.contains("is-collapsed")) return;
      if (event.target.closest('[data-action="toggle-sheet"]')) return;
      event.preventDefault();
      event.stopPropagation();
      expandSheet();
    }, true);
    // A minimized card also opens with a swipe up or a scroll, not only a tap: it can't scroll while it's small.
    let swipeY = null;
    sheet.addEventListener("touchstart", event => { swipeY = sheet.classList.contains("is-collapsed") && event.touches.length === 1 ? event.touches[0].clientY : null; }, { passive: true });
    sheet.addEventListener("touchmove", event => {
      if (swipeY === null || !sheet.classList.contains("is-collapsed")) return;
      if (swipeY - event.touches[0].clientY > 12) { swipeY = null; expandSheet(); }
    }, { passive: true });
    sheet.addEventListener("wheel", event => { if (event.deltaY > 0 && sheet.classList.contains("is-collapsed")) expandSheet(); }, { passive: true });
  } else {
    await state.map.ready;
  }
  applyClassPins();
  applySpotPins();
  requestAnimationFrame(() => state.map.resize());
  return state.map;
}

// MARK: - Live campus buses

const SHUTTLE_EVERY = 15_000;
function shuttleNote() {
  const n = state.shuttleBuses?.length;
  return !store.mapShuttles ? state.shuttleSystem?.name || "" : n == null ? state.shuttleSystem?.name || "" : n ? `${n} running now` : state.shuttleFailed ? "Not available right now" : "None running now";
}
function updateShuttleNote() { const el = document.querySelector('[data-count="shuttles"]'); if (el) el.textContent = shuttleNote(); }

/** Starts (or keeps) the 15-second updates while the map is showing. */
async function startShuttles(now = false) {
  const campus = state.campus;
  if (!campus) return stopShuttles();
  if (state.shuttleCampus !== campus.name) {
    stopShuttles();
    state.shuttleCampus = campus.name;
    state.shuttleSystem = await shuttleSystemFor(campus.name);
    if (state.campus !== campus) return;
  }
  if (!state.shuttleSystem || !store.mapShuttles || !String(config.insightsEndpoint || "")) return;
  if (state.shuttleTimer && !now) return;
  clearTimeout(state.shuttleTimer);
  const tick = async () => {
    state.shuttleTimer = null;
    if (mapPane.hidden || !store.mapShuttles || state.campus !== campus) return;
    if (!document.hidden) {
      try {
        const buses = await shuttleVehicles(String(config.insightsEndpoint).replace(/\/$/, ""), state.shuttleSystem);
        if (state.campus !== campus || !store.mapShuttles || mapPane.hidden) return;
        state.shuttleFailed = buses === null;
        state.shuttleBuses = buses || [];
        await state.map?.ready;
        state.map?.setShuttles(state.shuttleBuses, { onSelect: showBus });
      } catch { state.shuttleFailed = true; }
      updateShuttleNote();
    }
    state.shuttleTimer = setTimeout(tick, SHUTTLE_EVERY);
  };
  tick();
}
function stopShuttles() {
  clearTimeout(state.shuttleTimer);
  state.shuttleTimer = null;
  state.map?.clearShuttles?.();
  state.shuttleBuses = null;
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && !mapPane.hidden) startShuttles(true); });

/** Tapping a bus: which route, how fresh, and the campus's own live map for arrival times. */
function showBus(bus) {
  const ago = reportedAgo(bus.at);
  showStatus(`${bus.routeName ? `${bus.routeName} bus` : "Campus bus"}${bus.label ? ` · ${bus.label}` : ""}${ago ? ` · updated ${ago}` : ""}`);
  trackEvent("shuttle-tap", state.shuttleSystem?.name);
}

// MARK: - My spots on the map

/** Saved places as labeled star pins (when "My spots" is on). Tapping one opens it like the dashboard chip. */
function applySpotPins() {
  const map = state.map;
  if (!map || !state.campus) return;
  const spots = store.mapSpots ? spotsHere() : [];
  if (!spots.length) { map.clearOverlay("spots"); return; }
  map.setLabeledPins("spots", spots.slice().reverse().map(spot => ({
    lat: spot.lat, lng: spot.lng, name: spot.name, sub: spot.kind || "Saved place",
    onSelect: () => go(`#/map?spot=${encodeURIComponent(spot.id)}`)
  })), { icon: icon("star") });
  if (state.selected) map.hideClassPin(state.selected.name);
}

// MARK: - My classes on the map

const DAY_SHORT = ["", "M", "T", "W", "Th", "F"];

function classPinsNote() {
  const buildings = new Set(store.classes.filter(c => c.building).map(c => c.building));
  if (!store.classes.length) return "Add classes in Schedule";
  if (!buildings.size) return "Add buildings to your classes";
  return `${buildings.size} building${buildings.size === 1 ? "" : "s"}`;
}

/** "BIO 1134 · MWF 9:00 AM", plus "+2 more" when several classes meet in the building. */
function classPinSub(list) {
  const first = [...list].sort((a, b) => minutesOf(a.time) - minutesOf(b.time))[0];
  const days = [...first.days].sort().map(d => DAY_SHORT[d] || "").join("");
  return `${first.name}${days ? ` · ${days}` : ""} ${formatTime(first.time)}${list.length > 1 ? ` · +${list.length - 1} more` : ""}`;
}

/** Pins each class building on the map (students only, when "My classes" is on). */
async function applyClassPins() {
  const map = state.map, campus = state.campus;
  if (!map || !campus?.region) return;
  const wanted = store.mapClasses && !isVisitor(); // (campus checked above)
  const byBuilding = new Map();
  if (wanted) for (const cls of store.classes) {
    if (!cls.building) continue;
    const key = [...byBuilding.keys()].find(b => sameBuilding(b, cls.building)) || cls.building;
    byBuilding.set(key, [...(byBuilding.get(key) || []), cls]);
  }
  const signature = `${campus.name}|${wanted}|${JSON.stringify([...byBuilding].map(([b, l]) => [b, l.map(c => [c.name, c.time, c.days])]))}`;
  if (signature === state.classPinsKey) return;
  state.classPinsKey = signature;
  if (!byBuilding.size) { map.clearOverlay("classes"); return; }
  // Soonest class first: its label wins when labels would overlap.
  const now = new Date(), today = now.getDay(), nowMin = now.getHours() * 60 + now.getMinutes();
  const soonest = list => Math.min(...list.flatMap(c => c.days.map(d => { const m = minutesOf(c.time); return ((d - today + 7) % 7 || (m > nowMin ? 0 : 7)) * 1440 + m; })));
  const ordered = [...byBuilding].sort((a, b) => soonest(a[1]) - soonest(b[1]));
  const items = (await Promise.all(ordered.map(async ([building, list]) => {
    const spot = await spotFor(building);
    return spot && { ...spot, name: building, sub: classPinSub(list), onSelect: () => go(classMapHref(list[0])) };
  }))).filter(Boolean);
  if (state.classPinsKey !== signature || state.map !== map) return;
  map.setClassPins(items, { icon: icon("book") });
  if (state.selected) map.hideClassPin(state.selected.name);
}

async function showMap(route) {
  // Back goes to the exact page the map was opened from (a tour's own page, not just "#/tour").
  $("#map-back").setAttribute("href", !state.leftRoute || state.leftRoute === "dashboard" ? "#/" : state.leftHash || `#/${state.leftRoute}`);
  await ensureMap();
  updateBuildingChip();
  autoSaveCampusMap();
  locateIfAllowed();
  if (route.params.get("list") === "buildings") {
    history.replaceState(null, "", "#/map");
    openBuildingList();
    return;
  }
  const query = route.params.get("q");
  const categoryKey = route.params.get("cat");
  const exact = route.params.get("exact") === "1";
  const deal = route.params.get("deal") === "1" ? state.pendingDeal : null;
  const room = route.params.get("room");
  state.room = query && room ? { building: query, room } : null;
  // A custom tour: on the map screen (?tour=) or beside its page on a wide screen.
  const tourId = route.params.get("tour") || (route.name === "tour" ? route.arg : null);
  const tour = tourId ? findTour(tourId) : null;
  showTourAddingChip();
  if (tour && !query) {
    const play = route.params.get("play") === "1";
    const tourKey = `tour|${tour.id}|${play ? "play" : ""}`;
    if (tourKey === state.lastSearchKey && !state.pendingTourStop) return;
    state.lastSearchKey = tourKey;
    searchInput.value = "";
    resetSearch();
    showTourOnMap(tour, { play });
    const pending = state.pendingTourStop;
    state.pendingTourStop = null;
    if (pending?.id === tour.id) openTourStop(tour, pending.i);
    $("#map-clear").hidden = true;
    return;
  }
  if (state.tourView) { state.tourView = null; state.map?.clearTour(); $("#tour-caption")?.remove(); }
  mapPane.classList.remove("is-touring");
  const linkAt = parseLatLng(route.params.get("at"));
  if (linkAt) {
    const linkKey = `link|${state.campus.name}|${route.params}`;
    if (linkKey === state.lastSearchKey) return;
    state.lastSearchKey = linkKey;
    openDirectionsLink(route.params, linkAt);
    return;
  }
  const key = `${state.campus.name}|${query}|${categoryKey}|${exact}|${deal?.id || ""}|${room || ""}|${route.params.get("spot") || ""}`;
  document.querySelectorAll("#map-chips .chip").forEach(chip => chip.classList.toggle("is-active", chip.dataset.cat === categoryKey));
  if (key === state.lastSearchKey) return;
  state.lastSearchKey = key;

  const spot = route.params.get("spot") ? spotsHere().find(s => s.id === route.params.get("spot")) : null;
  if (spot) {
    searchInput.value = spot.name;
    resetSearch();
    state.results = [];
    const item = { id: `spot-${spot.id}`, name: spot.name, kind: spot.kind || "Saved place", categoryKey: spot.categoryKey, lat: spot.lat, lng: spot.lng, address: spot.address };
    state.map?.setPins([item], selectItem);
    selectItem(item, { zoomMeters: 600 });
    trackEvent("spot", "open", state.campus.name);
  } else if (deal) {
    searchInput.value = deal.name;
    resetSearch();
    state.results = [];
    state.map?.setPins([deal], selectItem);
    selectItem(deal, { zoomMeters: 900 });
  } else if (categoryKey && CATEGORIES[categoryKey]) {
    searchInput.value = CATEGORIES[categoryKey].label;
    performSearch({ categoryKey, query: CATEGORIES[categoryKey].query, exact: false });
  } else if (query) {
    searchInput.value = query;
    performSearch({ query, exact });
  } else {
    searchInput.value = "";
    resetSearch();
    showIdlePanel();
  }
  $("#map-clear").hidden = !searchInput.value;
}

// MARK: - Directions links and QR codes

/** "33.45,-88.79" → { lat, lng }, or null. */
function parseLatLng(text) {
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(text || "");
  if (!m) return null;
  const lat = +m[1], lng = +m[2];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** A GradWay link that opens this place with its route ready. */
function directionsLink(item, { mode = "walk", stepFree = false, from = null } = {}) {
  const p = new URLSearchParams({ c: state.campus.slug, to: String(item.name).slice(0, 120), at: `${(+item.lat).toFixed(6)},${(+item.lng).toFixed(6)}`, m: mode });
  if (mode === "walk" && stepFree) p.set("sf", "1");
  if (from) { p.set("from", String(from.name).slice(0, 80)); p.set("fat", `${(+from.lat).toFixed(6)},${(+from.lng).toFixed(6)}`); }
  return `${location.origin}${location.pathname}#/go?${String(p).replace(/%2C/g, ",")}`;
}

/** The <iframe> code for a place's embeddable map (embed.html), for other websites. */
function embedCode(item) {
  const p = new URLSearchParams({ c: state.campus.slug, to: String(item.name).slice(0, 120), at: `${(+item.lat).toFixed(6)},${(+item.lng).toFixed(6)}` });
  // Cloudflare serves embed.html at /embed; other hosts need the file name.
  const page = /gradwayapp\.com$/.test(location.hostname) ? "embed" : "embed.html";
  const src = `${location.origin}${location.pathname.replace(/[^/]*$/, "")}${page}?${String(p).replace(/%2C/g, ",")}`;
  const title = `Map: ${item.name} on GradWay`.replace(/"/g, "&quot;");
  return `<iframe src="${h(src)}" title="${title}" width="100%" height="360" style="border:0;border-radius:12px;max-width:640px" loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

/** Opens a directions link: the place, the travel mode and step-free choice it carries, and its fixed start if it has one. */
function openDirectionsLink(params, at) {
  const name = (params.get("to") || "Shared place").slice(0, 120);
  const item = { id: `link:${at.lat},${at.lng}`, name, lat: at.lat, lng: at.lng, kind: "Directions" };
  const mode = params.get("m");
  if (["walk", "bike", "drive"].includes(mode)) store.travelMode = mode;
  if (params.has("sf")) store.stepFree = params.get("sf") === "1";
  const start = parseLatLng(params.get("fat"));
  searchInput.value = name;
  resetSearch();
  state.results = [];
  state.linkStart = start ? { ...start, name: (params.get("from") || "the start").slice(0, 80), item } : null;
  state.map?.setPins([item], selectItem);
  $("#map-clear").hidden = false;
  selectItem(item, { zoomMeters: 600 });
  trackEvent("link-open", state.campus.name, `${mode || ""}${start ? "+from" : ""}`);
  // Scanned from a business's "Find us on GradWay" sticker: offer to keep it in Your spots.
  if (params.get("ref") === "sticker" || params.get("ref") === "embed") {
    if (params.get("ref") === "sticker") {
      trackEvent("sticker-scan", state.campus.name, name);
      record("action", { name: "sticker-scan", detail: name });
    } else trackEvent("embed-open", state.campus.name, name);
    if (!isSaved(item)) {
      $(".detail-head")?.insertAdjacentHTML("afterend", `<div class="sticker-welcome">${icon("star")}<p><b>${params.get("ref") === "sticker" ? `Welcome from ${h(name)}!` : `Heading to ${h(name)}?`}</b><span class="muted small">Save it to Your spots to find it in one tap next time.</span></p>
        <button class="btn btn-gold btn-small" type="button" data-action="save-spot">Save</button></div>`);
    }
  }
}

function shareDialog() {
  let dialog = document.getElementById("share-dialog");
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.id = "share-dialog";
  dialog.className = "sheet-dialog share-dialog";
  dialog.setAttribute("aria-labelledby", "share-title");
  document.body.append(dialog);
  dialog.addEventListener("change", async event => {
    const opts = state.shareOpts;
    const t = event.target;
    if (t.name === "share-mode") opts.mode = t.value;
    if (t.dataset.share === "sf") opts.stepFree = t.checked;
    if (t.dataset.share === "here") {
      opts.fromHere = t.checked;
      if (t.checked && !state.userPosition) {
        drawShare("Finding where you are…");
        try { await locate(); } catch { opts.fromHere = false; return drawShare("Location is off for this site, so the link starts wherever each person is."); }
      }
    }
    drawShare();
  });
  dialog.addEventListener("click", async event => {
    const act = event.target.closest("[data-share-act]")?.dataset.shareAct;
    if (!act) return;
    const { url, item } = state.shareOpts;
    const status = dialog.querySelector(".share-status");
    if (act === "close") { dialog.close(); return; }
    if (act === "copy") {
      try { await navigator.clipboard.writeText(url); status.textContent = "Link copied."; }
      catch { const input = dialog.querySelector("#share-link"); input.focus(); input.select(); status.textContent = "Select the link and copy it."; }
      trackEvent("share-link", state.campus.name, "copy");
    }
    if (act === "share") {
      try { await navigator.share({ title: `Directions to ${item.name}`, text: `Directions to ${item.name} at ${state.campus.name}`, url }); trackEvent("share-link", state.campus.name, "share"); } catch { /* closed */ }
    }
    if (act === "embed-copy") {
      const code = dialog.querySelector("#embed-code");
      try { await navigator.clipboard.writeText(code.value); status.textContent = "Embed code copied. Paste it into the page's HTML."; }
      catch { code.focus(); code.select(); status.textContent = "Select the code and copy it."; }
      trackEvent("embed-make", state.campus.name, item.name);
      return;
    }
    if (act === "embed-preview") {
      const box = dialog.querySelector(".embed-preview"), btn = dialog.querySelector('[data-share-act="embed-preview"]');
      const open = box.hidden;
      box.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
      btn.textContent = open ? "Hide preview" : "Preview";
      box.innerHTML = open ? embedCode(item) : "";
      return;
    }
    if (act === "sticker-find" || act === "sticker-on") {
      const variant = act === "sticker-on" ? "on" : "find";
      const link = `${directionsLink(item, { mode: "walk" })}&ref=sticker`;
      const blob = await stickerPNG(link, { variant, business: item.name, campus: state.campus.name, campusColor: state.campus.theme || "#7a1f2b" });
      const file = `gradway-sticker-${String(item.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "place"}.png`;
      const preview = dialog.querySelector(".sticker-preview");
      if (preview._url) URL.revokeObjectURL(preview._url);
      preview._url = URL.createObjectURL(blob);
      preview._blob = blob; preview._file = file;
      preview.hidden = false;
      preview.innerHTML = `<img src="${preview._url}" alt="${variant === "on" ? "We're on GradWay" : "Find us on GradWay"} sticker for ${h(item.name)}, with a QR code">
        <div class="share-actions"><button type="button" class="btn btn-gold" data-share-act="sticker-save">Save sticker</button>
        ${navigator.canShare?.({ files: [new File([blob], file, { type: "image/png" })] }) ? `<button type="button" class="btn btn-glass" data-share-act="sticker-share">Share…</button>` : ""}</div>
        <p class="muted small">Print it 4 inches (10 cm) wide as a die-cut vinyl sticker. For the inside of a window, ask the print shop for a front-adhesive (window cling) sticker so it reads from outside.</p>`;
      trackEvent("sticker-make", state.campus.name, variant);
      return;
    }
    if (act === "sticker-save" || act === "sticker-share") {
      const preview = dialog.querySelector(".sticker-preview");
      if (!preview._blob) return;
      if (act === "sticker-share") {
        try { await navigator.share({ files: [new File([preview._blob], preview._file, { type: "image/png" })], title: `${item.name} on GradWay` }); } catch { /* closed */ }
        return;
      }
      const a = document.createElement("a");
      a.href = preview._url; a.download = preview._file;
      document.body.append(a); a.click(); a.remove();
      return;
    }
    if (act === "png") {
      const mode = { walk: "Walking", bike: "Biking", drive: "Driving" }[state.shareOpts?.mode] || "";
      const blob = await qrCardPNG(url, { destination: item.name, campus: state.campus.name, mode, campusColor: state.campus.theme || "#7a1f2b" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `gradway-directions-${String(item.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "place"}.png`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      status.textContent = "QR code saved. Print it at least 2 inches (5 cm) wide.";
      trackEvent("share-link", state.campus.name, "qr");
    }
  });
  return dialog;
}

function drawShare(message = "") {
  const dialog = shareDialog();
  const opts = state.shareOpts;
  const { item, mode, stepFree, fromHere } = opts;
  const from = fromHere && state.userPosition ? { ...state.userPosition, name: "this sign" } : null;
  opts.url = directionsLink(item, { mode, stepFree, from });
  const modes = [["walk", "Walk", "walk"], ["bike", "Bike", "bike"], ["drive", "Drive", "car"]];
  dialog.innerHTML = `
    <div class="dialog-head"><h2 id="share-title" class="dialog-title">Share directions</h2>
      <button type="button" class="icon-btn subtle" data-share-act="close" aria-label="Close" autofocus>${icon("close")}</button></div>
    <p class="muted share-to">To <b>${h(item.name)}</b>, ${h(state.campus.name)}</p>
    <fieldset class="share-modes"><legend class="sr-only">How they'll travel</legend>
      ${modes.map(([value, label, ic]) => `<label class="share-mode ${mode === value ? "is-on" : ""}" data-travel-look="${value}"><input type="radio" name="share-mode" value="${value}" ${mode === value ? "checked" : ""}>${icon(ic)}<span>${label}</span></label>`).join("")}
    </fieldset>
    <label class="share-check"><input type="checkbox" data-share="sf" ${stepFree && mode === "walk" ? "checked" : ""} ${mode === "walk" ? "" : "disabled"}><span><b>Step-free route</b><span class="muted small">Avoids stairs where the map knows how</span></span></label>
    <label class="share-check"><input type="checkbox" data-share="here" ${fromHere ? "checked" : ""}><span><b>Start from where I am now</b><span class="muted small">For a sign or a door: everyone who scans the code gets directions from this spot</span></span></label>
    <div class="share-qr">${qrSVG(opts.url, { label: `QR code with directions to ${item.name}` })}</div>
    <label class="share-link-label" for="share-link">Link</label>
    <input id="share-link" class="share-link" readonly value="${h(opts.url)}">
    <div class="share-actions">
      <button type="button" class="btn btn-gold" data-share-act="copy">${icon("share")} Copy link</button>
      ${navigator.share ? `<button type="button" class="btn btn-glass" data-share-act="share">Share…</button>` : ""}
      <button type="button" class="btn btn-glass" data-share-act="png">Save QR code</button>
    </div>
    <p class="muted small share-status" role="status" aria-live="polite">${h(message)}</p>
    ${item.unnamed ? "" : `<section class="share-sticker" aria-labelledby="sticker-title">
      <p class="eyebrow" id="sticker-title">For businesses</p>
      <p class="muted small">A round sticker for a window or counter. Scanning it opens ${h(item.name)} in GradWay and offers to save it.</p>
      <div class="share-actions">
        <button type="button" class="btn btn-glass" data-share-act="sticker-find">${icon("tag")} “Find us on GradWay”</button>
        <button type="button" class="btn btn-glass" data-share-act="sticker-on">${icon("tag")} “We're on GradWay”</button>
      </div>
      <div class="sticker-preview" hidden></div>
    </section>
    <section class="share-sticker share-embed" aria-labelledby="embed-title">
      <p class="eyebrow" id="embed-title">Put this map on a website</p>
      <p class="muted small">For an event page, a club or business website: paste this code where the map should go. Visitors get a map of ${h(item.name)} and a button for walking directions in GradWay.</p>
      <textarea id="embed-code" class="share-link embed-code" readonly rows="3" aria-label="Embed code">${h(embedCode(item))}</textarea>
      <div class="share-actions">
        <button type="button" class="btn btn-gold" data-share-act="embed-copy">${icon("share")} Copy embed code</button>
        <button type="button" class="btn btn-glass" data-share-act="embed-preview" aria-expanded="false">Preview</button>
      </div>
      <div class="embed-preview" hidden></div>
    </section>`}`;
  if (!dialog.open) dialog.showModal();
}

/** Laptop only: when the map has no search, offer the next class and a few buildings. */
function showIdlePanel() {
  if (!desktop.matches || !state.campus) return;
  const campus = state.campus;
  const next = nextClass();
  const picks = campus.buildings.slice(0, 6);
  const start = next.walk ? `
    <a class="idle-next" href="${next.href}">
      <span class="walk-glyph">${icon("walk")}</span>
      <span><span class="eyebrow">${h(next.eyebrow)}</span><span class="next-text">${h(next.text)}</span></span>
      ${icon("chevronRight", "row-chevron")}
    </a>` : "";
  sheet.hidden = false;
  sheet.innerHTML = `
    <div class="idle">
      <p class="eyebrow accent">Explore</p>
      <h2 class="detail-name">${h(campus.name)}</h2>
      <p class="muted small">Search above, pick a category, or start here.</p>
      ${start}
      ${picks.length ? `<p class="eyebrow idle-label">Buildings</p>
      <ol class="result-list">${picks.map(name => `
        <li><a class="result" href="#/map?q=${encodeURIComponent(name)}&exact=1">
          <span class="row-icon">${icon("building")}</span>
          <span class="result-text"><span class="result-name">${h(name)}</span></span>
          ${icon("pin", "row-chevron")}
        </a></li>`).join("")}</ol>
      ${campus.buildings.length > picks.length ? `<a class="muted small alt-maps" href="#/buildings">All ${campus.buildings.length} buildings</a>` : ""}` : ""}
    </div>`;
}

/** The line over the map. busy: a search is still running (spinner in the line, a moving bar under the search box). */
function showStatus(text, busy = false) {
  statusEl.textContent = text || "";
  statusEl.hidden = !text;
  statusEl.classList.toggle("is-busy", Boolean(busy && text));
  $("#map-search")?.classList.toggle("is-busy", Boolean(busy && text));
  statusEl.setAttribute("aria-busy", busy && text ? "true" : "false");
}

/** Placeholder rows in the results panel while the first results load. */
function showSearchingSheet(label) {
  sheet.hidden = false;
  expandSheet();
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="sheet-head"><p class="sheet-title">${h(label)}</p></div>
    <ol class="result-list is-loading" aria-hidden="true">${Array.from({ length: 4 }, (_, i) => `
      <li><div class="result"><span class="result-pin skeleton"></span><span class="result-text"><span class="skeleton-line" style="width:${[62, 48, 70, 54][i]}%"></span><span class="skeleton-line small" style="width:${[34, 40, 28, 36][i]}%"></span></span></div></li>`).join("")}</ol>`;
}

const normalizeName = s => String(s || "").toLowerCase().normalize("NFKD").replace(/['’`]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** A card over the map for searches that sound urgent or hard: emergency, crisis or support. */
function showNotice(kind) {
  const el = $("#map-notice");
  if (!el) return;
  const NOTICES = {
    emergency: { tone: "danger", title: "If this is an emergency, call 911 now.", body: "Hospitals and emergency rooms are on the map below.",
      actions: `<a class="btn btn-danger btn-small" href="tel:911">${icon("phone")} Call 911</a><button class="btn btn-glass btn-small" type="button" data-action="safety">${icon("help")} Safety &amp; Emergency</button>` },
    crisis: { tone: "care", title: "You don't have to go through this alone.", body: "Call or text 988 to reach the Suicide &amp; Crisis Lifeline, any time, free and confidential. If you're in danger right now, call 911.",
      actions: `<a class="btn btn-gold btn-small" href="tel:988">${icon("phone")} Call 988</a><a class="btn btn-glass btn-small" href="sms:988">Text 988</a><a class="btn btn-glass btn-small" href="tel:911">Call 911</a>` },
    assault: { tone: "care", title: "You're not alone, and it's not your fault.", body: "The National Sexual Assault Hotline is free and confidential, any time: 800-656-4673. Your campus Title IX office can help too. If you're in danger right now, call 911. Hospitals below can do an exam and keep evidence, even if you haven't decided to report.",
      actions: `<a class="btn btn-gold btn-small" href="tel:18006564673">${icon("phone")} Call 800-656-4673</a><a class="btn btn-glass btn-small" href="tel:911">Call 911</a><button class="btn btn-glass btn-small" type="button" data-action="safety">${icon("help")} Safety &amp; Emergency</button>` },
    support: { tone: "care", title: "It's okay to reach out.", body: "Your campus counseling center can help. You can also call or text 988 any time, day or night.",
      actions: `<a class="btn btn-glass btn-small" href="tel:988">${icon("phone")} Call or text 988</a><button class="btn btn-glass btn-small" type="button" data-action="safety">${icon("help")} Get help fast</button>` },
  };
  const n = NOTICES[kind];
  el.className = `map-notice glass is-${n.tone}`;
  el.innerHTML = `<button class="icon-btn subtle notice-close" type="button" data-action="close-notice" aria-label="Close">${icon("close")}</button>
    <p class="notice-title">${n.title}</p><p class="notice-body">${n.body}</p><div class="notice-actions">${n.actions}</div>`;
  el.hidden = false;
  placeNotice();
  if (!placeNotice.watching && window.ResizeObserver && $("#map-status")) {
    placeNotice.watching = true;
    new ResizeObserver(placeNotice).observe($("#map-status"));
  }
}
// Keep the notice just under the status pill, however many lines the status takes.
function placeNotice() {
  const el = $("#map-notice"), status = $("#map-status");
  if (!el || el.hidden || !status) return;
  const parent = el.offsetParent?.getBoundingClientRect().top || 0;
  const r = status.getBoundingClientRect();
  if (r.height) el.style.top = `${Math.round(r.bottom - parent + 10)}px`;
}
function hideNotice() { const el = $("#map-notice"); if (el) el.hidden = true; }

function resetSearch() {
  hideNotice();
  if (state.pressedSpot) { state.map?.dropPin(null); state.pressedSpot = null; }
  state.searchAbort?.abort();
  cancelRoute();
  state.results = [];
  state.selected = null;
  state.map?.clearPins();
  state.map?.limitToCampus();
  sheet.innerHTML = "";
  sheet.hidden = true;
  showStatus("");
}

const sheetPadding = () => ({ bottom: sheet.hidden ? 24 : Math.min(sheet.offsetHeight + 24, innerHeight * 0.6), top: desktop.matches ? 90 : 150 });

/** GradWayMapViewController.performSearch, then presentSearchResults. */
async function performSearch({ query, categoryKey, exact }) {
  const campus = state.campus;
  if (!campus.region) { showStatus("This campus doesn't have a map location yet."); return; }

  resetSearch();
  // The team's picks, taught words and parking rules: waited for briefly (and retried if they didn't load before).
  const ticket = state.searchTicket = (state.searchTicket || 0) + 1;
  await Promise.race([loadServerPicks(campus), new Promise(r => setTimeout(r, 1500))]);
  if (state.campus !== campus || ticket !== state.searchTicket) return; // a newer search started meanwhile
  // "MCCL 214", "Lee 101", "SWLM": a building code or a building with a room number opens that building.
  if (!categoryKey && !exact && query) {
    const hit = resolveBuilding(query, campus.buildings, await codeIndexFor(campus));
    if (parseRoute().params.get("q") !== query || state.campus !== campus) return; // the person moved on
    if (hit?.choices) { trackEvent("search-code", "choices"); showCodeChoices(hit); return; }
    if (hit?.building) {
      trackEvent("search-code", hit.how);
      const href = `#/map?q=${encodeURIComponent(hit.building)}&exact=1${hit.room ? `&room=${encodeURIComponent(hit.room)}` : ""}`;
      history.replaceState(null, "", href);
      state.room = hit.room ? { building: hit.building, room: hit.room } : null;
      state.lastSearchKey = `${campus.name}|${hit.building}|null|true||${hit.room || ""}`;
      searchInput.value = hit.room ? `${hit.building} ${hit.room}` : hit.building;
      return performSearch({ query: hit.building, exact: true });
    }
  }
  // Typed words that mean a kind of place ("coffee", "fitness", "where can I eat") search
  // that category, the same as its quick button, instead of matching names.
  // Problems ("headache", "flat tire", "locked out") search what helps, with a line saying why.
  // A campus building's own name always wins ("Physical Therapy Building", "Counseling Center").
  let understood = null, meaning = null;
  if (!categoryKey && !exact && query) {
    // Words taught for this campus come first (loaded above).
    const taught = taughtMeaning(campus, query);
    meaning = understand(query);
    if (taught && !meaning?.alert) meaning = taught;
    const q = normalizeName(query);
    const isBuilding = !taught && q.length > 2 && campus.buildings.some(b => normalizeName(b).includes(q));
    if (meaning?.alert === "crisis") {
      showNotice("crisis");
      showStatus("");
      trackEvent("search-support", "crisis");
      return;
    }
    if (meaning && isBuilding && !meaning.alert) meaning = null;
    // Keep search campus-friendly: profanity, slurs and adult places never search (and are never logged).
    // Help always comes first ("I was f***ing assaulted" still gets help), and so does a real building name.
    if (!meaning?.alert && !isBuilding && isBlockedQuery(query)) {
      showStatus("GradWay can't search for that. Try a building, food, coffee or parking.");
      trackEvent("search-blocked");
      return;
    }
    if (meaning?.alert) { showNotice(meaning.alert); trackEvent("search-support", meaning.alert); }
    if (meaning?.key) {
      understood = categoryKey = meaning.key;
      document.querySelectorAll("#map-chips .chip").forEach(chip => chip.classList.toggle("is-active", chip.dataset.cat === categoryKey));
      trackEvent("search-understood", categoryKey);
    }
  }
  const generation = ++state.searchGeneration;
  const controller = new AbortController();
  state.searchAbort = controller;
  if (categoryKey) trackEvent("category", categoryKey);
  const lookingFor = meaning?.reason ? `${meaning.reason}…` : categoryKey ? `Looking for ${CATEGORIES[categoryKey].label.toLowerCase()}…` : "Searching…";
  showStatus(lookingFor, true);
  if (!exact) showSearchingSheet(lookingFor);

  const present = (result, { partial = false } = {}) => {
    if (generation !== state.searchGeneration) return;
    const picks = curatedMatches(campus, categoryKey, query, { exact });
    if (picks.length) {
      const names = new Set(picks.map(p => normalizeName(p.name)));
      const items = [...picks, ...result.items.filter(i => !names.has(normalizeName(i.name)))];
      const onCampusNow = items.filter(i => isInsideCampus(i)).length;
      // A pick on campus means the search didn't come up empty, whatever the map had.
      result = { ...result, items, onCampus: onCampusNow, widenedFrom: onCampusNow ? null : result.widenedFrom };
    }
    // Parking: lots the GradWay team described that the map doesn't have (or names differently).
    if (categoryKey === "parking") {
      const extra = teamLots(parkingRulesFor(campus).lots).filter(l => !result.items.some(i => distanceMeters(i, l) < 60));
      if (extra.length) result = { ...result, items: [...result.items, ...extra], onCampus: (result.onCampus || 0) + extra.filter(l => isInsideCampus(l)).length };
    }
    const reference = distanceReference();
    let sorted = sortByDistance(result.items, reference);
    if (categoryKey) {
      const promos = sponsorsFor(campus).map(sponsorPlace).filter((p, i) => sponsorsFor(campus)[i].category === categoryKey);
      if (promos.length) {
        if (!partial) promos.forEach(p => trackEvent("sponsor-view", campus.name, p.name));
        const names = new Set(promos.map(p => p.name.toLowerCase()));
        sorted = [...sortByDistance(promos, reference), ...sorted.filter(i => !names.has(i.name.toLowerCase()))];
      }
    }
    // Keep what the person has open if more results arrive.
    const keepSelection = state.selected && sorted.some(i => i.id === state.selected.id);
    state.results = sorted;
    state.resultsCategory = categoryKey || null;
    state.map?.setPins(sorted, selectItem);

    if (exact) {
      // A campus pick that lists this name (or alias) is the building, whatever else the search turned up.
      const pick = sorted.find(i => i.curated);
      if (sorted.length) { showStatus(""); selectItem(pick || bestNameMatch(sorted, query), { zoomMeters: 1000 }); }
      else if (!partial) {
        // A building GradWay lists but the map can't place: same help as any empty search.
        showStatus("");
        state.map?.setRegion(regionAround(campus.region.center, 2500));
        showMapAppsFallback(categoryKey, query, null, { exact: true });
      }
      return;
    }

    const onCampus = result.onCampus;
    const nearbyCount = result.items.length - onCampus;
    if (nearbyCount > 0) state.map?.relaxLimits();
    const radius = result.radiusMiles || SEARCH_RADIUS_MILES;
    const status = partial ? `${onCampus} on campus · finding more nearby…`
      : result.widenedFrom && sorted.length ? `Nothing within ${result.widenedFrom} mi · ${sorted.length} within ${radius} mi`
      : !sorted.length ? (categoryKey ? `No ${CATEGORIES[categoryKey].label.toLowerCase()} found within ${radius} mi` : `Nothing found within ${radius} mi`)
      : !onCampus && nearbyCount ? `Nothing on campus · ${nearbyCount} within ${radius} mi`
      : nearbyCount ? `${onCampus} on campus · ${nearbyCount} nearby`
      : `${desktop.matches ? "Zoom" : "Pinch"} to explore, or pick from the list`;
    // Partial matches: say what was searched instead ("Closest match for “barnes and noble”").
    const closest = result.closestTo && sorted.length && !partial ? `No exact match · closest results for “${result.closestTo}”` : "";
    showStatus(closest || (meaning?.reason && sorted.length && !partial ? `${meaning.reason} · ${sorted.length} found` : status), partial);

    if (keepSelection) {
      state.map?.select(state.selected);
      // More results arrived after this place opened: give its card the way back to the list.
      if (sorted.length > 1 && !sheet.querySelector('[data-action="back-to-list"]')) {
        sheet.querySelector(".detail-titles")?.insertAdjacentHTML("beforebegin", `<button class="icon-btn subtle" data-action="back-to-list" aria-label="Back to the list">${icon("chevronLeft")}</button>`);
      }
      return;
    }
    if (!sorted.length) {
      state.map?.setRegion(regionAround(campus.region.center, 2500));
      if (!partial) showMapAppsFallback(categoryKey, query, radius);
      return;
    }
    // Only one result and the search is done: open it. While more may still come, show the list (it fills in).
    if (sorted.length === 1 && !partial) { selectItem(sorted[0], { zoomMeters: 1000 }); return; }
    showResultsList();
    // Frame campus results when there are some; otherwise the nearest few off campus.
    const focus = onCampus ? sorted.filter(i => isInsideCampus(i)) : sorted.slice(0, 6);
    if (focus.length > 1) state.map?.fitItems(focus, sheetPadding());
    else state.map?.setRegion(regionAround(focus[0] || campus.region.center, 2200), sheetPadding());
  };

  // Campus picks are already on the phone: show them now instead of after the live map search (which can take a while).
  const empty = { items: [], onCampus: 0 };
  if (query && !categoryKey && curatedMatches(campus, null, query, { exact: true }).length) {
    // A pick with exactly this name (or alias) is the building, so there's nothing to wait for.
    controller.abort();
    present(empty);
    if (!exact) record("search", { kind: "name", category: null, results: 1, query: null });
    return;
  }
  if (exact && !categoryKey && knownMissing(campus, query)) { controller.abort(); present(empty); return; } // straight to "not on the map yet"
  if (curatedMatches(campus, categoryKey, query, { exact }).length) present(empty, { partial: true });

  try {
    const result = await runSearch(config, {
      query, categoryKey, campusRegion: campus.region, isExactLookup: exact, signal: controller.signal,
      near: state.userPosition && Date.now() - (state.userPositionAt || 0) < 30 * 60_000 ? state.userPosition : null,
      onPartial: partial => present(partial, { partial: true })
    });
    present(result);
    if (!exact) record("search", {
      kind: categoryKey ? "category" : "name", category: categoryKey || null, results: result.items.length,
      query: !categoryKey && !result.items.length ? String(query).trim().toLowerCase().slice(0, 40) : null
    });
  } catch (error) {
    if (error?.name === "AbortError" || generation !== state.searchGeneration) return;
    console.warn("GradWay search:", error);
    if (!state.results.length) { showStatus("Search isn't responding right now. Try again in a moment."); showMapAppsFallback(categoryKey, query, null); }
    else showStatus("Showing campus results · nearby places didn't load");
  }
}

function isInsideCampus(item) {
  const r = state.campus?.region;
  if (!r) return false;
  return Math.abs(item.lat - r.center.lat) <= r.latDelta / 2 && Math.abs(item.lng - r.center.lng) <= r.lngDelta / 2;
}

const FAR_FROM_CAMPUS_METERS = 25 * 1609.34;

/** True when we know where the person is and they're within 25 miles of campus. */
/** A route is on screen for this place: near campus, or one the person asked for (a far-away start, a shared link). */
const routeShowing = item => Boolean(item) && (nearCampus() || state.routedItem === item || state.linkStart?.item === item);

function nearCampus() {
  const center = state.campus?.region?.center;
  return Boolean(state.userPosition && center && distanceMeters(state.userPosition, center) <= FAR_FROM_CAMPUS_METERS);
}

/** Where distances are measured from: the person on or near campus, otherwise the campus center. */
const distanceReference = () => (nearCampus() ? state.userPosition : state.campus.region.center);

/** "about 6 min drive" from a straight-line distance (paths and roads add about 30%). */
function estimateText(meters, mode) {
  if (mode === "drive") return `about ${Math.max(1, Math.round(meters * 1.3 / 11 / 60))} min drive`;
  if (mode === "bike") return `about ${Math.max(1, Math.round(meters * 1.3 / 4.5 / 60))} min by bike`;
  return `about ${walkMinutes(meters)} min walk`;
}

// Named campus buildings from the weekly campus prefetch, for "next to Lee Hall".
let landmarks = { campus: null, list: [] };
function loadLandmarks() {
  const campus = state.campus;
  if (!campus?.region || landmarks.campus === campus.name) return Promise.resolve(landmarks.list);
  return prefetchCampus(config, campus.region, campus.slug).then(data => {
    landmarks = { campus: campus.name, list: (data?.landmarks || []).filter(l => l.name && Number.isFinite(l.lat)) };
    return landmarks.list;
  }).catch(() => []);
}

/** "next to Lee Hall": the closest other named building within 150 m. */
function nearbyLandmark(item) {
  if (landmarks.campus !== state.campus?.name) return null;
  let best = null, bestMeters = Infinity;
  for (const l of landmarks.list) {
    if (sameBuilding(l.name, item.name)) continue;
    const m = distanceMeters(l, item);
    if (m < 12 || m >= bestMeters) continue; // under 12 m is the same place under another name
    best = l; bestMeters = m;
  }
  if (!best || bestMeters > 150) return null;
  return `${bestMeters < 60 ? "next to" : "near"} ${best.name}`;
}

/** A class of theirs that meets in this building: the next meeting, today first. */
function classHere(item) {
  if (isVisitor() || !item?.name) return null;
  const now = new Date();
  const today = now.getDay(), nowMinutes = now.getHours() * 60 + now.getMinutes();
  let best = null;
  for (const cls of store.classes) {
    if (!cls.building || !sameBuilding(cls.building, item.name)) continue;
    const [hh, mm] = cls.time.split(":").map(Number);
    for (const day of cls.days) {
      const ahead = (day - today + 7) % 7 || (hh * 60 + mm > nowMinutes ? 0 : 7);
      const score = ahead * 1440 + hh * 60 + mm;
      if (!best || score < best.score) best = { cls, ahead, day, score };
    }
  }
  return best;
}

/**
 * The line under the travel modes before a route is on the map. It never measures from the
 * campus center (nobody stands there):
 *  - their own location when GradWay knows it: "0.3 mi away · about 7 min walk"
 *  - one of their classes meets here: "Your 9:00 AM CHEM 1213 is here"
 *  - on campus: "On campus · next to Lee Hall"
 *  - off campus: "2.3 mi from campus · about 6 min drive" (driving time once it's too far to walk comfortably)
 */
function placeLine(item) {
  const mode = travelMode();
  if (nearCampus()) {
    const meters = distanceMeters(item, state.userPosition);
    return { icon: MODE_ICONS[mode], text: `${formatDistance(meters)} away · ${estimateText(meters, mode)}` };
  }
  const meeting = classHere(item);
  if (meeting) {
    const when = meeting.ahead === 0 ? formatTime(meeting.cls.time) : `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][meeting.day]} ${formatTime(meeting.cls.time)}`;
    return { icon: "calendar", text: meeting.ahead === 0 ? `Your ${when} ${meeting.cls.name} is here` : `Your ${meeting.cls.name} class meets here · ${when}` };
  }
  if (isInsideCampus(item)) {
    const near = nearbyLandmark(item);
    return { icon: "building", text: near ? `On campus · ${near}` : "On campus" };
  }
  const meters = distanceMeters(item, state.campus.region.center);
  const shown = mode === "walk" && meters > 2400 ? "drive" : mode; // past 1.5 miles, walking time isn't the useful number
  return { icon: MODE_ICONS[shown], text: `${formatDistance(meters)} from campus · ${estimateText(meters, shown)}` };
}

/** Shows placeLine until a route replaces it (and refreshes it when the mode changes or buildings load). */
function showPlaceLine(item) {
  const line = document.querySelector("#route-line");
  if (!line || state.selected !== item) return;
  if (line.dataset.kind === "route") return;
  const { icon: glyph, text } = placeLine(item);
  line.dataset.kind = "place";
  line.classList.remove("is-eta");
  line.querySelector(".route-text").textContent = text;
  const holder = line.querySelector(".route-icon");
  holder.innerHTML = icon(glyph);
  holder.className = `route-icon is-${MODE_ICONS[travelMode()] === glyph ? travelMode() : "place"}`;
}

/** The route button's words: "See walking route", with how far away the person is when they're off campus. */
function routeButtonLabel() {
  const mode = travelMode();
  const verb = { drive: "driving", bike: "biking", walk: "walking" }[mode];
  if (state.userPosition && !nearCampus()) {
    const target = state.selected || state.campus.region.center;
    const straight = distanceMeters(state.userPosition, target);
    const away = formatDistance(distanceMeters(state.userPosition, state.campus.region.center));
    // The same rule requestRoute uses: too far to walk or bike goes as a drive. The button stays one line
    // ("See driving route · 244 mi"); the route card then says why ("Too far to bike, so here's the drive").
    if ((mode === "walk" && straight > MAX_WALK_METERS) || (mode === "bike" && straight > MAX_BIKE_METERS)) {
      return `See driving route · ${away}`;
    }
    return `See ${verb} route · ${away}`;
  }
  return `See ${verb} route`;
}

/**
 * The button that leaves for Apple or Google Maps. It is secondary (and names the app) until GradWay
 * has nothing better to offer: GradWay's own route comes first, then Start for walking and biking.
 * It becomes the gold button only for a driving route on the map (GradWay doesn't drive turn by turn)
 * or when no route could be found.
 */
function setMapsButton(primary) {
  const button = document.querySelector(".directions-btn");
  if (!button) return;
  const app = isIOS ? "Apple Maps" : "Google Maps";
  button.classList.toggle("btn-gold", primary);
  button.classList.toggle("btn-glass", !primary);
  button.closest(".detail-actions")?.classList.toggle("is-compact", !primary);
  button.innerHTML = primary
    ? `${icon(isIOS ? "apple" : "pin")} ${travelMode() === "drive" ? `Drive with ${app}` : `Directions in ${app}`}`
    : `${icon(isIOS ? "apple" : "pin")} ${app}`;
}

/** Nothing on GradWay's map: hand off to Google Maps or Apple Maps, which know more small-town places. */
function showMapAppsFallback(categoryKey, query, radius, { exact = false } = {}) {
  const campus = state.campus;
  if (!campus) return;
  const words = categoryKey ? (categoryKey === "food" ? "restaurants" : CATEGORIES[categoryKey]?.query || CATEGORIES[categoryKey]?.label.toLowerCase()) : String(query || "").trim();
  if (!words) return;
  const { lat, lng } = campus.region.center;
  const q = encodeURIComponent(words);
  const google = `<a class="btn ${isIOS ? "btn-glass" : "btn-gold"}" href="https://www.google.com/maps/search/${q}/@${lat.toFixed(5)},${lng.toFixed(5)},14z" target="_blank" rel="noopener" data-maps-fallback="google">${icon("search")} Search Google Maps</a>`;
  const apple = `<a class="btn ${isIOS ? "btn-gold" : "btn-glass"}" href="https://maps.apple.com/?q=${q}&sll=${lat.toFixed(5)},${lng.toFixed(5)}" target="_blank" rel="noopener" data-maps-fallback="apple">${icon("search")} Search Apple Maps</a>`;
  sheet.hidden = false;
  expandSheet();
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="sheet-head"><p class="sheet-title">Not on GradWay's map yet</p>
      <button class="icon-btn subtle sheet-min" data-action="toggle-sheet" aria-label="Minimize">${icon("chevronDown")}</button></div>
    <div class="maps-fallback">
      <p class="muted">${exact ? `GradWay can't place “${h(words)}” on the ${h(campus.name)} map yet.` : radius ? `GradWay's map doesn't show ${h(categoryKey ? CATEGORIES[categoryKey].label.toLowerCase() : `“${words}”`)} within ${radius} miles of ${h(campus.name)}.` : "GradWay's search isn't answering right now."} ${exact ? "These map apps may know where it is:" : "These map apps may know more nearby:"}</p>
      <div class="maps-fallback-actions">${isIOS ? apple + google : google + apple}</div>
      ${config.picksURL ? `<div class="suggest-cta"><p class="muted small">Know a spot that's missing? Tell us and we'll add it for everyone.</p>
        <button class="btn btn-glass btn-small" type="button" data-action="suggest-place" data-query="${h(categoryKey ? "" : words)}" data-category="${h(categoryKey || (exact ? "academic" : ""))}">${icon("plus")} Suggest a place</button></div>`
        : `<p class="muted small">Know a spot that's missing? <a href="${h(config.feedbackURL)}" target="_blank" rel="noopener">Tell us</a> and we'll add it.</p>`}
    </div>`;
  trackEvent("maps-fallback", campus.name, categoryKey || (exact ? "building" : "query"));
}

// MARK: - Suggest a place
// Students send a missing place (name, kind, where). It shows on GradWay only after the team approves it on places-admin.html.

const SUGGEST_KINDS = [["academic", "Academic building"], ["food", "Food"], ["coffee", "Coffee"], ["library", "Library or study spot"], ["books", "Bookstore"], ["atm", "ATM"],
  ["parking", "Parking"], ["gym", "Gym"], ["pharmacy", "Pharmacy"], ["health", "Health clinic"], ["restroom", "Restroom"], ["printing", "Printing"],
  ["groceries", "Groceries"], ["gas", "Gas station"], ["laundry", "Laundry"], ["other", "Something else"]];
const SUGGEST_MAX_MILES = 15;

function showSuggestForm({ query = "", category = "" } = {}) {
  const draft = state.suggest = { query, name: state.suggest?.name ?? query, category: category || state.suggest?.category || "", spot: state.suggest?.spot || null, note: state.suggest?.note || "" };
  sheet.hidden = false;
  expandSheet();
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="sheet-head"><p class="sheet-title">Suggest a place</p>
      <button class="icon-btn subtle sheet-min" data-action="toggle-sheet" aria-label="Minimize">${icon("chevronDown")}</button></div>
    <div class="suggest-form">
      <label class="field"><span>Name</span><input id="sg-name" maxlength="80" autocomplete="off" value="${h(draft.name)}" placeholder="Mama's Kitchen"></label>
      <label class="field"><span>What is it?</span><select id="sg-kind"><option value="">Choose one</option>
        ${SUGGEST_KINDS.map(([k, label]) => `<option value="${k}" ${draft.category === k ? "selected" : ""}>${label}</option>`).join("")}</select></label>
      <div class="field"><span>Where is it?</span>
        <div class="suggest-where">
          <button class="btn btn-glass btn-small" type="button" data-action="suggest-here">${icon("locate")} I'm there now</button>
          <button class="btn btn-glass btn-small" type="button" data-action="suggest-pick">${icon("pin")} Point to it on the map</button>
        </div>
        <p class="muted small suggest-spot" id="sg-spot" role="status">${draft.spot ? `${icon("checkmark")} Spot set · ${formatDistance(distanceMeters(state.campus.region.center, draft.spot))} from the middle of campus` : ""}</p></div>
      <label class="field"><span>Anything that helps us find it <em>optional</em></span><textarea id="sg-note" rows="2" maxlength="200" placeholder="Inside the student union, 2nd floor">${h(draft.note)}</textarea></label>
      <button class="btn btn-gold" type="button" data-action="suggest-send">Send suggestion</button>
      <p class="muted small" id="sg-status" role="status">We check every suggestion before it shows up on GradWay. Nothing about you is sent.</p>
    </div>`;
  ["sg-name", "sg-note"].forEach(id => $(`#${id}`).addEventListener("input", e => { state.suggest[id === "sg-name" ? "name" : "note"] = e.target.value; }));
  $("#sg-kind").addEventListener("change", e => { state.suggest.category = e.target.value; });
  trackEvent("suggest-open", state.campus.name);
}

function setSuggestSpot(spot, how) {
  const miles = distanceMeters(state.campus.region.center, spot) / 1609.34;
  if (miles > SUGGEST_MAX_MILES) {
    const el = $("#sg-spot") || $("#sg-status");
    if (el) el.innerHTML = `That spot is ${Math.round(miles)} miles from ${h(state.campus.name)}. GradWay only adds places within ${SUGGEST_MAX_MILES} miles.`;
    return;
  }
  state.suggest.spot = { lat: +spot.lat.toFixed(6), lng: +spot.lng.toFixed(6), how };
  showSuggestForm({ query: state.suggest.query });
}

async function suggestHere(button) {
  button.disabled = true;
  const el = $("#sg-spot");
  if (el) el.textContent = "Finding where you are…";
  try { setSuggestSpot(await locate(), "here"); }
  catch { if (el) el.textContent = "Location isn't available. Point to the place on the map instead."; button.disabled = false; }
}

/** Point to the place: the sheet steps aside, a pin stays in the middle of the map, and "Use this spot" sets it. */
function startSuggestPick() {
  collapseSheet();
  sheet.hidden = true;
  if (state.suggest?.spot) state.map?.flyTo(state.suggest.spot, 17.5);
  else if (state.map?.map) state.map.map.easeTo({ zoom: Math.max(state.map.map.getZoom(), 16.5) });
  $("#suggest-picker")?.remove();
  mapPane.insertAdjacentHTML("beforeend", `
    <div class="suggest-picker" id="suggest-picker">
      <span class="suggest-crosshair" aria-hidden="true">${icon("pin")}</span>
      <div class="suggest-picker-bar card glass" role="dialog" aria-label="Point to the place">
        <p><b>Move the map</b> until the pin is on the place.</p>
        <div class="suggest-picker-actions"><button class="btn btn-glass btn-small" type="button" data-action="suggest-pick-cancel">Cancel</button>
          <button class="btn btn-gold btn-small" type="button" data-action="suggest-pick-use">Use this spot</button></div>
      </div>
    </div>`);
  $("#suggest-picker .btn-gold").focus();
}

function endSuggestPick(use) {
  const center = state.map?.map?.getCenter?.();
  if (use) { state.map?.dropPin(null); state.pressedSpot = null; }
  $("#suggest-picker")?.remove();
  showSuggestForm({ query: state.suggest?.query });
  if (use && center) setSuggestSpot({ lat: center.lat, lng: center.lng }, "map");
}

async function sendSuggestion(button) {
  const d = state.suggest || {};
  const status = $("#sg-status");
  const name = String(d.name || "").trim(), note = String(d.note || "").trim();
  const say = text => { status.innerHTML = text; status.classList.add("warn"); };
  if (name.length < 2) return say("Add the place's name.");
  if (!d.category) return say("Choose what kind of place it is.");
  if (!d.spot) return say("Show us where it is: tap <b>I'm there now</b> or <b>Point to it on the map</b>.");
  if (isBlockedQuery(name) || isBlockedQuery(note)) return say("Let's keep it campus-friendly. Try different words.");
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    const response = await fetch(`${String(config.picksURL).replace(/\/$/, "")}/places/suggest`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ campus: state.campus.name, name, category: d.category, lat: d.spot.lat, lng: d.spot.lng, note, query: d.query || null }) });
    const out = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(out.error || "Couldn't send it right now. Try again in a minute.");
    state.suggest = null;
    state.map?.dropPin(null); state.pressedSpot = null;
    trackEvent("suggest-sent", state.campus.name, d.category);
    sheet.innerHTML = `${sheetHandle()}
      <div class="sheet-head"><p class="sheet-title">Thanks!</p>
        <button class="icon-btn subtle sheet-min" data-action="toggle-sheet" aria-label="Minimize">${icon("chevronDown")}</button></div>
      <div class="suggest-done"><span class="suggest-done-icon">${icon("checkmark")}</span>
        <p><b>${h(name)}</b> is on its way to the GradWay team. Once it's checked, it shows up for everyone at ${h(state.campus.name)}.</p></div>`;
  } catch (error) {
    button.disabled = false;
    button.textContent = "Send suggestion";
    say(h(error.message));
  }
}

// MARK: - Parking by permit

function parkingRulesFor(campus = state.campus) {
  const p = state.campusParking?.[campus?.name];
  const rules = p?.rules ? { ...p.rules, tz: p.rules.tz || parkingNow(campus?.name)?.tz } : null;
  return { rules, lots: p?.lots || [] };
}
function permitsFor(campus = state.campus) { return parkingRulesFor(campus).rules?.permits?.length ? parkingRulesFor(campus).rules.permits : COMMON_PERMITS; }
function myPermit(campus = state.campus) { return store.permits?.[campus?.name] || null; }
function permitName(id, campus = state.campus) { return id === VISITOR ? "No permit" : permitsFor(campus).find(p => p.id === id)?.name || "Permit"; }
/** Can the student's permit park here now? Null when they haven't picked one or it isn't a lot. */
function permitStatus(item) {
  const permitId = myPermit();
  if (!permitId || !isParkingPlace(item)) return null;
  const { rules, lots } = parkingRulesFor();
  return lotStatus(item, { rules, lots, permitId });
}
const PERMIT_ICONS = { yes: "checkmark", later: "clock", no: "close", visitor: "parking", unknown: "info" };
function permitBadge(status, { block = false } = {}) {
  if (!status) return "";
  return `<span class="permit-${status.state}${block ? " permit-line" : ""}">${icon(PERMIT_ICONS[status.state] || "info")} ${h(status.text)}</span>`;
}
function openPermitChooser() {
  const current = myPermit();
  const { rules } = parkingRulesFor();
  const dialog = $("#report-dialog");
  $("#report-title").textContent = "Your parking permit";
  $("#report-body").innerHTML = `
    <form class="report-form" id="permit-form">
      <p class="muted">GradWay shows which lots it works in right now${rules ? "" : ". Until your campus's lot rules are added, lots are labeled from their names, so always check the signs"}.</p>
      <fieldset class="report-choices"><legend class="sr-only">Your permit</legend>
        ${[...permitsFor().map(p => [p.id, p.name]), [VISITOR, "No permit (visitor)"]].map(([id, name]) =>
          `<label class="report-choice"><input type="radio" name="permit" value="${h(id)}" ${current === id ? "checked" : ""}> <span>${h(name)}</span></label>`).join("")}
      </fieldset>
      ${rules?.source ? `<a class="muted small alt-maps" href="${h(rules.source)}" target="_blank" rel="noopener">Your campus's parking rules</a>` : ""}
      <button class="btn btn-gold btn-block" type="submit">Save</button>
      ${current ? `<button class="link-btn muted small" type="button" data-clear-permit>Don't use a permit filter</button>` : ""}
    </form>`;
  const form = $("#permit-form");
  const done = id => {
    const all = { ...store.permits };
    if (id) all[state.campus.name] = id; else delete all[state.campus.name];
    store.permits = all;
    trackEvent("permit", id || "cleared");
    dialog.close();
    $("#report-title").textContent = "Is something wrong?";
    if (state.selected) selectItem(state.selected); else if (state.results.length) showResultsList();
  };
  form.addEventListener("submit", event => { event.preventDefault(); if (form.permit.value) done(form.permit.value); });
  form.querySelector("[data-clear-permit]")?.addEventListener("click", () => done(null));
  dialog.addEventListener("close", () => { $("#report-title").textContent = "Is something wrong?"; }, { once: true });
  dialog.showModal();
}

function showResultsList() {
  let items = state.results;
  // "Open now": offered when enough places in the list say when they're open.
  const withHours = state.results.filter(item => placeStatus(item)).length;
  // Food and drink lists always offer it: "is it open?" is the first question for those.
  const foodList = FOOD_CATEGORIES.has(state.resultsCategory);
  const canFilterOpen = (foodList || withHours >= 3) && !state.results.some(isParkingPlace);
  const openOnly = canFilterOpen && state.openNowOnly;
  if (openOnly) items = items.filter(item => placeStatus(item)?.open);
  if (canFilterOpen && (openOnly || state.pinsFiltered)) { state.map?.setPins(items, selectItem); state.pinsFiltered = openOnly; }
  // Sorting: nearest to the person or to campus, open places first, or A–Z. Distances shown match the choice.
  const sortChoices = [state.userPosition && ["you", "Nearest to you"], ["campus", "Nearest to campus"], canFilterOpen && ["open", "Open first"], ["name", "A–Z"]].filter(Boolean);
  const saved = store.listSort;
  const sortBy = sortChoices.some(([v]) => v === saved) ? saved : nearCampus() ? "you" : "campus";
  const from = sortBy === "you" || (sortBy !== "campus" && nearCampus()) ? state.userPosition : state.campus.region.center;
  const dist = new Map(items.map(item => [item, distanceMeters(from, item)]));
  // Parking: which lots the student's permit works in right now, those first.
  const parkingList = items.length && items.filter(isParkingPlace).length >= items.length / 2;
  const statuses = new Map(parkingList ? items.map(item => [item, permitStatus(item)]) : []);
  const permitSort = parkingList && myPermit();
  if (permitSort) items = [...items].sort((a, b) => (statuses.get(a)?.rank ?? 3) - (statuses.get(b)?.rank ?? 3) || dist.get(a) - dist.get(b));
  else {
    const openRank = item => { const s = placeStatus(item); return !s ? 3 : s.open ? (s.soon ? 1 : 0) : 2; };
    const sponsored = items.filter(item => item.sponsored), rest = items.filter(item => !item.sponsored);
    rest.sort(sortBy === "name" ? (a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base", numeric: true })
      : sortBy === "open" ? (a, b) => openRank(a) - openRank(b) || dist.get(a) - dist.get(b)
      : (a, b) => dist.get(a) - dist.get(b));
    items = [...sponsored, ...rest]; // a sponsor's spot stays at the top, labeled Sponsored
  }
  sheet.hidden = false;
  expandSheet();
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="sheet-head"><p class="sheet-title">${openOnly ? `${items.length} open now` : `${items.length} places`}</p>
      <button class="icon-btn subtle sheet-min" data-action="toggle-sheet" aria-label="Minimize the list">${icon("chevronDown")}</button>
      <button class="icon-btn sheet-close" data-action="close-drawer" aria-label="Close the list">${icon("close")}</button></div>
    <div class="list-tools">
      ${canFilterOpen ? `<button type="button" class="open-filter" data-action="open-now" aria-pressed="${openOnly}">${icon("clock")} Open now</button>` : ""}
      ${permitSort ? `<p class="muted small">Where you can park first</p>`
        : `<label class="sort-pick"><span class="sr-only">Sort places</span><select data-list-sort>${sortChoices.map(([v, label]) => `<option value="${v}"${v === sortBy ? " selected" : ""}>${label}</option>`).join("")}</select>${icon("chevronDown")}</label>`}
    </div>
    ${parkingList ? `<button class="permit-chip" type="button" data-action="choose-permit">${icon("parking")} ${myPermit() ? `Your permit: <b>${h(permitName(myPermit()))}</b> · change` : "Choose your permit to see where you can park"}</button>` : ""}
    <ol class="result-list">${items.map(item => `
      <li><button class="result" data-result="${h(item.id)}">
        <span class="result-pin" aria-hidden="true"></span>
        <span class="result-text"><span class="result-name">${h(item.name)}</span>
        <span class="muted small">${item.sponsored ? `<span class="sponsored-tag">Sponsored</span> ` : item.curated && !item.auto ? `<span class="pick-tag">Campus pick</span> ` : ""}${h([item.sponsored ? item.offer : item.kind, formatDistance(dist.get(item) ?? item.distance)].filter(Boolean).join(" · "))}</span>
        ${resultExtras(item)}${permitBadge(statuses.get(item))}</span>
        ${icon("chevronRight", "row-chevron")}
      </button></li>`).join("")}</ol>
    ${openOnly ? `<p class="muted small open-foot">${items.length ? "" : "Nothing in this list is listed as open right now. "}${state.results.length - withHours ? `${state.results.length - withHours} place${state.results.length - withHours === 1 ? " doesn't" : "s don't"} list hours, so ${state.results.length - withHours === 1 ? "it's" : "they're"} hidden. ` : ""}<button class="link-btn" type="button" data-action="open-now">Show all</button></p>` : ""}
    ${config.picksURL ? `<p class="suggest-foot muted small">Missing a place? <button class="link-btn" type="button" data-action="suggest-place">Suggest one</button></p>` : ""}`;
  state.selected = null;
  state.map?.select(null);
}

const FOOD_CATEGORIES = new Set(["food", "coffee", "dessert", "bakery", "pizza", "burgers", "chicken", "mexican", "sandwich", "asian", "bbq", "breakfast", "drinks", "bar", "grocery"]);

/** The open status and up to two diet tags under a place's name in the list. */
function resultExtras(item) {
  const status = placeStatus(item);
  const diets = (item.info?.facts || []).filter(f => DIET_FACTS.has(f)).slice(0, 2);
  if (!status && !diets.length) return "";
  return `<span class="result-extra small">${status ? `<span>${openStateHTML(status)}</span>` : ""}${diets.map(f => `<span class="diet-tag">${h(FACT_LABELS[f].replace(" options", ""))}</span>`).join("")}</span>`;
}

function directionsURL(item, apple = isIOS, mode = travelMode()) {
  const at = `${item.lat},${item.lng}`;
  // A start the person picked goes along, so the maps app shows the same trip; otherwise it starts where they are.
  const start = state.linkStart && state.linkStart.item === state.selected && distanceMeters(state.linkStart, item) > 5 ? `${state.linkStart.lat},${state.linkStart.lng}` : "";
  if (apple) {
    // Apple's newer Maps links (iOS 18.4+) know cycling and "avoid stairs"; the classic link covers walk and drive everywhere.
    if (mode === "bike") return `https://maps.apple.com/directions?${start ? `source=${start}&` : ""}destination=${at}&mode=cycling`;
    if (mode === "walk" && store.stepFree) return `https://maps.apple.com/directions?${start ? `source=${start}&` : ""}destination=${at}&mode=walking&avoid=stairs`;
    return `https://maps.apple.com/?${start ? `saddr=${start}&` : ""}daddr=${at}&dirflg=${mode === "drive" ? "d" : "w"}`;
  }
  return `https://www.google.com/maps/dir/?api=1${start ? `&origin=${start}` : ""}&destination=${at}&travelmode=${{ drive: "driving", bike: "bicycling", walk: "walking" }[mode] || "walking"}`;
}

/** Waze (driving only). Opens the Waze app if it's installed, or waze.com. */
const wazeURL = item => `https://waze.com/ul?ll=${item.lat},${item.lng}&navigate=yes`;

/** The small links under Directions: the other map app, and Waze when driving. */
function altMapsLinks(item) {
  const other = `<a href="${directionsURL(item, !isIOS)}" target="_blank" rel="noopener" data-alt-maps="1">Open in ${isIOS ? "Google Maps" : "Apple Maps"}</a>`;
  const waze = travelMode() === "drive" ? ` · <a href="${wazeURL(item)}" target="_blank" rel="noopener" data-waze="1">Waze</a>` : "";
  return other + waze;
}

// Opens Google Street View (no API key needed). Google shows the panorama closest to
// the viewpoint, which for a building's center is often a visitor's photo from inside.
// So the link starts at the place itself and is then re-aimed from the nearest street,
// facing the building, where Google's own outdoor imagery is.
const streetViewURL = (item, from) => {
  const base = "https://www.google.com/maps/@?api=1&map_action=pano";
  if (!from) return `${base}&viewpoint=${item.lat},${item.lng}`;
  const heading = Math.round((bearingDegrees(from, item) + 360) % 360);
  return `${base}&viewpoint=${from.lat.toFixed(6)},${from.lng.toFixed(6)}&heading=${heading}&pitch=5&fov=80`;
};

function bearingDegrees(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return Math.atan2(y, x) / r;
}

const streetSpots = new Map();
/** Finds the nearest street to the place and points the card's Street View button from there. */
async function aimStreetView(item) {
  const key = `${item.lat.toFixed(5)},${item.lng.toFixed(5)}`;
  if (!streetSpots.has(key)) streetSpots.set(key, nearestStreet(config, item).catch(() => null));
  const spot = await streetSpots.get(key);
  // Use the street only if it's close (a place set back over 250 m keeps its own point),
  // and not when the place is itself on the street.
  if (!spot || spot.meters > 250 || spot.meters < 6 || state.selected !== item) return;
  const link = document.querySelector(".streetview-btn");
  if (link) link.href = streetViewURL(item, spot);
}

const travelMode = () => (["drive", "bike"].includes(store.travelMode) ? store.travelMode : "walk");
const MODE_ICONS = { walk: "walk", bike: "bike", drive: "car" };

function travelToggle() {
  const mode = travelMode();
  return `<div class="travel-toggle three" role="radiogroup" aria-label="Route type">
    ${[["walk", "Walk"], ["bike", "Bike"], ["drive", "Drive"]].map(([m, label]) =>
      `<button role="radio" aria-checked="${mode === m}" class="${mode === m ? "is-on" : ""}" data-travel="${m}">${icon(MODE_ICONS[m])} ${label}</button>`).join("")}
  </div>
  <button class="step-free ${store.stepFree ? "is-on" : ""}" data-action="step-free" aria-pressed="${store.stepFree}" ${mode === "walk" ? "" : "hidden"}>
    ${icon("wheelchair")}<span>Step-free route</span><span class="step-free-state">${store.stepFree ? "On" : "Off"}</span></button>`;
}

function setTravelMode(mode) {
  const changed = travelMode() !== mode;
  store.travelMode = mode;
  const stepFree = document.querySelector(".step-free");
  if (stepFree) stepFree.hidden = mode !== "walk";
  document.querySelectorAll(".travel-toggle [data-travel]").forEach(b => {
    const on = b.dataset.travel === mode;
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-checked", String(on));
  });
  const item = state.selected;
  if (!item) return;
  if (state.parkingPlan?.item === item && mode !== "drive") dropParkingPlan(item);
  pointMapsAt(state.parkingPlan?.item === item ? state.parkingPlan.lot : item);
  const maps = document.querySelector(".directions-btn");
  if (maps?.classList.contains("btn-gold")) setMapsButton(true);
  showPlaceLine(item);
  aimMapsAtParking(item);
  const routeMe = document.querySelector(".route-me");
  if (routeMe) routeMe.lastChild.textContent = ` ${routeButtonLabel()}`;
  // Re-route whenever a route is (or was being) shown for this place, near campus or not.
  if (changed && state.userPosition && (nearCampus() || state.routedItem === item)) requestRoute(item);
}

function selectItem(item, { zoomMeters } = {}) {
  if (!item) return;
  if (state.linkStart && state.linkStart.item !== item) state.linkStart = null;
  // A start the person picked ("From Hightower Hall") stays for every place until they go back to their location.
  if (!state.linkStart && state.chosenStart && distanceMeters(state.chosenStart, item) > 30) state.linkStart = { ...state.chosenStart, item };
  if (state.selected !== item) record("place", { name: item.unnamed ? null : String(item.name).slice(0, 80), kind: String(item.categoryKey || item.kind || "").slice(0, 40), cell: cellOf(item) });
  state.selected = item;
  state.map?.select(item);
  state.map?.hideClassPin(item.name);
  const hasList = state.results.length > 1;
  sheet.hidden = false;
  sheet.innerHTML = `
    ${sheetHandle()}
    <div class="detail">
      <div class="detail-head">
        ${hasList ? `<button class="icon-btn subtle" data-action="back-to-list" aria-label="Back to the list">${icon("chevronLeft")}</button>` : ""}
        <div class="detail-titles">
          <p class="eyebrow accent">${h(item.kind || "Place")}</p>
          <h2 class="detail-name">${h(item.name)}</h2>
          ${item.address ? `<p class="muted small">${h(item.address)}</p>` : ""}
          ${state.room && sameBuilding(item.name, state.room.building) ? `<p class="room-hint">${icon("building")}<span class="room-hint-text">${h(roomLine(state.room.room))}</span></p>` : ""}
          ${item.offer ? `<p class="deal-offer">${icon("tag")} ${h(item.offer)}</p>` : ""}
          ${item.url ? `<a class="muted small alt-maps" href="${h(item.url)}" target="_blank" rel="noopener sponsored" data-sponsor-link="${h(item.name)}">Visit website</a>` : ""}
        </div>
        <button class="icon-btn subtle save-spot ${isSaved(item) ? "is-saved" : ""}" data-action="save-spot" aria-pressed="${isSaved(item)}" aria-label="${isSaved(item) ? "Saved to Your spots. Tap to remove" : "Save to Your spots"}">${icon("star")}</button>
        <button class="icon-btn subtle sheet-min" data-action="toggle-sheet" aria-label="Minimize">${icon("chevronDown")}</button>
        <button class="icon-btn sheet-close" data-action="close-drawer" aria-label="Close">${icon("close")}</button>
      </div>
      ${travelToggle()}
      ${fromRow(item)}
      <p class="detail-distance" id="route-line" aria-live="polite"><span class="route-icon"></span> <span class="route-text"></span></p>
      ${isParkingPlace(item) ? (permitStatus(item) ? `<p class="permit-card">${permitBadge(permitStatus(item), { block: true })} <button class="link-btn muted small" type="button" data-action="choose-permit">${h(permitName(myPermit()))} · change</button></p>`
        : `<p class="permit-card"><button class="link-btn muted small" type="button" data-action="choose-permit">${icon("parking")} Can I park here? Choose your permit</button></p>`) : ""}
      ${nearCampus() || state.linkStart?.item === item ? "" : `<button class="btn btn-gold btn-block route-me" data-action="route-me">${icon("directions")} ${routeButtonLabel()}</button>`}
      <div class="detail-actions is-compact">
        <a class="btn btn-glass directions-btn" href="${directionsURL(item)}" target="_blank" rel="noopener" ${item.sponsored ? `data-sponsor-link="${h(item.name)}"` : ""}>${icon(isIOS ? "apple" : "pin")} ${isIOS ? "Apple Maps" : "Google Maps"}</a>
        <a class="btn btn-glass streetview-btn" href="${streetViewURL(item)}" target="_blank" rel="noopener" data-streetview="1">${icon("streetview")} Street View</a>
        <button class="btn btn-glass" data-action="share-place">${icon("share")} Share</button>
      </div>
      <p class="muted small alt-maps maps-links">${altMapsLinks(item)}</p>
      ${state.addingToTour && findTour(state.addingToTour) && !item.tourId ? (findTour(state.addingToTour).stops.some(s => s.name === item.name)
        ? `<button class="btn btn-glass btn-block" data-action="tour-add-place" disabled>${icon("checkmark")} In ${h(findTour(state.addingToTour).name)}</button>`
        : `<button class="btn btn-gold btn-block" data-action="tour-add-place">${icon("plus")} Add to ${h(findTour(state.addingToTour).name)}</button>`) : ""}
      ${parkingNote(item)}
      <div id="floor-plans-slot">${floorPlansSection(item)}</div>
      <div class="place-info" id="place-info" hidden></div>
      ${config.picksURL && !item.unnamed && !item.sponsor ? `<p class="report-row"><button class="link-btn muted small" type="button" data-action="report-place">${icon("flag")} Something wrong here?</button></p>` : ""}
    </div>`;
  expandSheet();
  showPlaceLine(item);
  if (isInsideCampus(item) && landmarks.campus !== state.campus.name) loadLandmarks().then(() => showPlaceLine(item));
  showPlaceInfo(item);
  aimStreetView(item);
  const region = regionAround(item, zoomMeters || 700);
  cancelRoute();
  if (nearCampus() || state.linkStart?.item === item) requestRoute(item);
  else requestAnimationFrame(() => state.map?.setRegion(region, sheetPadding()));
  aimMapsAtParking(item);
}

// MARK: - Floor plans
// The university's own published floor plans (data/floor-plans.json), linked from the building's card.

let floorPlans = null, floorPlansLoading = null;
function loadFloorPlans() {
  floorPlansLoading ||= fetch(config.floorPlansURL || "data/floor-plans.json", { cache: "no-cache" })
    .then(r => (r.ok ? r.json() : {})).catch(() => ({}))
    .then(d => (floorPlans = d.campuses || {}));
  return floorPlansLoading;
}
function floorPlansFor(item) {
  const campus = floorPlans?.[state.campus?.name];
  if (!campus || !item?.name) return null;
  // Exact names only: "library" or "Hall" must never pick up a building's plans.
  const mine = normalizeName(item.name);
  const key = Object.keys(campus).find(name => [name, ...(campus[name]?.aliases || [])].some(n => normalizeName(n) === mine));
  const entry = key && campus[key];
  const links = (entry?.links || []).filter(l => l?.label && /^https:\/\//.test(l.url || ""));
  return links.length ? { ...entry, links } : null;
}
/** The card's "Floor plans" section, or "" (and a fill-in once the file has loaded). */
function floorPlansSection(item) {
  if (!floorPlans) {
    loadFloorPlans().then(() => {
      const slot = document.getElementById("floor-plans-slot");
      if (slot && state.selected === item && !slot.childElementCount) slot.innerHTML = floorPlansSection(item);
    });
    return "";
  }
  const plans = floorPlansFor(item);
  if (!plans) return "";
  return `<section class="floor-plans" aria-label="Floor plans">
    <p class="floor-plans-title">${icon("building")} Floor plans ${plans.source ? `<span class="muted small">from ${h(plans.source)}</span>` : ""}</p>
    <div class="floor-plan-links">${plans.links.map(l => `<a class="btn btn-glass btn-small" href="${h(l.url)}" target="_blank" rel="noopener" data-floor-plan="${h(item.name)}">${h(l.label)} ↗</a>`).join("")}</div>
  </section>`;
}

// MARK: - "Is this right?" reports
// One tap on a place card: wrong hours, closed for good, wrong spot, wrong door... Reports go to the
// GradWay team's Missing places page, where a campus pick fixes them for everyone.

const REPORT_PROBLEMS = [
  ["hours", "The hours are wrong"],
  ["closed", "It's closed for good"],
  ["location", "It's in the wrong spot on the map"],
  ["door", "The route went to the wrong door"],
  ["name", "The name is wrong"],
  ["other", "Something else"]
];
function openReport(item) {
  if (!item) return;
  const dialog = $("#report-dialog");
  $("#report-title").textContent = "Is something wrong?";
  $("#report-body").innerHTML = `
    <form class="report-form" id="report-form" novalidate>
      <p class="muted">About <b>${h(item.name)}</b>. The GradWay team checks every report and fixes it for everyone.</p>
      <fieldset class="report-choices"><legend class="sr-only">What's wrong?</legend>
        ${REPORT_PROBLEMS.map(([key, label]) => `<label class="report-choice"><input type="radio" name="problem" value="${key}"> <span>${h(label)}</span></label>`).join("")}
      </fieldset>
      <label class="field"><span>Details <em>optional</em></span><textarea name="note" maxlength="200" rows="2" placeholder="For example: open until 10 PM on weekdays"></textarea></label>
      <p class="form-error" id="report-error" role="alert" hidden></p>
      <button class="btn btn-gold btn-block" type="submit">Send</button>
    </form>`;
  const form = $("#report-form");
  form.addEventListener("change", () => { $("#report-error").hidden = true; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const err = $("#report-error"), problem = form.problem.value;
    err.hidden = true;
    if (!problem) { err.textContent = "Pick what's wrong first."; err.hidden = false; return; }
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const response = await fetch(`${String(config.picksURL).replace(/\/$/, "")}/places/report`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campus: state.campus.name, name: item.name, lat: item.lat, lng: item.lng, problem, note: form.note.value.trim() }) });
      const out = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(out.error || "Couldn't send that right now. Try again in a moment.");
      trackEvent("report-place", problem);
      $("#report-body").innerHTML = `<div class="report-thanks">${icon("checkmark")}<p><b>Thanks, that helps everyone.</b></p>
        <p class="muted">We'll check ${h(item.name)} and fix it on GradWay's map.</p>
        <button class="btn btn-glass btn-block" type="button" data-action="close-dialog">Done</button></div>`;
    } catch (error) {
      err.textContent = navigator.onLine === false ? "You're offline. Try again when you're connected." : error.message;
      err.hidden = false;
      button.disabled = false;
    }
  });
  dialog.showModal();
}

// MARK: - Business info (phone, hours, website)

function prettyPhone(phone) {
  const digits = phone.replace(/[^\d+]/g, "");
  const us = digits.replace(/^\+?1/, "");
  return /^\d{10}$/.test(us) ? `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}` : phone;
}

/** Google Maps search for the place, which usually lists hours and a phone number. */
function googleLookupURL(item) {
  const where = item.address || state.campus?.name || "";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([item.name, where].filter(Boolean).join(", "))}`;
}

/** Shown when OpenStreetMap has no hours or phone for a place (or the lookup failed). */
function missingInfoRow(item, failed) {
  if (!item || item.unnamed) return "";
  return `<div class="info-row info-missing">${icon("clock")}<div>
    <span class="muted small">${failed ? "Couldn't load hours and phone right now." : "Hours and phone aren't listed for this place yet."}</span>
    <a href="${h(googleLookupURL(item))}" target="_blank" rel="noopener" data-lookup="1">Check hours on Google Maps</a></div></div>`;
}

// What placeFacts() codes mean, in words. Diets come first because students search for them.
const FACT_LABELS = {
  "vegan": "Vegan options", "vegan-only": "Vegan", "vegetarian": "Vegetarian options", "vegetarian-only": "Vegetarian",
  "halal": "Halal", "kosher": "Kosher", "gluten-free": "Gluten-free options",
  "takeout": "Takeout", "delivery": "Delivery", "drive-through": "Drive-through", "outdoor": "Outdoor seating",
  "contactless": "Contactless pay", "apple-pay": "Apple Pay", "cards": "Takes cards", "cash-only": "Cash only",
  "reserve": "Takes reservations", "reserve-required": "Reservations required"
};
const DIET_FACTS = new Set(["vegan", "vegan-only", "vegetarian", "vegetarian-only", "halal", "kosher", "gluten-free"]);

/** A place's open status (cached per item, refreshed each minute), or null when its hours aren't listed or readable. */
const statusCache = new WeakMap();
function placeStatus(item) {
  const hours = item?.info?.hours;
  if (!hours) return null;
  const minute = Math.floor(Date.now() / 60000);
  const hit = statusCache.get(item);
  if (hit && hit.minute === minute && hit.hours === hours) return hit.status;
  const status = openStatus(parseOpeningHours(hours));
  statusCache.set(item, { minute, hours, status });
  return status;
}

/** "Open · Closes 11 PM", "Closes soon · 11 PM", "Closed · Opens 7 AM Thu", with the first words colored. */
function openStateHTML(status) {
  if (!status) return "";
  const [first, ...rest] = status.text.split(" · ");
  const more = rest.join(" · ").replace(/^./, c => c.toUpperCase());
  if (status.soon) return `<span class="open-state is-soon">Closes soon</span>${more ? ` · ${h(more.replace(/^Closes /, ""))}` : ""}`;
  return `<span class="open-state ${status.open ? "is-open" : "is-closed"}">${h(first)}</span>${more ? ` · ${h(more)}` : ""}`;
}

function placeInfoHTML(info, item) {
  if (!info) return missingInfoRow(item);
  const rows = [];
  if (info.hours) {
    const week = parseOpeningHours(info.hours);
    const status = openStatus(week);
    rows.push(`<div class="info-row">${icon("clock")}<div>
      ${status ? `<span>${openStateHTML(status)}</span>` : ""}
      <span class="muted small">${h(formatWeek(week) || info.hours)}</span></div></div>`);
  }
  if (info.phone) {
    const first = info.phone.split(";")[0].trim();
    rows.push(`<div class="info-row">${icon("phone")}<a href="tel:${h(first.replace(/[^\d+]/g, ""))}">${h(prettyPhone(first))}</a></div>`);
  }
  if (info.website) {
    let host = info.website;
    try { host = new URL(/^https?:/i.test(info.website) ? info.website : `https://${info.website}`).hostname.replace(/^www\./, ""); } catch { /* keep as written */ }
    rows.push(`<div class="info-row">${icon("globe")}<a href="${h(/^https?:/i.test(info.website) ? info.website : `https://${info.website}`)}" target="_blank" rel="noopener">${h(host)}</a></div>`);
  }
  if (info.menu) rows.push(`<div class="info-row">${icon("food")}<a href="${h(info.menu)}" target="_blank" rel="noopener" data-menu-link="1">See the menu</a></div>`);
  const facts = [
    ...(info.facts || []).filter(f => DIET_FACTS.has(f)).map(f => FACT_LABELS[f]),
    info.cuisine && info.cuisine.replace(/(^|, )(\w)/g, (m, a, c) => a + c.toUpperCase()),
    ...(info.facts || []).filter(f => !DIET_FACTS.has(f) && FACT_LABELS[f]).map(f => FACT_LABELS[f]),
    info.wheelchair === "yes" && "Wheelchair accessible",
    info.wheelchair === "limited" && "Limited wheelchair access",
    info.wifi && "Wi-Fi",
    info.fee === "yes" && "Fee to park",
    info.fee === "no" && "Free"
  ].filter(Boolean);
  if (facts.length) rows.push(`<div class="info-facts">${facts.map(f => `<span class="info-chip">${h(f)}</span>`).join("")}</div>`);
  if (!info.hours && !info.phone) rows.unshift(missingInfoRow(item));
  return rows.join("");
}

/** Fills the place card's info section, looking it up on tap when the search didn't include it. */
async function showPlaceInfo(item) {
  const box = $("#place-info");
  if (!box) return;
  const fill = (info, failed = false) => {
    if (state.selected !== item) return;
    const html = failed ? missingInfoRow(item, true) : placeInfoHTML(info, item);
    box.innerHTML = html;
    box.hidden = !html;
  };
  if (item.info !== undefined || (!item.osm && !item.findByName)) return fill(item.info);
  box.innerHTML = `<p class="muted small">Looking up hours and phone…</p>`;
  box.hidden = false;
  try {
    // Give up after 8 seconds rather than leave the card waiting.
    const info = await Promise.race([
      placeDetails(config, item),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Timed out")), 8000))
    ]);
    item.info = info;
    fill(info);
  } catch {
    fill(null, true);
  }
}

// MARK: - Bottom card: shrinks while the map is being moved, grows back on tap

/** The bar at the top of the bottom card; tapping it minimizes or restores the card. */
const sheetHandle = () => `<button class="sheet-handle-btn" data-action="toggle-sheet" aria-label="Minimize or expand"><span class="sheet-handle"></span></button>`;

function toggleSheet() {
  if (sheet.classList.contains("is-collapsed")) expandSheet();
  else collapseSheet();
}

// The card's expanded state is announced on its toggle buttons (a plain div can't carry aria-expanded).
const markSheetToggles = expanded => sheet.querySelectorAll('[data-action="toggle-sheet"]').forEach(b => b.setAttribute("aria-expanded", String(expanded)));

function collapseSheet() {
  if (sheet.hidden || sheet.classList.contains("is-collapsed")) return;
  // An open "Start from…" list closes with the card, so it isn't left holding the card's scroll when it opens again.
  const picker = $("#from-picker");
  if (picker && !picker.hidden) { picker.hidden = true; $('[data-action="from-change"]')?.setAttribute("aria-expanded", "false"); }
  sheet.classList.add("is-collapsed");
  sheet.scrollTop = 0;
  markSheetToggles(false);
}

function expandSheet() {
  sheet.classList.remove("is-collapsed");
  markSheetToggles(true);
}

// MARK: - Walking route and ETA

const MAX_WALK_METERS = 20 * 1609.34;
const MAX_BIKE_METERS = 30 * 1609.34;
// Routes up to a mile and a half get a "Preview route" flyover.
const PREVIEW_MAX_METERS = 1.5 * 1609.34;

const previewLabel = () => `${icon("flyover")} Preview route`;

/** Adds (or removes) the flyover button under the route line. */
function setPreviewButton(show) {
  let button = document.querySelector(".preview-route");
  if (!show) { button?.remove(); return; }
  if (button) return;
  button = document.createElement("button");
  button.className = "btn btn-glass btn-block preview-route";
  button.dataset.action = "preview-route";
  button.innerHTML = previewLabel();
  (document.querySelector(".maps-links") || document.querySelector("#route-line"))?.after(button);
  queueRouteTips();
}

/**
 * Route tools, once a route is on the card: step-free routes (walking) and the route preview, top to bottom.
 * Each is its own tip, so finding one feature on your own still leaves the other tip to show.
 */
function queueRouteTips() {
  [
    { id: "step-free", target: ".step-free", title: "Step-free routes", pad: 5, body: "Using a wheelchair, stroller or crutches, or carrying something heavy? Turn this on and GradWay avoids stairs where the map knows them, and ends at an <b>accessible entrance</b> when one is mapped." },
    { id: "route-preview", target: ".preview-route", title: "Preview your route", pad: 5, body: "Not sure where you're going? Tap here and the map flies along the route so you can see the turns and what's at the other end before you leave." }
  ].filter(step => { const el = document.querySelector(step.target); return el && !el.hidden; })
    .forEach(({ id, ...step }) => queueTips(id, [step]));
}

/** The Start button: GradWay's own turn-by-turn directions, for walking and biking routes. */
function setStartButton(show) {
  let button = document.querySelector(".start-nav");
  if (show) setMapsButton(false);
  if (!show) { button?.remove(); return; }
  if (button) return;
  button = document.createElement("button");
  button.className = "btn btn-gold btn-block start-nav";
  button.dataset.action = "start-nav";
  button.innerHTML = `${icon("navigate")} Start`;
  document.querySelector("#route-line")?.after(button);
  queueTips("start", [{ target: ".start-nav", eyebrow: "New here?", title: "Tap Start to go", body: `GradWay gives you turn-by-turn directions right in your browser. Prefer ${isIOS ? "Apple Maps" : "Google Maps"}? It's one tap below.`, pad: 5 }]);
}

/** Longest drive GradWay guides itself; past this, the maps apps (traffic, highways) do it better. */
const DRIVE_GUIDE_MAX_METERS = 15 * 1609.34;

/**
 * Whether GradWay can give its own turn-by-turn directions for this route. They follow the phone, so a
 * fixed start only gets them when the person is standing at it.
 */
function canGuide(route, mode, fixed) {
  const atStart = !fixed || (state.userPosition && distanceMeters(state.userPosition, fixed) < 150);
  return Boolean(atStart && route?.coordinates?.length > 1 && (mode !== "drive" || route.meters <= DRIVE_GUIDE_MAX_METERS));
}

function startNavigation() {
  const plan = state.navPlan;
  if (!plan || !navigation || state.selected !== plan.item) return;
  state.map?.stopPreview();
  collapseSheet();
  const next = plan.parking
    ? { label: `Walk to ${plan.item.name} · ${plan.parking.walkMins} min`, run: position => walkFromParking(plan, position) }
    : null;
  navigation.start({ route: plan.route, destination: plan.target || plan.item, mode: plan.mode, from: state.userPosition, stepFree: plan.stepFree, next });
}

/** After driving to the lot: walking directions from where the car is to the building's door. */
async function walkFromParking(plan, position) {
  const from = position || plan.target;
  state.userPosition = from; state.userPositionAt = Date.now();
  const stepFree = store.stepFree;
  try {
    const route = await travelRoute(config, "walk", from, plan.parking.walkTo, undefined, { stepFree });
    state.navPlan = { route, item: plan.item, target: plan.parking.walkTo, mode: "walk", stepFree: Boolean(stepFree && route.stepFree) };
    navigation.start({ route, destination: plan.parking.walkTo, mode: "walk", from, stepFree: state.navPlan.stepFree });
    trackEvent("nav-park-walk", state.campus?.name, plan.item.name);
  } catch {
    state.navPlan = null;
    expandSheet();
    showStatus(`Couldn't get walking directions just now. ${plan.item.name} is about ${plan.parking.walkMins} min from ${plan.parking.name}.`);
  }
}

function previewRoute() {
  const map = state.map;
  const button = document.querySelector(".preview-route");
  if (!map || !button) return;
  if (map.isPreviewing) { map.stopPreview({ settle: true }); return; }
  map.previewPadding = sheetPadding();
  const started = map.previewRoute({
    onEnd: () => {
      const b = document.querySelector(".preview-route");
      if (b) { b.innerHTML = previewLabel(); b.classList.remove("is-playing"); }
      expandSheet();
    }
  });
  if (!started) return;
  trackEvent("route-preview", state.campus?.name, state.selected?.name);
  button.innerHTML = `${icon("close")} Stop preview`;
  button.classList.add("is-playing");
  collapseSheet();
}

function cancelRoute() {
  if (!navigation?.active) state.navPlan = null;
  state.routeAbort?.abort();
  state.routeAbort = null;
  // A route stopped while loading (a new start picked, travel mode changed) gives the card back, open.
  if (sheet.classList.contains("is-routing")) { sheet.classList.remove("is-routing"); expandSheet(); }
  state.map?.clearRoute();
}

/** The route line under the travel modes. Pass words while loading or on errors, or an ETA
 *  ({ time, verb, details, note }) once a route is found: the time is shown large so it's easy to spot. */
function setRouteLine(text, mode = travelMode()) {
  const holder = document.querySelector("#route-line");
  if (holder) { holder.dataset.kind = "route"; holder.classList.toggle("is-eta", typeof text === "object"); }
  const line = document.querySelector("#route-line .route-text");
  if (line) {
    if (typeof text === "object") {
      const { time, verb, details = [], note } = text;
      line.innerHTML = `${note ? `<span class="eta-note">${h(note)}</span>` : ""}<span class="eta-main"><span class="eta-time">${h(time)}</span> <span class="eta-verb">${h(verb)}</span></span>${details.length ? `<span class="eta-meta">${details.map(h).join(" · ")}</span>` : ""}`;
    } else line.textContent = text;
  }
  const glyph = document.querySelector("#route-line .route-icon");
  if (glyph) { glyph.innerHTML = icon(MODE_ICONS[mode] || "walk"); glyph.className = `route-icon is-${mode}`; }
}

function formatDuration(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} hr ${minutes % 60} min`;
}

/** "10:41 PM", or "8:28 AM tomorrow" / "9:05 AM Fri" when the trip ends on a later day. */
function arrivalTime(seconds) {
  const at = new Date(Date.now() + seconds * 1000);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? time : days === 1 ? `${time} tomorrow` : `${time} ${at.toLocaleDateString([], { weekday: "short" })}`;
}

/**
 * Routes from the user's position to `item` by the chosen mode, animates the
 * line to the destination, and puts the time and arrival in the place card.
 * If no routing server answers, a straight dashed line still shows the way.
 */
/**
 * The door a walk should end at (nearest public door, or an accessible one for step-free routes), or null.
 * Waits up to 1.5 s the first time; the doors are saved, so later routes to the building have them at once.
 */
async function doorFor(item, from, stepFree, signal) {
  if (!item || item.unnamed || item.sponsor || !Number.isFinite(item.lat)) return null;
  if (distanceMeters(from, item) < 25) return null; // already at the building
  const doors = await Promise.race([buildingEntrances(config, item, signal), new Promise(r => setTimeout(() => r(null), 1500))]);
  return doors ? chooseEntrance(doors, from, { stepFree }) : null;
}

/**
 * Where a drive to a building should end, so the router doesn't pick whatever back road is nearest the
 * building's middle: its main entrance (mapped doors), else the parking lot the map draws beside it, else the
 * side of the building facing the driver. Null for small places or when the map knows nothing better.
 */
async function driveTargetFor(item, from, signal) {
  if (!item || item.unnamed || item.sponsor || !Number.isFinite(item.lat)) return null;
  const far = distanceMeters(from, item);
  if (far < 80 || far > 40000) return null; // already there, or a long trip the maps apps will drive
  // A campus building: campus lots are often permit-only whatever the map says, and the campus's own visitor
  // parking is chosen elsewhere, so only a marked main entrance moves the drive's end.
  const onCampus = isInsideCampus(item);
  // OpenStreetMap's outline, doors and lot for the building (the map on screen may not have this area loaded yet).
  const wait = (promise, ms) => Promise.race([promise.catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);
  const [site, known] = await Promise.all([wait(buildingSite(config, item, signal), 3000), wait(buildingEntrances(config, item, signal), 1500)]);
  const outline = site?.outline || state.map?.buildingOutline?.(item) || null;
  const withOutline = target => target && outline ? { ...target, outline } : target;
  // A marked main entrance is the front door. An unmarked door could be any side (a garden center, a back
  // door), so the store's own parking lot beats it.
  const door = chooseDriveEntrance(site?.doors?.length ? site.doors : known, from);
  if (door?.main) return withOutline(door);
  if (onCampus) return null;
  if (site?.lot) {
    // The edge of the lot nearest the building: the drive lane along the storefront.
    const spot = nearestOnRings([site.lot.ring], item);
    if (spot) return withOutline({ ...spot, label: "the parking lot" });
  }
  if (door) return withOutline(door);
  if (!outline) return null; // not inside a known building: the pin is already where to go
  // No doors or lot known: the point of the walls nearest the driver.
  const near = nearestOnRings(outline, from);
  return near && distanceMeters(near, item) > 25 ? withOutline({ ...near, label: "the closest side" }) : null;
}

/** The point of a building outline (rings of [lng, lat]) nearest `from`. */
function nearestOnRings(rings, from) {
  const kx = Math.cos(from.lat * Math.PI / 180) * 111320, ky = 110540;
  let best = null, bestD = Infinity;
  for (const ring of rings) for (let i = 1; i < ring.length; i++) {
    const ax = (ring[i - 1][0] - from.lng) * kx, ay = (ring[i - 1][1] - from.lat) * ky;
    const dx = (ring[i][0] - ring[i - 1][0]) * kx, dy = (ring[i][1] - ring[i - 1][1]) * ky, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    const x = ax + dx * t, y = ay + dy * t, d = Math.hypot(x, y);
    if (d < bestD) { bestD = d; best = { lng: from.lng + x / kx, lat: from.lat + y / ky }; }
  }
  return best;
}

/** Start and End pins, only when the route starts somewhere the person picked (not where they are). */
// The "Park here" pin sits where the drive line ends, which is where the walking dots begin.
const parkSpot = (drive, lot) => { const end = drive?.coordinates?.at(-1); return end ? { lng: end[0], lat: end[1], name: lot.name } : lot; };
const routeEnds = (fixed, item) => fixed ? { from: fixed, to: { lat: item.lat, lng: item.lng, name: item.name } } : null;

async function requestRoute(item) {
  // A directions link can carry a fixed start (a sign, a door); otherwise routes start where the person is.
  const fixed = state.linkStart?.item === item ? state.linkStart : null;
  if (!(fixed || state.userPosition) || state.selected !== item || navigation?.active) return;
  cancelRoute();
  setPreviewButton(false);
  setStartButton(false);
  setMapsButton(false);
  document.querySelector(".route-me")?.remove();
  const from = fixed || state.userPosition;
  const straight = distanceMeters(from, item);
  document.querySelector(".parking-plan")?.remove();
  if (state.parkingPlan) {
    state.parkingPlan = null;
    document.querySelector(".directions-btn")?.setAttribute("href", directionsURL(item));
    const alt = document.querySelector(".maps-links");
    if (alt) alt.innerHTML = altMapsLinks(item);
  }
  if (!fixed) state.map?.showUser(from);
  if (state.campus.region && distanceMeters(from, state.campus.region.center) > 8000) state.map?.relaxLimits();

  // Too far to walk or bike: route it as a drive, without changing the person's choice.
  let mode = travelMode();
  const tooFarToWalk = (mode === "walk" && straight > MAX_WALK_METERS) || (mode === "bike" && straight > MAX_BIKE_METERS);
  const chosen = mode;
  if (tooFarToWalk) mode = "drive";
  const stepFree = mode === "walk" && store.stepFree;

  const controller = new AbortController();
  state.routeAbort = controller;
  state.routedItem = item;
  // Fit the route to the full card, then tuck the card away so the map shows while it loads.
  const padding = sheetPadding();
  // A short delay keeps instant (cached) routes from making the card flicker.
  const tuck = setTimeout(() => { collapseSheet(); sheet.classList.add("is-routing"); }, 150);
  controller.signal.addEventListener("abort", () => clearTimeout(tuck));
  const finish = () => { clearTimeout(tuck); sheet.classList.remove("is-routing"); expandSheet(); };
  trackEvent("route", mode);
  setRouteLine(`Finding a ${stepFree ? "step-free " : ""}${{ drive: "driving", bike: "biking", walk: "walking" }[mode]} route…`, mode);
  try {
    // Driving to a campus building: to the best visitor parking, then the walk to the door.
    const parking = mode === "drive" && state.driveToDoor !== item ? await preferredParking(item) : null;
    if (controller.signal.aborted || state.selected !== item) return;
    if (parking) {
      const lot = { name: parking.name, lat: parking.at.lat, lng: parking.at.lng };
      const lotDoor = await doorFor(item, lot, store.stepFree, controller.signal);
      if (controller.signal.aborted || state.selected !== item) return;
      const walkTo = lotDoor ? { ...item, lat: lotDoor.lat, lng: lotDoor.lng } : item;
      const [drive, walk] = await Promise.all([
        travelRoute(config, "drive", from, lot, controller.signal),
        travelRoute(config, "walk", lot, walkTo, controller.signal, { stepFree: store.stepFree }).catch(() => null)
      ]);
      if (controller.signal.aborted || state.selected !== item) return;
      const walkSeconds = walk ? walk.seconds : walkMinutes(distanceMeters(lot, walkTo)) * 60;
      const walkMins = Math.max(1, Math.round(walkSeconds / 60));
      setRouteLine({ time: formatDuration(drive.seconds + walkSeconds), verb: "total", note: fixed ? `From ${fixed.name}` : "", details: [`${formatDuration(drive.seconds)} drive + ${walkMins} min walk`, `arrive ${arrivalTime(drive.seconds + walkSeconds)}`] }, "drive");
      state.map?.showRoute(drive.coordinates, { mode: "drive", padding, tail: walk?.coordinates?.length > 1 ? walk.coordinates : [[lot.lng, lot.lat], [walkTo.lng, walkTo.lat]], ends: routeEnds(fixed, item), park: parkSpot(drive, lot) });
      finish();
      state.parkingPlan = { item, lot, spot: parking };
      setMapsButton(true);
      // The maps app drives to the parking, not to the building's front door.
      document.querySelector(".directions-btn")?.setAttribute("href", directionsURL(lot, isIOS, "drive"));
      const alt = document.querySelector(".maps-links");
      if (alt) alt.innerHTML = altMapsLinks(lot);
      showParkingPlan(item, parking, walkMins);
      // Short drives get GradWay's own directions to the lot; arriving offers the walk to the door.
      if (canGuide(drive, "drive", fixed)) {
        state.navPlan = { route: drive, item, target: lot, mode: "drive", parking: { walkTo, walkMins, name: parking.name } };
        setStartButton(true);
      }
      trackEvent("route-parking", state.campus.name, parking.name);
      record("route", { mode: "drive", meters: Math.round(drive.meters / 50) * 50, minutes: Math.round((drive.seconds + walkSeconds) / 60), dest: String(item.name).slice(0, 80), kind: "parking-then-walk", cell: cellOf(item), onCampus: 1 });
      return;
    }
    // Walking to a building: end at its nearest public door (an accessible one for step-free routes).
    // Driving: to the main entrance or the store's lot, not the middle of the building.
    const door = mode === "walk" ? await doorFor(item, from, stepFree, controller.signal)
      : mode === "drive" ? await driveTargetFor(item, from, controller.signal) : null;
    if (controller.signal.aborted || state.selected !== item) return;
    // `center` keeps the building's own spot, so arrival can still be judged from its walls.
    const target = door ? { ...item, lat: door.lat, lng: door.lng, center: { lat: item.lat, lng: item.lng }, outline: door.outline } : item;
    const route = await travelRoute(config, mode, from, target, controller.signal, { stepFree });
    if (controller.signal.aborted || state.selected !== item) return;
    const verb = { drive: "drive", bike: "by bike", walk: "walk" }[mode];
    const note = [fixed ? `From ${fixed.name}` : "", tooFarToWalk ? `Too far to ${chosen === "bike" ? "bike" : "walk"}, so here's the drive` : stepFree ? (route.stepFree ? "Step-free" : "No step-free route found · standard route") : ""].filter(Boolean).join(" · ");
    setRouteLine({ time: formatDuration(route.seconds), verb, note, details: [formatDistance(route.meters), `arrive ${arrivalTime(route.seconds)}`, ...(door ? [`to ${door.label}`] : [])] }, mode);
    if (door) trackEvent("route-door", `${mode === "drive" ? "drive-" : ""}${door.accessible ? "accessible" : door.main ? "main" : door.label === "the parking lot" ? "lot" : door.label === "the closest side" ? "side" : "nearest"}`);
    state.map?.showRoute(route.coordinates, { mode, padding, ends: routeEnds(fixed, item) });
    finish();
    setPreviewButton(route.meters <= PREVIEW_MAX_METERS && route.coordinates.length > 1);
    // GradWay's own directions for walks, rides and drives under 15 miles; longer drives go to Apple Maps,
    // Google Maps or Waze. A walk or ride that's too far is shown as a drive.
    if (canGuide(route, mode, fixed) && (mode === "drive" || !tooFarToWalk)) {
      state.navPlan = { route, item, target, mode, stepFree: Boolean(stepFree && route.stepFree) };
      setStartButton(true);
    } else setMapsButton(true);
    record("route", {
      mode, meters: Math.round(route.meters / 50) * 50, minutes: Math.round(route.seconds / 60),
      dest: item.unnamed ? null : String(item.name).slice(0, 80), kind: String(item.categoryKey || item.kind || "").slice(0, 40),
      cell: cellOf(item), onCampus: isInsideCampus(item) ? 1 : 0
    });
  } catch (error) {
    if (controller.signal.aborted || state.selected !== item) return;
    console.warn("GradWay route:", error);
    const estimate = mode === "drive"
      ? `about ${Math.max(1, Math.round(straight * 1.3 / 11 / 60))} min drive`
      : mode === "bike" ? `about ${Math.max(1, Math.round(straight * 1.3 / 4.5 / 60))} min by bike`
      : `about ${walkMinutes(straight)} min walk`;
    setRouteLine(connectionStatus() === "offline"
      ? `You're offline · ${formatDistance(straight)} straight line, ${estimate}. Turn-by-turn directions come back when you're connected.`
      : `Route servers didn't answer · ${formatDistance(straight)} straight line, ${estimate}`, mode);
    state.map?.showRoute([[from.lng, from.lat], [item.lng, item.lat]], { mode, straight: true, padding, ends: routeEnds(fixed, item) });
    finish();
    setMapsButton(true);
    if (mode === "drive" && travelMode() === "drive") aimMapsAtParking(item); // the maps apps can still go to the parking
  }
}

/** Asks for location (the browser shows its prompt once), then routes to the open place. */
async function routeFromMyLocation() {
  const item = state.selected;
  const button = document.querySelector(".route-me");
  if (button) { button.disabled = true; button.lastChild.textContent = " Finding you…"; }
  try {
    await locate();
    requestRoute(item);
  } catch {
    if (button) { button.disabled = false; button.lastChild.textContent = ` ${routeButtonLabel()}`; button.classList.replace("btn-gold", "btn-glass"); }
    // Without location GradWay can't draw the route, so the other map app becomes the way to go.
    setMapsButton(true);
    showStatus("Location is off for this site. Allow it in your browser's settings to get a route.");
  }
}

/** If location was already allowed, find the user quietly when the map opens. */
async function locateIfAllowed() {
  if (state.userPosition && Date.now() - (state.userPositionAt || 0) < 60_000) return;
  try {
    const status = await navigator.permissions?.query({ name: "geolocation" });
    if (status?.state !== "granted") return;
    await locate();
    state.map?.showUser(state.userPosition);
    if (state.selected && nearCampus()) requestRoute(state.selected);
  } catch { /* permissions API missing or location unavailable */ }
}

/** Ends the search: clears the box, the pins and the drawer, so the tab bar shows again. */
function endSearch() {
  searchInput.value = "";
  $("#map-clear").hidden = true;
  resetSearch();
  state.lastSearchKey = "";
  document.querySelectorAll("#map-chips .chip").forEach(chip => chip.classList.remove("is-active"));
  if (routeName() === "map") history.replaceState(null, "", "#/map");
  if (state.campus?.region) state.map?.setRegion(state.campus.region);
  showIdlePanel();
}

/** The drawer's close button: a tour goes back to its stops; anything else closes the drawer. */
function closeDrawer() {
  const tour = state.tourView && findTour(state.tourView);
  if (tour) { closeSelection(); return; }
  endSearch();
}

function closeSelection() {
  cancelRoute();
  const tour = state.tourView && findTour(state.tourView);
  if (tour) { state.selected = null; state.map?.markTourStop(-1); showTourSheet(tour); return; }
  if (state.results.length > 1) { showResultsList(); return; }
  state.selected = null;
  state.map?.select(null);
  sheet.hidden = true;
  sheet.innerHTML = "";
  showIdlePanel();
}

/** Share: a GradWay directions link and QR code, with the mode, step-free and an optional fixed start. */
function sharePlace() {
  const item = state.selected;
  if (!item) return;
  state.shareOpts = { item, mode: travelMode(), stepFree: store.stepFree, fromHere: false };
  drawShare();
  trackEvent("share-open", state.campus.name);
}

// MARK: - Clicks

function onClick(event) {
  const buffer = event.target.closest("[data-buffer]");
  if (buffer) {
    store.reminders = { ...store.reminders, buffer: +buffer.dataset.buffer };
    buffer.parentElement.querySelectorAll("[data-buffer]").forEach(b => { const on = b === buffer; b.classList.toggle("is-on", on); b.setAttribute("aria-checked", String(on)); });
    return;
  }
  if (event.target.closest("[data-waze]")) { trackEvent("waze", state.campus?.name); return; }
  const alertLink = event.target.closest("[data-alert-link]");
  if (alertLink) {
    trackEvent("alert-click", state.campus?.name, alertLink.dataset.alertLink);
    const shown = [...(state.alerts?.data?.all || []), ...(state.alerts?.data?.campuses?.[state.campus?.name] || [])].find(a => a.id === alertLink.dataset.alertLink);
    if (shown) record("action", { name: "alert-click", detail: String(shown.text).slice(0, 120) });
    return;
  }
  const dayButton = event.target.closest(".import-days [data-day]");
  if (dayButton && state.importDraft) {
    const c = state.importDraft.classes[+dayButton.closest(".import-item").dataset.i];
    const d = +dayButton.dataset.day;
    c.days = c.days.includes(d) ? c.days.filter(x => x !== d) : [...c.days, d].sort();
    dayButton.classList.toggle("is-on", c.days.includes(d));
    dayButton.setAttribute("aria-pressed", String(c.days.includes(d)));
    return;
  }
  const jumpTo = event.target.closest("[data-state-jump]");
  if (jumpTo) {
    event.preventDefault();
    document.getElementById(`state-${jumpTo.dataset.stateJump}`)?.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
    return;
  }
  const dealLink = event.target.closest("[data-deal-link]");
  if (dealLink) trackEvent("deal-click", state.campus?.name, dealLink.dataset.dealLink);
  const dealFilter = event.target.closest("[data-deal-filter]");
  if (dealFilter) { state.dealFilter = dealFilter.dataset.dealFilter; renderDeals(); return; }
  const target = event.target.closest("[data-action], [data-campus], [data-confirm], [data-result], [data-delete-class], [data-mode], [data-close-dialog], [data-travel], [data-look], [data-deal], [data-sponsor-link], [data-streetview], [data-lookup]");
  if (!target) return;
  if (target.dataset.lookup) { trackEvent("hours-lookup", state.campus?.name, state.selected?.name); return; }
  if (target.dataset.streetview) { trackEvent("street-view", state.campus?.name, state.selected?.name); return; }
  if (target.dataset.sponsorLink) { trackEvent("sponsor-click", state.campus?.name, target.dataset.sponsorLink); return; }
  if (target.dataset.travel) { setTravelMode(target.dataset.travel); return; }
  if (target.dataset.look) { setLook(target.dataset.look); return; }
  if (target.dataset.deal != null) {
    const deal = sponsorsFor(state.campus)[Number(target.dataset.deal)];
    if (deal) { trackEvent("sponsor-click", state.campus.name, deal.name); state.pendingDeal = sponsorPlace(deal, Number(target.dataset.deal)); go("#/map?deal=1"); }
    return;
  }

  if (target.dataset.campus) {
    const campus = state.campuses.find(c => c.name === target.dataset.campus);
    if (campus) {
      state.confirmFrom = rectOf(target.querySelector(".badge"));
      go(state.campus?.name === campus.name ? "#/" : `#/confirm/${campus.slug}`);
    }
    return;
  }
  if (target.dataset.confirm) {
    const campus = state.campuses.find(c => c.slug === target.dataset.confirm);
    if (!campus || target.dataset.busy) return;
    target.dataset.busy = "1"; // not disabled: that would flash the disabled look mid-animation
    // A wash of the campus color from the button, then the arrival welcome over it.
    const wash = washFrom(target, campus);
    wash.covered.then(() => {
      applyCampus(campus);
      playArrival(campus);
      state.skipTransition = true;
      go("#/");
      setTimeout(wash.clear, 250);
    });
    return;
  }
  if (target.dataset.result) {
    const item = state.results.find(r => r.id === target.dataset.result);
    selectItem(item);
    return;
  }
  if (target.dataset.deleteClass) {
    store.classes = store.classes.filter(c => c.id !== target.dataset.deleteClass);
    rerender();
    return;
  }
  if (target.dataset.mode) {
    store.setMode(state.campus.name, target.dataset.mode);
    if (target.dataset.mode === "future") store.shortlist = [...store.shortlist, state.campus.name];
    $("#mode-dialog").close();
    rerender();
    checkPush(); // visitors don't get class reminders
    return;
  }
  if (target.hasAttribute("data-close-dialog")) {
    target.closest("dialog")?.close();
    return;
  }

  switch (target.dataset.action) {
    case "mode": openModeDialog(); break;
    case "close-notice": hideNotice(); break;
    case "safety": openSafetyDialog(); trackEvent("safety-open", state.campus?.name); break;
    case "share-location": shareLocation(); trackEvent("share-location", state.campus?.name); break;
    case "add-class": openClassDialog(); break;
    case "edit-class": openClassDialog(store.classes.find(c => c.id === target.dataset.id)); break;
    case "import-read": {
      const text = $("#import-text")?.value || "";
      if (text.trim()) readSchedule(text, "your pasted schedule");
      break;
    }
    case "import-reset": state.importDraft = null; renderImport(); break;
    case "import-save": saveImport(); break;
    case "toggle-notify": {
      const s = store.reminders;
      if (s.notify && Notification.permission === "granted") { store.reminders = { ...s, notify: false }; stopPush().then(render); render(); break; }
      Notification.requestPermission().then(async result => {
        store.reminders = { ...store.reminders, notify: result === "granted" };
        if (result === "granted") trackEvent("leave-notify-on", state.campus?.name);
        render();
        if (result === "granted" && await startPush()) render();
      });
      break;
    }
    case "calendar-reminders": downloadCalendarReminders(target); break;
    case "test-notify": testPush(target); break;
    case "report-place": openReport(state.selected); break;
    case "choose-permit": openPermitChooser(); break;
    case "open-now":
      state.openNowOnly = !state.openNowOnly;
      trackEvent("open-now", state.campus?.name, state.openNowOnly ? "on" : "off");
      showResultsList();
      break;
    case "suggest-place": {
      state.suggest = null;
      const ask = { query: target.dataset.query || "", category: target.dataset.category || "" };
      if (parseRoute().name === "map" || desktop.matches) showSuggestForm(ask);
      else { state.pendingSuggest = ask; go("#/map"); } // from the Buildings page on a phone: the form lives on the map
      break;
    }
    case "suggest-here": suggestHere(target); break;
    case "suggest-pick": startSuggestPick(); break;
    case "suggest-pick-use": endSuggestPick(true); break;
    case "suggest-pick-cancel": endSuggestPick(false); break;
    case "suggest-send": sendSuggestion(target); break;
    case "suggest-here-pin": {
      const spot = state.pressedSpot;
      if (!spot) break;
      state.suggest = { query: "", name: "", category: "", note: "", spot: { lat: +spot.lat.toFixed(6), lng: +spot.lng.toFixed(6), how: "press" } };
      showSuggestForm();
      setTimeout(() => $("#sg-name")?.focus(), 350);
      break;
    }
    case "directions-here-pin": {
      const spot = state.pressedSpot;
      if (!spot) break;
      state.map?.dropPin(null);
      state.pressedSpot = null;
      resetSearch();
      const item = { id: `pin-${spot.lat.toFixed(5)},${spot.lng.toFixed(5)}`, name: "Dropped pin", kind: "Spot on the map", lat: +spot.lat.toFixed(6), lng: +spot.lng.toFixed(6), unnamed: true, dropped: true };
      state.results = [item];
      state.map?.setPins([item], selectItem);
      selectItem(item);
      trackEvent("map-pin-directions", state.campus.name);
      break;
    }
    case "demo-load": case "demo-end": runDemoAction(target.dataset.action, target); break;
    case "pin-dismiss": state.map?.dropPin(null); state.pressedSpot = null; sheet.hidden = true; break;
    case "calendar-feed": startCalendarFeed(target); break;
    case "reset-data": $("#reset-dialog").showModal(); break;
    case "weather": openWeather(); break;
    case "tour-add-place": if (state.selected) addPlaceToTour(state.selected); break;
    case "tour-adding-done": state.addingToTour = null; state.bestOrderTipPending = true; break;
    case "tour-create": case "tour-save-shared": case "tour-toggle": case "tour-remove": case "tour-up": case "tour-down": case "tour-best":
    case "tour-play": case "tour-stop-play": case "tour-pause-play": case "tour-go": case "tour-share": case "tour-google": case "tour-from-map": case "tour-delete": case "tour-done": case "tour-mode":
      handleTourAction(target.dataset.action, target); break;
    case "reset-confirm": resetAllData(target); break;
    case "calendar-feed-off": stopCalendarFeed(target); break;
    case "copy-calendar": copyCalendarLink(target); break;
    case "tour": startTour(); break;
    case "story": startStory(); break;
    case "step-free": {
      store.stepFree = !store.stepFree;
      dismissTip("step-free");
      target.classList.toggle("is-on", store.stepFree);
      target.setAttribute("aria-pressed", String(store.stepFree));
      target.querySelector(".step-free-state").textContent = store.stepFree ? "On" : "Off";
      document.querySelectorAll("[data-step-free]").forEach(box => { box.checked = store.stepFree; });
      trackEvent("step-free", store.stepFree ? "on" : "off");
      const item = state.selected;
      if (item) {
        document.querySelector(".directions-btn")?.setAttribute("href", directionsURL(item));
        if (routeShowing(item)) requestRoute(item); // redraw it, so "Step-free" on the time line follows the switch
      }
      break;
    }
    case "theme": {
      dismissTip("theme");
      const now = window.gradwayTheme ? window.gradwayTheme.toggle() : { mode: "dark", auto: true };
      applyTheme(now.mode, true);
      announce(now.auto ? `${now.mode === "light" ? "Light" : "Dark"} theme. Automatic: it changes at ${now.nextName}.` : `${now.mode === "light" ? "Light" : "Dark"} theme until ${now.nextName}.`);
      trackEvent("theme", now.auto ? `auto-${now.mode}` : now.mode);
      break;
    }
    case "dismiss-alert": {
      const banner = target.closest("[data-alert]");
      if (!banner) break;
      store.dismissAlert(banner.dataset.alert);
      banner.classList.add("is-leaving");
      setTimeout(() => banner.remove(), reducedMotion.matches ? 0 : 220);
      break;
    }
    case "save-spot": toggleSaved(state.selected); break;
    case "toggle-team": {
      const sport = target.dataset.sport, name = state.campus.name;
      const mine = teamsHere();
      const on = mine.includes(sport);
      store.teams = { ...store.teams, [name]: on ? mine.filter(t => t !== sport) : [...mine, sport] };
      trackEvent("team", on ? "remove" : "add", sport);
      const y = scrollY;
      rerender();
      scrollTo(0, y);
      break;
    }
    case "greet-name": {
      const form = $("[data-form=greet-name]");
      if (form) { form.hidden = !form.hidden; if (!form.hidden) form.elements.name.focus(); }
      break;
    }
    case "greet-clear": store.firstName = ""; rerender(); break;
    case "recap-dismiss": store.recapHidden = [...store.recapHidden, target.dataset.week]; target.closest(".recap")?.remove(); trackEvent("recap", "hide"); break;
    case "feed-embeds-on":
      store.socialEmbeds = true;
      trackEvent("feed-social", "on");
      rerender(); // redraws the Social tab with the posts and the "Stop loading social posts" link
      break;
    case "feed-embeds-off": store.socialEmbeds = false; trackEvent("feed-social", "off"); rerender(); break;
    case "dismiss-install": store.installDismissed = true; target.closest(".install")?.remove(); break;
    case "install":
      state.installPrompt?.prompt();
      state.installPrompt?.userChoice.finally(() => { state.installPrompt = null; render(); });
      break;
    case "back-to-list": cancelRoute(); showResultsList(); break;
    case "toggle-sheet": toggleSheet(); break;
    case "route-me": routeFromMyLocation(); break;
    case "start-nav": startNavigation(); break;
    case "close-selection": closeSelection(); break;
    case "close-drawer": closeDrawer(); break;
    case "preview-route": dismissTip("route-preview"); previewRoute(); break;
    case "share-place": sharePlace(); break;
    case "from-change": openFromPicker(target); break;
    case "from-pick": pickFrom(target); break;
    case "walk-from-parking": {
      const plan = state.parkingPlan;
      if (!plan || state.selected !== plan.item) break;
      state.linkStart = { lat: plan.lot.lat, lng: plan.lot.lng, name: plan.lot.name, item: plan.item };
      trackEvent("walk-from-parking", state.campus.name, plan.lot.name);
      setTravelMode("walk");
      refreshFromRow(plan.item);
      requestRoute(plan.item);
      break;
    }
    case "drive-to-door": {
      dismissTip("drive-to-door");
      const item = state.selected;
      if (!item) break;
      state.driveToDoor = item;
      dropParkingPlan(item);
      trackEvent("drive-to-door", state.campus.name);
      requestRoute(item);
      break;
    }
    case "reload": location.reload(); break;
    case "close-dialog": target.closest("dialog")?.close(); break;
  }
}

// The name check's message goes away as soon as they change the name.
document.addEventListener("input", event => {
  if (event.target.id !== "greet-input") return;
  event.target.removeAttribute("aria-invalid");
  const error = document.getElementById("greet-error");
  if (error) error.hidden = true;
});

document.addEventListener("submit", event => {
  const form = event.target;
  // The other pages' search boxes (no data-form) open the map search on tap; Enter never reloads the page.
  if (form.classList.contains("dash-search") && !form.dataset.form) { event.preventDefault(); return; }
  if (form.dataset.form === "greet-name") {
    event.preventDefault();
    const input = form.elements.name;
    const error = form.querySelector(".greet-error");
    const result = checkName(input.value);
    if (!result.ok) {
      input.setAttribute("aria-invalid", "true");
      if (error) { error.textContent = result.error; error.hidden = false; }
      input.focus();
      trackEvent("greeting-name", "rejected");
      return;
    }
    store.firstName = result.value;
    trackEvent("greeting-name", store.firstName ? "set" : "clear");
    rerender();
    return;
  }
  if (form.dataset.form === "dash-search") {
    event.preventDefault();
    const query = form.elements.q.value.trim();
    if (query) go(`#/map?q=${encodeURIComponent(query)}`);
  }
  if (form.dataset.form === "class") {
    if (event.submitter?.value === "cancel") return;
    if (!saveClass(form)) { event.preventDefault(); return; }
    setTimeout(rerender, 0);
  }
});

// Close a dialog when its backdrop is tapped.
document.querySelectorAll("dialog").forEach(dialog => {
  dialog.addEventListener("click", event => {
    if (event.target === dialog && dialog.id !== "mode-dialog") dialog.close();
  });
});

window.GradWay = state; // handy in the browser console when testing
boot();
