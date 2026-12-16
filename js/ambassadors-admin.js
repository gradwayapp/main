// Campus Ambassadors admin (ambassadors-admin.html): applications, campus spots, student government
// nominations and where to grow next. Uses the Worker's admin key ("*" in KEYS), sent only to GradWay's server.

import { loadCampuses } from "./data.js";

const config = window.GRADWAY_CONFIG;
const base = String(config.insightsEndpoint || "").replace(/\/$/, "");
const site = "https://campus.gradwayapp.com";
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STORAGE = "gradway.ambAdmin";
const STRONG = 60;
const ORGS = { orientation: "Orientation / tours", sga: "Student government", reslife: "RA / residence life", greek: "Greek life", clubs: "Clubs", multicultural: "Cultural or faith groups", athletics: "Athletics", media: "Student media" };
const INTERESTS = { content: "Content creation", social: "Social media", marketing: "Marketing", branding: "Branding and design", video: "Video and photo", writing: "Writing" };
const YEARS = { freshman: "Freshman", sophomore: "Sophomore", junior: "Junior", senior: "Senior", grad: "Grad student" };
const STATUSES = { new: "New", shortlist: "Shortlist", interview: "Interview", accepted: "Accepted", waitlist: "Waitlist", declined: "Declined" };
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORAGE) || "{}"); } catch { return {}; } })();
let data = null, campuses = [];
const videos = new Map(); // app id → object URL of a loaded video

if (saved.key) { $("#key").value = saved.key; $("#remember").checked = true; }
loadCampuses(config).then(list => { campuses = list.campuses; if (data) draw(); }).catch(() => {});

function adminKey() {
  const raw = $("#key").value.trim();
  try { const p = JSON.parse(raw); if (p && typeof p["*"] === "string") return p["*"].trim(); } catch { /* a plain key */ }
  return raw.replace(/^["'“”]+|["'“”,]+$/g, "");
}
async function call(path, { method = "GET", body } = {}) {
  const response = await fetch(`${base}/ambassadors/admin${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminKey()}` }, body: body ? JSON.stringify(body) : undefined });
  const out = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(out.error || `Error ${response.status}`);
  return out;
}
const status = (el, text, bad = false) => { el.textContent = text; el.classList.toggle("warn", bad); };

async function load() {
  status($("#status"), "Loading…");
  try {
    data = await call("");
    data.apps.forEach(a => { a.orgs = parse(a.orgs, []); a.parts = parse(a.parts, []); a.interests = parse(a.interests, []); });
    try { localStorage.setItem(STORAGE, JSON.stringify($("#remember").checked ? { key: adminKey() } : {})); } catch { /* private mode */ }
    status($("#status"), `${data.apps.length} applications.${data.videoUpload ? "" : " Video uploads are off (no AMB_VIDEOS bucket), so students share links."}`);
    $("#panels").hidden = false;
    draw();
  } catch (error) { status($("#status"), error.message, true); $("#panels").hidden = true; }
}
const parse = (v, fallback) => { try { return JSON.parse(v || "") ?? fallback; } catch { return fallback; } };
$("#load").addEventListener("click", load);
$("#key").addEventListener("keydown", e => { if (e.key === "Enter") load(); });

const settingsFor = name => {
  const row = data.campuses.find(c => c.campus === name);
  return { open: row ? Boolean(row.open) : true, spots: row ? row.spots : data.defaults.spots, sgaName: row?.sga_name || "", sgaEmail: row?.sga_email || "", note: row?.note || "" };
};
const slugOf = name => campuses.find(c => c.name === name)?.slug;
const campusLink = name => `${site}/ambassadors.html${slugOf(name) ? `?campus=${encodeURIComponent(slugOf(name))}&src=flyer` : ""}`;

function draw() {
  drawStats();
  drawCampuses();
  drawGrow();
  drawFilters();
  drawApps();
  drawNoms();
}

