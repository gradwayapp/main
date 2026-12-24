// GradWay University: short animated lessons on a phone that looks like GradWay.
// Each lesson is a list of steps. A step draws one screen, can type into a field,
// then moves a finger to what you'd tap. Steps play on their own or one by one.
// Progress stays in this browser only.

import { icon } from "./icons.js";
import { initAnalytics, trackEvent } from "./analytics.js";
import { resetTips } from "./tips.js";

const config = window.GRADWAY_CONFIG || {};
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
try { initAnalytics(config); } catch { /* analytics off */ }

// MARK: - The example campus in every lesson (a real GradWay campus and buildings)

const CAMPUS = "Mississippi State University";

// MARK: - Mock GradWay screens

const I = (name, cls = "") => icon(name, cls);

function statusBar() {
  return `<div class="m-status"><span>9:41</span><span class="m-status-r">${I("cloud")}</span></div>`;
}

/** The dashboard. opts: query, next, academic, help, campus, initials, scroll */
function dash(o = {}) {
  const campus = o.campus || CAMPUS;
  const initials = o.initials || "MS";
  const next = o.next || { eyebrow: "Next class", text: "Add your classes", add: true };
  return `<div class="m-app m-dash ${o.scroll ? "is-scrolled" : ""}" style="--m-campus:${o.color || "#6e1e28"}">
    ${statusBar()}
    <div class="m-dash-inner">
      <div class="m-head">
        <span class="m-seal">${h(initials)}</span>
        <div><p class="m-eyebrow">GradWay</p><p class="m-campus-name">${h(campus)}</p></div>
      </div>
      <div class="m-pills">
        <span class="m-pill" data-t="mode">${I(o.visitor ? "visitor" : "student")} ${o.visitor ? "Visitor" : "Student"}</span>
        <span class="m-pill" data-t="change">${I("swap")} Change campus</span>
      </div>
      <span class="m-pill m-weather">${I("partly")} 64° Partly cloudy</span>
      <div class="m-card m-next" data-t="next">
        <p class="m-eyebrow">${h(next.eyebrow)}</p>
        <p class="m-next-text">${next.add ? `${I("plus")} ` : ""}${h(next.text)}</p>
        ${next.sub ? `<p class="m-next-sub">${next.sub}</p>` : ""}
      </div>
      <div class="m-search" data-t="search">${I("search")}<span class="m-input" data-type>${h(o.query || "")}</span><span class="m-ph">${o.query ? "" : "Search buildings, ATMs, coffee…"}</span></div>
      <div class="m-chips">
        <span class="m-chip">${I("library")} Library</span><span class="m-chip">${I("coffee")} Coffee</span><span class="m-chip">${I("food")} Food</span><span class="m-chip">${I("parking")} Parking</span>
      </div>
      <div class="m-card m-row-card" data-t="buildings">
        <span class="m-row-icon">${I("building")}</span>
        <span><b>Find Buildings</b><small>Every building at ${h(campus)}</small></span>${I("chevronRight", "m-chev")}
      </div>
      ${o.academic ? `<p class="m-section">Academic</p>
      <div class="m-rows">
        <div class="m-row" data-t="portal"><span class="m-row-icon">${I("portal")}</span><span><b>Open your student portal</b><small>Registration, grades and fees</small></span>${I("chevronRight", "m-chev")}</div>
        <div class="m-row"><span class="m-row-icon">${I("calendar")}</span><span><b>Check important dates</b><small>Drop deadlines, breaks and finals</small></span>${I("chevronRight", "m-chev")}</div>
        <div class="m-row"><span class="m-row-icon">${I("book")}</span><span><b>Get your books</b><small>Textbooks, supplies and gear</small></span>${I("chevronRight", "m-chev")}</div>
      </div>` : ""}
      ${o.help ? `<p class="m-section">Student Help</p>
      <div class="m-rows">
        <div class="m-row"><span class="m-row-icon">${I("play")}</span><span><b>See how GradWay works</b><small>A one-minute tour</small></span>${I("chevronRight", "m-chev")}</div>
        <div class="m-row"><span class="m-row-icon">${I("clock")}</span><span><b>Plan your class day</b><small>My classes and leave-by reminders</small></span>${I("chevronRight", "m-chev")}</div>
        <div class="m-row" data-t="help"><span class="m-row-icon">${I("help")}</span><span><b>Get help fast</b><small>Call 911, campus safety, share your location</small></span>${I("chevronRight", "m-chev")}</div>
      </div>` : ""}
    </div>
    ${o.sheet || ""}
  </div>`;
}

const CAMPUS_LIST = [
  ["AL", "Alabama A&M University", "AA"], ["AL", "Auburn University", "AU"], ["AL", "University of Alabama", "UA"],
  ["MS", "Alcorn State University", "AS"], ["MS", "Jackson State University", "JS"], ["MS", "Mississippi State University", "MS"],
  ["MS", "University of Mississippi", "UM"], ["MS", "University of Southern Mississippi", "SM"], ["LA", "Louisiana State University", "LS"]
];

/** Choose your campus. opts: query, state */
function campuses(o = {}) {
  const q = (o.query || "").toLowerCase();
  const list = CAMPUS_LIST.filter(([st, name]) => (!o.state || st === o.state) && (!q || name.toLowerCase().includes(q)));
  return `<div class="m-app m-plain">
    ${statusBar()}
    <div class="m-page">
      <p class="m-eyebrow">GradWay</p>
      <p class="m-title">Choose your campus</p>
      <div class="m-search" data-t="filter">${I("search")}<span class="m-input" data-type>${h(o.query || "")}</span><span class="m-ph">${o.query ? "" : "Search 50+ campuses"}</span></div>
      <div class="m-states">${["AL", "AR", "AZ", "GA", "LA", "MS", "TX"].map(s => `<span class="m-state ${o.state === s ? "is-on" : ""}" data-t="state-${s}">${s}</span>`).join("")}</div>
      <div class="m-rows">${list.slice(0, 6).map(([st, name, ini]) => `
        <div class="m-row" data-t="campus-${ini}"><span class="m-seal sm">${ini}</span><span><b>${h(name)}</b><small>${st === "AL" ? "Alabama" : st === "LA" ? "Louisiana" : "Mississippi"}</small></span>${I("chevronRight", "m-chev")}</div>`).join("")}
      </div>
    </div>
  </div>`;
}

function confirmCampus(name, ini, color = "#6e1e28") {
  return `<div class="m-app m-confirm" style="--m-campus:${color}">
    ${statusBar()}
    <div class="m-confirm-inner">
      <span class="m-seal xl">${ini}</span>
      <p class="m-eyebrow">Welcome to</p>
      <p class="m-title center">${h(name)}</p>
      <p class="m-muted center">Buildings, directions, your classes and campus life, all in one place.</p>
      <span class="m-btn gold" data-t="use">Use this campus</span>
      <span class="m-btn glass">Choose a different campus</span>
    </div>
  </div>`;
}

const modeSheet = picked => `<div class="m-scrim"></div><div class="m-sheet">
  <p class="m-eyebrow gold">${h(CAMPUS)}</p>
  <p class="m-sheet-title">Are you a student here, or visiting?</p>
  <p class="m-muted">GradWay shows the links that fit. You can switch any time.</p>
  <div class="m-option ${picked === "student" ? "is-on" : ""}" data-t="student"><span class="m-row-icon">${I("student")}</span><span><b>I'm a student</b><small>Next class, student portal, schedule</small></span></div>
  <div class="m-option ${picked === "visitor" ? "is-on" : ""}" data-t="visitor"><span class="m-row-icon">${I("visitor")}</span><span><b>I'm visiting</b><small>Parking, the university website, campus info</small></span></div>
</div>`;

function buildings(o = {}) {
  const all = ["Colvard Student Union", "Dorman Hall", "Hand Chemistry Laboratory", "Lee Hall", "McCain Hall", "McCool Hall", "Mitchell Memorial Library", "Swalm Hall"];
  const q = (o.query || "").toLowerCase();
  const list = all.filter(n => !q || n.toLowerCase().includes(q));
  return `<div class="m-app m-plain">
    ${statusBar()}
    <div class="m-page">
      <div class="m-page-head">${I("chevronLeft")}<div><p class="m-eyebrow accent">${h(CAMPUS)}</p><p class="m-title">Buildings</p></div></div>
      <div class="m-search" data-t="filter">${I("search")}<span class="m-input" data-type>${h(o.query || "")}</span><span class="m-ph">${o.query ? "" : "Filter buildings"}</span></div>
      <div class="m-rows">${list.map(n => `<div class="m-row" data-t="b-${n.split(" ")[0]}"><span class="m-row-icon">${I("building")}</span><span><b>${h(n)}</b></span>${I("chevronRight", "m-chev")}</div>`).join("")}</div>
    </div>
  </div>`;
}

