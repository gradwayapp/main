// Campus editor (campus-editor.html): view and change campus.json, then save it to GitHub as one commit.
// Uses a fine-grained token with Contents: read and write on the campus repository, sent only to api.github.com.
// Without a token it reads the published file, and the result can be downloaded instead.

import { parseCampusFile, serializeCampusFile, setField } from "./campus-file.js";

const config = window.GRADWAY_CONFIG;
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DEFAULTS = { repo: "TerenceWilliams1/TerenceWilliams1.github.io", branch: "master", path: "campus.json" };
const STORE = "gradway.campusEditor";

// The fields, in the order the editor shows them. Others in the file are kept and shown under "Other fields".
const LINKS = [
  ["edu", "Main website"], ["Academic Calendar", "Academic calendar"], ["Events", "Events"], ["News", "News"], ["Sports", "Athletics"],
  ["Student", "Student portal"], ["Visit", "Campus visits and tours"], ["Dining", "Dining"], ["Bookstore", "Bookstore"], ["Emergency", "Emergency info"],
  ["Facebook", "Facebook"], ["Instagram", "Instagram"], ["Tiktok", "TikTok"]
];
const KNOWN = new Set(["Name", "City", "Initials", "Theme", "Center", "Span", "Buildings", "Logo", "Campus", ...LINKS.map(([k]) => k)]);

const state = { file: null, original: null, sha: null, current: -1, filter: "all", find: "" };
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE) || "{}"); } catch { return {}; } })();

$("#gh-repo").value = saved.repo || DEFAULTS.repo;
$("#gh-branch").value = saved.branch || DEFAULTS.branch;
$("#gh-path").value = saved.path || DEFAULTS.path;
// Only this editor's own token. (The alerts editor's token belongs to a different repository owner, so it can't open campus.json.)
$("#gh-token").value = saved.token || "";
$("#gh-remember").checked = saved.remember !== false;
$("#repo-name-hint").textContent = $("#gh-repo").value;

const token = () => $("#gh-token").value.trim();
const tail = t => t ? `…${t.slice(-4)}` : "none";
// The token that opened the file. A browser or password manager can autofill a different saved one into the box later.
let loadedWith = "";
const api = () => {
  const [owner, repo] = $("#gh-repo").value.trim().split("/");
  return `https://api.github.com/repos/${encodeURIComponent(owner || "")}/${encodeURIComponent(repo || "")}/contents/${$("#gh-path").value.trim().split("/").map(encodeURIComponent).join("/")}`;
};
const headers = (t = token()) => ({ Accept: "application/vnd.github+json", Authorization: `Bearer ${t}`, "X-GitHub-Api-Version": "2022-11-28" });
const say = (el, text, bad = false) => { el.textContent = text; el.classList.toggle("warn", bad); };
const encode = text => btoa(unescape(encodeURIComponent(text)));
const decode = b64 => decodeURIComponent(escape(atob(b64.replace(/\s/g, ""))));
const strip = u => String(u || "").trim().replace(/\/+$/, "").replace(/^http:\/\//, "https://").toLowerCase();

function remember() {
  const keep = $("#gh-remember").checked;
  try { localStorage.setItem(STORE, JSON.stringify({ repo: $("#gh-repo").value.trim(), branch: $("#gh-branch").value.trim(), path: $("#gh-path").value.trim(), token: keep ? token() : "", remember: keep })); } catch { /* private mode */ }
}
$("#gh-remember").addEventListener("change", remember);
$("#gh-token").addEventListener("change", () => {
  if (loadedWith && token() !== loadedWith) say($("#token-note"), `This isn't the token the file was loaded with (that one ends ${tail(loadedWith)}). Saving tries this one first, then the one that loaded the file.`);
  else say($("#token-note"), "");
});

// MARK: - Load

$("#gh-load").addEventListener("click", load);
async function load() {
  if (changedCampuses().length && !confirmInline($("#gh-load"), "Load again and lose your changes?")) return;
  remember();
  say($("#gh-status"), "Loading…");
  try {
    let raw;
    if (token()) {
      const response = await fetch(`${api()}?ref=${encodeURIComponent($("#gh-branch").value.trim())}`, { headers: headers(), cache: "no-store" });
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        const said = await response.json().then(j => j.message || "").catch(() => "");
        const why = response.status === 401 ? "GitHub doesn't recognize this token (cut off, expired or deleted)."
          : `This token can't open ${$("#gh-repo").value.trim()}. Its Resource owner must be the account that owns that repository, and Repository access must include it.`;
        throw new Error(`${why} The token in the box ends ${tail(token())}. (GitHub: ${response.status}${said ? ` "${said}"` : ""})`);
      }
      if (!response.ok) throw new Error(`GitHub answered ${response.status}.`);
      const json = await response.json();
      loadedWith = token();
      say($("#token-note"), "");
      state.sha = json.sha;
      raw = json.content ? decode(json.content) : await (await fetch(json.download_url, { cache: "no-store" })).text();
      say($("#gh-status"), `Loaded from GitHub. Saving makes a commit on ${$("#gh-branch").value.trim()}.`);
    } else {
      raw = await (await fetch(config.campusDataURL, { cache: "no-store" })).text();
      state.sha = null;
      say($("#gh-status"), "Read-only: add a token to save, or download the file when you're done.");
    }
    state.file = parseCampusFile(raw);
    state.original = parseCampusFile(raw);
    if (!state.file.exact) say($("#gh-status"), "Loaded. This file's layout is unusual, so saving will rewrite it with standard spacing.", true);
    state.current = -1;
    $("#pick-card").hidden = false;
    $("#edit-card").hidden = true;
    drawList();
    drawSave();
  } catch (error) {
    say($("#gh-status"), error.message || "Couldn't load the campuses.", true);
  }
}

