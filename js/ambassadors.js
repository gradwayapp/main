// Campus Ambassadors (ambassadors.html): pick a campus, read the perks, apply (with an optional video),
// and a nomination form for student government. Everything goes to the Insights server's /ambassadors routes.
// ?campus=<slug> picks a campus (for flyers and links from the app); ?src=<word> records where the visit came from.

import { loadCampuses } from "./data.js";
import { icon } from "./icons.js";

const config = window.GRADWAY_CONFIG;
const base = String(config.insightsEndpoint || "").replace(/\/$/, "");
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const params = new URLSearchParams(location.search);
const OTHER = "__other";
const state = { campuses: [], status: {}, defaults: { open: true, spots: 3 }, videoUpload: false, videoMB: 95, chosen: null, file: null };

document.querySelectorAll("[data-icon]").forEach(el => { el.innerHTML = icon(el.dataset.icon); });
$("#am-year").textContent = new Date().getFullYear();

boot();
async function boot() {
  const [list, info] = await Promise.all([
    loadCampuses(config).catch(() => ({ campuses: [] })),
    base ? fetch(`${base}/ambassadors/campuses`).then(r => r.ok ? r.json() : null).catch(() => null) : null
  ]);
  state.campuses = list.campuses.slice().sort((a, b) => a.name.localeCompare(b.name));
  if (info) Object.assign(state, { status: info.campuses || {}, defaults: info.defaults || state.defaults, videoUpload: Boolean(info.videoUpload), videoMB: info.videoMB || 95 });
  $("#am-video-kind").hidden = !state.videoUpload;
  $("#am-max").textContent = state.videoMB;
  $("#am-nom-campus").innerHTML = `<option value="">Choose a campus</option>${state.campuses.map(c => `<option value="${h(c.name)}">${h(c.name)}</option>`).join("")}<option value="${OTHER}">Another school</option>`;
  const wanted = params.get("campus");
  const start = wanted && state.campuses.find(c => c.slug === wanted || c.name === wanted);
  if (start) { choose(start.name, false); $("#am-nom-campus").value = start.name; }
  drawList();
  drawChosen();
}

// MARK: - Campus picker

function statusOf(name) {
  const s = { ...state.defaults, accepted: 0, ...(state.status[name] || {}) };
  if (!s.open) return { text: "Waitlist", full: true };
  const left = Math.max(0, s.spots - s.accepted);
  if (!left) return { text: "Waitlist", full: true };
  return { text: s.accepted ? `${left} spot${left === 1 ? "" : "s"} left` : `${left} founding spot${left === 1 ? "" : "s"}`, full: false };
}

const badge = c => `<span class="badge small" style="--badge:${h(c.theme)}" aria-hidden="true"><span class="${c.initials.length > 3 ? "long" : ""}">${h(c.initials)}</span></span>`;

function drawList() {
  const q = $("#am-search").value.trim().toLowerCase();
  const shown = state.campuses.filter(c => !q || c.name.toLowerCase().includes(q) || (c.city || "").toLowerCase().includes(q) || c.initials.toLowerCase() === q);
  $("#am-campuses").innerHTML = shown.length ? shown.map(c => {
    const s = statusOf(c.name);
    return `<button type="button" role="listitem" class="am-campus${state.chosen === c.name ? " is-chosen" : ""}" data-campus="${h(c.name)}" aria-pressed="${state.chosen === c.name}">
      ${badge(c)}<span class="am-campus-text"><b>${h(c.name)}</b>${c.city ? `<span class="muted">${h(c.city)}</span>` : ""}</span>
      <span class="am-pill${s.full ? " full" : ""}">${h(s.text)}</span></button>`;
  }).join("") : `<p class="muted">No campus matches "${h(q)}". Choose "My school isn't on GradWay yet" below.</p>`;
  $("#am-other-btn").classList.toggle("is-chosen", state.chosen === OTHER);
  $("#am-other-btn").setAttribute("aria-pressed", String(state.chosen === OTHER));
}

function choose(name, scroll = true) {
  state.chosen = name;
  $("#am-other-fields").hidden = name !== OTHER;
  drawList();
  drawChosen();
  if (scroll) {
    $("#perks").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }
}