// A little map of campus streets, with optional pins, a route and the person.
function mapArt(o = {}) {
  const pins = (o.pins || []).map(([x, y, kind]) => `<g class="m-pin ${kind || ""}" transform="translate(${x} ${y})"><circle r="9"/><circle r="3.4" class="m-pin-dot"/></g>`).join("");
  const route = o.route ? `<path class="m-route ${o.drawRoute ? "is-drawing" : ""} ${o.mode === "drive" ? "is-drive" : ""}" d="M70 330 L70 250 L160 250 L160 150 L215 150"/>` : "";
  const remaining = o.walked ? `<path class="m-route" d="M160 200 L160 150 L215 150"/>` : "";
  return `<svg class="m-map" viewBox="0 0 300 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="300" height="420" class="m-ground"/>
    <rect x="96" y="176" width="52" height="58" rx="4" class="m-park"/>
    ${[[18, 40, 40, 30], [180, 40, 60, 34], [18, 120, 40, 50], [182, 98, 46, 40], [228, 176, 50, 60], [90, 300, 56, 36], [182, 280, 70, 42], [18, 270, 38, 40]].map(([x, y, w, hh]) => `<rect x="${x}" y="${y}" width="${w}" height="${hh}" rx="3" class="m-bldg"/>`).join("")}
    <rect x="190" y="130" width="50" height="40" rx="3" class="m-bldg is-target"/>
    ${["M0 250 H300", "M0 90 H300", "M70 0 V420", "M160 0 V420", "M250 0 V420", "M0 360 H300"].map(d => `<path d="${d}" class="m-street"/>`).join("")}
    <path d="M100 170 L148 240 M150 300 L250 360" class="m-path"/>
    ${o.walked ? remaining : route}
    ${pins}
    ${o.target ? `<g class="m-pin is-target" transform="translate(215 150)"><circle r="11"/><circle r="4" class="m-pin-dot"/></g>` : ""}
    ${o.me ? `<g class="m-me" transform="translate(${o.me[0]} ${o.me[1]}) rotate(${o.me[2] || 0})"><circle r="15" class="m-me-halo"/><circle r="8.5" class="m-me-dot"/>${o.nav ? `<path d="M0 -5 L4 4 L0 2 L-4 4 Z" class="m-me-arrow"/>` : ""}</g>` : ""}
  </svg>`;
}

/** The map screen. opts: query, status, notice, card, nav, arrived, pins, route, me */
function map(o = {}) {
  const nav = o.nav;
  return `<div class="m-app m-mapscreen ${nav ? "is-nav" : ""}">
    ${mapArt(o)}
    ${nav ? `
      <div class="m-nav-banner ${nav.warn ? "is-warn" : ""}"><span class="m-turn">${I(nav.arrow || "navigate")}</span><span><b>${h(nav.dist)}</b><small>${h(nav.text)}</small></span></div>
      <div class="m-nav-side"><span class="m-round">${I("layers")}</span><span class="m-round" data-t="voice">${I("bell")}</span></div>
      ${o.arrived ? "" : `<div class="m-nav-bar"><span><b>${h(nav.mins)}</b><small>${h(nav.left)} · arrive ${h(nav.eta)}</small></span><span class="m-round">${I("news")}</span><span class="m-end" data-t="end">End</span></div>`}
    ` : `
      ${statusBar()}
      <div class="m-map-top">
        <span class="m-round">${I("chevronLeft")}</span>
        <div class="m-search" data-t="search">${I("search")}<span class="m-input" data-type>${h(o.query || "")}</span><span class="m-ph">${o.query ? "" : "Search buildings, ATMs, coffee…"}</span></div>
      </div>
      ${o.chips ? `<div class="m-chips m-map-chips">${o.chips.map(([ic, label, on]) => `<span class="m-chip ${on ? "is-on" : ""}">${I(ic)} ${label}</span>`).join("")}</div>` : ""}
      ${o.status ? `<p class="m-status-pill">${h(o.status)}</p>` : ""}
      ${o.notice ? `<div class="m-notice ${o.notice.tone}"><b>${h(o.notice.title)}</b><small>${h(o.notice.body)}</small>${o.notice.buttons ? `<span class="m-notice-row">${o.notice.buttons.map(([label, cls]) => `<span class="m-btn sm ${cls}">${label}</span>`).join("")}</span>` : ""}</div>` : ""}
      ${o.card ? placeCard(o.card) : ""}
    `}
    ${o.arrived ? `<div class="m-arrived"><div class="m-arrived-card">
      <span class="m-arrived-badge">${I("pin")}</span>
      <p class="m-eyebrow gold">You've arrived</p>
      <p class="m-title center">McCool Hall</p>
      <p class="m-arrived-stats"><span><b>7</b> min</span><span><b>0.3</b> mi</span><span>on foot</span></p>
      <p class="m-arrived-class">${I("calendar")} <span><b>BIO 1134</b> at 9:00 AM</span></p>
      <span class="m-btn gold">Done</span>
    </div></div>` : ""}
  </div>`;
}

function placeCard(c) {
  const mode = c.mode || "walk";
  return `<div class="m-place">
    <span class="m-grab"></span>
    <p class="m-place-name">${h(c.name || "McCool Hall")}</p>
    <p class="m-muted">${h(c.kind || "Building")} · ${h(CAMPUS)}</p>
    <div class="m-seg">${[["walk", "Walk"], ["bike", "Bike"], ["drive", "Drive"]].map(([k, label]) => `<span class="${mode === k ? "is-on" : ""}" data-t="mode-${k}">${I(k === "drive" ? "car" : k)} ${label}</span>`).join("")}</div>
    ${mode !== "drive" ? `<span class="m-toggle ${c.stepFree ? "is-on" : ""}" data-t="stepfree">${I("wheelchair")} Step-free route</span>` : ""}
    <p class="m-route-line ${c.loading ? "is-loading" : ""}">${I(mode === "drive" ? "car" : mode)} ${h(c.line || "")}</p>
    ${c.start ? `<span class="m-btn gold block" data-t="start">${I("navigate")} Start</span>
      <div class="m-actions"><span class="m-btn glass" data-t="maps">${I("apple")} Apple Maps</span><span class="m-btn glass">${I("streetview")} Street View</span><span class="m-btn glass">${I("share")} Share</span></div>
      <span class="m-btn glass block sm" data-t="preview">${I("play")} Preview route</span>`
    : c.drive ? `<span class="m-btn gold block" data-t="directions">${I("directions")} Directions</span>
      <p class="m-muted m-alt">Open in <u>Google Maps</u> · <u>Waze</u></p>` : ""}
  </div>`;
}

function schedule(o = {}) {
  return `<div class="m-app m-plain">
    ${statusBar()}
    <div class="m-page">
      <div class="m-page-head">${I("chevronLeft")}<div><p class="m-eyebrow accent">${h(CAMPUS)}</p><p class="m-title">My classes</p></div>
        <span class="m-btn glass sm" data-t="import-top">${I("calendar")} Import</span><span class="m-btn gold sm" data-t="add">${I("plus")} Add</span></div>
      ${o.filled ? `
        <div class="m-card m-remind"><span class="m-row-icon">${I("bell")}</span><span><b>Leave-by reminders</b><small>A heads-up when it's time to walk to class</small></span><span class="m-switch is-on"></span></div>
        <p class="m-section">Tuesday</p>
        <div class="m-rows">
          <div class="m-row m-class"><span class="m-time">9:00 AM</span><span><b>BIO 1134</b><small>${I("walk")} McCool Hall · Room 120</small></span>${I("pencil", "m-chev")}</div>
          <div class="m-row m-class"><span class="m-time">11:00 AM</span><span><b>EN 1103</b><small>${I("walk")} Lee Hall · Room 214</small></span>${I("pencil", "m-chev")}</div>
          <div class="m-row m-class"><span class="m-time">2:00 PM</span><span><b>MA 1313</b><small>${I("walk")} Allen Hall · Room 012</small></span>${I("pencil", "m-chev")}</div>
        </div>` : `
        <div class="m-card m-empty">
          <b>Add your first class</b>
          <p class="m-muted">Your next class shows on the dashboard. Tap it to see the building on the map.</p>
          <span class="m-btn gold" data-t="import">${I("calendar")} Import my schedule</span>
          <span class="m-btn glass">${I("plus")} Add one class</span>
        </div>`}
      <p class="m-muted center sm">Classes are saved in this browser only.</p>
    </div>
  </div>`;
}

