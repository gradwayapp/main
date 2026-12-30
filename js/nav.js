// Turn-by-turn navigation for walking and biking, in the browser.
// The page follows the person's location (about once a second with the screen on),
// snaps it to the route, shows and speaks the next turn, finds a new route when
// they wander off, and celebrates when they arrive. The phone's screen is kept on
// while navigating, because browsers stop sending location once it locks.

import { icon } from "./icons.js";

const R = 6371000, RAD = Math.PI / 180;

/**
 * Distances (meters) and speeds (m/s) that differ by how the person travels. Driving speaks earlier,
 * allows more drift from the line (lanes, GPS at speed) and arrives from farther out (a parking lot).
 *  moving: faster than this, trust the GPS course; off: off-route margin; end/place: arrival radius from the
 *  route's end / the place itself; early/far/near: when turns are spoken; then: show "Then" when the next turn is
 *  this close; thenSay: say both turns together; arriveFar: "will be on your left" warning.
 */
const TUNE = {
  walk:  { moving: 0.8, off: 28, end: 18, place: 22, early: 0,   far: 55,  near: 14, then: 60,  thenSay: 40,  arriveFar: 60 },
  bike:  { moving: 1.5, off: 35, end: 25, place: 30, early: 0,   far: 110, near: 25, then: 60,  thenSay: 40,  arriveFar: 120 },
  drive: { moving: 3,   off: 45, end: 40, place: 45, early: 800, far: 320, near: 60, then: 200, thenSay: 140, arriveFar: 320 }
};
const tune = mode => TUNE[mode] || TUNE.walk;
const FEET_PER_METER = 3.28084;

// MARK: - Geometry (meters on a flat local grid, accurate enough for a campus)

function projector(origin) {
  const k = Math.cos(origin[1] * RAD) * R * RAD;
  return ([lng, lat]) => [(lng - origin[0]) * k, (lat - origin[1]) * R * RAD];
}