function drawStats() {
  const apps = data.apps, week = Date.now() - 7 * 86_400_000;
  const n = st => apps.filter(a => a.status === st).length;
  $("#stats").innerHTML = [
    [apps.length, "applications", `${apps.filter(a => Date.parse(a.created) > week).length} this week`],
    [n("new"), "waiting for a first look", ""],
    [n("shortlist") + n("interview"), "shortlisted or interviewing", ""],
    [n("accepted"), "accepted ambassadors", `${new Set(apps.filter(a => a.status === "accepted").map(a => a.campus)).size} campuses`],
    [apps.filter(a => a.score >= STRONG).length, "strong applicants", `score ${STRONG}+`],
    [data.noms.filter(x => x.status !== "removed").length, "SGA nominations", ""]
  ].map(([v, label, sub]) => `<div class="rwa-stat"><b>${h(v)}</b><span>${h(label)}</span>${sub ? `<span class="muted small">${h(sub)}</span>` : ""}</div>`).join("");
}

function campusRows() {
  const names = new Set([...data.apps.filter(a => a.listed).map(a => a.campus), ...data.campuses.map(c => c.campus), ...data.noms.map(x => x.campus)]);
  if ($("#all-campuses").checked) campuses.forEach(c => names.add(c.name));
  return [...names].map(name => {
    const apps = data.apps.filter(a => a.campus === name);
    const s = settingsFor(name);
    const accepted = apps.filter(a => a.status === "accepted").length;
    const strong = apps.filter(a => a.score >= STRONG && a.status !== "declined").length;
    return { name, s, apps: apps.length, fresh: apps.filter(a => a.status === "new").length, strong, accepted,
      noms: data.noms.filter(x => x.campus === name && x.status !== "removed").length, ready: !accepted && s.spots > 0 && strong >= s.spots };
  }).sort((a, b) => b.ready - a.ready || b.apps - a.apps || a.name.localeCompare(b.name));
}

function drawCampuses() {
  const rows = campusRows();
  $("#campus-table").innerHTML = `<thead><tr><th>Campus</th><th class="num">Applied</th><th class="num">New</th><th class="num">Strong</th><th class="num">Accepted</th><th class="num">SGA noms</th><th>Recruiting</th><th>Student government</th><th></th></tr></thead>
    <tbody>${rows.length ? rows.map(r => `<tr class="${r.ready ? "is-ready" : ""}">
      <td>${h(r.name)}</td><td class="num">${r.apps}</td><td class="num">${r.fresh}</td><td class="num">${r.strong}</td><td class="num">${r.accepted} / ${r.s.spots}</td><td class="num">${r.noms}</td>
      <td>${r.s.open ? "Yes" : "Waitlist"}</td><td>${r.s.sgaName ? h(r.s.sgaName) : `<span class="muted">Not yet</span>`}</td>
      <td><button class="linkish" type="button" data-filter="${h(r.name)}">Applicants</button><button class="linkish" type="button" data-edit="${h(r.name)}">Edit</button><button class="linkish" type="button" data-link="${h(r.name)}">Copy link</button></td></tr>`).join("")
      : `<tr><td colspan="9" class="muted">No applications yet.</td></tr>`}</tbody>`;
}

$("#all-campuses").addEventListener("change", drawCampuses);
$("#campus-table").addEventListener("click", async event => {
  const t = event.target;
  if (t.dataset.filter) { $("#f-campus").value = t.dataset.filter; $("#f-status").value = ""; drawApps(); $("#apps-title").scrollIntoView({ block: "start" }); }
  if (t.dataset.link) { await copy(campusLink(t.dataset.link)); t.textContent = "Copied"; setTimeout(() => { t.textContent = "Copy link"; }, 1500); }
  if (t.dataset.edit) editCampus(t.dataset.edit);
});

function editCampus(name) {
  const f = $("#campus-form"), s = settingsFor(name);
  f.dataset.campus = name;
  $("#campus-form-title").textContent = name;
  f.elements.spots.value = s.spots; f.elements.open.checked = s.open;
  f.elements.sgaName.value = s.sgaName; f.elements.sgaEmail.value = s.sgaEmail; f.elements.note.value = s.note;
  status($("#campus-status"), "");
  f.hidden = false;
  f.elements.spots.focus();
}
$("#campus-cancel").addEventListener("click", () => { $("#campus-form").hidden = true; });
$("#campus-form").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, name = f.dataset.campus;
  const body = { campus: name, spots: Number(f.elements.spots.value), open: f.elements.open.checked, sgaName: f.elements.sgaName.value, sgaEmail: f.elements.sgaEmail.value, note: f.elements.note.value };
  try {
    await call("/campus", { method: "POST", body });
    const row = { campus: name, open: body.open ? 1 : 0, spots: body.spots, sga_name: body.sgaName, sga_email: body.sgaEmail, note: body.note };
    data.campuses = [...data.campuses.filter(c => c.campus !== name), row];
    f.hidden = true;
    drawCampuses();
  } catch (error) { status($("#campus-status"), error.message, true); }
});