function importScreen() {
  return `<div class="m-app m-plain">
    ${statusBar()}
    <div class="m-page">
      <div class="m-page-head">${I("chevronLeft")}<div><p class="m-eyebrow accent">My classes</p><p class="m-title">Import your schedule</p></div></div>
      <p class="m-muted">Most student portals, Canvas and Google Calendar can export your schedule as a calendar file (.ics).</p>
      <div class="m-drop" data-t="file">${I("calendar")}<span><b>Choose a .ics file</b><small>or drop it here</small></span></div>
      <div class="m-card"><b>Or paste it from your portal</b><p class="m-muted">Copy your class list and paste it here.</p><div class="m-paste">BIO 1134 · TR 9:00 AM · McCool Hall 120</div></div>
    </div>
  </div>`;
}

function portal() {
  return `<div class="m-app m-browser">
    ${statusBar()}
    <div class="m-url">${I("shield")} my.your-university.edu</div>
    <div class="m-portal">
      <span class="m-seal xl">MS</span>
      <p class="m-title center">Student sign-in</p>
      <p class="m-muted center">Your university's own page</p>
      <div class="m-field">NetID</div><div class="m-field">Password</div>
      <span class="m-btn dark">Sign in</span>
    </div>
  </div>`;
}

// MARK: - Installing GradWay: the browser around the app, its menu, the install question, the home screen

const BROWSERS = {
  chrome: { label: "Chrome", menu: "kebab", place: "top", items: ["New tab", "New Incognito tab", "History", "Downloads", "Bookmarks", "Share…", "Add to home screen", "Desktop site"], add: "Add to home screen" },
  samsung: { label: "Samsung Internet", menu: "burger", place: "bottom", items: ["Bookmarks", "Downloads", "History", "Add page to", "Share", "Settings"], add: "Add page to", sub: ["Bookmarks", "Quick access", "Home screen"], subAdd: "Home screen" },
  firefox: { label: "Firefox", menu: "kebab", place: "top", items: ["Bookmarks", "History", "Downloads", "Find in page", "Add to Home screen", "Settings"], add: "Add to Home screen" },
  edge: { label: "Edge", menu: "dots", place: "bottom", items: ["Favorites", "History", "Downloads", "Share", "Add to phone", "Settings"], add: "Add to phone" },
  duckduckgo: { label: "DuckDuckGo", menu: "kebab", place: "top", items: ["New tab", "Bookmarks", "Add bookmark", "Share", "Add to Home Screen", "Settings"], add: "Add to Home Screen" },
  safari: { label: "iPhone & iPad", menu: "share", place: "bottom", items: ["Copy", "Add to Reading List", "Add Bookmark", "Add to Favorites", "Find on Page", "Add to Home Screen"], add: "Add to Home Screen", ios: true }
};
const BROWSER_ORDER = ["chrome", "samsung", "firefox", "edge", "duckduckgo", "safari"];