// MARK: - List

/** What's left to fill in: link fields that are empty or just point at the main website. */
function linkGaps(c) {
  const home = strip(c.value.edu);
  return LINKS.filter(([k]) => k !== "edu").filter(([k]) => !String(c.value[k] || "").trim() || (home && strip(c.value[k]) === home)).map(([, label]) => label);
}
const isChanged = i => JSON.stringify(state.file.campuses[i].fields) !== JSON.stringify(state.original.campuses[i]?.fields);
const changedCampuses = () => state.file ? state.file.campuses.map((c, i) => i).filter(isChanged) : [];

function initialsOf(c) {
  if (c.value.Initials) return c.value.Initials;
  const words = String(c.value.Name || "").replace(/^The /, "").split(/\s+/).filter(w => /^[A-Z&]/.test(w) && !["of", "and", "the"].includes(w.toLowerCase()));
  return words.map(w => (w === "&" ? "" : w[0])).join("").slice(0, 4);
}
const color = c => /^[0-9a-f]{6}$/i.test(String(c.value.Theme || "").replace("#", "")) ? `#${String(c.value.Theme).replace("#", "")}` : "#6e1e28";

function drawList() {
  const q = state.find.trim().toLowerCase();
  const rows = state.file.campuses.map((c, i) => ({ c, i, gaps: linkGaps(c), changed: isChanged(i) }))
    .filter(r => (!q || r.c.value.Name.toLowerCase().includes(q)) && (state.filter !== "links" || r.gaps.length) && (state.filter !== "changed" || r.changed));
  const needs = state.file.campuses.filter(c => linkGaps(c).length).length;
  $(".ce-filter [data-filter=links]").textContent = `Needs links (${needs})`;
  $(".ce-filter [data-filter=changed]").textContent = `Changed (${changedCampuses().length})`;
  $("#ce-list").innerHTML = rows.length ? rows.map(({ c, i, gaps, changed }) => `
    <button class="admin-item ce-row ${i === state.current ? "is-current" : ""}" type="button" data-i="${i}">
      <span class="ce-badge small" style="--badge:${h(color(c))}">${h(initialsOf(c))}</span>
      <span class="admin-item-main"><p>${h(c.value.Name)}</p><span class="muted small">${gaps.length ? `${gaps.length} link${gaps.length === 1 ? "" : "s"} to fill in` : "Links look complete"} · ${String(c.value.Buildings || "").split("\n").filter(Boolean).length} buildings</span></span>
      ${changed ? `<span class="admin-badge st-live">Changed</span>` : gaps.length ? `<span class="admin-badge st-ended">${gaps.length}</span>` : ""}
    </button>`).join("") : `<p class="muted">No campuses match.</p>`;
}

