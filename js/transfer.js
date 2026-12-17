/* © Oakland Software Co. All rights reserved. */
// "Move to another device": copies this device's GradWay (classes, spots, tours, name, settings, Rewards sign-in)
// to the student's other device, with no account.
//
// One device shows a QR code (and the same code in letters). The code is the secret: the data is locked with a key
// made from it (AES-GCM) before it leaves the device, and the Worker only ever sees a hash of the code and the locked
// copy, held up to 10 minutes for one pickup. The device that scans works out its part from what's waiting:
// a waiting receiver means "send to it", a waiting copy means "bring it here".
import { qrSVG } from "./qr.js";
import { icon } from "./icons.js";
import { escapeHTML as h } from "./map.js";
import { store } from "./store.js";

const PREFIX = "gradway.";
// Stays on this device: caches, device-only switches and subscriptions, admin pages' keys.
const SKIP = /^gradway\.(cache\.|routes|sunAt|seen|movedFrom|installDismissed|calendarFeed|pushReminders|notified|test-|demo)|Editor|Admin|sponsorDraft|register|insight/i;
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // Crockford: no I, L, O, U to misread
const CODE_LENGTH = 12;
const TTL_MS = 10 * 60 * 1000;
const POLL_MS = 2000;

let ctx = null;
let ui = { step: "start" };
let pollTimer = null;
let scanStop = null;
let usedLink = null; // the #/move/CODE link already acted on
let drawnHash = null;

// MARK: - The code, its id and its key

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, b => ALPHABET[b % 32]).join("");
}

/** Accepts what a person types or a scanned link: spaces, dashes, lower case, O for 0 and I/L for 1. */
export function cleanCode(text) {
  const raw = String(text || "").trim();
  const fromLink = /#\/move\/([0-9A-Za-z-]+)/.exec(raw);
  const code = (fromLink ? fromLink[1] : raw).toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return code.length === CODE_LENGTH && [...code].every(c => ALPHABET.includes(c)) ? code : null;
}

const spaced = code => code.match(/.{1,4}/g).join("-");
const toHex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
const toB64 = buf => { let s = ""; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));

async function idFor(code) {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`gradway-move-id|${code}`)));
}

async function keyFor(code) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(code), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: new TextEncoder().encode("gradway-move-v1"), iterations: 150000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function lock(code, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(code), new TextEncoder().encode(JSON.stringify(payload)));
  return { iv: toB64(iv), data: toB64(data) };
}

async function unlock(code, { iv, data }) {
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, await keyFor(code), fromB64(data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// MARK: - What moves

const movable = key => key && key.startsWith(PREFIX) && !SKIP.test(key);

function movableKeys() {
  const keys = [];
  try { for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (movable(key)) keys.push(key); } } catch { /* storage blocked */ }
  return keys;
}

function snapshot() {
  const d = {};
  for (const key of movableKeys()) { try { d[key] = localStorage.getItem(key); } catch { /* skip */ } }
  return { v: 1, at: new Date().toISOString(), device: deviceName(), d };
}

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPad|Macintosh.*Mobile/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/Mac/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows computer";
  if (/CrOS/.test(ua)) return "Chromebook";
  return "other device";
}

const parse = text => { try { return JSON.parse(text); } catch { return text; } };
const count = (value, inner) => Array.isArray(value) ? value.length : value && typeof value === "object" ? Object.values(value).reduce((n, v) => n + (inner ? count(v) : 1), 0) : 0;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Plain words for what a copy holds, e.g. ["Your name (Terence)", "6 classes", …]. */
export function summarize(payload) {
  const v = key => payload?.d?.[PREFIX + key] != null ? parse(payload.d[PREFIX + key]) : null;
  const lines = [];
  if (v("firstName")) lines.push(`Your name (${v("firstName")})`);
  if (v("campus")) lines.push(`Your campus: ${v("campus")}`);
  const classes = count(v("classes")); if (classes) lines.push(plural(classes, "class", "classes"));
  const saved = count(v("savedSpots")); if (saved) lines.push(plural(saved, "saved spot"));
  const tours = count(v("tours")); if (tours) lines.push(plural(tours, "tour"));
  const shortlist = count(v("shortlist")); if (shortlist) lines.push(`${plural(shortlist, "school")} on your shortlist`);
  const visits = count(v("visits")); if (visits) lines.push(plural(visits, "visit plan"));
  const teams = count(v("teams"), true); if (teams) lines.push(plural(teams, "favorite team"));
  const walks = count(v("walkLog")); if (walks) lines.push(`${plural(walks, "walk")} in your weekly recap`);
  if (v("rewardsToken")) lines.push("Your GradWay Rewards sign-in (it moves, so this device signs out)");
  const settings = Object.keys(payload?.d || {}).length;
  if (settings) lines.push("Your settings: map look, travel mode, theme and more");
  return lines;
}