/** Which browser this is, so the install lesson starts on the right steps. */
function detectBrowser() {
  const ua = navigator.userAgent || "";
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "safari";
  if (/SamsungBrowser/.test(ua)) return "samsung";
  if (/DuckDuckGo/i.test(ua)) return "duckduckgo";
  if (/EdgA|Edg\//.test(ua)) return "edge";
  if (/Firefox|FxiOS/.test(ua)) return "firefox";
  return "chrome";
}

const menuButton = b => b.menu === "share" ? `<span class="m-bbtn" data-t="menu">${I("share")}</span>`
  : `<span class="m-bbtn" data-t="menu"><span class="m-${b.menu}" aria-hidden="true"><i></i><i></i><i></i></span></span>`;

/** GradWay open in a phone browser. o: menu (show its menu), sub (Samsung's second menu), dialog, ios */
function browserScreen(id, o = {}) {
  const b = BROWSERS[id];
  const urlBar = `<div class="m-bbar"><span class="m-burl">${I("shield")} campus.gradwayapp.com</span>${b.place === "top" ? menuButton(b) : ""}</div>`;
  const toolbar = b.place === "bottom" ? `<div class="m-btool"><span>${I("chevronLeft")}</span><span>${I("chevronRight")}</span>${b.ios ? menuButton(b) : "<span>" + I("plus") + "</span>"}<span class="m-btabs">2</span>${b.ios ? `<span class="m-bbtn"><span class="m-dots" aria-hidden="true"><i></i><i></i><i></i></span></span>` : menuButton(b)}</div>` : "";
  const list = (items, add) => items.map(x => `<div class="m-bitem ${x === add ? "is-target" : ""}" ${x === add ? 'data-t="add"' : ""}>${h(x)}</div>`).join("");
  const menu = !o.menu ? "" : b.place === "top" && !b.ios
    ? `<div class="m-scrim light"></div><div class="m-bmenu">${list(b.items, b.add)}</div>`
    : `<div class="m-scrim light"></div><div class="m-bsheet">${b.ios ? `<p class="m-bsheet-title">campus.gradwayapp.com</p>` : ""}${list(o.sub ? b.sub : b.items, o.sub ? b.subAdd : b.add)}</div>`;
  const icon192 = `<img class="m-appicon" src="icons/icon-192.png" alt="">`;
  const dialog = !o.dialog ? "" : b.ios
    ? `<div class="m-iosadd"><div class="m-iosadd-bar"><span>Cancel</span><b>Add to Home Screen</b><span class="m-iosadd-add" data-t="confirm">Add</span></div>
        <div class="m-iosadd-card">${icon192}<span><b>GradWay</b><small>campus.gradwayapp.com</small></span></div>
        <div class="m-iosadd-card m-iosadd-row"><span>Open as Web App</span><span class="m-switch is-on"></span></div></div>`
    : `<div class="m-scrim"></div><div class="m-bdialog">
        <p class="m-bdialog-title">${id === "chrome" ? "Add to home screen" : id === "edge" ? "Install app" : "Add to home screen"}</p>
        <div class="m-bdialog-app">${icon192}<span><b>GradWay</b><small>campus.gradwayapp.com</small></span></div>
        ${id === "chrome" ? `<div class="m-bitem is-target" data-t="confirm">${I("install")} Install</div><div class="m-bitem">${I("plus")} Create shortcut</div>`
          : `<div class="m-bdialog-btns"><span>Cancel</span><span class="m-bdialog-ok" data-t="confirm">${id === "edge" ? "Install" : "Add"}</span></div>`}
      </div>`;
  return `<div class="m-app m-inbrowser ${b.place === "bottom" ? "has-toolbar" : ""}">
    <div class="m-bstatus">${statusBar()}</div>
    ${urlBar}
    <div class="m-bpage">${dash().replace('class="m-app m-dash', 'class="m-embedded m-dash')}</div>
    ${toolbar}${menu}${dialog}
  </div>`;
}

/** The phone's home screen with GradWay on it. */
function homeScreen() {
  const apps = [["phone", "Phone"], ["calendar", "Calendar"], ["clock", "Clock"], ["cloud", "Weather"], ["globe", "Browser"], ["bell", "Alerts"], ["coffee", "Café"], ["book", "Books"], ["pin", "Maps"], ["tag", "Shop"], ["shield", "Settings"]];
  return `<div class="m-app m-home">
    ${statusBar()}
    <div class="m-home-grid">${apps.map(([ic, name]) => `<span class="m-home-app"><span class="m-home-icon">${I(ic)}</span><small>${name}</small></span>`).join("")}
      <span class="m-home-app is-new" data-t="gradway"><img class="m-home-icon img" src="icons/icon-192.png" alt=""><small>GradWay</small></span></div>
    <div class="m-home-dock">${["phone", "globe", "calendar", "pin"].map(ic => `<span class="m-home-icon">${I(ic)}</span>`).join("")}</div>
  </div>`;
}

function installSteps(id) {
  const b = BROWSERS[id];
  const s = (screen, caption, more = {}) => ({ screen, caption, ...more });
  const open = s(() => browserScreen(id), "", { tap: "menu" });
  const home = s(() => homeScreen(), "GradWay is on your home screen now. If you don't see it, swipe up to your list of apps.", { tap: "gradway" });
  const done = s(() => dash(), "Tap it and GradWay opens full screen, without the address bar, like any other app. Your classes and settings come with it.", { hold: 4200 });
  if (id === "chrome") return [
    { ...open, caption: "Open GradWay in Chrome and tap the three-dot menu at the top right." },
    s(() => browserScreen(id, { menu: true }), "Tap Add to home screen. Some versions of Chrome call it Install app.", { tap: "add" }),
    s(() => browserScreen(id, { dialog: true }), "Choose Install, not Create shortcut, so GradWay opens like an app. Then confirm.", { tap: "confirm" }),
    home, done];
  if (id === "samsung") return [
    { ...open, caption: "Open GradWay in Samsung Internet and tap the menu button, the three lines at the bottom right. If you see an install icon in the address bar, you can tap that instead." },
    s(() => browserScreen(id, { menu: true }), "Tap Add page to.", { tap: "add" }),
    s(() => browserScreen(id, { menu: true, sub: true }), "Tap Home screen.", { tap: "add" }),
    s(() => browserScreen(id, { dialog: true }), "Tap Add.", { tap: "confirm" }),
    home, done];
  if (id === "firefox") return [
    { ...open, caption: "Open GradWay in Firefox and tap the three-dot menu next to the address bar." },
    s(() => browserScreen(id, { menu: true }), "Tap Add to Home screen. It may say Add app to Home screen or Install.", { tap: "add" }),
    s(() => browserScreen(id, { dialog: true }), "Tap Add. If your phone asks, tap Add again or Add automatically.", { tap: "confirm" }),
    home, done];
  if (id === "edge") return [
    { ...open, caption: "Open GradWay in Edge and tap the three-dot menu at the bottom of the screen." },
    s(() => browserScreen(id, { menu: true }), "Tap Add to phone. Some versions call it Add to home screen.", { tap: "add" }),
    s(() => browserScreen(id, { dialog: true }), "Tap Install.", { tap: "confirm" }),
    home, done];
  if (id === "duckduckgo") return [
    { ...open, caption: "Open GradWay in DuckDuckGo and tap the three-dot menu at the top right." },
    s(() => browserScreen(id, { menu: true }), "Tap Add to Home Screen.", { tap: "add" }),
    s(() => browserScreen(id, { dialog: true }), "Tap Add. If your phone asks, tap Add again or Add automatically.", { tap: "confirm" }),
    home,
    s(() => browserScreen(id), "DuckDuckGo adds a shortcut, so GradWay opens in DuckDuckGo with its address bar. For the full-screen app, add it from Chrome or Samsung Internet instead.", { hold: 5200 })];
  return [ // iPhone and iPad
    { ...open, caption: "Open GradWay in Safari and tap the Share button. If you don't see it, tap the three dots first, then Share." },
    s(() => browserScreen(id, { menu: true }), "Scroll down and tap Add to Home Screen.", { tap: "add" }),
    s(() => browserScreen(id, { dialog: true }), "Tap Add. On newer iPhones, leave Open as Web App on.", { tap: "confirm" }),
    home,
    s(() => dash(), "It opens full screen like an app, and it can remind you when it's time to leave for class.", { hold: 4200 })];
}

const safetySheet = `<div class="m-scrim"></div><div class="m-sheet">
  <p class="m-sheet-title">Safety &amp; Emergency</p>
  <span class="m-btn danger block">${I("phone")} Call 911</span>
  <div class="m-rows">
    <div class="m-row"><span class="m-row-icon">${I("shield")}</span><span><b>${h(CAMPUS)} public safety</b></span>${I("chevronRight", "m-chev")}</div>
    <div class="m-row"><span class="m-row-icon">${I("shield")}</span><span><b>Police near campus</b></span>${I("pin", "m-chev")}</div>
    <div class="m-row"><span class="m-row-icon">${I("health")}</span><span><b>Clinics and hospitals</b></span>${I("pin", "m-chev")}</div>
    <div class="m-row" data-t="share"><span class="m-row-icon">${I("share")}</span><span><b>Share my location</b><small>Send a map link to someone you trust</small></span>${I("chevronRight", "m-chev")}</div>
  </div>
</div>`;

// Map pins for search results (x, y in the little map).
const PINS = {
  pharmacy: [[40, 205], [118, 120], [205, 300], [268, 70]],
  car: [[30, 330], [210, 380], [270, 230]],
  lock: [[120, 60], [262, 310]],
  hospital: [[262, 150]]
};

// MARK: - Lessons

const LESSONS = [
  {
    id: "get-started", title: "Get started", minutes: 1, icon: "sparkle", audiences: ["new", "student", "parent"],
    blurb: "Choose your campus and tell GradWay if you're a student or visiting.",
    try: "./#/campuses",
    steps: [
      { screen: () => campuses(), type: ["filter", "miss"], caption: "Open GradWay and search for your school by name." },
      { screen: () => campuses({ query: "miss" }), tap: "campus-MS", caption: "Tap your campus. GradWay covers more than 50 campuses and counting." },
      { screen: () => confirmCampus(CAMPUS, "MS"), tap: "use", caption: "Check it's the right school, then tap Use this campus." },
      { screen: () => dash({ sheet: modeSheet() }), tap: "student", caption: "Tell GradWay who you are. Students see classes and the student portal. Parents and guests: choose I'm visiting." },
      { screen: () => dash(), caption: "This is your campus dashboard: weather, your next class, search, and everything nearby. You're ready to go.", hold: 4200 }
    ]
  },
  {
    id: "install-app", title: "Put GradWay on your home screen", minutes: 1, icon: "install", audiences: ["new", "student", "parent"],
    blurb: "Install GradWay from Chrome, Samsung Internet, Firefox, Edge, DuckDuckGo or Safari so it opens like an app.",
    try: "./",
    browsers: BROWSER_ORDER,
    stepsFor: installSteps
  },
  {
    id: "find-building", title: "Find a building", minutes: 1, icon: "building", audiences: ["new", "student", "parent"],
    blurb: "Look up any building and see how long the walk is.",
    try: "./#/buildings",
    steps: [
      { screen: () => dash(), tap: "buildings", caption: "On the dashboard, tap Find Buildings to see every building on campus." },
      { screen: () => buildings(), type: ["filter", "mcc"], caption: "Type a few letters of the name. You don't need the whole thing." },
      { screen: () => buildings({ query: "mcc" }), tap: "b-McCool", caption: "Tap the building you want." },
      { screen: () => map({ target: true, me: [70, 330], card: { line: "Finding a walking route…", loading: true } }), caption: "GradWay shows it on the map and finds a route from where you are." },
      { screen: () => map({ target: true, route: true, drawRoute: true, me: [70, 330], card: { line: "7 min walk · 0.3 mi · arrive 8:52 AM", start: true } }), caption: "You'll see the walk time, the distance and when you'll arrive. You can also just type a building's name in the search bar.", hold: 4500 }
    ]
  },
  {
    id: "smart-search", title: "Smart Search", minutes: 1, icon: "search", audiences: ["new", "student", "parent"],
    blurb: "Search for what you need, like \"headache\" or \"flat tire\", and GradWay finds the right places.",
    try: "./#/map",
    steps: [
      { screen: () => map({}), type: ["search", "headache"], caption: "Search for what you need, not just place names. Try \"headache\"…" },
      { screen: () => map({ query: "headache", status: "For quick relief, here are pharmacies · 4 found", pins: PINS.pharmacy.map(p => [...p, "is-pharmacy"]), chips: [["pharmacy", "Pharmacy", true], ["health", "Health", false], ["coffee", "Coffee", false]] }), caption: "…and GradWay shows pharmacies nearby, closest first." },
      { screen: () => map({ query: "flat tire", status: "Tire and auto repair nearby · 3 found", pins: PINS.car.map(p => [...p, "is-car"]), chips: [["car", "Car care", true], ["parking", "Parking", false]] }), caption: "\"Flat tire\" finds tire and auto repair. \"Locked out\", \"cracked screen\", \"need cash\" and \"hungry\" work too." },
      { screen: () => map({ query: "chest pain", status: "Hospitals and emergency rooms nearby · 1 found", pins: PINS.hospital.map(p => [...p, "is-danger"]), notice: { tone: "is-danger", title: "If this is an emergency, call 911 now.", body: "Hospitals and emergency rooms are on the map.", buttons: [["Call 911", "danger"], ["Safety & Emergency", "glass"]] } }), caption: "For emergencies, GradWay puts Call 911 first. For stress or feeling low, it shows support lines like 988." },
      { screen: () => map({ query: "Lee Hall", target: true, card: { name: "Lee Hall", line: "5 min walk · 0.2 mi · arrive 8:50 AM", start: true } }), caption: "Building names always come first, so \"Lee Hall\" goes straight to Lee Hall.", hold: 4200 }
    ]
  },
  {
    id: "student-account", title: "Your student account", minutes: 1, icon: "portal", audiences: ["student"],
    blurb: "Get to your university's student portal for registration, grades and fees.",
    try: "./#/",
    steps: [
      { screen: () => dash(), tap: "mode", caption: "GradWay doesn't need an account. Your student account lives with your university, and GradWay takes you there. First, make sure you're in Student mode." },
      { screen: () => dash({ sheet: modeSheet("visitor") }), tap: "student", caption: "Tap I'm a student." },
      { screen: () => dash({ scroll: true, academic: true }), tap: "portal", caption: "Under Academic, tap Open your student portal." },
      { screen: () => portal(), caption: "Your university's own sign-in page opens. You sign in there, and GradWay never sees your password.", hold: 4200 },
      { screen: () => dash({ scroll: true, academic: true }), caption: "Important dates and your bookstore are right below it.", hold: 3600 }
    ]
  },
  {
    id: "class-schedule", title: "Add your class schedule", minutes: 2, icon: "calendar", audiences: ["new", "student"],
    blurb: "Import your classes once. Your next class is always on top, one tap from its building.",
    try: "./#/schedule",
    steps: [
      { screen: () => dash(), tap: "next", caption: "On the dashboard, tap Add your classes." },
      { screen: () => schedule(), tap: "import", caption: "Tap Import my schedule. You can also add one class at a time." },
      { screen: () => importScreen(), tap: "file", caption: "Export your schedule from your student portal, Canvas or Google Calendar as a .ics file and choose it here. Or copy your class list and paste it." },
      { screen: () => schedule({ filled: true }), caption: "Your classes appear by day, with their buildings and rooms. Tap the pencil to fix anything. Turn on leave-by reminders for a heads-up when it's time to walk.", hold: 4800 },
      { screen: () => dash({ next: { eyebrow: "Next class · in 45 min", text: "BIO 1134", sub: `${I("walk")} McCool Hall · Leave by 8:48 AM` } }), tap: "next", caption: "Your next class is always on top. Tap it to see the building and route.", hold: 3800 }
    ]
  },
  {
    id: "navigation", title: "Get there with navigation", minutes: 2, icon: "navigate", audiences: ["new", "student", "parent"],
    blurb: "Walk, bike or drive: arrival times, route preview, step-free routes and spoken turn-by-turn directions.",
    try: "./#/buildings",
    steps: [
      { screen: () => map({ target: true, route: true, me: [70, 330], card: { line: "7 min walk · 0.3 mi · arrive 8:52 AM", start: true } }), tap: "mode-bike", caption: "Pick a building, then choose Walk, Bike or Drive. The route updates on its own." },
      { screen: () => map({ target: true, route: true, me: [70, 330], card: { mode: "bike", line: "3 min by bike · 0.4 mi · arrive 8:48 AM", start: true } }), tap: "stepfree", caption: "Each route shows the time, the distance and when you'll arrive. Need to avoid stairs? Turn on Step-free route." },
      { screen: () => map({ target: true, route: true, drawRoute: true, me: [70, 330], card: { mode: "walk", stepFree: true, line: "Step-free · 8 min walk · 0.4 mi · arrive 8:53 AM", start: true } }), tap: "preview", caption: "Tap Preview route to watch the whole trip before you go." },
      { screen: () => map({ target: true, route: true, me: [70, 330], card: { mode: "walk", line: "7 min walk · 0.3 mi · arrive 8:52 AM", start: true } }), tap: "start", caption: "Ready? Tap Start for turn-by-turn directions, right in your browser." },
      { screen: () => map({ target: true, route: true, me: [70, 290, 0], nav: { dist: "250 ft", text: "Turn right onto Hardy Road", arrow: "chevronRight", mins: "6 min", left: "0.3 mi", eta: "8:52 AM" } }), caption: "The next turn shows at the top and is read out loud. The map turns with you. Keep GradWay open and your screen on while you walk.", hold: 4600 },
      { screen: () => map({ target: true, walked: true, me: [120, 205, 0], nav: { warn: true, dist: "Rerouting…", text: "Finding a new way to McCool Hall", arrow: "swap", mins: "5 min", left: "0.2 mi", eta: "8:52 AM" } }), caption: "Took a different path? GradWay finds a new route for you.", hold: 3600 },
      { screen: () => map({ target: true, me: [215, 150, 0], nav: { dist: "", text: "" }, arrived: true }), caption: "When you arrive, GradWay tells you, along with your class there today.", hold: 4000 },
      { screen: () => map({ target: true, route: true, mode: "drive", me: [70, 330], card: { mode: "drive", line: "3 min drive · 1.1 mi · arrive 8:48 AM", drive: true } }), tap: "directions", caption: "Driving? Tap Directions to open Apple Maps or Google Maps, or choose Waze.", hold: 3800 }
    ]
  },
  {
    id: "switch-campus", title: "Switch campuses", minutes: 1, icon: "swap", audiences: ["student", "parent"],
    blurb: "Visiting another school, or have kids at two? Switch in a tap.",
    try: "./#/campuses",
    steps: [
      { screen: () => dash(), tap: "change", caption: "On the dashboard, tap Change campus." },
      { screen: () => campuses(), tap: "state-AL", caption: "Tap a state to narrow the list, or search by name." },
      { screen: () => campuses({ state: "AL" }), tap: "campus-UA", caption: "Choose the campus." },
      { screen: () => confirmCampus("University of Alabama", "UA", "#7a1d2b"), tap: "use", caption: "Confirm, and the whole app switches." },
      { screen: () => dash({ campus: "University of Alabama", initials: "UA", color: "#7a1d2b", next: { eyebrow: "Next class", text: "Add your classes", add: true } }), caption: "Each campus keeps its own classes, so switching back is just as quick.", hold: 4000 }
    ]
  },
  {
    id: "safety", title: "Stay safe and get help", minutes: 1, icon: "shield", audiences: ["new", "student", "parent"],
    blurb: "Call 911, reach campus police and share your location from anywhere in GradWay.",
    try: "./#/",
    steps: [
      { screen: () => dash({ scroll: true, help: true }), tap: "help", caption: "Under Student Help, tap Get help fast." },
      { screen: () => dash({ scroll: true, help: true, sheet: safetySheet }), tap: "share", caption: "Call 911, reach campus public safety, or find police and clinics nearby. Share my location sends a map link to someone you trust.", hold: 4600 },
      { screen: () => map({ query: "stressed", status: "Campus health and nearby clinics · 2 found", pins: [[118, 120, "is-pharmacy"], [205, 300, "is-pharmacy"]], notice: { tone: "is-care", title: "It's okay to reach out.", body: "Call or text 988 to talk with someone, any time.", buttons: [["Call 988", "gold"], ["Text 988", "glass"]] } }), caption: "Feeling stressed or overwhelmed? Searching for it shows support lines and campus health first.", hold: 4600 }
    ]
  }
];

const AUDIENCES = {
  all: { note: "" },
  new: { note: "Start here: the lessons that get you going on your first day." },
  student: { note: "Everything a student uses week to week." },
  parent: { note: "For parents, families and campus visitors: finding your way, getting there and staying safe." }
};

const TIPS = [
  ["install", "Keep it on your home screen", "Watch the home screen lesson for your browser. GradWay then opens like an app."],
  ["clock", "Tap your next class", "The Next class card opens the building and the route in one tap."],
  ["bell", "Leave-by reminders", "Turn them on in My classes to get a heads-up when it's time to walk."],
  ["tag", "Deals of the Month", "Student discounts on food, books and digital tools, updated monthly."],
  ["moon", "Light or dark", "Tap the sun or moon at the top of the dashboard to switch."],
  ["parking", "Visiting? Start with Parking", "Visitor mode puts parking first, then the building you need."],
  ["wheelchair", "Step-free routes", "Avoids stairs when there's another way. Turn it on in any walking route."],
  ["flyover", "Preview your route", "On a short route, tap Preview route and the map flies along it before you go."],
  ["shield", "Private by design", "No account, no sign-up. Your classes stay in your browser."]
];

const FAQ = [
  ["Does GradWay cost anything?", "No. GradWay is free for students, families and visitors."],
  ["Do students need to make an account?", "No. GradWay works without a sign-up. For registration, grades and fees, GradWay opens the university's own student portal, and students sign in there."],
  ["Is my location tracked?", "GradWay uses your location only on your phone, to show where you are and find routes. It never stores where you've been. Campus reports count trips anonymously, in totals only."],
  ["Does it work on iPhone and Android?", "Yes. GradWay works in any modern browser on iPhone, iPad, Android and computers. To keep it on your home screen, watch the lesson Put GradWay on your home screen and pick your browser."],
  ["Is it official for my university?", "GradWay is independent and isn't affiliated with any university. It uses public campus information and maps. Universities can partner with us for checked building data and campus alerts."],
  ["Which campuses does it cover?", "More than 50 campuses across Mississippi, Alabama, Louisiana, Georgia, Texas and more. You can see the full list when you choose your campus."],
  ["What if something looks wrong?", "Tap Tell us what to improve on the dashboard, and we'll fix it."]
];

// MARK: - Progress (this browser only)

const KEY = "gradway.university";
const loadDone = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || "{}").done || []); } catch { return new Set(); } };
const saveDone = done => { try { localStorage.setItem(KEY, JSON.stringify({ done: [...done] })); } catch { /* private mode */ } };
let done = loadDone();
let audience = "all";