$("#ce-find").addEventListener("input", e => { state.find = e.target.value; drawList(); });
$(".ce-filter").addEventListener("click", e => {
  const b = e.target.closest("[data-filter]");
  if (!b) return;
  state.filter = b.dataset.filter;
  document.querySelectorAll(".ce-filter button").forEach(x => { const on = x === b; x.classList.toggle("is-on", on); x.setAttribute("aria-checked", String(on)); });
  drawList();
});
$("#ce-list").addEventListener("click", e => {
  const b = e.target.closest("[data-i]");
  if (!b) return;
  state.current = +b.dataset.i;
  drawList();
  drawEditor();
  $("#edit-card").scrollIntoView({ behavior: "smooth", block: "start" });
});

// MARK: - Editor

function linkRow(c, key, label) {
  const value = String(c.value[key] ?? "");
  const home = strip(c.value.edu);
  const placeholder = key !== "edu" && (!value.trim() || (home && strip(value) === home));
  return `<div class="ce-link" data-key="${h(key)}">
    <label class="field"><span>${h(label)} ${placeholder ? `<em class="ce-flag">${value.trim() ? "same as main website" : "empty"}</em>` : ""}</span>
      <input type="url" name="${h(key)}" value="${h(value)}" placeholder="https://" spellcheck="false" autocomplete="off" inputmode="url"></label>
    <a class="btn btn-glass btn-small ce-open" href="${h(/^https?:\/\//.test(value) ? value : "#")}" target="_blank" rel="noopener" ${/^https?:\/\//.test(value) ? "" : "aria-disabled=\"true\""}>Open</a>
    <p class="ce-check small" role="status"></p>
  </div>`;
}