// Combine: keep what's here and add what's new. Lists join (no repeats), per-campus maps join, single values stay.
function merge(here, there) {
  if (here == null) return there;
  if (Array.isArray(here) && Array.isArray(there)) {
    const keyOf = item => item && typeof item === "object" && item.id != null ? `id:${item.id}` : JSON.stringify(item);
    const seen = new Set(here.map(keyOf));
    return [...here, ...there.filter(item => !seen.has(keyOf(item)))];
  }
  if (here && there && typeof here === "object" && typeof there === "object" && !Array.isArray(here) && !Array.isArray(there)) {
    const out = { ...here };
    for (const [k, value] of Object.entries(there)) out[k] = k in here ? merge(here[k], value) : value;
    return out;
  }
  return here;
}

/** Saves a received copy. how: "combine" (default) or "replace" (this device matches the other one). */
export function applyCopy(payload, how = "combine") {
  const incoming = Object.entries(payload?.d || {}).filter(([key, value]) => movable(key) && typeof value === "string");
  if (how === "replace") {
    const keep = new Set(incoming.map(([key]) => key));
    for (const key of movableKeys()) if (!keep.has(key)) localStorage.removeItem(key);
    for (const [key, value] of incoming) localStorage.setItem(key, value);
  } else {
    for (const [key, value] of incoming) {
      const now = localStorage.getItem(key);
      localStorage.setItem(key, now == null ? value : JSON.stringify(merge(parse(now), parse(value))));
    }
  }
  try { localStorage.setItem(`${PREFIX}movedFrom`, JSON.stringify(payload.device || "another device")); } catch { /* fine */ }
}

// MARK: - The Worker

async function api(id, { method = "GET", body, peek } = {}) {
  const base = ctx.endpoint;
  if (!base) throw new Error("Moving isn't set up on this copy of GradWay.");
  const response = await fetch(`${base}/move/${id}${peek ? "?peek=1" : ""}`, {
    method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, cache: "no-store"
  }).catch(() => { throw new Error("You're offline, or GradWay couldn't be reached. Check your connection and try again."); });
  const result = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 404) throw new Error(result.error || "Something went wrong. Try again.");
  return result;
}

// MARK: - Page

export function renderMove(context) {
  ctx = context;
  const { view } = context;
  if (!view.dataset.moveBound) { bind(view); view.dataset.moveBound = "1"; }
  // Coming back to the page (a new address): a finished or failed move starts over.
  if (location.hash !== drawnHash && ["done-sent", "done-got", "error"].includes(ui.step)) ui = { step: "start" };
  const linked = context.code && cleanCode(context.code);
  // A code in the link (#/move/CODE, e.g. scanned with the phone's camera app): use it once, unless something's under way.
  if (linked && linked !== usedLink && ["start", "done-sent", "done-got", "error"].includes(ui.step)) { usedLink = linked; join(linked); return; }
  draw();
}

/** Leaving the page: stop the camera and the waiting. */
export function leaveMove() {
  stopScan();
  clearTimeout(pollTimer);
  pollTimer = null;
  ui = { step: "start" };
}

function draw() {
  const { view } = ctx;
  const header = `<header class="page-header"><a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a><div><p class="eyebrow accent">No account needed</p><h1 class="page-title">Move to another device</h1></div></header>`;
  drawnHash = location.hash;
  view.innerHTML = `${header}<div class="move" aria-live="polite">${body()}</div>${ctx.footer()}`;
  if (ui.step === "scan") startScan();
  if (ui.step === "show") tickClock();
}

const isPhone = () => matchMedia("(pointer: coarse)").matches && innerWidth < 820;