// MARK: - Page

$("#gu-year").textContent = new Date().getFullYear();
$("#gu-crest").innerHTML = crest();
$("[data-player=close]").innerHTML = I("close");
// Narration is switched off for now, while better voice options are researched. Set NARRATION_ON to
// true to bring back the "Read aloud" control and the speed choice.
const NARRATION_ON = false;
// Narration needs the browser's speech voices. Some browsers (DuckDuckGo and in-app browsers on Android)
// have none, so say so instead of leaving the control missing.
document.getElementById("gu-narration").hidden = !NARRATION_ON;
if (NARRATION_ON && (typeof speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined")) {
  document.getElementById("gu-narration").classList.add("is-unavailable");
  $("#gu-narrate-note").textContent = "Narration isn't available in this browser. Open GradWay University in Chrome, Safari, Samsung Internet, Edge or Firefox to have lessons read aloud.";
}
$("[data-player=prev]").innerHTML = I("chevronLeft");
$("[data-player=next]").innerHTML = I("chevronRight");

function renderProgress() {
  const n = LESSONS.filter(l => done.has(l.id)).length, total = LESSONS.length;
  const r = 26, c = 2 * Math.PI * r;
  $("#gu-progress").innerHTML = `
    <svg viewBox="0 0 64 64" class="gu-ring" aria-hidden="true"><circle cx="32" cy="32" r="${r}" class="gu-ring-bg"/><circle cx="32" cy="32" r="${r}" class="gu-ring-fg" style="stroke-dasharray:${c};stroke-dashoffset:${c * (1 - n / total)}"/></svg>
    <div><b>${n} of ${total}</b><span>${n === total ? "All lessons done. You're a GradWay grad." : n ? "lessons done. Keep going!" : "lessons done. Start with Get started."}</span></div>`;
}

function renderGrid() {
  const shown = LESSONS.filter(l => audience === "all" || l.audiences.includes(audience));
  $("#gu-audience-note").textContent = AUDIENCES[audience].note;
  $("#gu-audience-note").hidden = !AUDIENCES[audience].note;
  $("#gu-grid").innerHTML = shown.map(l => {
    const n = LESSONS.indexOf(l) + 1;
    const isDone = done.has(l.id);
    return `<li><button class="gu-lesson card glass ${isDone ? "is-done" : ""}" type="button" data-lesson="${l.id}" aria-label="Lesson ${n}: ${h(l.title)}, ${l.minutes} minute${l.minutes > 1 ? "s" : ""}${isDone ? ", done" : ""}">
      <span class="gu-lesson-top"><span class="gu-lesson-icon">${I(l.icon)}</span><span class="gu-lesson-num">Lesson ${n}</span><span class="gu-lesson-badge">${isDone ? `${I("sparkle")} Done` : `${l.minutes} min`}</span></span>
      <span class="gu-lesson-title">${h(l.title)}</span>
      <span class="gu-lesson-blurb">${h(l.blurb)}</span>
      <span class="gu-lesson-play">${I("play")} ${isDone ? "Watch again" : "Watch lesson"}</span>
    </button></li>`;
  }).join("");
}

$("#gu-tips").innerHTML = TIPS.map(([ic, t, d]) => `<li class="gu-tip"><span class="gu-tip-icon">${I(ic)}</span><span><b>${h(t)}</b><span class="muted">${h(d)}</span></span></li>`).join("");
$("#gu-faq").innerHTML = FAQ.map(([q, a]) => `<details class="gu-q"><summary>${h(q)}${I("chevronDown", "gu-q-chev")}</summary><p>${h(a)}</p></details>`).join("");

document.querySelector(".gu-audience").addEventListener("click", e => {
  const b = e.target.closest("[data-audience]");
  if (!b) return;
  audience = b.dataset.audience;
  document.querySelectorAll("[data-audience]").forEach(x => x.setAttribute("aria-checked", String(x === b)));
  renderGrid();
  trackEvent("university-audience", audience);
});
$("#gu-grid").addEventListener("click", e => {
  const b = e.target.closest("[data-lesson]");
  if (b) openLesson(b.dataset.lesson);
});

renderProgress();
renderGrid();

// MARK: - Narration: the device's own voice reads each caption (off until someone turns it on)

const NARRATION_KEY = "gradway.guNarration";
const synth = NARRATION_ON && typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined" ? speechSynthesis : null;
let narrating = false;
try { narrating = Boolean(synth) && localStorage.getItem(NARRATION_KEY) === "1"; } catch { /* storage unavailable */ }
// One standard narrator for every lesson: the device's natural American English voice (a recorded
// GradWay voice may replace it later). Speed is chosen in the player and remembered on this device.
const VOICE_KEY = "gradway.guVoice", RATE_KEY = "gradway.guRate";
const RATES = [0.8, 1, 1.25, 1.5];
let voiceChoice = "auto", rate = 1;
try { localStorage.removeItem(VOICE_KEY); rate = RATES.includes(+localStorage.getItem(RATE_KEY)) ? +localStorage.getItem(RATE_KEY) : 1; } catch { /* storage unavailable */ }
let voice = null;
const ACCENTS = { US: "American", GB: "British", AU: "Australian", IE: "Irish", IN: "Indian", ZA: "South African", NZ: "New Zealand", CA: "Canadian", SG: "Singaporean", NG: "Nigerian", KE: "Kenyan", PH: "Philippine", HK: "Hong Kong", SC: "Scottish" };
const QUALITY = /natural|neural|premium|enhanced|online|wavenet|studio/i;
const englishVoices = () => (synth?.getVoices?.() || []).filter(v => /^en([-_]|$)/i.test(v.lang));
const uriOf = v => String(v.voiceURI || v.name || "");
const accentOf = v => ACCENTS[(v.lang.split(/[-_]/)[1] || "").toUpperCase()] || "English";
/** "Ava · American, enhanced" */
const voiceLabel = v => `${v.name.replace(/^(Microsoft|Google|Apple)\s+/i, "").replace(/\s*\((Natural|Enhanced|Premium)\)/i, "").replace(/\s+Online.*$/i, "").replace(/\s*-\s*English.*$/i, "").trim()} · ${accentOf(v)}${QUALITY.test(v.name) ? ", enhanced" : ""}`;
function autoVoice(voices) {
  return voices.find(v => /^en[-_]US/i.test(v.lang) && QUALITY.test(v.name))
    || voices.find(v => /^en[-_]US/i.test(v.lang) && /samantha|google us|aria|jenny|ava|allison/i.test(v.name))
    || voices.find(v => /^en[-_]US/i.test(v.lang)) || voices[0] || null;
}
function pickVoice() {
  const voices = englishVoices();
  voice = (voiceChoice !== "auto" && voices.find(v => uriOf(v) === voiceChoice)) || autoVoice(voices);
  fillVoiceSelect(voices);
}

/** The Voice list: Automatic first, then this device's English voices, American and enhanced ones first. */
function fillVoiceSelect(voices = englishVoices()) {
  const select = document.getElementById("gu-voice-select");
  if (!select) return; // the Voice list was retired: one standard narrator
  if (!select) return;
  const sorted = [...voices].sort((a, b) =>
    (accentOf(a) === "American" ? 0 : 1) - (accentOf(b) === "American" ? 0 : 1) ||
    (QUALITY.test(b.name) ? 1 : 0) - (QUALITY.test(a.name) ? 1 : 0) ||
    voiceLabel(a).localeCompare(voiceLabel(b)));
  const seen = new Set();
  const options = sorted.filter(v => !seen.has(uriOf(v)) && seen.add(uriOf(v)));
  const auto = autoVoice(voices);
  const chosenHere = options.some(v => uriOf(v) === voiceChoice);
  select.innerHTML = `<option value="auto">Automatic${auto ? ` (${voiceLabel(auto).split(" · ")[0]})` : ""}</option>` +
    options.map(v => `<option value="${uriOf(v).replace(/"/g, "&quot;")}">${voiceLabel(v).replace(/</g, "&lt;")}</option>`).join("");
  select.value = chosenHere ? voiceChoice : "auto"; // a voice picked on another device falls back to Automatic
}
function setSpeedRadios() { document.querySelectorAll("input[name=gu-speed]").forEach(r => { r.checked = +r.value === rate; }); }
// A device's odd voice list must never stop the lessons from working.
const safePick = () => { try { pickVoice(); } catch (error) { console.warn("GradWay: voices", error); } };
if (synth) { safePick(); synth.addEventListener?.("voiceschanged", safePick); }

const SPEAKER = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>`;
function setNarrateButton() {
  const b = document.querySelector("[data-player=narrate]");
  if (!b) return;
  const settings = document.getElementById("gu-voice");
  // Voice and speed are always there to explore; they apply once narration is on.
  if (settings) { settings.hidden = !synth; if (synth) { fillVoiceSelect(); setSpeedRadios(); } }
  b.setAttribute("aria-pressed", String(narrating));
  b.classList.toggle("is-on", narrating);
  b.innerHTML = narrating
    ? `${SPEAKER}<path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg><span>Narration on</span>`
    : `${SPEAKER}<path d="m16 9.5 5 5m0-5-5 5"/></svg><span>Narration off</span>`;
}

function stopSpeaking() { try { synth?.cancel(); } catch { /* nothing playing */ } }

/** Reads a caption aloud; onEnd runs when it finishes (or after a safe estimate, if the browser never says). */
function speak(text, onEnd) {
  stopSpeaking();
  const spoken = String(text).replace(/…/g, ", ").replace(/"/g, "");
  let finished = false;
  const finish = () => { if (!finished) { finished = true; onEnd?.(); } };
  try {
    const u = new SpeechSynthesisUtterance(spoken);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || "en-US";
    u.rate = rate;
    u.onend = finish;
    u.onerror = finish;
    synth.speak(u);
  } catch { finish(); return; }
  // Some browsers never report the end; don't let the lesson stall.
  setTimeout(finish, 2500 + (spoken.split(/\s+/).length * 450) / rate);
}

// MARK: - Player

const player = { lesson: null, step: 0, playing: false, timers: [], token: 0 };
const dialog = $("#gu-player");

/** A lesson's steps; the install lesson has a set for each browser. */
const stepsOf = lesson => lesson.stepsFor ? lesson.stepsFor(player.browser) : lesson.steps;
player.browser = detectBrowser();

/** The browser picker, shown only for lessons that differ by browser. */
function drawBrowsers(lesson) {
  const box = $("#gu-browsers");
  box.hidden = !lesson.browsers;
  if (!lesson.browsers) return;
  box.querySelector(".gu-browser-list").innerHTML = lesson.browsers.map(id => `<label><input type="radio" name="gu-browser" value="${id}" ${id === player.browser ? "checked" : ""}><span>${h(BROWSERS[id].label)}</span></label>`).join("");
}

function openLesson(id, { autoplay = true, browser } = {}) {
  const lesson = LESSONS.find(l => l.id === id);
  if (!lesson) return;
  if (browser && BROWSERS[browser]) player.browser = browser;
  player.lesson = lesson;
  player.step = 0;
  drawBrowsers(lesson);
  const n = LESSONS.indexOf(lesson) + 1;
  $("#gu-player-kicker").textContent = `Lesson ${n} of ${LESSONS.length} · ${lesson.minutes} min`;
  $("#gu-player-title").textContent = lesson.title;
  $("#gu-try").href = lesson.try;
  const next = LESSONS[n];
  $("#gu-next-lesson").hidden = !next;
  if (next) $("#gu-next-lesson").textContent = `Next lesson: ${next.title}`;
  drawSteps(lesson);
  if (!dialog.open) dialog.showModal();
  try { history.replaceState(null, "", `#${id}`); } catch { /* file preview */ }
  trackEvent("university-lesson", lesson.browsers ? `${id}:${player.browser}` : id);
  player.playing = autoplay && !reduceMotion;
  setNarrateButton();
  showStep(0);
}