function drawEditor() {
  const c = state.file.campuses[state.current];
  if (!c) return;
  const v = c.value;
  const buildings = String(v.Buildings || "").split("\n").filter(Boolean);
  const [lat = "", lng = ""] = String(v.Center || "").split(",").map(s => s.trim());
  const others = c.fields.map(([k]) => k).filter(k => !KNOWN.has(k));
  $("#edit-card").hidden = false;
  $("#ce-badge").textContent = initialsOf(c);
  $("#ce-badge").style.setProperty("--badge", color(c));
  $("#ce-title").textContent = v.Name;
  $("#ce-sub").textContent = `${linkGaps(c).length} link${linkGaps(c).length === 1 ? "" : "s"} to fill in · ${buildings.length} buildings`;
  $("#ce-form").innerHTML = `
    <fieldset class="ce-group"><legend>Links</legend>
      <p class="muted small">"Open" checks a link in a new tab. Fields marked <em class="ce-flag">same as main website</em> are placeholders.</p>
      ${LINKS.map(([k, label]) => linkRow(c, k, label)).join("")}
    </fieldset>
    <fieldset class="ce-group"><legend>Look</legend>
      <div class="ad-two">
        <label class="field"><span>Initials <em>shown in the badge; empty = automatic (${h(initialsOf({ value: { ...v, Initials: "" } }))})</em></span><input name="Initials" maxlength="5" value="${h(v.Initials || "")}" autocomplete="off"></label>
        <label class="field"><span>Theme color</span><span class="ce-color"><input type="color" id="ce-color" value="${h(color(c))}" aria-label="Pick a color"><input name="Theme" value="${h(String(v.Theme || "").replace("#", ""))}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Color as hex"></span></label>
      </div>
    </fieldset>
    <fieldset class="ce-group"><legend>Map</legend>
      <div class="ad-two">
        <label class="field"><span>Center <em>latitude, longitude</em></span><input name="Center" value="${h(v.Center || "")}" spellcheck="false" autocomplete="off" inputmode="decimal"></label>
        <label class="field"><span>Span <em>campus size in square miles</em></span><input name="Span" value="${h(v.Span ?? "")}" inputmode="decimal" autocomplete="off"></label>
      </div>
      <a class="small linkish" id="ce-maplink" href="https://www.google.com/maps?q=${h(lat)},${h(lng)}" target="_blank" rel="noopener">Check the center in Google Maps</a>
    </fieldset>
    <fieldset class="ce-group"><legend>Buildings <span class="muted small" id="ce-bcount">${buildings.length}</span></legend>
      <p class="muted small">One per line, named as they are on the map so search finds them.</p>
      <textarea name="Buildings" rows="10" spellcheck="false">${h(buildings.join("\n"))}</textarea>
      <p class="ce-check small" id="ce-bwarn" role="status"></p>
    </fieldset>
    <details class="ce-group ce-more"><summary>Name, images and other fields</summary>
      <label class="field"><span>Name <em>renaming also renames this campus's alerts, parking and picks, so do that only with a plan</em></span><input name="Name" value="${h(v.Name)}" autocomplete="off"></label>
      <label class="field"><span>City <em>shown under the name on Change campus, so students can tell campuses apart (like "Starkville, MS")</em></span><input name="City" value="${h(v.City || "")}" placeholder="City, ST" autocomplete="off"></label>
      <label class="field"><span>Logo URL <em>not shown; GradWay uses initials</em></span><input name="Logo" value="${h(v.Logo || "")}" spellcheck="false" autocomplete="off"></label>
      <label class="field"><span>Campus image URL</span><input name="Campus" value="${h(v.Campus || "")}" spellcheck="false" autocomplete="off"></label>
      ${others.map(k => `<label class="field"><span>${h(k)}</span><input name="${h(k)}" data-json="${typeof v[k] === "string" ? "" : "1"}" value="${h(typeof v[k] === "string" ? v[k] : JSON.stringify(v[k]))}" spellcheck="false" autocomplete="off"></label>`).join("")}
    </details>`;
  validateAll();
}

/** A field changed in the form → the working copy. */
$("#ce-form").addEventListener("input", e => {
  const c = state.file.campuses[state.current];
  const el = e.target;
  if (el.id === "ce-color") { const t = $("#ce-form [name=Theme]"); t.value = el.value.slice(1); apply(c, "Theme", t.value); return; }
  if (!el.name) return;
  apply(c, el.name, el.value, el);
});