function drawGrow() {
  const groups = new Map();
  for (const a of data.apps.filter(x => !x.listed)) {
    const key = a.campus.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(the|of|at)\b/g, "").replace(/\s+/g, " ").trim();
    const g = groups.get(key) || { names: new Map(), cities: new Set(), n: 0, best: 0, strong: 0 };
    g.names.set(a.campus, (g.names.get(a.campus) || 0) + 1);
    g.n++; g.best = Math.max(g.best, a.score); if (a.score >= STRONG) g.strong++; if (a.city) g.cities.add(a.city);
    groups.set(key, g);
  }
  // The spelling most students used; on a tie, the one with proper capitals ("Rust College" over "Rust college").
  const caps = t => (t.match(/[A-Z]/g) || []).length;
  for (const g of groups.values()) g.name = [...g.names].sort((a, b) => b[1] - a[1] || caps(b[0]) - caps(a[0]))[0][0];
  const rows = [...groups.values()].sort((a, b) => b.n - a.n || b.best - a.best);
  $("#grow-table").innerHTML = `<thead><tr><th>School</th><th>City</th><th class="num">Applicants</th><th class="num">Strong</th><th class="num">Best score</th><th></th></tr></thead>
    <tbody>${rows.length ? rows.map(g => `<tr><td>${h(g.name)}</td><td>${h([...g.cities].join(", "))}</td><td class="num">${g.n}</td><td class="num">${g.strong}</td><td class="num">${g.best}</td>
      <td><button class="linkish" type="button" data-school="${h(g.name)}">Applicants</button></td></tr>`).join("") : `<tr><td colspan="6" class="muted">No requests from new schools yet.</td></tr>`}</tbody>`;
}
$("#grow-table").addEventListener("click", event => {
  const name = event.target.dataset.school;
  if (!name) return;
  $("#f-campus").value = ""; $("#f-status").value = ""; $("#f-q").value = name; drawApps();
  $("#apps-title").scrollIntoView({ block: "start" });
});

// MARK: - Applications

function drawFilters() {
  const current = $("#f-campus").value;
  const names = [...new Set(data.apps.map(a => a.campus))].sort();
  $("#f-campus").innerHTML = `<option value="">All campuses</option>${names.map(n => `<option value="${h(n)}">${h(n)}</option>`).join("")}`;
  $("#f-campus").value = names.includes(current) ? current : "";
}

function filtered() {
  const campus = $("#f-campus").value, st = $("#f-status").value, q = $("#f-q").value.trim().toLowerCase();
  const nominated = new Set(data.noms.filter(x => x.status !== "removed").map(x => `${x.nominee_email}|${x.campus}`));
  let list = data.apps.filter(a => (!campus || a.campus === campus)
    && (!st || (st === "open" ? ["new", "shortlist", "interview"].includes(a.status) : a.status === st))
    && (!q || [a.name, a.email, a.major, a.campus].some(v => (v || "").toLowerCase().includes(q)))
    && (!$("#f-video").checked || a.video_url || (a.video_key && a.video_key !== "pending"))
    && (!$("#f-nom").checked || a.nominated || nominated.has(`${a.email}|${a.campus}`)));
  const sort = $("#f-sort").value;
  list = list.sort((a, b) => sort === "new" ? b.created.localeCompare(a.created)
    : sort === "score" ? b.score - a.score : (b.stars || 0) - (a.stars || 0) || b.score - a.score);
  return list;
}
["#f-campus", "#f-status", "#f-sort", "#f-video", "#f-nom"].forEach(s => $(s).addEventListener("change", drawApps));
$("#f-q").addEventListener("input", drawApps);

function drawApps() {
  const list = filtered();
  $("#count").textContent = `${list.length} shown`;
  $("#apps").innerHTML = list.length ? list.map(appCard).join("") : `<p class="muted">No applications match.</p>`;
}