function body() {
  switch (ui.step) {
    case "start": {
      const scanFirst = isPhone();
      const scan = `<button type="button" class="row" data-move="scan"><span class="row-icon">${icon("camera")}</span><span class="row-text"><span class="row-title">Scan a code</span><span class="row-sub">Your other device is showing a code. Scan it here.</span></span>${icon("chevronRight", "row-chevron")}</button>`;
      const show = `<button type="button" class="row" data-move="show-send"><span class="row-icon">${icon("upload")}</span><span class="row-text"><span class="row-title">Send from this device</span><span class="row-sub">Show a code, then scan it with your other device</span></span>${icon("chevronRight", "row-chevron")}</button>
        <button type="button" class="row" data-move="show-get"><span class="row-icon">${icon("download")}</span><span class="row-text"><span class="row-title">Get my GradWay here</span><span class="row-sub">Show a code, then scan it with the device that has your GradWay</span></span>${icon("chevronRight", "row-chevron")}</button>`;
      return `<p class="move-intro">Copy your classes, saved spots, tours, name and settings between your phone and laptop. It's locked with the code on screen before it leaves, and deleted from GradWay's server as soon as it's picked up, or after 10 minutes.</p>
        <p class="move-tip muted small">${scanFirst ? "On a phone? Scan the code your laptop shows." : "On a laptop? Show a code here and scan it with your phone."}</p>
        <div class="rows">${scanFirst ? scan + show : show + scan}</div>`;
    }
    case "show": {
      const sending = ui.role === "send";
      const otherSteps = sending ? "Move to another device › Scan a code" : "Move to another device › Scan a code";
      return `<section class="card glass move-show">
          <p class="eyebrow">${sending ? "Sending from this device" : "Getting it on this device"}</p>
          <div class="move-qr">${qrSVG(`${location.origin}${location.pathname}#/move/${ui.code}`, { label: "Code for your other device" })}</div>
          <p class="move-code" aria-label="Code: ${[...ui.code].join(" ")}">${spaced(ui.code)}</p>
          <p class="move-clock muted small" id="move-clock"></p>
          <p class="move-status">${ui.status || (sending ? "Waiting for your other device to scan…" : "Waiting for your other device to send…")}</p>
          <ol class="move-steps small"><li>On your other device, open GradWay.</li><li>Go to <b>${otherSteps}</b> (at the bottom of the dashboard).</li><li>Scan this code, or type it in.</li></ol>
        </section>
        <button type="button" class="link-btn move-alt" data-move="cancel">Start over</button>`;
    }
    case "scan":
      return `<section class="card glass move-scan">
          <div class="move-video" id="move-video-box"><video id="move-video" playsinline muted aria-label="Camera view"></video><span class="move-frame" aria-hidden="true"></span></div>
          <p class="move-status" id="move-scan-status">${ui.status || "Point your camera at the code on your other device."}</p>
          <form class="move-type" data-form="move-code">
            <label for="move-code-input">Or type the code</label>
            <div class="move-type-row"><input id="move-code-input" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text" placeholder="XXXX-XXXX-XXXX" maxlength="20" value="${h(ui.typed || "")}"><button class="btn btn-gold btn-small" type="submit">Continue</button></div>
            ${ui.error ? `<p class="move-error" role="alert">${h(ui.error)}</p>` : ""}
          </form>
        </section>
        <button type="button" class="link-btn move-alt" data-move="cancel">Start over</button>`;
    case "joining":
      return `<section class="card glass"><p class="move-status">Connecting to your other device…</p></section>`;
    case "confirm-send":
      return `<section class="card glass">
          <h2 class="move-h">Send to your other device?</h2>
          <p class="muted">Your other device will get:</p>
          <ul class="move-list">${summarize(ui.payload).map(line => `<li>${h(line)}</li>`).join("") || "<li>Your settings</li>"}</ul>
          <button type="button" class="btn btn-gold btn-block" data-move="send-now">Send</button>
        </section>
        <button type="button" class="link-btn move-alt" data-move="cancel">Cancel</button>`;
    case "preview":
      return `<section class="card glass">
          <h2 class="move-h">From your ${h(ui.payload.device || "other device")}</h2>
          <ul class="move-list">${summarize(ui.payload).map(line => `<li>${h(line)}</li>`).join("")}</ul>
          <fieldset class="move-how"><legend>On this device</legend>
            <label class="move-choice"><input type="radio" name="move-how" value="combine" checked><span><b>Combine</b><span class="muted small">Keep what's here and add what's new</span></span></label>
            <label class="move-choice"><input type="radio" name="move-how" value="replace"><span><b>Replace</b><span class="muted small">Make this device match your ${h(ui.payload.device || "other device")}</span></span></label>
          </fieldset>
          <button type="button" class="btn btn-gold btn-block" data-move="apply">Bring it here</button>
        </section>
        <button type="button" class="link-btn move-alt" data-move="cancel">Cancel</button>`;
    case "done-sent":
      return `<section class="card glass move-done"><span class="move-done-icon">${icon("checkmark")}</span><h2 class="move-h">Sent</h2>
          <p class="muted">Your other device has it. Finish there by choosing Combine or Replace.${ui.signedOut ? " GradWay Rewards moved too, so this device is signed out of Rewards." : ""}</p>
          <a class="btn btn-glass btn-block" href="#/">Back to the dashboard</a></section>`;
    case "done-got":
      return `<section class="card glass move-done"><span class="move-done-icon">${icon("checkmark")}</span><h2 class="move-h">Your GradWay is here</h2>
          <p class="muted">Everything from your ${h(ui.from || "other device")} is on this device now.</p>
          <button type="button" class="btn btn-gold btn-block" data-move="open">Open my dashboard</button></section>`;
    case "error":
      return `<section class="card glass"><h2 class="move-h">${h(ui.title || "That didn't work")}</h2><p class="muted">${h(ui.error)}</p>
          ${ui.switchTo ? `<button type="button" class="btn btn-gold btn-block" data-move="${ui.switchTo}">${ui.switchTo === "show-get" ? "Get my GradWay here instead" : "Send from this device instead"}</button>` : ""}
          <button type="button" class="btn btn-glass btn-block" data-move="cancel">Start over</button></section>`;
    default: return "";
  }
}

function fail(error, extra = {}) {
  stopScan();
  clearTimeout(pollTimer);
  ui = { step: "error", error: error?.message || String(error), ...extra };
  draw();
}

// MARK: - Showing a code (this device sends, or waits to get)

async function show(role) {
  const code = newCode();
  ui = { step: "show", role, code, id: await idFor(code), until: Date.now() + TTL_MS };
  draw();
  try {
    if (role === "send") {
      ui.hadRewards = Boolean(store.rewardsToken);
      await api(ui.id, { method: "PUT", body: await lock(code, snapshot()) });
    } else await api(ui.id, { method: "PUT", body: { wait: true } });
    ctx.track("move-show", role);
    poll();
  } catch (error) { fail(error); }
}

function poll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => {
    if (ui.step !== "show") return;
    if (Date.now() > ui.until) return fail(new Error("The code ran out after 10 minutes. Start over for a new one."), { title: "Time's up" });
    try {
      const { state } = await api(ui.id, { peek: true });
      if (ui.role === "send" && state === "picked") return sent();
      if (ui.role === "get" && state === "ready") return pickUp(ui.code, ui.id);
    } catch { /* a blip: keep waiting */ }
    poll();
  }, POLL_MS);
}

function tickClock() {
  const el = document.getElementById("move-clock");
  if (!el || ui.step !== "show") return;
  const left = Math.max(0, ui.until - Date.now());
  el.textContent = `Good for ${Math.floor(left / 60000)}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`;
  setTimeout(tickClock, 1000);
}

function sent() {
  clearTimeout(pollTimer);
  const signedOut = Boolean(ui.hadRewards && store.rewardsToken);
  if (signedOut) { store.rewardsToken = null; store.rewardsMe = null; }
  ctx.track("move-sent", "done");
  ui = { step: "done-sent", signedOut: ui.hadRewards };
  draw();
}

// MARK: - Scanning or typing a code (this device works out whether it sends or gets)

async function join(code) {
  stopScan();
  ui = { step: "joining" };
  draw();
  try {
    const id = await idFor(code);
    const { state } = await api(id, { peek: true });
    if (state === "waiting") {
      ui = { step: "confirm-send", code, id, payload: snapshot() };
      draw();
    } else if (state === "ready") await pickUp(code, id);
    else if (state === "picked") fail(new Error("That code was already used. Start over on your other device for a new one."), { title: "Code already used" });
    else fail(new Error("Check the code, or start over on your other device. Codes work for 10 minutes."), { title: "That code isn't active" });
  } catch (error) { fail(error); }
}

async function sendNow() {
  const { code, id } = ui;
  ui.hadRewards = Boolean(store.rewardsToken);
  try {
    await api(id, { method: "PUT", body: await lock(code, snapshot()) });
    ctx.track("move-sent", "scan");
    sentAfterPickup(id);
  } catch (error) {
    if (/sending too/.test(error.message)) fail(error, { switchTo: "show-get" });
    else fail(error);
  }
}

// The receiver picks up within seconds (it's already waiting); Rewards signs out here only once it has.
function sentAfterPickup(id) {
  ui = { step: "show", role: "send", id, code: ui.code, until: Date.now() + TTL_MS, hadRewards: ui.hadRewards, status: "Sending… finish on your other device." };
  draw();
  poll();
}

async function pickUp(code, id) {
  clearTimeout(pollTimer);
  try {
    const result = await api(id);
    if (result.state !== "ready") return fail(new Error("That code was already used. Start over on your other device for a new one."), { title: "Code already used" });
    const payload = await unlock(code, result).catch(() => { throw new Error("This copy couldn't be opened. Start over on both devices."); });
    if (!payload?.d) throw new Error("This copy is empty. Start over on both devices.");
    ui = { step: "preview", payload };
    ctx.track("move-got", "preview");
    draw();
  } catch (error) { fail(error); }
}

// MARK: - Camera

async function loadJsQR() {
  if (window.jsQR) return window.jsQR;
  await new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "vendor/jsqr.js";
    script.onload = resolve;
    script.onerror = () => reject(new Error("The scanner couldn't load."));
    document.head.append(script);
  });
  return window.jsQR;
}

async function startScan() {
  stopScan();
  const video = document.getElementById("move-video");
  const status = document.getElementById("move-scan-status");
  if (!video) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    document.getElementById("move-video-box")?.setAttribute("hidden", "");
    if (status) status.textContent = "This browser can't use the camera here. Type the code from your other device instead.";
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch {
    document.getElementById("move-video-box")?.setAttribute("hidden", "");
    if (status) status.textContent = "Camera is off for GradWay. Type the code from your other device instead, or allow the camera in your browser's settings.";
    return;
  }
  if (!document.contains(video)) { stream.getTracks().forEach(t => t.stop()); return; }
  video.srcObject = stream;
  await video.play().catch(() => {});
  let stopped = false;
  scanStop = () => { stopped = true; stream.getTracks().forEach(t => t.stop()); };
  const detector = "BarcodeDetector" in window ? await (async () => {
    try { return (await window.BarcodeDetector.getSupportedFormats()).includes("qr_code") ? new window.BarcodeDetector({ formats: ["qr_code"] }) : null; } catch { return null; }
  })() : null;
  const jsQR = detector ? null : await loadJsQR().catch(() => null);
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d", { willReadFrequently: true });
  const look = async () => {
    if (stopped) return;
    if (!document.contains(video)) return stopScan();
    let text = null;
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        if (detector) text = (await detector.detect(video))[0]?.rawValue || null;
        else if (jsQR) {
          const scale = Math.min(1, 640 / video.videoWidth);
          canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
          g.drawImage(video, 0, 0, canvas.width, canvas.height);
          text = jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" })?.data || null;
        }
      }
    } catch { /* next frame */ }
    const code = text && cleanCode(text);
    if (code) { navigator.vibrate?.(30); return join(code); }
    if (text && status) status.textContent = "That's not a GradWay code. Scan the code under Move to another device.";
    setTimeout(look, 180);
  };
  look();
}

function stopScan() {
  if (scanStop) { scanStop(); scanStop = null; }
}

// MARK: - Taps

function bind(view) {
  view.addEventListener("click", event => {
    const target = event.target.closest("[data-move]");
    if (!target || !ctx.isCurrent()) return;
    const what = target.dataset.move;
    if (what === "scan") { ui = { step: "scan" }; draw(); }
    else if (what === "show-send") show("send");
    else if (what === "show-get") show("get");
    else if (what === "cancel") { leaveMove(); ui = { step: "start" }; if (location.hash.startsWith("#/move/")) location.hash = "#/move"; else draw(); }
    else if (what === "send-now") { target.disabled = true; sendNow(); }
    else if (what === "apply") {
      const how = view.querySelector('input[name="move-how"]:checked')?.value || "combine";
      try { applyCopy(ui.payload, how); } catch { return fail(new Error("This device's storage is full or blocked, so nothing was changed.")); }
      ctx.track("move-got", how);
      ui = { step: "done-got", from: ui.payload.device };
      draw();
    } else if (what === "open") { location.hash = "#/"; location.reload(); }
  });
  view.addEventListener("submit", event => {
    if (event.target.dataset.form !== "move-code") return;
    event.preventDefault();
    const typed = event.target.elements.code.value;
    const code = cleanCode(typed);
    if (!code) { ui = { step: "scan", typed, error: "Codes are 12 letters and numbers, like K7PQ-X9M2-TAB4." }; draw(); return; }
    join(code);
  });
}