function drawChosen() {
  const box = $("#am-chosen");
  const c = state.campuses.find(x => x.name === state.chosen);
  box.classList.toggle("is-empty", !state.chosen);
  if (!state.chosen) {
    box.innerHTML = `<span class="am-chosen-text"><b>Choose your campus first</b><span class="muted small">Pick it from the list above.</span></span><a href="#campus">Choose a campus</a>`;
  } else if (state.chosen === OTHER) {
    box.innerHTML = `<span class="am-chosen-text"><span class="muted small">Applying for</span><b>A school not on GradWay yet</b></span><a href="#campus">Change</a>`;
  } else {
    const s = statusOf(c.name);
    box.innerHTML = `${badge(c)}<span class="am-chosen-text"><span class="muted small">Applying for</span><b>${h(c.name)}</b><span class="muted small">${s.full ? "Spots are filled for now, so you'll join the waitlist." : `${h(s.text)} open now.`}</span></span><a href="#campus">Change</a>`;
  }
}

$("#am-search").addEventListener("input", drawList);
$("#am-campuses").addEventListener("click", event => {
  const btn = event.target.closest("[data-campus]");
  if (btn) choose(btn.dataset.campus);
});
$("#am-other-btn").addEventListener("click", () => { choose(OTHER, false); $("#apply").scrollIntoView({ block: "start" }); $("#am-form").elements.otherSchool.focus({ preventScroll: true }); });

// MARK: - Application

const form = $("#am-form");
const counts = () => form.querySelectorAll("[data-count]").forEach(el => {
  const n = form.elements[el.dataset.count].value.trim().length;
  el.textContent = n ? `${n} / 1500` : "";
});
form.addEventListener("input", () => { $("#am-error").hidden = true; counts(); });
form.addEventListener("change", () => {
  const upload = state.videoUpload && form.elements.videoKind.value === "upload";
  $("#am-video-link").hidden = upload;
  $("#am-video-upload").hidden = !upload;
});
$("#am-file").addEventListener("change", event => {
  const file = event.target.files[0] || null;
  const label = $("#am-file-label");
  state.file = null;
  if (!file) { label.textContent = `Choose a video (MP4, MOV or WebM, up to ${state.videoMB} MB)`; return; }
  if (file.size > state.videoMB * 1024 * 1024) {
    label.textContent = `That video is ${Math.round(file.size / 1048576)} MB, over the ${state.videoMB} MB limit. Trim it, or share a link instead.`;
    return;
  }
  state.file = file;
  label.textContent = `${file.name} · ${Math.max(1, Math.round(file.size / 1048576))} MB`;
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const f = form.elements;
  const error = (text, el) => { $("#am-error").textContent = text; $("#am-error").hidden = !text; el?.focus(); };
  error("");
  if (!state.chosen) return error("Choose your campus first."), $("#campus").scrollIntoView({ block: "start" });
  const other = state.chosen === OTHER;
  if (other && !f.otherSchool.value.trim()) return error("Add your school's name.", f.otherSchool);
  if (!f.name.value.trim()) return error("Add your name.", f.name);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.value.trim())) return error("Add an email address we can reach you at.", f.email);
  const interests = [...form.querySelectorAll('input[name="interests"]:checked')].map(i => i.value);
  if (!interests.length) return error("Pick at least one thing you're into: content, social media, marketing, branding, video or writing.", form.querySelector('input[name="interests"]'));
  const portfolio = f.portfolio.value.trim();
  if (portfolio && !/^https:\/\/\S+$/i.test(portfolio)) return error("The link to your work should start with https://", f.portfolio);
  if (!f.adult.checked) return error("Ambassadors need to be 18 or older and enrolled.", f.adult);
  const upload = state.videoUpload && f.videoKind.value === "upload" && state.file;
  const link = !upload ? f.videoURL.value.trim() : "";
  if (link && !/^https:\/\/\S+$/i.test(link)) return error("The video link should start with https://", f.videoURL);
  if (f.website.value) return finish({ name: f.name.value, email: f.email.value }); // a bot filled the hidden field

  const app = {
    campus: other ? f.otherSchool.value.trim() : state.chosen, listed: !other,
    city: other ? f.otherCity.value.trim() : (state.campuses.find(c => c.name === state.chosen)?.city || ""),
    name: f.name.value.trim(), email: f.email.value.trim(), year: f.year.value, major: f.major.value.trim(),
    interests, portfolio, orgs: [...form.querySelectorAll('input[name="orgs"]:checked')].map(i => i.value), leader: f.leader.checked,
    hours: f.hours.value, reach: f.reach.value, socials: f.socials.value.trim(), why: f.why.value.trim(), idea: f.idea.value.trim(),
    uses: f.uses.checked, videoURL: link, willUpload: Boolean(upload), adult: true, src: (params.get("src") || "").slice(0, 40)
  };
  const button = $("#am-submit");
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    if (!base) throw new Error("offline");
    const response = await fetch(`${base}/ambassadors/apply`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(app) });
    const out = await response.json().catch(() => ({}));
    if (!response.ok) { button.disabled = false; button.textContent = "Send my application"; return error(out.error || "That didn't go through. Please try again."); }
    let videoNote = "";
    if (upload && out.uploadToken) {
      button.textContent = "Uploading your video…";
      const ok = await sendVideo(out.id, out.uploadToken, state.file);
      videoNote = ok ? "" : "Your video didn't upload, but your application is in. You can send the form again with a video link.";
    }
    finish(app, out.updated, videoNote);
  } catch {
    button.disabled = false;
    button.textContent = "Send my application";
    fallback(app);
  }
});