const bearingBetween = (a, b) => {
  const y = Math.sin((b[0] - a[0]) * RAD) * Math.cos(b[1] * RAD);
  const x = Math.cos(a[1] * RAD) * Math.sin(b[1] * RAD) - Math.sin(a[1] * RAD) * Math.cos(b[1] * RAD) * Math.cos((b[0] - a[0]) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
};

/** Everything about a route that navigation needs, measured once. */
export function prepareRoute(route) {
  const coords = route.coordinates;
  const toXY = projector(coords[0]);
  const xy = coords.map(toXY);
  const along = [0];
  for (let i = 1; i < xy.length; i++) along.push(along[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
  const total = along[along.length - 1] || 0;
  const prepared = { coords, toXY, xy, along, total, speed: route.seconds > 0 ? route.meters / route.seconds : 1.4 };

  // Where along the line each step happens. Steps are in order, so each search starts at the last one.
  let floor = 0;
  const steps = (route.steps?.length ? route.steps : [
    { type: "depart", modifier: null, text: "Head toward your destination", location: coords[0] },
    { type: "arrive", modifier: null, text: "Arrive at your destination", location: coords[coords.length - 1] }
  ]).map((step, i, all) => {
    let at = i === 0 ? 0 : i === all.length - 1 ? total : snap(prepared, step.location || coords[0], { from: floor }).along;
    at = Math.max(at, floor);
    floor = at;
    return { ...step, along: at };
  });
  prepared.steps = steps;
  return prepared;
}

/**
 * The closest point on the route to `lngLat`. Prefers the stretch at or after `from`
 * (meters along) so a route that doubles back doesn't jump backwards.
 */
export function snap(prepared, lngLat, { from = -Infinity } = {}) {
  const p = prepared.toXY(lngLat);
  let best = null, bestAhead = null;
  for (let i = 1; i < prepared.xy.length; i++) {
    const a = prepared.xy[i - 1], b = prepared.xy[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
    const q = [a[0] + dx * t, a[1] + dy * t];
    const off = Math.hypot(p[0] - q[0], p[1] - q[1]);
    const at = prepared.along[i - 1] + Math.sqrt(len2) * t;
    const hit = { off, along: at, index: i, t };
    if (!best || off < best.off) best = hit;
    if (at >= from - 15 && (!bestAhead || off < bestAhead.off)) bestAhead = hit;
  }
  return bestAhead && bestAhead.off <= best.off + 10 ? bestAhead : best;
}

/** The [lng, lat] point `meters` along the route. */
export function pointAlong(prepared, meters) {
  const { along, coords } = prepared;
  const d = Math.max(0, Math.min(prepared.total, meters));
  let i = 1;
  while (i < along.length - 1 && along[i] < d) i++;
  const f = Math.max(0, Math.min(1, (d - along[i - 1]) / (along[i] - along[i - 1] || 1)));
  const a = coords[i - 1], b = coords[i];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** The rest of the route from `meters` along, for drawing what's left. */
function remainingLine(prepared, meters) {
  const { along, coords } = prepared;
  let i = 1;
  while (i < along.length - 1 && along[i] <= meters) i++;
  return [pointAlong(prepared, meters), ...coords.slice(i)];
}

// MARK: - Words and numbers

/** "150 ft" under a tenth of a mile, then "0.3 mi". */
export function navDistance(meters) {
  const feet = meters * FEET_PER_METER;
  if (feet < 528) return `${Math.max(10, Math.round(feet / (feet < 100 ? 10 : 25)) * (feet < 100 ? 10 : 25))} ft`;
  const miles = meters / 1609.34;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

/** The same, said aloud: "150 feet", "a quarter mile". */
function spokenDistance(meters) {
  const feet = meters * FEET_PER_METER;
  if (feet < 528) return `${Math.max(10, Math.round(feet / (feet < 100 ? 10 : 50)) * (feet < 100 ? 10 : 50))} feet`;
  const miles = meters / 1609.34;
  if (Math.abs(miles - 0.25) < 0.06) return "a quarter mile";
  if (Math.abs(miles - 0.5) < 0.08) return "half a mile";
  return `${miles.toFixed(1)} miles`;
}

const minutesText = seconds => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
};
const clockText = seconds => new Date(Date.now() + seconds * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// MARK: - Turn arrows (drawn for GradWay: thick, round, readable at a glance)

const ARROWS = {
  straight: '<path d="M12 21V4"/><path d="m6 10 6-6 6 6"/>',
  right: '<path d="M7 21v-8a4 4 0 0 1 4-4h9"/><path d="m15 4 5 5-5 5"/>',
  left: '<path d="M17 21v-8a4 4 0 0 0-4-4H4"/><path d="m9 4-5 5 5 5"/>',
  "slight right": '<path d="M8 21v-6.5a4 4 0 0 1 1.2-2.8L17 4"/><path d="M11 4h6v6"/>',
  "slight left": '<path d="M16 21v-6.5a4 4 0 0 0-1.2-2.8L7 4"/><path d="M13 4H7v6"/>',
  "sharp right": '<path d="M8 3v11a4 4 0 0 0 6.8 2.8L19 12.5"/><path d="M19 18.5v-6h-6"/>',
  "sharp left": '<path d="M16 3v11a4 4 0 0 1-6.8 2.8L5 12.5"/><path d="M5 18.5v-6h6"/>',
  uturn: '<path d="M7 21V9a5 5 0 0 1 10 0v9"/><path d="m12.5 13.5 4.5 4.5 4.5-4.5"/>',
  roundabout: '<circle cx="12" cy="9" r="4.5"/><path d="M12 21v-7.5"/><path d="M15.2 5.8 19 2M19 6.5V2h-4.5"/>',
  arrive: '<path d="M12 21.5s-7-6.1-7-11.5a7 7 0 0 1 14 0c0 5.4-7 11.5-7 11.5z"/><circle cx="12" cy="10" r="2.6"/>'
};

function arrowFor(step) {
  const key = step.type === "arrive" ? "arrive"
    : step.type === "uturn" ? "uturn"
    : step.type === "roundabout" ? "roundabout"
    : step.type === "depart" || step.type === "continue" || !step.modifier ? "straight"
    : step.type === "keep" && step.modifier === "straight" ? "straight"
    : ARROWS[step.modifier] ? step.modifier : "straight";
  return `<svg class="nav-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ARROWS[key]}</svg>`;
}

// MARK: - Speaking

function speaker() {
  const synth = typeof speechSynthesis !== "undefined" ? speechSynthesis : null;
  let voice = null;
  const pick = () => {
    const voices = synth?.getVoices?.() || [];
    voice = voices.find(v => /^en[-_]US/i.test(v.lang) && /samantha|google us|natural|aria|jenny/i.test(v.name))
      || voices.find(v => /^en[-_]US/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang)) || null;
  };
  pick();
  synth?.addEventListener?.("voiceschanged", pick);
  return {
    supported: Boolean(synth),
    say(text, { interrupt = true } = {}) {
      if (!synth || !text) return;
      try {
        if (interrupt) synth.cancel();
        const u = new SpeechSynthesisUtterance(text);
        if (voice) u.voice = voice;
        u.lang = voice?.lang || "en-US";
        u.rate = 1;
        synth.speak(u);
      } catch { /* speech unavailable */ }
    },
    stop() { try { synth?.cancel(); } catch { /* ignore */ } }
  };
}

// MARK: - The navigation screen

/**
 * deps: {
 *   pane, getMap, store, track(event, ...), record(type, data),
 *   reroute(from: {lat,lng}, signal) → route,       // a new route from here to the destination
 *   onEnd({ arrived }),                              // back to the place card
 *   onStart({ destination, mode, from, routeMeters, stepFree }), onArrive({ destination, mode, position, burst, slot }) // GradWay Rewards
 *   classesAt(destination) → [{ name, time }]        // classes in the destination building today
 * }
 */
export function createNavigation(deps) {
  let session = null;
  const voice = speaker();

  const ui = document.createElement("div");
  ui.className = "nav-ui";
  ui.hidden = true;
  ui.setAttribute("aria-label", "Turn-by-turn directions");
  ui.innerHTML = `
    <div class="nav-banner" aria-live="polite">
      <div class="nav-turn"></div>
      <div class="nav-words"><p class="nav-dist"></p><p class="nav-text"></p></div>
    </div>
    <div class="nav-then" hidden></div>
    <p class="nav-pill" hidden></p>
    <div class="nav-side">
      <button class="icon-btn nav-round" type="button" data-nav="overview" aria-label="Show the whole route"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="5.5" r="2"/><path d="M8 18.5h7.5a3.25 3.25 0 0 0 0-6.5h-7a3.25 3.25 0 0 1 0-6.5H16"/></svg></button>
      <button class="icon-btn nav-round" type="button" data-nav="voice" aria-label="Spoken directions" aria-pressed="true"></button>
      <button class="icon-btn nav-round nav-compass" type="button" data-nav="compass" aria-pressed="false" aria-label="Keep north up" title="Facing your direction · tap for north up">${icon("compass")}</button>
      <div class="nav-zoom" role="group" aria-label="Zoom">
        <button class="icon-btn" type="button" data-nav="zoom-in" aria-label="Zoom in">${icon("plus")}</button>
        <button class="icon-btn" type="button" data-nav="zoom-out" aria-label="Zoom out"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg></button>
      </div>
    </div>
    <button class="nav-recenter" type="button" data-nav="recenter" hidden>${icon("locate")} Re-center</button>
    <div class="nav-bar">
      <div class="nav-eta"><p class="nav-eta-main"><b class="nav-mins"></b><span class="nav-arrive"></span></p><p class="nav-eta-sub"></p></div>
      <button class="icon-btn nav-round" type="button" data-nav="steps" aria-label="All steps" aria-expanded="false"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.5 6h10.5M9.5 12h10.5M9.5 18h10.5"/><circle cx="5" cy="6" r="1.2"/><circle cx="5" cy="12" r="1.2"/><circle cx="5" cy="18" r="1.2"/></svg></button>
      <button class="btn nav-end" type="button" data-nav="end">End</button>
    </div>
    <div class="nav-steps" hidden role="dialog" aria-label="All steps">
      <div class="nav-steps-head"><p class="nav-steps-title">Steps</p><button class="icon-btn subtle" type="button" data-nav="steps" aria-label="Close steps">${icon("close")}</button></div>
      <ol class="nav-steps-list"></ol>
    </div>
    <div class="nav-arrived" hidden role="dialog" aria-modal="true" aria-labelledby="nav-arrived-title"></div>
    <p class="nav-toast" hidden role="status"></p>
    <p class="nav-street" hidden></p>`;
  deps.pane.append(ui);

  const $ = s => ui.querySelector(s);
  // The chips under the banner sit just below it, however many lines the instruction takes.
  if (window.ResizeObserver) new ResizeObserver(() => ui.style.setProperty("--banner-h", `${$(".nav-banner").offsetHeight}px`)).observe($(".nav-banner"));
  // The compass: the needle points north; a tap switches between "the way I'm facing" and "north up" (remembered).
  const compassButton = $('[data-nav="compass"]');
  const setCompassButton = () => {
    const north = deps.store.navNorthUp;
    compassButton.setAttribute("aria-pressed", String(north));
    compassButton.setAttribute("aria-label", north ? "North up. Tap to turn the map with you" : "Turning with you. Tap for north up");
    compassButton.title = north ? "North up · tap to turn the map with you" : "Facing your direction · tap for north up";
    compassButton.classList.toggle("is-north", north);
  };
  setCompassButton();
  const voiceButton = $('[data-nav="voice"]');
  const setVoiceButton = () => {
    const on = deps.store.navVoice && voice.supported;
    voiceButton.innerHTML = on
      ? '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>'
      : '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/></svg>';
    voiceButton.setAttribute("aria-pressed", String(on));
    voiceButton.setAttribute("aria-label", on ? "Mute spoken directions" : "Turn on spoken directions");
    voiceButton.hidden = !voice.supported;
  };

  let toastTimer;
  const toast = (text, ms = 4200) => {
    const el = $(".nav-toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  };

  // The top banner and bottom bar cover part of the map; keep the person between them.
  const cameraPadding = () => {
    const banner = $(".nav-banner").getBoundingClientRect(), bar = $(".nav-bar").getBoundingClientRect();
    const pane = deps.pane.getBoundingClientRect();
    const top = Math.max(0, banner.bottom - pane.top);
    const bottom = Math.max(0, pane.bottom - bar.top);
    // A little below center, so more of the way ahead shows.
    const room = pane.height - top - bottom;
    return { top: top + room * 0.38, bottom: bottom + 12 };
  };
  /** Room for the whole route: just clear of the banner and the bottom bar (no look-ahead). */
  const overviewPadding = () => {
    const banner = $(".nav-banner").getBoundingClientRect(), bar = $(".nav-bar").getBoundingClientRect();
    const pane = deps.pane.getBoundingClientRect();
    return { top: Math.max(0, banner.bottom - pane.top) + 70, bottom: Math.max(0, pane.bottom - bar.top) + 40, left: 40, right: 70 };
  };

  // MARK: Wake lock: browsers stop sending location when the screen locks.
  async function holdScreen() {
    if (!session || document.visibilityState !== "visible") return;
    try {
      session.wakeLock = await navigator.wakeLock?.request("screen");
      session.wakeLock?.addEventListener?.("release", () => { if (session) session.wakeLock = null; });
    } catch { session.wakeLock = null; }
  }

  // MARK: Compass, so the puck shows which way the person faces while standing still.
  function onOrientation(event) {
    if (!session) return;
    let heading = event.webkitCompassHeading;
    if (heading == null && event.absolute && event.alpha != null) heading = (360 - event.alpha) % 360;
    if (heading == null || Number.isNaN(heading)) return;
    // The compass reads from the top of the phone; turned sideways, the screen's up is 90° off.
    const angle = screen.orientation?.angle ?? window.orientation ?? 0;
    heading = (heading + angle + 360) % 360;
    // Smooth out hand shake, then turn the map toward where the person faces.
    session.compass = session.compass == null ? heading : turnToward(session.compass, heading, 0.3);
    session.compassAt = performance.now();
    scheduleTurn();
  }

  // Compass events come many times a second; turn the map at most about ten times a second,
  // and only for changes big enough to see.
  let turnQueued = false;
  function scheduleTurn() {
    if (turnQueued) return;
    turnQueued = true;
    setTimeout(() => {
      turnQueued = false;
      const s = session;
      if (!s || s.arrived || s.rerouting) return;
      const facing = facingNow();
      if (facing == null) return;
      if (s.bearing != null && Math.abs(((facing - s.bearing + 540) % 360) - 180) < 2) return;
      s.bearing = facing;
      mapCall("turnNav", facing, facing);
    }, 100);
  }

  /**
   * Which way the person faces, so the map can turn with them:
   * their direction of travel while walking or riding (GPS course), otherwise the compass,
   * otherwise the direction of the route.
   */
  function facingNow(routeBearing = null) {
    const s = session, now = performance.now();
    if (s.course != null && now - s.courseAt < 4000) return s.course;
    if (s.compass != null && now - s.compassAt < 3000) return s.compass;
    return routeBearing;
  }
  function startCompass() {
    // Listen right away: phones that need permission send nothing until it's given, and a
    // permission check that never answers (some browsers) can't hold the compass back.
    addEventListener("deviceorientationabsolute", onOrientation);
    addEventListener("deviceorientation", onOrientation);
    try {
      if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
        // iPhone and iPad ask once; this has to run straight from the Start tap.
        DeviceOrientationEvent.requestPermission().then(answer => { if (answer === "denied") stopCompass(); }).catch(() => {});
      }
    } catch { /* no compass; the route direction is used instead */ }
  }
  function stopCompass() {
    removeEventListener("deviceorientationabsolute", onOrientation);
    removeEventListener("deviceorientation", onOrientation);
  }

  function onVisibility() {
    if (!session) return;
    if (document.visibilityState === "hidden") { session.hiddenAt = performance.now(); return; }
    holdScreen();
    if (session.hiddenAt && performance.now() - session.hiddenAt > 4000) toast("Welcome back. Finding you again…");
    session.hiddenAt = null;
  }

  // MARK: Starting and ending

  /**
   * route: { coordinates, meters, seconds, steps }, destination: { name, lat, lng }, mode: "walk" | "bike" | "drive",
   * next (optional): { label, run() } — a button on the arrival card for what comes next ("Walk to McCool Hall").
   * from: the person's last known position.
   */
  function start({ route, destination, mode, from, stepFree = false, next: afterArrive = null }) {
    if (session) stop({ quiet: true });
    const map = deps.getMap();
    const prepared = prepareRoute(route);
    session = {
      route, prepared, destination, mode, stepFree, next: afterArrive, side: arrivalSide(prepared, destination), arrowKey: "",
      startedAt: performance.now(), startedClock: Date.now(),
      along: 0, offCount: 0, lastFixAt: performance.now(), lastRerouteAt: -Infinity, rerouting: null,
      spoken: new Set(), stepIndex: 1, lastPosition: from, heading: null, compass: null, walked: 0,
      trail: [], burst: 0,
      // The walls of the building at the destination, if the map draws one there: a big store or hall counts as
      // reached at its walls, not only within a few meters of its middle (the pin), which can be 100 m inside.
      outline: wallsOf(deps.footprintAt?.(destination), destination.center || destination)
    };
    deps.pane.classList.add("is-navigating");
    document.body.classList.add("is-navigating");
    ui.hidden = false;
    ui.dataset.state = "navigating";
    $(".nav-arrived").hidden = true;
    $(".nav-steps").hidden = true;
    $(".nav-recenter").hidden = true;
    setVoiceButton();

    renderSteps();
    showEta(prepared.total);
    const firstTurn = prepared.steps[1];
    showBanner({ dist: navDistance(firstTurn?.along ?? prepared.total), text: firstTurn ? (firstTurn.type === "arrive" ? arriveWords(session) : firstTurn.text) : prepared.steps[0].text, step: firstTurn || prepared.steps[0] });
    $(".nav-then").hidden = true;
    $(".nav-pill").hidden = true;
    $(".nav-street").hidden = true;
    // The directions show even if the map can't follow along (an older map file still cached, say).
    mapCall("startNav", route.coordinates, { mode, onUserMove: () => { $(".nav-recenter").hidden = false; } });
    mapCall("setNavNorthUp", deps.store.navNorthUp);
    setCompassButton();
    holdScreen();
    startCompass();
    document.addEventListener("visibilitychange", onVisibility);

    if (navigator.geolocation) {
      session.watch = navigator.geolocation.watchPosition(onFix, onFixError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
    }
    session.stallTimer = setInterval(checkStall, 2000);

    const first = prepared.steps[0];
    const next = prepared.steps[1];
    const opening = `Starting route to ${destination.name}. ${first.text}${next && next.type !== "arrive" ? `, then ${lowerFirst(next.text)}` : `. ${session.side ? arriveWords(session) : `${destination.name} is ahead`}`}.`;
    if (deps.store.navVoice) voice.say(opening);
    toast(navigator.wakeLock ? "Your screen will stay on. Keep GradWay open while you go." : "Keep your screen on and GradWay open while you go.");
    deps.track?.("nav-start", mode, destination.name);
    try { deps.onStart?.({ destination, mode, from, routeMeters: route.meters, stepFree }); } catch (error) { console.warn("GradWay: rewards start", error); }

    // Draw the first frame right away from the last known position.
    if (from) update({ lat: from.lat, lng: from.lng, accuracy: 15, heading: null, speed: null }, { instant: true });
  }

  function stop({ arrived = false, quiet = false } = {}) {
    if (!session) return;
    const s = session;
    clearGuides();
    if (s.watch != null) navigator.geolocation?.clearWatch(s.watch);
    clearInterval(s.stallTimer);
    s.rerouting?.abort();
    try { s.wakeLock?.release(); } catch { /* already released */ }
    stopCompass();
    document.removeEventListener("visibilitychange", onVisibility);
    voice.stop();
    const minutes = Math.round((performance.now() - s.startedAt) / 60000);
    deps.record?.("nav", { mode: s.mode, meters: Math.round(s.prepared.total / 50) * 50, minutes, arrived: arrived ? 1 : 0, rerouted: s.rerouteCount || 0 });
    if (!arrived) deps.track?.("nav-end", s.mode, s.destination.name);
    // How far they actually went (the weekly walking recap): the whole route, or as far as they got.
    deps.onWalked?.({ mode: s.mode, meters: arrived ? s.prepared.total : Math.max(0, s.along || 0) });
    session = null;
    ui.hidden = true;
    deps.pane.classList.remove("is-navigating");
    document.body.classList.remove("is-navigating");
    mapCall("stopNav");
    if (!quiet) deps.onEnd?.({ arrived, destination: s.destination, position: s.lastPosition });
  }

  // MARK: Each location fix

  function onFix(p) {
    if (!session) return;
    update({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy ?? 20, heading: p.coords.heading, speed: p.coords.speed });
  }

  function onFixError(error) {
    if (!session) return;
    if (error?.code === 1) {
      showBanner({ dist: "Location is off", text: "Allow location for this site to get turn-by-turn directions.", arrow: ARROWS.arrive, tone: "warn" });
    }
  }

  function checkStall() {
    if (!session || session.arrived) return;
    const quiet = performance.now() - session.lastFixAt;
    const pill = $(".nav-pill");
    if (quiet > 12000) { pill.textContent = "Waiting for GPS…"; pill.hidden = false; }
    else if (pill.dataset.kind !== "weak") pill.hidden = true;
  }

  function update(fix, { instant = false } = {}) {
    const s = session;
    if (!s || s.arrived) return;
    const now = performance.now();
    s.lastFixAt = now;
    const lngLat = [fix.lng, fix.lat];
    // While moving, the GPS course is the steadiest sign of which way the person is going.
    const t = tune(s.mode);
    const moving = (fix.speed ?? 0) > t.moving;
    if (moving && fix.heading != null && !Number.isNaN(fix.heading)) { s.course = fix.heading; s.courseAt = now; }
    if (s.lastPosition) s.walked += Math.min(200, distance(s.lastPosition, fix));
    s.lastPosition = { lat: fix.lat, lng: fix.lng };
    trackBurst(s, fix, now);

    // GPS that's off by more than 50 m isn't trusted to decide the person left the route.
    const weak = fix.accuracy > 50;
    const pill = $(".nav-pill");
    pill.dataset.kind = weak ? "weak" : "";
    if (weak) { pill.textContent = "Weak GPS signal · following your route"; pill.hidden = false; }
    else if (now - s.lastFixAt < 12000) pill.hidden = true;

    const hit = snap(s.prepared, lngLat, { from: s.along });
    const offLimit = Math.max(t.off, Math.min(60, fix.accuracy * 1.2));

    // Arrived: close to the end of the route, or to the building itself.
    const toEnd = s.prepared.total - hit.along;
    const toPlace = Math.min(distance(fix, s.destination), toWalls(s.outline, fix));
    if ((toEnd < t.end && hit.off < offLimit) || toPlace < t.place) {
      arrive(lngLat);
      return;
    }

    if (hit.off > offLimit && !weak) {
      s.offCount++;
      if (s.offCount >= 2) reroute(fix);
      clearGuides();
      if (!s.rerouting) showBanner({ dist: "Off route", text: "Head back to the route, or keep going for a new one", arrow: ARROWS.uturn, tone: "warn" });
      const facing = facingNow(s.bearing ?? null);
      if (facing != null) s.bearing = facing;
      mapCall("updateNav", { lngLat, bearing: s.bearing ?? undefined, heading: s.bearing ?? undefined, padding: cameraPadding(), instant });
      return;
    }
    s.offCount = 0;
    s.along = Math.max(hit.along, s.along - 8);

    // On the route: show the snapped point so the dot doesn't wobble beside the path.
    const shown = hit.off < 15 ? pointAlong(s.prepared, s.along) : lngLat;
    const ahead = pointAlong(s.prepared, s.along + 30);
    const routeBearing = bearingBetween(pointAlong(s.prepared, Math.max(0, s.along - 5)), ahead);
    // Heading up: the map turns with the direction the person faces.
    const facing = facingNow(routeBearing);
    s.bearing = s.bearing == null || instant ? facing : turnToward(s.bearing, facing, 0.6);
    mapCall("updateNav", { lngLat: shown, bearing: s.bearing, heading: s.bearing, padding: cameraPadding(), instant });
    mapCall("trimNavRoute", remainingLine(s.prepared, s.along));
    if (!s.rerouting) present();
  }

  /** The banner, the "then" chip, the bottom bar, and anything to say aloud. */
  function present() {
    const s = session;
    const steps = s.prepared.steps;
    let i = steps.findIndex((step, n) => n > 0 && step.along > s.along + 3);
    if (i < 0) i = steps.length - 1;
    const step = steps[i];
    const toStep = Math.max(0, step.along - s.along);
    if (i !== s.stepIndex) { s.stepIndex = i; markCurrentStep(); }

    const text = step.type === "arrive" ? arriveWords(s) : step.text;
    showBanner({ dist: navDistance(toStep), text, arrow: null, step });

    // The road or path the person is on now: the name the last step turned onto.
    const street = $(".nav-street"), road = (steps[i - 1]?.name || "").trim();
    street.textContent = road;
    street.hidden = !road;

    // A white arrow drawn on the map at the turn itself, once it's close.
    const showAt = s.mode === "bike" ? 160 : s.mode === "drive" ? 400 : 75;
    const arrowKey = toStep <= showAt && TURNS_WITH_ARROW(step) ? `${i}` : "";
    if (arrowKey !== s.arrowKey) {
      s.arrowKey = arrowKey;
      mapCall("setNavArrow", arrowKey ? turnArrow(s.prepared, step.along, s.mode) : null);
    }

    const then = steps[i + 1];
    const thenEl = $(".nav-then");
    const t = tune(s.mode);
    if (then && then.along - step.along < t.then && step.type !== "arrive") {
      thenEl.innerHTML = `<span>Then</span>${arrowFor(then)}<span class="nav-then-text">${escape(then.type === "arrive" ? "Arrive" : shortTurn(then))}</span>`;
      thenEl.hidden = false;
    } else thenEl.hidden = true;

    showEta(Math.max(0, s.prepared.total - s.along));

    // Speak twice per turn: once with warning, once at the turn.
    const { far, near, early } = t;
    const legLength = step.along - (steps[i - 1]?.along ?? 0);
    if (step.type !== "arrive") {
      if (toStep <= near && !s.spoken.has(`${i}:now`)) {
        s.spoken.add(`${i}:now`); s.spoken.add(`${i}:far`); s.spoken.add(`${i}:early`);
        say(then && then.along - step.along < t.thenSay && then.type !== "arrive" ? `${step.text}, then ${lowerFirst(shortTurn(then))}` : step.text);
      } else if (toStep <= far && toStep > near + 12 && legLength > far * 0.8 && !s.spoken.has(`${i}:far`)) {
        s.spoken.add(`${i}:far`); s.spoken.add(`${i}:early`);
        say(`In ${spokenDistance(toStep)}, ${lowerFirst(step.text)}`);
      } else if (early && toStep <= early && toStep > far + 150 && legLength > early * 1.2 && !s.spoken.has(`${i}:early`)) {
        // Driving: a heads-up about half a mile out on long stretches.
        s.spoken.add(`${i}:early`);
        say(`In ${spokenDistance(toStep)}, ${lowerFirst(step.text)}`);
      }
    } else if (toStep <= t.arriveFar && !s.spoken.has("arrive:far") && legLength > 40) {
      s.spoken.add("arrive:far");
      say(arriveSoon(s, spokenDistance(toStep)));
    }
  }

  /** Time left, distance left, and the arrival time. */
  function showEta(left) {
    const s = session;
    // Scaled from the route server's own time and distance, so it matches the place card.
    const share = s.prepared.total > 0 ? left / s.prepared.total : 0;
    const seconds = s.route.seconds > 0 ? s.route.seconds * share : left / s.prepared.speed;
    const meters = s.route.meters > 0 ? s.route.meters * share : left;
    $(".nav-mins").textContent = minutesText(seconds);
    $(".nav-arrive").textContent = ` · ${navDistance(meters)}`;
    $(".nav-eta-sub").textContent = `Arrive ${clockText(seconds)}${s.stepFree ? " · step-free" : ""}`;
  }

  function showBanner({ dist, text, arrow, step, tone = "" }) {
    const banner = $(".nav-banner");
    banner.dataset.tone = tone;
    $(".nav-turn").innerHTML = step ? arrowFor(step) : `<svg class="nav-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${arrow}</svg>`;
    $(".nav-dist").textContent = dist;
    $(".nav-text").textContent = text;
  }

  // MARK: Leaving the route

  async function reroute(fix) {
    const s = session;
    const now = performance.now();
    if (!s || s.rerouting || now - s.lastRerouteAt < 8000) return;
    s.lastRerouteAt = now;
    const controller = new AbortController();
    s.rerouting = controller;
    showBanner({ dist: "Rerouting…", text: `Finding a new way to ${s.destination.name}`, arrow: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v4.5h-4.5"/>', tone: "warn" });
    $(".nav-then").hidden = true;
    clearGuides();
    say("Rerouting");
    deps.track?.("nav-reroute", s.mode);
    try {
      const route = await deps.reroute({ lat: fix.lat, lng: fix.lng }, controller.signal);
      if (session !== s || controller.signal.aborted) return;
      s.route = route;
      s.prepared = prepareRoute(route);
      s.side = arrivalSide(s.prepared, s.destination);
      s.along = 0; s.offCount = 0; s.spoken = new Set(); s.stepIndex = 1;
      s.rerouteCount = (s.rerouteCount || 0) + 1;
      mapCall("setNavRoute", route.coordinates);
      renderSteps();
      s.rerouting = null;
      update({ ...fix });
      const i = s.stepIndex, next = s.prepared.steps[i];
      if (next) {
        const toNext = Math.max(0, next.along - s.along);
        s.spoken.add(`${i}:far`);
        say(next.type === "arrive" ? `New route. ${arriveSoon(s, spokenDistance(toNext))}` : `New route. In ${spokenDistance(toNext)}, ${lowerFirst(next.text)}`);
      }
    } catch {
      if (session !== s) return;
      s.rerouting = null;
      showBanner({ dist: "No new route yet", text: "Head back toward the route. Trying again shortly.", arrow: ARROWS.uturn, tone: "warn" });
    }
  }

  // MARK: Arriving

  function arrive(lngLat) {
    const s = session;
    s.arrived = true;
    clearGuides();
    mapCall("updateNav", { lngLat, bearing: s.bearing, heading: s.bearing, padding: cameraPadding() });
    const minutes = Math.max(1, Math.round((performance.now() - s.startedAt) / 60000));
    const meters = Math.max(s.walked, s.prepared.total);
    const classes = deps.classesAt?.(s.destination) || [];
    const box = $(".nav-arrived");
    box.innerHTML = `
      <div class="nav-arrived-card">
        <div class="nav-arrived-badge">${ARROW_SVG(ARROWS.arrive)}</div>
        <p class="eyebrow gold">You've arrived</p>
        <h2 id="nav-arrived-title" class="nav-arrived-name">${escape(s.destination.name)}</h2>
        ${s.side ? `<p class="nav-arrived-side">On your ${s.side}</p>` : ""}
        <p class="nav-arrived-stats"><span><b>${minutes}</b> min</span><span><b>${navDistance(meters).replace(/ (ft|mi)$/, "</b> $1")}</span><span>${{ bike: "by bike", drive: "by car" }[s.mode] || "on foot"}</span></p>
        ${classes.length ? `<p class="nav-arrived-class">${icon("calendar")} <span>${classes.map(c => `<b>${escape(c.name)}</b> at ${escape(c.when)}`).join(" · ")}</span></p>` : ""}
        <div class="nav-arrived-reward" hidden aria-live="polite"></div>
        ${s.next ? `<button class="btn btn-gold btn-block" type="button" data-nav="next">${icon("walk")} ${escape(s.next.label)}</button>` : ""}
        <button class="btn ${s.next ? "btn-glass" : "btn-gold"} btn-block" type="button" data-nav="done">Done</button>
      </div>`;
    box.hidden = false;
    ui.dataset.state = "arrived";
    $(".nav-steps").hidden = true;
    say(`You've arrived. ${s.side ? `${s.destination.name} is on your ${s.side}` : s.destination.name}`);
    deps.track?.("nav-arrive", s.mode, s.destination.name);
    if (s.watch != null) { navigator.geolocation?.clearWatch(s.watch); s.watch = null; }
    clearInterval(s.stallTimer);
    box.querySelector(s.next ? '[data-nav="next"]' : '[data-nav="done"]').focus({ preventScroll: true });
    try { deps.onArrive?.({ destination: s.destination, mode: s.mode, position: { lat: lngLat[1], lng: lngLat[0] }, burst: s.burst, slot: box.querySelector(".nav-arrived-reward") }); }
    catch (error) { console.warn("GradWay: rewards arrive", error); }
  }

  // MARK: The steps list

  function renderSteps() {
    const s = session;
    $(".nav-steps-list").innerHTML = s.prepared.steps.map((step, i) => {
      const next = s.prepared.steps[i + 1];
      const leg = next ? next.along - step.along : 0;
      return `<li data-i="${i}">${arrowFor(step)}<div><p>${escape(step.type === "arrive" ? arriveWords(s) : step.text)}</p>${leg > 0 ? `<p class="muted small">${navDistance(leg)}</p>` : ""}</div></li>`;
    }).join("");
    markCurrentStep();
  }
  function markCurrentStep() {
    ui.querySelectorAll(".nav-steps-list li").forEach(li => {
      const i = Number(li.dataset.i);
      li.classList.toggle("is-done", i < session.stepIndex - 1);
      li.classList.toggle("is-next", i === session.stepIndex);
    });
  }

  // MARK: Buttons

  ui.addEventListener("click", event => {
    const target = event.target.closest("[data-nav]");
    if (!target || !session) return;
    const action = target.dataset.nav;
    if (action === "end") stop();
    else if (action === "done") stop({ arrived: true });
    else if (action === "next") {
      // What comes next (the walk from the parking lot): ends this trip quietly and hands over.
      const { next, lastPosition } = session;
      stop({ arrived: true, quiet: true });
      next?.run(lastPosition);
    }
    else if (action === "recenter") {
      mapCall("recenterNav");
      $(".nav-recenter").hidden = true;
      const p = session.lastPosition;
      if (p) update({ ...p, accuracy: 15, heading: null, speed: null });
    } else if (action === "overview") {
      mapCall("overviewNav", remainingLine(session.prepared, session.along), overviewPadding());
      $(".nav-recenter").hidden = false;
    } else if (action === "compass") {
      deps.store.navNorthUp = !deps.store.navNorthUp;
      mapCall("setNavNorthUp", deps.store.navNorthUp);
      setCompassButton();
      toast(deps.store.navNorthUp ? "North up" : "The map turns with you", 1800);
    } else if (action === "zoom-in" || action === "zoom-out") {
      mapCall("zoomNav", action === "zoom-in" ? 1 : -1);
    } else if (action === "voice") {
      deps.store.navVoice = !deps.store.navVoice;
      if (!deps.store.navVoice) voice.stop(); else voice.say("Spoken directions on");
      setVoiceButton();
    } else if (action === "steps") {
      const list = $(".nav-steps");
      list.hidden = !list.hidden;
      ui.querySelectorAll('[data-nav="steps"]')[0].setAttribute("aria-expanded", String(!list.hidden));
      if (!list.hidden) list.querySelector(".is-next")?.scrollIntoView({ block: "center" });
    }
  });
  addEventListener("keydown", event => {
    if (event.key === "Escape" && session && !$(".nav-steps").hidden) $(".nav-steps").hidden = true;
  });

  /** Calls a map method if the map has it, and never lets a map problem stop the directions. */
  function mapCall(name, ...args) {
    const map = deps.getMap();
    if (typeof map?.[name] !== "function") {
      if (!mapCall.warned) { mapCall.warned = true; console.warn(`GradWay: the map can't ${name} yet; reload the page to update.`); }
      return;
    }
    try { return map[name](...args); } catch (error) { console.warn(`GradWay: map ${name} failed`, error); }
  }

  function say(text) { if (deps.store.navVoice) voice.say(text); }

  /** Hides the street chip and the arrow on the map (off route, rerouting, arrived, ended). */
  function clearGuides() {
    $(".nav-street").hidden = true;
    if (session?.arrowKey) { session.arrowKey = ""; mapCall("setNavArrow", null); }
  }

  return {
    start, stop,
    get active() { return Boolean(session); },
    get route() { return session?.route || null; },
    get mode() { return session?.mode || null; },
    /** For tests and the demo: feed a position as if the GPS sent it. */
    _feed: fix => update({ accuracy: 10, heading: null, speed: null, ...fix })
  };
}

// MARK: - Small helpers

/** "Lee Hall will be on your right", or "Arrive at Lee Hall" when the side isn't clear. */
const arriveWords = s => (s.side ? `${s.destination.name} will be on your ${s.side}` : `Arrive at ${s.destination.name}`);
/** Spoken before arriving: "In 200 feet, Lee Hall will be on your right" or "Lee Hall is ahead in 200 feet". */
const arriveSoon = (s, distance) => (s.side ? `In ${distance}, ${s.destination.name} will be on your ${s.side}` : `${s.destination.name} is ahead in ${distance}`);

/**
 * Which side the destination is on as the person reaches the end of the route: "left", "right",
 * or "" when it's straight ahead, right at the end, or the last stretch is too short to tell.
 */
export function arrivalSide(prepared, destination) {
  if (!destination || !(prepared.total > 12)) return "";
  const end = prepared.toXY(pointAlong(prepared, prepared.total));
  const back = prepared.toXY(pointAlong(prepared, Math.max(0, prepared.total - 15)));
  const place = prepared.toXY([destination.lng, destination.lat]);
  const dx = end[0] - back[0], dy = end[1] - back[1], len = Math.hypot(dx, dy);
  const px = place[0] - end[0], py = place[1] - end[1], away = Math.hypot(px, py);
  if (len < 5 || away < 6) return "";
  // Cross product: how far the place sits to one side of the way the person is heading.
  const sideways = (dx * py - dy * px) / (len * away);
  if (Math.abs(sideways) < 0.5) return ""; // within about 30° of straight ahead or behind
  return sideways > 0 ? "left" : "right";
}

const TURNS_WITH_ARROW = step => ["turn", "keep", "uturn", "roundabout"].includes(step.type) && step.modifier !== "straight";

/**
 * The arrow drawn on the map at a turn: the route from a little before the turn to a little
 * after it, plus a head at the end. Sized in meters so it reads at each mode's zoom.
 */
export function turnArrow(prepared, at, mode = "walk") {
  const k = mode === "bike" ? 1.7 : mode === "drive" ? 3 : 1;
  const before = 16 * k, after = 15 * k, headLength = 7 * k, headWidth = 11 * k;
  const startAt = Math.max(0, at - before), endAt = Math.min(prepared.total, at + after);
  if (endAt - startAt < headLength * 2) return null;
  const shaft = [];
  for (let d = startAt; d < endAt - headLength * 0.6; d += 1.5 * k) shaft.push(pointAlong(prepared, d));
  const base = pointAlong(prepared, endAt - headLength * 0.6);
  shaft.push(base);
  // The head points along the last stretch of route.
  const tip = pointAlong(prepared, endAt), from = pointAlong(prepared, endAt - headLength);
  const cos = Math.cos(tip[1] * RAD), mx = 111320 * cos, my = 111320;
  const ux = (tip[0] - from[0]) * mx, uy = (tip[1] - from[1]) * my, ul = Math.hypot(ux, uy) || 1;
  const fx = ux / ul, fy = uy / ul;
  const back = [tip[0] - (fx * headLength) / mx, tip[1] - (fy * headLength) / my];
  const wing = side => [back[0] + (side * -fy * headWidth) / 2 / mx, back[1] + (side * fx * headWidth) / 2 / my];
  return {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: { part: "shaft" }, geometry: { type: "LineString", coordinates: shaft } },
      { type: "Feature", properties: { part: "head" }, geometry: { type: "Polygon", coordinates: [[tip, wing(1), wing(-1), tip]] } }
    ]
  };
}

/** The fastest stretch of about a minute, from good GPS fixes (m/s): a car ride shows up here even if the average looks slow. */
function trackBurst(s, fix, now) {
  if (fix.accuracy > 35) return;
  s.trail.push({ t: now, lat: fix.lat, lng: fix.lng });
  while (s.trail.length && now - s.trail[0].t > 180_000) s.trail.shift();
  for (let i = s.trail.length - 2; i >= 0; i--) {
    const dt = (now - s.trail[i].t) / 1000;
    if (dt < 45) continue;
    if (dt > 90) break;
    s.burst = Math.max(s.burst, distance(s.trail[i], fix) / dt);
    break;
  }
}

const ARROW_SVG = body => `<svg class="nav-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const lowerFirst = text => text ? text[0].toLowerCase() + text.slice(1) : text;
const shortTurn = step => step.text.replace(/ onto .*$/, "").replace(/ on .*$/, "");
const turnToward = (from, to, amount) => (from + ((((to - from) % 360) + 540) % 360 - 180) * amount + 360) % 360;

/** Keeps a building outline only if it's building-sized (under about 400 m across); a mall or campus-sized shape isn't a door. */
function wallsOf(rings, center) {
  if (!rings?.length) return null;
  let far = 0;
  for (const ring of rings) for (const [lng, lat] of ring) far = Math.max(far, distance(center, { lat, lng }));
  return far > 3 && far < 250 ? rings : null;
}

/** Meters from a GPS fix to the nearest wall of the outline; 0 inside it; Infinity without one. */
function toWalls(rings, fix) {
  if (!rings) return Infinity;
  const kx = Math.cos(fix.lat * RAD) * R * RAD, ky = R * RAD; // degrees to meters around the fix
  let best = Infinity, inside = false;
  for (const ring of rings) {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const ax = (ring[j][0] - fix.lng) * kx, ay = (ring[j][1] - fix.lat) * ky;
      const bx = (ring[i][0] - fix.lng) * kx, by = (ring[i][1] - fix.lat) * ky;
      if ((ay > 0) !== (by > 0) && 0 < ((bx - ax) * (0 - ay)) / (by - ay) + ax) hit = !hit;
      const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
    }
    if (hit) inside = true;
  }
  return inside ? 0 : best;
}

function distance(a, b) {
  const dLat = (b.lat - a.lat) * RAD, dLng = (b.lng - a.lng) * RAD;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