function drawSteps(lesson) {
  $("#gu-steps").innerHTML = stepsOf(lesson).map((s, i) => `<li><button type="button" data-step="${i}"><span class="gu-step-n">${i + 1}</span><span>${h(s.caption)}</span></button></li>`).join("");
  $("#gu-dots").innerHTML = stepsOf(lesson).map(() => "<span></span>").join("");
}

function clearTimers() { player.timers.forEach(clearTimeout); player.timers = []; player.token++; stopSpeaking(); }
const later = (fn, ms) => { const token = player.token; player.timers.push(setTimeout(() => { if (token === player.token) fn(); }, ms)); };

function showStep(i) {
  clearTimers();
  const lesson = player.lesson, steps = stepsOf(lesson);
  player.step = Math.max(0, Math.min(steps.length - 1, i));
  const step = steps[player.step];
  const screen = $("#gu-screen");
  screen.innerHTML = step.screen();
  screen.querySelector(".m-app")?.classList.add("is-entering");
  $("#gu-caption").textContent = step.caption;
  document.querySelectorAll("#gu-steps li").forEach((li, n) => { li.classList.toggle("is-on", n === player.step); li.classList.toggle("is-past", n < player.step); });
  document.querySelectorAll("#gu-dots span").forEach((d, n) => d.classList.toggle("is-on", n <= player.step));
  document.querySelector("#gu-steps li.is-on")?.scrollIntoView({ block: "nearest" });
  const finger = $("#gu-finger");
  finger.className = "gu-finger";
  setPlayButton();
  // The last step counts the lesson as done.
  if (player.step === steps.length - 1) markDone(lesson.id);

  let t = reduceMotion ? 0 : 600;
  if (step.type) {
    const [target, text] = step.type;
    const field = screen.querySelector(`[data-t="${target}"] [data-type]`);
    const ph = screen.querySelector(`[data-t="${target}"] .m-ph`);
    if (field) {
      pointAt(target, true);
      if (reduceMotion) { field.textContent = text; if (ph) ph.textContent = ""; }
      else {
        [...text].forEach((ch, n) => later(() => { if (ph) ph.textContent = ""; field.textContent += ch; }, t + 300 + n * 95));
        t += 300 + text.length * 95 + 350;
      }
    }
  }
  if (step.tap) {
    later(() => pointAt(step.tap), t);
    later(() => tapAt(step.tap), t + (reduceMotion ? 0 : 750));
    t += reduceMotion ? 0 : 1300;
  }
  // With narration on, the step waits for the voice to finish (and for its animation), then moves on.
  let animDone = false, speechDone = !narrating;
  const maybeAdvance = () => { if (player.playing && animDone && speechDone) advance(); };
  if (narrating) {
    const token = player.token;
    later(() => speak(step.caption, () => { if (token === player.token) { speechDone = true; later(maybeAdvance, 700); } }), reduceMotion ? 0 : 250);
  }
  if (player.playing) later(() => { animDone = true; maybeAdvance(); }, Math.max(t + 1400, narrating ? t + 600 : (step.hold || 3400)));
}