function appCard(a) {
  const school = !/\.edu$/i.test(a.email.split("@")[1] || "");
  const video = a.video_url || (a.video_key && a.video_key !== "pending");
  const cls = a.score >= STRONG ? "hi" : a.score >= 40 ? "mid" : "";
  const tags = [
    a.nominated && `<span class="aa-tag gold">SGA nominated</span>`,
    !a.listed && `<span class="aa-tag gold">New school</span>`,
    video && `<span class="aa-tag gold">Video</span>`,
    a.uses && `<span class="aa-tag">Uses GradWay</span>`,
    school && `<span class="aa-tag warn">Not a .edu email</span>`,
    a.src && `<span class="aa-tag">From: ${h(a.src)}</span>`,
    a.updated !== a.created && `<span class="aa-tag">Updated ${new Date(a.updated).toLocaleDateString()}</span>`
  ].filter(Boolean).join("");
  return `<article class="admin-item aa-app${a.status === "accepted" ? " is-accepted" : ""}" data-id="${h(a.id)}">
    <div class="aa-head">
      <span class="aa-score ${cls}" title="Starting score out of 100">${a.score}</span>
      <div class="aa-who"><b>${h(a.name)}</b>
        <span class="muted">${h(a.campus)}${a.city && !a.listed ? ` · ${h(a.city)}` : ""} · ${h(YEARS[a.year] || "Year not given")}${a.major ? ` · ${h(a.major)}` : ""}${a.hours ? ` · ${h(a.hours)} hrs/week` : ""}</span>
        <span class="muted">${h(a.email)} · applied ${new Date(a.created).toLocaleDateString()}</span>
        <span class="aa-into">${a.interests.map(i => h(INTERESTS[i] || i)).join(" · ")}</span>
        <div class="aa-tags">${tags}</div></div>
      <div class="aa-side">
        <select data-status aria-label="Status for ${h(a.name)}">${Object.entries(STATUSES).map(([k, v]) => `<option value="${k}"${a.status === k ? " selected" : ""}>${v}</option>`).join("")}</select>
        <div class="aa-stars" role="group" aria-label="Your rating">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-star="${n}" class="${(a.stars || 0) >= n ? "on" : ""}" aria-label="${n} star${n > 1 ? "s" : ""}" aria-pressed="${a.stars === n}">★</button>`).join("")}</div>
      </div>
    </div>
    <div class="aa-body">
      ${a.portfolio ? `<a class="btn btn-glass btn-small" href="${h(a.portfolio)}" target="_blank" rel="noopener noreferrer" style="align-self:flex-start">See their work ↗</a>` : ""}
      ${a.video_url ? `<a class="btn btn-glass btn-small" href="${h(a.video_url)}" target="_blank" rel="noopener noreferrer" style="align-self:flex-start">Watch their video ↗</a>` : ""}
      ${a.video_key && a.video_key !== "pending" ? `<div class="aa-video">${videos.has(a.id) ? `<video controls playsinline src="${videos.get(a.id)}"></video>` : `<button class="btn btn-glass btn-small" type="button" data-play>Play their video</button>`}</div>` : ""}
      <details><summary>Answers and score</summary><div class="aa-answers">
        <h4>Involved in</h4><p>${a.orgs.length ? a.orgs.map(o => h(ORGS[o] || o)).join(", ") : "Nothing picked"}${a.leader ? " · holds a leadership role" : ""}</p>
        ${a.socials || a.reach ? `<h4>Social</h4><p>${h(a.socials || "")}${a.reach ? ` (${h(a.reach)} followers)` : ""}</p>` : ""}
        <h4>Why GradWay</h4><p>${h(a.why || "Not answered")}</p>
        <h4>Content pitch</h4><p>${h(a.idea || "Not answered")}</p>
        <h4>Starting score</h4><div class="aa-parts">${a.parts.map(([l, p]) => `<span class="aa-tag">${h(l)} +${p}</span>`).join("") || `<span class="muted small">No points yet</span>`}</div>
      </div></details>
      <textarea class="aa-notes" data-notes placeholder="Your notes (only the GradWay team sees these)">${h(a.notes || "")}</textarea>
      <div class="aa-actions">
        <button class="btn btn-glass btn-small" type="button" data-mail="interview">Invite to a call</button>
        <button class="btn btn-glass btn-small" type="button" data-mail="welcome">Welcome email</button>
        <button class="btn btn-glass btn-small" type="button" data-mail="waitlist">Waitlist email</button>
        <button class="btn btn-glass btn-small" type="button" data-mail="decline">Not this time</button>
        <button class="btn btn-glass btn-small danger" type="button" data-delete>Delete</button>
        <span class="muted small" data-msg role="status"></span>
      </div>
    </div>
  </article>`;
}

const EMAILS = {
  interview: a => [`Your GradWay Campus Ambassador application`, `Hi ${first(a)},\n\nThanks for applying to be a GradWay Campus Ambassador at ${a.campus}. We loved your application and would like to meet you on a quick 15-minute video call.\n\nWhat times work for you this week or next?\n\nTerence Williams\nFounder, GradWay`],
  welcome: a => [`Welcome to the GradWay Campus Ambassador team!`, `Hi ${first(a)},\n\nCongratulations! We'd love for you to be a GradWay Campus Ambassador at ${a.campus}.\n\nNext steps:\n1. We'll send your ambassador agreement to sign.\n2. Reply with your shirt size and mailing address for your welcome kit.\n3. You'll get your personal QR link and the ambassador handbook.\n\nWhen you post about GradWay, add #GradWayAmbassador.\n\nWelcome aboard,\nTerence Williams\nFounder, GradWay`],
  waitlist: a => [`Your GradWay Campus Ambassador application`, `Hi ${first(a)},\n\nThank you for applying to be a GradWay Campus Ambassador at ${a.campus}. Our spots there are filled for now, and we've put you on our waitlist. We'll reach out as soon as a spot opens.\n\nThank you for wanting to help students on your campus.\n\nTerence Williams\nFounder, GradWay`],
  decline: a => [`Your GradWay Campus Ambassador application`, `Hi ${first(a)},\n\nThank you for applying to be a GradWay Campus Ambassador at ${a.campus}. We won't be moving forward this semester, but we're grateful you applied, and you're welcome to apply again next semester.\n\nTerence Williams\nFounder, GradWay`]
};
const first = a => a.name.trim().split(/\s+/)[0];
const NEXT = { interview: "interview", welcome: "accepted", waitlist: "waitlist", decline: "declined" };

