// Missing places (places-admin.html): searches that found nothing, student suggestions, and campus picks
// served by the Worker. Uses the admin key ("*" in KEYS); it's sent only to GradWay's server.

import { loadCampuses } from "./data.js";
import { CATEGORIES } from "./search.js";

const config = window.GRADWAY_CONFIG;
const base = String((config.picksURL && config.picksURL !== "auto" ? config.picksURL : config.insightsEndpoint) || "").replace(/\/$/, "");
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => Number(n || 0).toLocaleString("en-US");
const STORAGE = "gradway.placesAdmin";
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORAGE) || "{}"); } catch { return {}; } })();
const KINDS = { academic: "Academic building", food: "Food", coffee: "Coffee", library: "Library or study spot", books: "Bookstore", atm: "ATM", parking: "Parking", gym: "Gym", pharmacy: "Pharmacy",
  health: "Health clinic", restroom: "Restroom", printing: "Printing", groceries: "Groceries", gas: "Gas station", laundry: "Laundry", water: "Water", study: "Study spot", other: "Something else" };
const QUICK = { food: "Food", coffee: "Coffee", library: "Library", books: "Bookstore", atm: "ATM", parking: "Parking", gym: "Gym", pharmacy: "Pharmacy", restroom: "Restroom" };
let data = null, campuses = [];
const PROBLEMS = { hours: "Hours are wrong", closed: "Closed for good", location: "Wrong spot on the map", door: "Route went to the wrong door", name: "Name is wrong", other: "Something else" };

const status = (el, text, bad = false) => { el.textContent = text; el.classList.toggle("warn", bad); };
const norm = s => String(s || "").toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const titleCase = s => String(s).replace(/\b[a-z]/g, c => c.toUpperCase());
const day = d => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const mapsLink = (lat, lng) => `https://www.google.com/maps?q=${lat},${lng}`;

// What was pasted into the key box, made usable: the whole KEYS secret gives its "*" key, quotes around a key are dropped,
// and the notification key (a JSON key with "kty") is turned away with a clear message instead of "Not authorized."
function adminKey() {
  const raw = $("#key").value.trim();
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { /* a plain key */ }
  if (parsed && typeof parsed === "object") {
    if (parsed.kty) throw new Error("That's the notification key (VAPID_KEY). Paste the \"*\" admin key from KEYS instead.");
    if (typeof parsed["*"] === "string") return parsed["*"].trim();
    throw new Error("Paste only the \"*\" admin key from KEYS, not the whole list.");
  }
  return raw.replace(/^["'“”]+|["'“”,]+$/g, "");
}

async function call(path, { method = "GET", body } = {}) {
  const response = await fetch(`${base}/places${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminKey()}` }, body: body ? JSON.stringify(body) : undefined
  });
  const out = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(out.error || `Error ${response.status}`);
  return out;
}