function apply(c, key, text, el) {
  let value = text;
  if (key === "Span") value = text.trim() === "" ? "" : Number.isFinite(+text) ? +text : text;
  else if (key === "Buildings") value = text.split("\n").map(s => s.trim()).filter(Boolean).join("\n");
  else if (key === "Initials") value = text.trim() ? text.trim() : undefined;
  else if (key === "Theme") value = text.trim().replace("#", "");
  else if (el?.dataset.json === "1") { try { value = JSON.parse(text); } catch { value = text; } }
  else value = text.trim();
  if (key === "Initials" && value === undefined && !c.fields.some(([k]) => k === "Initials")) { /* nothing to remove */ }
  else setField(c, key, value);
  if (key === "Theme" && /^[0-9a-f]{6}$/i.test(value)) { $("#ce-color").value = `#${value}`; $("#ce-badge").style.setProperty("--badge", `#${value}`); }
  if (key === "Initials" || key === "Name") $("#ce-badge").textContent = initialsOf(c);
  if (key === "Name") $("#ce-title").textContent = c.value.Name;
  if (key === "Center") { const [a, b] = String(c.value.Center).split(",").map(s => s.trim()); $("#ce-maplink").href = `https://www.google.com/maps?q=${a},${b}`; }
  if (key === "Buildings") $("#ce-bcount").textContent = c.value.Buildings.split("\n").filter(Boolean).length;
  // Placeholder tags follow the links as they're typed (and all of them when the main website changes).
  document.querySelectorAll("#ce-form .ce-link").forEach(r => {
    const k = r.dataset.key, val = String(c.value[k] ?? ""), home = strip(c.value.edu);
    const tag = k !== "edu" && (!val.trim() || (home && strip(val) === home)) ? (val.trim() ? "same as main website" : "empty") : "";
    const span = r.querySelector(".field > span");
    span.querySelector(".ce-flag")?.remove();
    if (tag) span.insertAdjacentHTML("beforeend", ` <em class="ce-flag">${tag}</em>`);
  });
  const row = el?.closest(".ce-link");
  if (row) {
    const open = row.querySelector(".ce-open"), ok = /^https?:\/\/\S+$/.test(c.value[key] || "");
    open.href = ok ? c.value[key] : "#";
    open.toggleAttribute("aria-disabled", !ok);
  }
  validateAll();
  $("#ce-sub").textContent = `${linkGaps(c).length} link${linkGaps(c).length === 1 ? "" : "s"} to fill in · ${String(c.value.Buildings || "").split("\n").filter(Boolean).length} buildings`;
  drawList();
  drawSave();
}