/** XMLHttpRequest, so the student sees upload progress (fetch can't report it). */
function sendVideo(id, token, file) {
  const bar = $("#am-progress"), fill = $("#am-progress-bar");
  bar.hidden = false;
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `${base}/ambassadors/video/${id}?t=${encodeURIComponent(token)}`);
    xhr.setRequestHeader("Content-Type", file.type || (/\.mov$/i.test(file.name) ? "video/quicktime" : "video/mp4"));
    xhr.upload.onprogress = e => { if (e.lengthComputable) fill.style.width = `${Math.round(e.loaded / e.total * 100)}%`; };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.send(file);
  });
}

function finish(app, updated = false, videoNote = "") {
  form.hidden = true;
  const box = $("#am-done");
  box.innerHTML = `<h3>${updated ? "Your application is updated" : "Application sent"}${app.name ? `, ${h(app.name.trim().split(" ")[0])}` : ""}!</h3>
    <p>We'll reply to <b>${h(app.email)}</b> within two weeks. Keep an eye out for an email from oaklandsoftwareco@gmail.com.</p>
    ${videoNote ? `<p class="form-error">${h(videoNote)}</p>` : ""}
    <p class="muted">Know someone who'd be great too? Send them this page.</p>
    <div class="pt-done-actions"><button type="button" class="btn btn-glass" id="am-copy-link">Copy the link to this page</button><a class="btn btn-glass" href="./">Back to GradWay</a></div>`;
  box.hidden = false;
  box.focus();
  $("#am-copy-link").addEventListener("click", async e => {
    const url = `${location.origin}${location.pathname}${app.listed !== false && state.chosen ? `?campus=${encodeURIComponent(state.campuses.find(c => c.name === state.chosen)?.slug || "")}` : ""}`;
    try { await navigator.clipboard.writeText(url); e.target.textContent = "Copied"; } catch { e.target.textContent = url; }
  });
}