$("#apps").addEventListener("click", async event => {
  const card = event.target.closest("[data-id]");
  if (!card) return;
  const a = data.apps.find(x => x.id === card.dataset.id);
  const msg = card.querySelector("[data-msg]");
  const t = event.target.closest("button");
  if (!t) return;
  try {
    if (t.dataset.star) {
      const stars = a.stars === Number(t.dataset.star) ? 0 : Number(t.dataset.star);
      await call(`/app/${a.id}`, { method: "POST", body: { stars } });
      a.stars = stars || null;
      card.querySelectorAll("[data-star]").forEach(b => { b.classList.toggle("on", (a.stars || 0) >= Number(b.dataset.star)); b.setAttribute("aria-pressed", String(a.stars === Number(b.dataset.star))); });
    } else if (t.dataset.mail) {
      const [subject, body] = EMAILS[t.dataset.mail](a);
      await copy(body);
      window.location.href = `mailto:${encodeURIComponent(a.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      const next = NEXT[t.dataset.mail];
      if (a.status !== next) {
        await call(`/app/${a.id}`, { method: "POST", body: { status: next } });
        a.status = next;
        card.querySelector("[data-status]").value = next;
        drawStats(); drawCampuses(); drawNoms();
      }
      status(msg, `Email opened (also copied). Status: ${STATUSES[next]}.`);
    } else if (t.dataset.play !== undefined) {
      t.disabled = true; t.textContent = "Loading…";
      const response = await fetch(`${base}/ambassadors/admin/video/${a.id}`, { headers: { Authorization: `Bearer ${adminKey()}` } });
      if (!response.ok) throw new Error("The video couldn't load.");
      videos.set(a.id, URL.createObjectURL(await response.blob()));
      card.querySelector(".aa-video").innerHTML = `<video controls playsinline autoplay src="${videos.get(a.id)}"></video>`;
    } else if (t.dataset.delete !== undefined) {
      if (t.dataset.sure !== "1") { t.dataset.sure = "1"; t.textContent = "Tap again to delete"; return; }
      await call(`/app/${a.id}`, { method: "DELETE" });
      data.apps = data.apps.filter(x => x.id !== a.id);
      draw();
    }
  } catch (error) { status(msg, error.message, true); }
});

$("#apps").addEventListener("change", async event => {
  if (!event.target.matches("[data-status], [data-notes]")) return;
  const card = event.target.closest("[data-id]");
  const a = data.apps.find(x => x.id === card.dataset.id);
  const msg = card.querySelector("[data-msg]");
  const isStatus = event.target.matches("[data-status]");
  try {
    await call(`/app/${a.id}`, { method: "POST", body: isStatus ? { status: event.target.value } : { notes: event.target.value } });
    if (isStatus) { a.status = event.target.value; card.classList.toggle("is-accepted", a.status === "accepted"); drawStats(); drawCampuses(); drawNoms(); }
    else a.notes = event.target.value;
    status(msg, isStatus ? `Status: ${STATUSES[a.status]}.` : "Notes saved.");
  } catch (error) { status(msg, error.message, true); }
});

$("#csv").addEventListener("click", () => {
  const cols = ["created", "campus", "listed", "city", "name", "email", "year", "major", "interests", "portfolio", "orgs", "leader", "hours", "reach", "socials", "why", "idea", "uses", "video_url", "src", "nominated", "score", "stars", "status", "notes"];
  const cell = v => { const s = Array.isArray(v) ? v.join("; ") : String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const text = [cols.join(","), ...filtered().map(a => cols.map(c => cell(a[c])).join(","))].join("\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  link.download = `gradway-ambassadors-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
});

// MARK: - Nominations

function drawNoms() {
  const list = data.noms.filter(x => x.status !== "removed");
  $("#noms").innerHTML = list.length ? list.map(x => {
    const applied = data.apps.find(a => a.email === x.nominee_email && a.campus === x.campus);
    return `<div class="admin-item" data-nom="${h(x.id)}">
      <div class="admin-item-main"><p>${h(x.nominee_name)} · ${h(x.campus)}</p>
        <span class="muted small">${h(x.nominee_email)} · nominated by ${h(x.by_name)}${x.by_role ? `, ${h(x.by_role)}` : ""} (${h(x.by_email)}) on ${new Date(x.created).toLocaleDateString()}</span>
        ${x.reason ? `<span class="muted small">"${h(x.reason)}"</span>` : ""}
        <span class="small ${applied ? "" : "rwa-flag"}">${applied ? `Applied · score ${applied.score} · ${STATUSES[applied.status]}` : x.status === "contacted" ? "Invited, hasn't applied yet" : "Hasn't applied yet"}</span></div>
      <div class="admin-item-actions">${applied ? "" : `<button class="btn btn-gold btn-small" type="button" data-invite>Invite to apply</button>`}<button class="btn btn-glass btn-small danger" type="button" data-remove>Remove</button></div>
    </div>`;
  }).join("") : `<p class="muted">No nominations yet. Share the student government section of the page: ${h(site)}/ambassadors.html#sga</p>`;
}
$("#noms").addEventListener("click", async event => {
  const row = event.target.closest("[data-nom]");
  if (!row) return;
  const x = data.noms.find(n => n.id === row.dataset.nom);
  try {
    if (event.target.matches("[data-invite]")) {
      const link = `${campusLink(x.campus).replace("src=flyer", "src=sga")}#apply`;
      const body = `Hi ${x.nominee_name.split(/\s+/)[0]},\n\n${x.by_name}${x.by_role ? ` (${x.by_role})` : ""} recommended you to be a GradWay Campus Ambassador at ${x.campus}. We'd love to have you apply. It takes about 5 minutes:\n\n${link}\n\nTerence Williams\nFounder, GradWay`;
      await copy(body);
      window.location.href = `mailto:${encodeURIComponent(x.nominee_email)}?subject=${encodeURIComponent("You were nominated to be a GradWay Campus Ambassador")}&body=${encodeURIComponent(body)}`;
      await call(`/nom/${x.id}`, { method: "POST", body: { status: "contacted" } });
      x.status = "contacted";
    } else if (event.target.matches("[data-remove]")) {
      await call(`/nom/${x.id}`, { method: "POST", body: { status: "removed" } });
      x.status = "removed";
      await load();
      return;
    } else return;
    drawNoms();
  } catch (error) { status($("#status"), error.message, true); }
});

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