function targetEl(name) { return $("#gu-screen").querySelector(`[data-t="${name}"]`); }

/** Moves the finger over what's tapped next. */
function pointAt(name, quick = false) {
  const el = targetEl(name), finger = $("#gu-finger");
  if (!el) return;
  const screen = $("#gu-screen").getBoundingClientRect(), r = el.getBoundingClientRect();
  const x = r.left - screen.left + Math.min(r.width * 0.5, 120), y = r.top - screen.top + r.height * 0.55;
  if (!finger.classList.contains("is-on")) {
    finger.style.transition = "none";
    finger.style.transform = `translate(${x + 40}px, ${y + 70}px)`;
    finger.getBoundingClientRect();
    finger.style.transition = "";
  }
  finger.classList.add("is-on");
  requestAnimationFrame(() => { finger.style.transform = `translate(${x}px, ${y}px)`; });
  if (quick) later(() => finger.classList.remove("is-on"), 900);
}

function tapAt(name) {
  const el = targetEl(name), finger = $("#gu-finger");
  finger.classList.add("is-tap");
  el?.classList.add("m-pressed");
  later(() => finger.classList.remove("is-tap"), 380);
}

function advance() {
  const steps = stepsOf(player.lesson);
  if (player.step < steps.length - 1) showStep(player.step + 1);
  else { player.playing = false; setPlayButton(); $("#gu-try").focus({ preventScroll: true }); }
}