/** Problems that would make a link or value not work, shown next to the field. */
function problems(c) {
  const out = {};
  for (const [k] of LINKS) {
    const v = String(c.value[k] || "").trim();
    if (!v) out[k] = "Empty. The app hides this link, or shows the main website.";
    else if (!/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(v)) out[k] = "This isn't a web address. It should start with https://";
    else if (/^http:\/\//i.test(v)) out[k] = "Starts with http://. Use https:// if the site supports it.";
  }
  if (!/^\s*-?\d{1,2}(\.\d+)?\s*,\s*-?\d{1,3}(\.\d+)?\s*$/.test(String(c.value.Center || ""))) out.Center = "Use latitude, longitude, like 33.4552, -88.7944.";
  if (!(+c.value.Span > 0)) out.Span = "A number greater than 0.";
  if (!/^[0-9a-f]{6}$/i.test(String(c.value.Theme || ""))) out.Theme = "Six hex digits, like a6192e.";
  if (!String(c.value.Name || "").trim()) out.Name = "Every campus needs a name.";
  return out;
}

function validateAll() {
  const c = state.file.campuses[state.current];
  const found = problems(c);
  document.querySelectorAll("#ce-form .ce-link").forEach(row => say(row.querySelector(".ce-check"), found[row.dataset.key] || "", Boolean(found[row.dataset.key] && !/^Empty/.test(found[row.dataset.key]))));
  for (const k of ["Center", "Span", "Theme", "Name"]) {
    const input = $(`#ce-form [name="${k}"]`);
    input?.setAttribute("aria-invalid", String(Boolean(found[k])));
    const label = input?.closest(".field");
    label?.querySelector(".ce-err")?.remove();
    if (found[k] && label) label.insertAdjacentHTML("beforeend", `<span class="ce-err small">${h(found[k])}</span>`);
  }
  const names = String(c.value.Buildings || "").split("\n").filter(Boolean);
  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  const commas = names.filter(n => n.includes(","));
  say($("#ce-bwarn"), [dupes.length ? `Listed twice: ${[...new Set(dupes)].join(", ")}.` : "", commas.length ? `${commas.length} name${commas.length === 1 ? " has" : "s have"} a comma; the iPhone app may split ${commas.length === 1 ? "it" : "them"}.` : ""].filter(Boolean).join(" "), Boolean(dupes.length));
}

// MARK: - Review and save

function diffFor(i) {
  const before = state.original.campuses[i]?.value || {}, after = state.file.campuses[i].value;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys.filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map(k => ({ k, before: before[k], after: after[k] }));
}

function short(v, k) {
  if (v === undefined) return "(none)";
  if (k === "Buildings") return `${String(v).split("\n").filter(Boolean).length} buildings`;
  return String(v);
}

function drawSave() {
  const changed = changedCampuses();
  $("#ce-bar").hidden = !changed.length || saveInView;
  $("#ce-bar-text").textContent = `${changed.length} campus${changed.length === 1 ? "" : "es"} changed`;
  $("#save-card").hidden = !changed.length;
  if (!changed.length) return;
  for (const el of [$("#ce-save"), $("#ce-discard"), $("#ce-message").closest(".field")]) el.hidden = false;
  $("#ce-review").innerHTML = changed.map(i => {
    const c = state.file.campuses[i];
    return `<div class="ce-review"><p><b>${h(state.original.campuses[i].value.Name)}</b></p><ul>${diffFor(i).map(({ k, before, after }) => {
      if (k === "Buildings") {
        const a = String(before || "").split("\n").filter(Boolean), b = String(after || "").split("\n").filter(Boolean);
        const added = b.filter(n => !a.includes(n)), removed = a.filter(n => !b.includes(n));
        return `<li><span class="ce-key">Buildings</span> ${added.length ? `added ${h(added.join(", "))}` : ""}${added.length && removed.length ? "; " : ""}${removed.length ? `removed ${h(removed.join(", "))}` : ""}${!added.length && !removed.length ? "reordered" : ""}</li>`;
      }
      return `<li><span class="ce-key">${h(k)}</span> <del>${h(short(before, k))}</del> → <ins>${h(short(after, k))}</ins></li>`;
    }).join("")}</ul></div>`;
  }).join("");
  const names = changed.map(i => state.original.campuses[i].value.Name);
  const fields = [...new Set(changed.flatMap(i => diffFor(i).map(d => d.k)))];
  if (!$("#ce-message").dataset.touched) $("#ce-message").value = `Update ${names.length === 1 ? names[0] : `${names.length} campuses`}: ${fields.slice(0, 4).join(", ")}${fields.length > 4 ? "…" : ""}`.slice(0, 120);
  const bad = changed.flatMap(i => Object.entries(problems(state.file.campuses[i])).filter(([k, m]) => !/^Empty|^Starts with http:/.test(m)).map(([k]) => `${state.file.campuses[i].value.Name}: ${k}`));
  $("#ce-save").disabled = bad.length > 0;
  say($("#save-status"), bad.length ? `Fix first: ${bad.slice(0, 3).join("; ")}${bad.length > 3 ? "…" : ""}` : token() && state.sha ? "" : "No token: download the file and upload it to GitHub yourself.", bad.length > 0);
  $("#ce-save").textContent = token() && state.sha ? "Save to GitHub" : "Download campus.json";
}
$("#ce-message").addEventListener("input", e => { e.target.dataset.touched = "1"; });

$("#ce-save").addEventListener("click", async () => {
  const body = serializeCampusFile(state.file);
  JSON.parse(body); // never save a broken file
  if (!token() || !state.sha) { download(body); return; }
  const button = $("#ce-save");
  button.disabled = true;
  say($("#save-status"), "Saving…");
  try {
    const put = t => fetch(api(), { method: "PUT", headers: { ...headers(t), "Content-Type": "application/json" },
      body: JSON.stringify({ message: $("#ce-message").value.trim() || "Update campus.json", content: encode(body), branch: $("#gh-branch").value.trim(), sha: state.sha }) });
    let used = token();
    let response = await put(used);
    // If the box was changed (often by autofill) and GitHub refuses it, use the token that opened the file.
    if ([401, 403, 404].includes(response.status) && loadedWith && loadedWith !== used) {
      used = loadedWith;
      response = await put(used);
      if (response.ok) { $("#gh-token").value = used; say($("#token-note"), `Saved with the token that loaded the file (ends ${tail(used)}). The one that was in the box was refused.`); }
    }
    if (response.status === 409 || response.status === 422) throw new Error("campus.json changed on GitHub since you loaded it. Copy your changes somewhere, load again, and redo them.");
    if (response.status === 401 || response.status === 403 || response.status === 404) {
      // Say which refusal it was, in GitHub's own words, and which token was used (its first characters only).
      const said = await response.json().then(j => j.message || "").catch(() => "");
      const which = `The token used ends ${tail(used)}${loadedWith && loadedWith !== used ? `; the file was loaded with one ending ${tail(loadedWith)}` : ""}.`;
      const why = response.status === 401 ? "GitHub doesn't recognize this token: it may be cut off, expired or deleted. Copy it again from your password manager."
        : response.status === 404 ? `GitHub says this token can't see ${$("#gh-repo").value.trim()}. In the token's settings, Resource owner must be the account that owns it, and Repository access must include it.`
        : "GitHub says this token isn't allowed to change files there. In the token's settings, Repository permissions › Contents must be Read and write.";
      throw new Error(`${why} ${which} (GitHub: ${response.status}${said ? ` "${said}"` : ""})`);
    }
    if (!response.ok) throw new Error(`GitHub answered ${response.status}. Nothing was saved.`);
    const json = await response.json();
    loadedWith = used;
    remember();
    state.sha = json.content?.sha || state.sha;
    state.original = parseCampusFile(body);
    state.file = parseCampusFile(body);
    $("#ce-message").dataset.touched = "";
    drawList();
    if (state.current >= 0) drawEditor();
    drawSave();
    $("#save-card").hidden = false;
    $("#ce-review").innerHTML = `<p class="ce-done">Saved. The website picks it up within a few minutes; the iPhone app the next time it loads campuses. ${json.commit?.html_url ? `<a class="linkish" href="${h(json.commit.html_url)}" target="_blank" rel="noopener">See the commit</a> (Revert there undoes it).` : ""}</p>`;
    say($("#save-status"), "");
    for (const el of [$("#ce-save"), $("#ce-discard"), $("#ce-message").closest(".field")]) el.hidden = true;
  } catch (error) {
    say($("#save-status"), error.message, true);
  } finally {
    button.disabled = false;
  }
});

$("#ce-discard").addEventListener("click", e => {
  if (!confirmInline(e.currentTarget, "Yes, discard")) return;
  state.file = parseCampusFile(serializeCampusFile(state.original));
  $("#ce-message").dataset.touched = "";
  drawList();
  if (state.current >= 0) drawEditor();
  drawSave();
});

function download(body) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([body], { type: "application/json" }));
  a.download = "campus.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Two-tap confirm on the button itself (no pop-up dialogs). */
function confirmInline(button, label) {
  if (button.dataset.sure === "1") { button.dataset.sure = ""; button.textContent = button.dataset.label; return true; }
  button.dataset.label = button.textContent;
  button.dataset.sure = "1";
  button.textContent = label;
  setTimeout(() => { if (button.dataset.sure === "1") { button.dataset.sure = ""; button.textContent = button.dataset.label; } }, 4000);
  return false;
}

// The slim bar shows while the review panel is off screen.
let saveInView = false;
new IntersectionObserver(([entry]) => { saveInView = entry.isIntersecting; $("#ce-bar").hidden = !changedCampuses().length || saveInView; }).observe($("#save-card"));

window.addEventListener("beforeunload", e => { if (changedCampuses().length) { e.preventDefault(); e.returnValue = ""; } });
if (token()) load();