/** No connection to GradWay's server: let the student email the application instead. */
function fallback(app) {
  const summary = [`Campus Ambassador application`, `Campus: ${app.campus}${app.city ? ` (${app.city})` : ""}`, `Name: ${app.name}`, `Email: ${app.email}`,
    app.year && `Year: ${app.year}`, `Into: ${app.interests.join(", ")}`, app.portfolio && `Work: ${app.portfolio}`, app.major && `Major: ${app.major}`, app.orgs.length && `Involved in: ${app.orgs.join(", ")}`, app.hours && `Hours a week: ${app.hours}`,
    app.socials && `Socials: ${app.socials}`, app.videoURL && `Video: ${app.videoURL}`, "", app.why && `Why: ${app.why}`, app.idea && `Content pitch: ${app.idea}`].filter(v => v !== "" && v).join("\n");
  const box = $("#am-done");
  form.hidden = true;
  box.innerHTML = `<h3>Almost there</h3>
    <p>We couldn't reach GradWay's server. Email your application to <b class="pt-email">${h(config.contactEmail || "oaklandsoftwareco@gmail.com")}</b>: copy it below and paste it into a new email.</p>
    <div class="pt-done-actions"><button type="button" class="btn btn-gold" id="am-copy">Copy my application</button></div>
    <pre class="pt-summary">${h(summary)}</pre>`;
  box.hidden = false;
  box.focus();
  $("#am-copy").addEventListener("click", async e => {
    try { await navigator.clipboard.writeText(summary); e.target.textContent = "Copied"; }
    catch { const r = document.createRange(); r.selectNodeContents(box.querySelector(".pt-summary")); getSelection().removeAllRanges(); getSelection().addRange(r); }
  });
}

// MARK: - Student government nominations

const nom = $("#am-nom");
nom.addEventListener("input", () => { $("#am-nom-error").hidden = true; });
nom.addEventListener("submit", async event => {
  event.preventDefault();
  const f = nom.elements;
  const error = (text, el) => { $("#am-nom-error").textContent = text; $("#am-nom-error").hidden = !text; el?.focus(); };
  const mail = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());
  if (!f.campus.value) return error("Choose the campus.", f.campus);
  if (f.campus.value === OTHER) return error("For a school not on GradWay yet, email us at oaklandsoftwareco@gmail.com.", f.campus);
  if (!f.byName.value.trim()) return error("Add your name.", f.byName);
  if (!mail(f.byEmail.value)) return error("Add your email.", f.byEmail);
  if (!f.nomineeName.value.trim()) return error("Add the student's name.", f.nomineeName);
  if (!mail(f.nomineeEmail.value)) return error("Add the student's email.", f.nomineeEmail);
  const body = Object.fromEntries(["campus", "byName", "byRole", "byEmail", "nomineeName", "nomineeEmail", "reason", "website"].map(k => [k, f[k].value.trim()]));
  const button = $("#am-nom-submit");
  button.disabled = true;
  button.textContent = "Sending…";
  try {
    const response = await fetch(`${base}/ambassadors/nominate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const out = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(out.error || "That didn't go through. Please try again.");
    const campus = state.campuses.find(c => c.name === body.campus);
    const link = `${location.origin}${location.pathname}?campus=${encodeURIComponent(campus?.slug || "")}&src=sga#apply`;
    nom.hidden = true;
    const box = $("#am-nom-done");
    box.innerHTML = `<h3>Thanks, ${h(body.byName.split(" ")[0])}!</h3>
      <p>We've noted ${h(body.nomineeName)} for ${h(body.campus)}. Send them this link so they can apply. Their application will show your nomination.</p>
      <pre class="pt-summary">${h(link)}</pre>
      <div class="pt-done-actions"><button type="button" class="btn btn-gold" id="am-nom-copy">Copy the link</button><button type="button" class="btn btn-glass" id="am-nom-again">Nominate someone else</button></div>`;
    box.hidden = false;
    box.focus();
    $("#am-nom-copy").addEventListener("click", async e => {
      try { await navigator.clipboard.writeText(link); e.target.textContent = "Copied"; }
      catch { const r = document.createRange(); r.selectNodeContents(box.querySelector(".pt-summary")); getSelection().removeAllRanges(); getSelection().addRange(r); }
    });
    $("#am-nom-again").addEventListener("click", () => {
      f.nomineeName.value = ""; f.nomineeEmail.value = ""; f.reason.value = "";
      box.hidden = true; nom.hidden = false; f.nomineeName.focus();
    });
  } catch (e) {
    error(e.message === "Failed to fetch" || !base ? "We couldn't reach GradWay's server. Please try again, or email oaklandsoftwareco@gmail.com." : e.message);
  } finally {
    button.disabled = false;
    button.textContent = "Send nomination";
  }
});