function setPlayButton() {
  const last = player.step === stepsOf(player.lesson).length - 1;
  const b = document.querySelector("[data-player=toggle]");
  b.innerHTML = player.playing ? `${I("pause")} Pause` : last && !player.playing ? `${I("play")} Watch again` : `${I("play")} Play`;
  b.setAttribute("aria-label", player.playing ? "Pause lesson" : "Play lesson");
}

function markDone(id) {
  if (done.has(id)) return;
  done.add(id);
  saveDone(done);
  renderProgress();
  renderGrid();
  trackEvent("university-complete", id);
}

dialog.addEventListener("change", e => {
  if (e.target.name === "gu-browser") {
    player.browser = e.target.value;
    drawSteps(player.lesson);
    trackEvent("university-browser", player.browser);
    showStep(0);
    return;
  }
  if (e.target.id === "gu-voice-select") {
    voiceChoice = e.target.value;
    try { localStorage.setItem(VOICE_KEY, voiceChoice); } catch { /* storage unavailable */ }
    pickVoice();
  } else if (e.target.name === "gu-speed") {
    rate = +e.target.value;
    try { localStorage.setItem(RATE_KEY, String(rate)); } catch { /* storage unavailable */ }
  } else return;
  trackEvent("university-voice", `${voiceChoice === "auto" ? "auto" : "picked"}@${rate}`);
  // Let them hear the new choice on the current step.
  showStep(player.step);
});

dialog.addEventListener("click", e => {
  if (e.target === dialog) return closePlayer();
  const step = e.target.closest("[data-step]");
  if (step) { player.playing = false; return showStep(Number(step.dataset.step)); }
  const b = e.target.closest("[data-player]");
  if (!b) return;
  const action = b.dataset.player;
  if (action === "close") closePlayer();
  else if (action === "prev") { player.playing = false; showStep(player.step - 1); }
  else if (action === "next") { player.playing = false; showStep(player.step + 1); }
  else if (action === "toggle") {
    const last = player.step === stepsOf(player.lesson).length - 1;
    player.playing = !player.playing;
    if (player.playing && last) showStep(0);
    else if (player.playing) showStep(player.step);
    else { clearTimers(); setPlayButton(); }
  } else if (action === "narrate") {
    narrating = !narrating;
    try { localStorage.setItem(NARRATION_KEY, narrating ? "1" : "0"); } catch { /* storage unavailable */ }
    setNarrateButton();
    trackEvent("university-narration", narrating ? "on" : "off");
    // Read the current step now (or stop), keeping the lesson where it is.
    showStep(player.step);
  } else if (action === "sample") {
    clearTimers();
    player.playing = false;
    setPlayButton();
    speak(`Hi! I'll read each step of the lesson${rate === 1 ? "" : rate < 1 ? ", a little slower" : ", a little faster"}.`);
    trackEvent("university-voice-sample", voice ? voiceLabel(voice) : "auto");
  } else if (action === "next-lesson") {
    const next = LESSONS[LESSONS.indexOf(player.lesson) + 1];
    if (next) openLesson(next.id);
  } else if (action === "share") share(b);
});
dialog.addEventListener("close", () => { clearTimers(); try { history.replaceState(null, "", location.pathname + location.search); } catch {} });
addEventListener("keydown", e => {
  if (!dialog.open) return;
  if (e.key === "ArrowRight") { player.playing = false; showStep(player.step + 1); }
  if (e.key === "ArrowLeft") { player.playing = false; showStep(player.step - 1); }
});

function closePlayer() { clearTimers(); dialog.close(); }

async function share(button) {
  const url = `${location.origin}${location.pathname}#${player.lesson.id}`;
  try { await navigator.clipboard.writeText(url); button.textContent = "Link copied"; }
  catch { button.textContent = url; }
  setTimeout(() => { button.textContent = "Copy a link to this lesson"; }, 2400);
}

// A link like university.html#navigation opens that lesson.
// The install lesson can name a browser too: university.html#install-app/samsung
function openLinked() {
  const [linked, browser] = location.hash.slice(1).split("/");
  if (LESSONS.some(l => l.id === linked) && !(dialog.open && player.lesson?.id === linked)) openLesson(linked, { autoplay: false, browser });
}
openLinked();
addEventListener("hashchange", openLinked);

// MARK: - The GradWay University crest (an original mark: a shield, a route and a G)

function crest() {
  return `<svg viewBox="0 0 120 136" class="gu-crest-svg" role="img" aria-label="GradWay University crest">
    <defs><linearGradient id="gu-cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1f2a48"/><stop offset="1" stop-color="#0d1322"/></linearGradient></defs>
    <path d="M60 4 L110 20 V66 C110 98 88 118 60 132 C32 118 10 98 10 66 V20 Z" fill="url(#gu-cg)" stroke="#e4b463" stroke-width="4"/>
    <path d="M60 14 L100 27 V65 C100 91 83 108 60 120 C37 108 20 91 20 65 V27 Z" fill="none" stroke="#e4b463" stroke-opacity=".35" stroke-width="1.5"/>
    <path d="M36 92 C44 80 52 86 58 76 C64 66 74 70 82 58" fill="none" stroke="#4fb3ff" stroke-width="4" stroke-linecap="round" stroke-dasharray="1 8"/>
    <circle cx="36" cy="92" r="4.5" fill="#4fb3ff"/>
    <path d="M82 50 C82 46 79 43 75.5 43 C72 43 69 46 69 50 C69 55 75.5 61 75.5 61 C75.5 61 82 55 82 50 Z" fill="#e4b463" transform="translate(6 -4)"/>
    <text x="60" y="64" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-weight="700" font-size="40" fill="#f6f1e7">G</text>
    <path d="M42 101 h36" stroke="#e4b463" stroke-width="1.5" stroke-opacity=".5"/>
    <text x="60" y="111" text-anchor="middle" font-family="IBM Plex Sans, system-ui, sans-serif" font-weight="700" font-size="7" letter-spacing="1" fill="#e4b463">EST. 2016</text>
  </svg>`;
}

// "Show the app tips again": the first-time tips play on the next visit to the app.
document.getElementById("gu-replay-tips")?.addEventListener("click", () => {
  resetTips();
  trackEvent("tips-replay", "university");
  location.href = "./#/";
});