function monthRange() {
  const [y, m] = ($("#month").value || new Date().toISOString().slice(0, 7)).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${y}-${String(m).padStart(2, "0")}-01`, to: `${y}-${String(m).padStart(2, "0")}-${last}` };
}

async function load() {
  status($("#status"), "Loading…");
  try {
    const { from, to } = monthRange();
    data = await call(`/admin?campus=${encodeURIComponent($("#campus").value)}&from=${from}&to=${to}`);
    try { localStorage.setItem(STORAGE, JSON.stringify($("#remember").checked ? { key: adminKey(), campus: $("#campus").value } : { campus: $("#campus").value })); } catch { /* private mode */ }
    status($("#status"), "");
    draw();
    $("#panels").hidden = false;
  } catch (error) { status($("#status"), error.message, true); $("#panels").hidden = true; }
}

/** True when a pick already answers this search (its name or another name contains it). */
function covered(query, campus) {
  const q = norm(query);
  return data.picks.some(p => (!campus || p.campus === campus) && [p.name, ...(p.aliases || [])].some(n => norm(n).includes(q) || q.includes(norm(n))));
}

function draw() {
  const all = data.campus === "*";
  const everything = data.allSuggestions ||= data.suggestions;
  const reports = data.reports = everything.filter(s => s.category === "report");
  data.suggestions = everything.filter(s => s.category !== "report");
  const waiting = [...data.suggestions, ...reports].filter(s => s.status === "new");
  const share = data.totals.searches ? Math.round(100 * data.totals.empty / data.totals.searches) : 0;
  $("#stats").innerHTML = [
    [fmt(data.totals.searches), "searches", ""], [fmt(data.totals.empty), "found nothing", `${share}% of searches`],
    [fmt(waiting.length), "suggestions and reports waiting", ""], [fmt(data.picks.length), "picks added here", ""]
  ].map(([n, label, sub]) => `<div class="rwa-stat"><b>${h(n)}</b><span>${h(label)}</span>${sub ? `<span class="muted small">${h(sub)}</span>` : ""}</div>`).join("");
  $("#by-campus").innerHTML = all && data.byCampus.length ? `<table class="rwa-table"><thead><tr><th scope="col">Campus</th><th scope="col">Searches</th><th scope="col">Found nothing</th></tr></thead><tbody>${data.byCampus.map(r =>
    `<tr><td>${h(r.campus)}</td><td>${fmt(r.searches)}</td><td>${fmt(r.empty)} (${r.searches ? Math.round(100 * r.empty / r.searches) : 0}%)</td></tr>`).join("")}</tbody></table>` : "";

  $("#suggestions").innerHTML = data.suggestions.length ? data.suggestions.map(s => `
    <div class="admin-item" data-id="${h(s.id)}">
      <div class="admin-item-main"><p>${h(s.name)}</p>
        <span class="muted small">${h(KINDS[s.category] || s.category)}${all ? ` · ${h(s.campus)}` : ""} · ${h(new Date(s.created).toLocaleDateString())}${s.query ? ` · searched "${h(s.query)}"` : ""}</span>
        ${s.note ? `<span class="small">“${h(s.note)}”</span>` : ""}
        <a class="linkish small" href="${h(mapsLink(s.lat, s.lng))}" target="_blank" rel="noopener">See the spot in Google Maps</a></div>
      ${s.status === "new" ? `<div class="admin-item-actions"><button class="btn btn-gold btn-small" type="button" data-approve>Approve…</button><button class="btn btn-glass btn-small danger" type="button" data-decline>Decline</button></div>`
        : `<span class="admin-badge ${s.status === "added" ? "st-live" : "st-ended"}">${s.status === "added" ? "Added" : "Declined"}</span>`}
    </div>`).join("") : `<p class="muted">No suggestions this month.</p>`;
  $("#reports").innerHTML = reports.length ? reports.map(r => `
    <div class="admin-item" data-id="${h(r.id)}">
      <div class="admin-item-main"><p>${h(r.name)} · ${h(PROBLEMS[r.query] || "Something's wrong")}</p>
        <span class="muted small">${all ? `${h(r.campus)} · ` : ""}${h(new Date(r.created).toLocaleDateString())}</span>
        ${r.note ? `<span class="small">“${h(r.note)}”</span>` : ""}
        <a class="linkish small" href="${h(mapsLink(r.lat, r.lng))}" target="_blank" rel="noopener">See the spot in Google Maps</a></div>
      ${r.status === "new" ? `<div class="admin-item-actions"><button class="btn btn-gold btn-small" type="button" data-fix>Fix with a pick…</button><button class="btn btn-glass btn-small" type="button" data-fixed>Mark fixed</button><button class="btn btn-glass btn-small danger" type="button" data-decline>Dismiss</button></div>`
        : `<span class="admin-badge ${r.status === "added" ? "st-live" : "st-ended"}">${r.status === "added" ? "Fixed" : "Dismissed"}</span>`}
    </div>`).join("") : `<p class="muted">No reports this month.</p>`;
  drawMissing();
  $("#categories").innerHTML = data.categories.length ? `<thead><tr><th scope="col">Quick search</th>${all ? `<th scope="col">Campus</th>` : ""}<th scope="col">Times</th><th></th></tr></thead><tbody>${data.categories.map(c =>
    `<tr><td>${h(QUICK[c.category] || c.category)}</td>${all ? `<td>${h(c.campus)}</td>` : ""}<td>${fmt(c.count)}</td><td><button class="linkish" type="button" data-add-kind="${h(c.category)}" data-campus="${h(c.campus || data.campus)}">Add a pick</button></td></tr>`).join("")}</tbody>`
    : `<caption class="muted">Every quick search found something.</caption>`;
  $("#picks").innerHTML = data.picks.length ? data.picks.map(p => `
    <div class="admin-item" data-pick="${h(p.id)}">
      <div class="admin-item-main"><p>${h(p.name)}</p>
        <span class="muted small">${h(KINDS[p.category] || p.category)}${all ? ` · ${h(p.campus)}` : ""}${p.where ? ` · ${h(p.where)}` : ""}${p.aliases?.length ? ` · also "${h(p.aliases.join('", "'))}"` : ""}</span>
        <a class="linkish small" href="${h(mapsLink(p.lat, p.lng))}" target="_blank" rel="noopener">See the spot in Google Maps</a></div>
      <div class="admin-item-actions"><button class="btn btn-glass btn-small" type="button" data-edit>Edit</button><button class="btn btn-glass btn-small danger" type="button" data-remove>Remove</button></div>
    </div>`).join("") : `<p class="muted">None yet.</p>`;
  $("#pick-campus-field").hidden = !all;
  drawWords();
  fillMeanings(); fillWordCampuses();
  drawParking();
}

/** A word already taught for this campus or every campus. */
function taughtWord(query, campus) {
  const q = norm(query);
  return (data.words || []).find(w => norm(w.word) === q && (w.campus === "*" || !campus || campus === "*" || w.campus === campus));
}
const meaningLabel = key => CATEGORIES[key] ? (CATEGORIES[key].reason || CATEGORIES[key].label) : key;

/** The "Show" list: kinds of places, then menu items and things to buy. */
function fillMeanings() {
  const sel = $("#word").means;
  if (sel.options.length) return;
  const entries = Object.entries(CATEGORIES);
  const group = (label, list) => `<optgroup label="${h(label)}">${list.map(([k, c]) => `<option value="${h(k)}">${h(c.reason || c.label)}</option>`).join("")}</optgroup>`;
  sel.innerHTML = group("Kinds of places", entries.filter(([, c]) => !c.menu).sort((a, b) => a[1].label.localeCompare(b[1].label)))
    + group("Menu items and things to buy", entries.filter(([, c]) => c.menu).sort((a, b) => a[1].label.localeCompare(b[1].label)));
}
function fillWordCampuses() {
  const sel = $("#word").campus;
  const current = data.campus === "*" ? [] : [data.campus];
  sel.innerHTML = [...current, ...campuses.map(c => c.name).filter(n => n !== data.campus)].map(n => `<option value="${h(n)}">${h(n)}</option>`).join("")
    + `<option value="*">Every campus</option>`;
}
// Parking by permit: a campus's permits and evening rule, and its lots.
const COMMON = [{ id: "commuter", name: "Commuter" }, { id: "resident", name: "Resident" }, { id: "faculty", name: "Faculty and staff" }];
function drawParking() {
  const all = data.campus === "*", parking = data.parking || { rules: null, lots: [] };
  $("#park-all").hidden = !all;
  $("#park-rules").hidden = all; $("#lot").hidden = all;
  const r = parking.rules, f = $("#park-rules");
  if (!all) {
    f.permits.value = r?.permits?.map(p => p.name).join(", ") || "";
    f.openAfter.value = r?.openAfter || ""; f.openUntil.value = r?.openUntil || "07:00";
    f.openWeekends.checked = Boolean(r?.openWeekends); f.anyoneAfter.checked = Boolean(r?.anyoneAfter); f.source.value = r?.source || "";
    const permits = [...(r?.permits?.length ? r.permits : COMMON), { id: "visitor", name: "Visitors (paid or timed)" }];
    $("#lot-permits").innerHTML = permits.map(p => `<label class="check-row"><input type="checkbox" name="permit" value="${h(p.id)}"> <span>${h(p.name)}</span></label>`).join("");
  }
  const name = id => [...(r?.permits || COMMON), { id: "visitor", name: "Visitors" }].find(p => p.id === id)?.name || id;
  $("#lots").innerHTML = parking.lots.length ? parking.lots.map(l => `
    <div class="admin-item" data-pick="${h(l.id)}">
      <div class="admin-item-main"><p>${h(l.name)}</p>
        <span class="muted small">${l.permits.length ? h(l.permits.map(name).join(", ")) : "No permits chosen"}${l.reserved ? " · reserved at all hours" : ""}${l.note ? ` · ${h(l.note)}` : ""}${all ? ` · ${h(l.campus)}` : ""}</span>
        <a class="linkish small" href="${h(mapsLink(l.lat, l.lng))}" target="_blank" rel="noopener">See the spot in Google Maps</a></div>
      <div class="admin-item-actions"><button class="btn btn-glass btn-small" type="button" data-edit-lot>Edit</button><button class="btn btn-glass btn-small danger" type="button" data-remove>Remove</button></div>
    </div>`).join("") : `<p class="muted">No lots described yet.</p>`;
}

function drawWords() {
  const all = data.campus === "*";
  $("#words").innerHTML = (data.words || []).length ? data.words.map(w => `
    <div class="admin-item" data-pick="${h(w.id)}">
      <div class="admin-item-main"><p>“${h(w.word)}”</p>
        <span class="muted small">${h(meaningLabel(w.means))} · ${w.campus === "*" ? "every campus" : h(w.campus)}</span></div>
      <div class="admin-item-actions"><button class="btn btn-glass btn-small" type="button" data-teach="${h(w.word)}" data-campus="${h(w.campus)}" data-means="${h(w.means)}">Change</button><button class="btn btn-glass btn-small danger" type="button" data-remove>Remove</button></div>
    </div>`).join("") : `<p class="muted">None yet${all ? "" : " for this campus"}.</p>`;
}
function openWord({ word = "", campus, means }) {
  fillMeanings(); fillWordCampuses();
  const f = $("#word");
  f.word.value = word;
  if (campus) f.campus.value = campus;
  if (means) f.means.value = means;
  $("#word-error").hidden = true;
  status($("#word-status"), "");
  $("#word-card").scrollIntoView({ behavior: "smooth", block: "start" });
  f.means.focus({ preventScroll: true });
}

function drawMissing() {
  const all = data.campus === "*", min = +$("#min").value;
  const rows = data.missing.filter(m => m.count >= min);
  $("#missing").innerHTML = rows.length ? `<thead><tr><th scope="col">Searched for</th>${all ? `<th scope="col">Campus</th>` : ""}<th scope="col">Times</th><th scope="col">Last</th><th></th></tr></thead><tbody>${rows.map(m =>
    `<tr><td>"${h(m.query)}"</td>${all ? `<td>${h(m.campus)}</td>` : ""}<td>${fmt(m.count)}</td><td>${h(day(m.last))}</td><td>${taughtWord(m.query, m.campus || data.campus) ? `<span class="admin-badge st-live">Taught</span>`
      : covered(m.query, m.campus || data.campus) ? `<span class="admin-badge st-live">Has a pick</span>`
      : `<span class="pa-row-actions"><button class="linkish" type="button" data-add-query="${h(m.query)}" data-campus="${h(m.campus || data.campus)}">Add a pick</button>
         <button class="linkish" type="button" data-teach="${h(m.query)}" data-campus="${h(m.campus || data.campus)}">Teach GradWay</button></span>`}</td></tr>`).join("")}</tbody>`
    : `<caption class="muted">${data.missing.length ? "Nothing searched that many times. Try a lower number." : "Every search found something this month."}</caption>`;
}

function openPick(values) {
  const f = $("#pick");
  f.reset();
  for (const [k, v] of Object.entries(values)) if (f[k] && v != null) f[k].value = Array.isArray(v) ? v.join(", ") : v;
  if (values.lat != null) f.coords.value = `${values.lat}, ${values.lng}`;
  status($("#pick-status"), values.suggestion ? "From a suggestion: check the details, then save." : "");
  $("#pick-error").hidden = true;
  $("#pick-card").scrollIntoView({ behavior: "smooth", block: "start" });
  f.name.focus({ preventScroll: true });
}

$("#load").addEventListener("click", load);
$("#min").addEventListener("change", () => data && drawMissing());
$("#panels").addEventListener("click", async event => {
  const t = event.target.closest("button");
  if (!t) return;
  const item = t.closest("[data-id]"), pickItem = t.closest("[data-pick]");
  if (t.matches("[data-approve]")) {
    const s = data.suggestions.find(x => x.id === item.dataset.id);
    openPick({ suggestion: s.id, campus: s.campus, name: s.name, category: s.category, lat: s.lat, lng: s.lng, aliases: s.query && s.query !== s.name.toLowerCase() ? [s.query] : [] });
  } else if (t.matches("[data-fix]")) {
    const r = data.reports.find(x => x.id === item.dataset.id);
    const existing = data.picks.find(p => p.campus === r.campus && norm(p.name) === norm(r.name));
    openPick(existing ? { ...existing, suggestion: r.id } : { suggestion: r.id, campus: r.campus, name: r.name, category: "other", lat: r.lat, lng: r.lng });
    status($("#pick-status"), `From a report (${PROBLEMS[r.query] || "something's wrong"}${r.note ? `: “${r.note}”` : ""}): correct the details, then save.`);
  } else if (t.matches("[data-edit-lot]")) {
    const l = data.parking.lots.find(x => x.id === pickItem.dataset.pick), f = $("#lot");
    f.reset(); f.id.value = l.id; f.name.value = l.name; f.coords.value = `${l.lat}, ${l.lng}`; f.reserved.checked = Boolean(l.reserved); f.note.value = l.note || "";
    f.querySelectorAll("[name=permit]").forEach(c => { c.checked = l.permits.includes(c.value); });
    f.scrollIntoView({ behavior: "smooth", block: "start" });
  } else if (t.matches("[data-fixed]")) {
    t.disabled = true;
    try { await call("/admin/fixed", { method: "POST", body: { id: item.dataset.id } }); await load(); } catch (error) { status($("#status"), error.message, true); }
  } else if (t.matches("[data-decline]")) {
    t.disabled = true;
    try { await call("/admin/decline", { method: "POST", body: { id: item.dataset.id } }); await load(); } catch (error) { status($("#status"), error.message, true); }
  } else if (t.dataset.addQuery) {
    openPick({ campus: t.dataset.campus, name: titleCase(t.dataset.addQuery), aliases: [t.dataset.addQuery] });
  } else if (t.dataset.teach != null) {
    openWord({ word: t.dataset.teach, campus: t.dataset.campus, means: t.dataset.means });
  } else if (t.dataset.addKind) {
    openPick({ campus: t.dataset.campus, category: t.dataset.addKind });
  } else if (t.matches("[data-edit]")) {
    const p = data.picks.find(x => x.id === pickItem.dataset.pick);
    openPick({ ...p });
  } else if (t.matches("[data-remove]")) {
    if (t.dataset.sure !== "1") { t.dataset.sure = "1"; t.textContent = "Yes, remove"; return; }
    try { await call(`/admin/pick?id=${encodeURIComponent(pickItem.dataset.pick)}`, { method: "DELETE" }); await load(); } catch (error) { status($("#status"), error.message, true); }
  }
});
$("#pick").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, err = $("#pick-error");
  err.hidden = true;
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(f.coords.value);
  const campus = data.campus === "*" ? f.campus.value : data.campus;
  if (!f.name.value.trim() || !m) { err.textContent = "A pick needs a name and its latitude and longitude, like 34.62359, -89.97312."; err.hidden = false; return; }
  try {
    await call("/admin/pick", { method: "POST", body: { id: f.id.value || undefined, suggestion: f.suggestion.value || undefined, campus, name: f.name.value, category: f.category.value,
      lat: +m[1], lng: +m[2], where: f.where.value, hours: f.hours.value, phone: f.phone.value, url: f.url.value, aliases: f.aliases.value } });
    f.reset();
    await load();
    status($("#pick-status"), `Saved. It shows up in GradWay at ${campus} within 5 minutes.`);
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});

$("#word").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, err = $("#word-error");
  err.hidden = true;
  const word = f.word.value.trim();
  if (!word) { err.textContent = "Type the word students search for."; err.hidden = false; return; }
  try {
    await call("/admin/word", { method: "POST", body: { campus: f.campus.value, word, means: f.means.value } });
    const where = f.campus.value === "*" ? "every campus" : f.campus.value;
    await load();
    status($("#word-status"), `Saved. Searching “${word}” at ${where} shows ${meaningLabel(f.means.value).toLowerCase()} within 5 minutes.`);
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});

$("#park-rules").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, err = $("#park-error");
  err.hidden = true;
  if (!f.permits.value.trim()) { err.textContent = "List the permits the campus sells, like Commuter, Resident."; err.hidden = false; return; }
  try {
    await call("/admin/parking-rules", { method: "POST", body: { campus: data.campus, permits: f.permits.value, openAfter: f.openAfter.value || null, openUntil: f.openUntil.value || "07:00",
      openWeekends: f.openWeekends.checked, anyoneAfter: f.anyoneAfter.checked, source: f.source.value.trim() } });
    await load();
    status($("#park-status"), `Saved. Students at ${data.campus} see these permits within 5 minutes.`);
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});
$("#lot").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, err = $("#lot-error");
  err.hidden = true;
  const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(f.coords.value);
  const permits = [...f.querySelectorAll("[name=permit]:checked")].map(c => c.value);
  if (!f.name.value.trim() || !m) { err.textContent = "A lot needs a name and its latitude and longitude, like 33.45351, -88.79302."; err.hidden = false; return; }
  if (!permits.length && !f.reserved.checked) { err.textContent = "Choose who can park here."; err.hidden = false; return; }
  try {
    await call("/admin/lot", { method: "POST", body: { campus: data.campus, id: f.id.value || undefined, name: f.name.value, lat: +m[1], lng: +m[2], permits, reserved: f.reserved.checked, note: f.note.value } });
    f.reset();
    await load();
    status($("#lot-status"), "Saved. It shows in Parking within 5 minutes.");
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});

// Leave-by notifications: the server's signing key (VAPID), made here once.
async function pushState() {
  if (!base) return;
  try {
    const r = await fetch(`${base}/push/key`);
    const out = await r.json().catch(() => ({}));
    // How long ago the Worker's every-minute timer ran (older Worker code doesn't say).
    const ago = out.timer ? Math.round(Date.now() / 1000 - out.timer) : null;
    const timerOK = ago != null && ago < 180;
    const timerText = !("timer" in out) ? "" : timerOK ? `the timer ran ${ago < 60 ? "under a minute" : `${Math.round(ago / 60)} min`} ago`
      : ago == null ? "the timer hasn't run yet" : `the timer last ran ${Math.round(ago / 60)} min ago`;
    const ready = r.ok && ("timer" in out ? timerOK : true);
    status($("#push-state"), r.ok ? `· key set up${timerText ? ` · ${timerText}` : ""}` : "· not set up yet", !ready);
    if (r.ok) {
      // Set up: say so instead of showing the steps again; the steps stay one tap away.
      const ok = $("#push-ok");
      ok.hidden = false;
      ok.innerHTML = ready
        ? `<b>Leave-by notifications are on.</b> Students who turn them on get a reminder at each class's leave time, even with GradWay closed.${"timer" in out ? "" : " (Paste the latest Worker code to see the timer's last run here.)"}`
        : `<b>The key is set up, but the every-minute timer isn't running</b>, so reminders won't go out. In Cloudflare: Worker › Settings › Triggers › Cron Triggers › Add: <code>* * * * *</code>, then reload this page in a minute.`;
      if (out.feed) {
        // The campus news job that the Worker starts every hour at :17.
        const f = out.feed, mins = f.last > 0 ? Math.round((Date.now() / 1000 - f.last) / 60) : null;
        ok.insertAdjacentHTML("beforeend", `<br><br>${!f.set
          ? `<b>Campus news isn't on the hourly timer yet.</b> GitHub runs its own hourly schedule late, sometimes hours apart. To fix it: on GitHub, make a fine-grained token for <b>gradwayapp/main</b> with <b>Actions: Read and write</b>, then in Cloudflare add it to this Worker as a secret named <code>GH_DISPATCH_TOKEN</code>.`
          : f.last < 0 ? `<b>GitHub refused to start the campus news job</b> (error ${-f.last}). The <code>GH_DISPATCH_TOKEN</code> may have expired or be missing <b>Actions: Read and write</b> for gradwayapp/main.`
          : mins == null ? `<b>Campus news:</b> the token is set. The first hourly start is at :17 past the hour.`
          : `<b>Campus news is on the hourly timer.</b> Last started ${mins < 1 ? "under a minute" : `${mins} min`} ago.`}`);
      }
      $("#push-steps").hidden = true;
      if (!ok.nextElementSibling?.matches?.("#push-show-steps")) {
        const again = document.createElement("button");
        again.className = "link-btn muted small"; again.type = "button"; again.id = "push-show-steps";
        again.textContent = "Show the setup steps";
        again.addEventListener("click", () => { $("#push-steps").hidden = false; again.remove(); });
        ok.after(again);
      }
    }
  } catch { /* offline */ }
}
$("#make-vapid").addEventListener("click", async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const out = $("#vapid");
  out.textContent = JSON.stringify({ kty, crv, x, y, d });
  out.hidden = false;
  $("#copy-vapid").hidden = false;
  status($("#vapid-status"), "Copy it into the VAPID_KEY secret now; it isn't saved here.");
});
$("#copy-vapid").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("#vapid").textContent); status($("#vapid-status"), "Copied."); }
  catch { const r = document.createRange(); r.selectNodeContents($("#vapid")); getSelection().removeAllRanges(); getSelection().addRange(r); status($("#vapid-status"), "Selected: copy it now."); }
});
$("#copy-csv").addEventListener("click", async () => {
  const min = +$("#min").value;
  const rows = [["searched_for", "campus", "times", "last"], ...(data?.missing || []).filter(m => m.count >= min).map(m => [m.query, m.campus || data.campus, m.count, m.last])];
  const csv = rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  try { await navigator.clipboard.writeText(csv); status($("#csv-status"), `Copied ${rows.length - 1} rows.`); }
  catch { status($("#csv-status"), "Copy didn't work in this browser.", true); }
});

$("#pick").category.innerHTML = Object.entries(KINDS).filter(([k]) => !["water", "study"].includes(k)).map(([k, label]) => `<option value="${k}">${h(label)}</option>`).join("");
$("#month").value = new Date().toISOString().slice(0, 7);
if (!base) status($("#status"), "Set insightsEndpoint in config.js first.", true);
if (saved.key) { $("#key").value = saved.key; $("#remember").checked = true; }
pushState();
loadCampuses(config).then(result => {
  campuses = result.campuses;
  $("#campus").innerHTML = `<option value="*">All campuses</option>` + campuses.map(c => `<option ${c.name === saved.campus ? "selected" : ""}>${h(c.name)}</option>`).join("");
  $("#pick").campus.innerHTML = campuses.map(c => `<option>${h(c.name)}</option>`).join("");
  if (saved.key) load();
}).catch(() => status($("#status"), "The campus list couldn't load.", true));
