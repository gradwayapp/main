// GradWay Rewards register (register.html): bookstore staff check a student's code and mark it used.
// The register key opens only this campus's codes; it's sent only to GradWay's server.

import { loadCampuses } from "./data.js";

const config = window.GRADWAY_CONFIG;
const base = String((config.rewardsURL && config.rewardsURL !== "auto" ? config.rewardsURL : config.insightsEndpoint) || "").replace(/\/$/, "");
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const STORAGE = "gradway.register";
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORAGE) || "{}"); } catch { return {}; } })();
const STATUS = { ready: ["Ready", "st-live"], used: ["Already used", "st-ended"], pending: ["Not approved yet", "st-scheduled"], expired: ["Expired", "st-ended"], denied: ["Not valid", "st-ended"], cancelled: ["Not valid", "st-ended"] };
let usedHere = 0;

async function call(path, body) {
  const response = await fetch(`${base}/rewards/register/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${$("#key").value.trim()}` },
    body: JSON.stringify({ campus: $("#campus").value, ...body })
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) throw new Error(data.error || "That register key isn't right.");
  if (!response.ok && !data.found) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

const when = iso => iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

function show(r, note = "") {
  const box = $("#result");
  if (!r.found) { box.innerHTML = `<div class="admin-item"><div class="admin-item-main"><span class="admin-badge st-ended">Not found</span><p>No reward has this code at ${h($("#campus").value)}.</p><span class="muted small">Check the letters with the student. Codes look like GW-XXXX-XXXX.</span></div></div>`; return; }
  const [label, cls] = STATUS[r.status] || [r.status, "st-ended"];
  box.innerHTML = `<div class="admin-item reg-result">
    <div class="admin-item-main">
      <span class="admin-badge ${cls}">${h(label)}</span>
      <p class="reg-label">${h(r.label)}</p>
      <span class="reg-code">${h(r.code)}</span>
      <span class="muted small">${r.status === "used" ? `Used ${h(when(r.usedAt))}${r.usedBy ? ` · ${h(r.usedBy)}` : ""}` : r.status === "pending" ? "GradWay hasn't approved this gift card yet. Ask the student to check back." : r.expires ? `${r.status === "expired" ? "Expired" : "Good through"} ${h(new Date(r.expires).toLocaleDateString())}` : ""}</span>
      ${note ? `<p class="form-error" role="alert">${h(note)}</p>` : ""}
    </div>
    ${r.status === "ready" ? `<div class="reg-use">
      <label class="field"><span>Register or name <em>optional</em></span><input id="by" maxlength="40" value="${h(saved.by || "")}" autocomplete="off"></label>
      <button class="btn btn-gold btn-block" id="use" type="button">Reward given · mark as used</button></div>` : ""}
  </div>`;
}

async function connect() {
  const status = $("#connect-status");
  status.textContent = "Connecting…"; status.classList.remove("warn");
  try {
    const r = await call("hello", {});
    status.textContent = `Connected to ${r.store} at ${$("#campus").value}.`;
    const keep = $("#remember").checked;
    try { localStorage.setItem(STORAGE, JSON.stringify(keep ? { campus: $("#campus").value, key: $("#key").value.trim(), by: saved.by || "" } : {})); } catch { /* private mode */ }
    $("#check").hidden = false;
    $("#code").focus();
  } catch (error) { status.textContent = error.message; status.classList.add("warn"); $("#check").hidden = true; }
}

$("#connect-btn").addEventListener("click", connect);
$("#check-form").addEventListener("submit", async event => {
  event.preventDefault();
  const code = $("#code").value;
  if (code.replace(/[^a-z0-9]/gi, "").replace(/^GW/i, "").length !== 8) { show({ found: false }); return; }
  try { show(await call("check", { code })); } catch (error) { $("#result").innerHTML = `<p class="form-error" role="alert">${h(error.message)}</p>`; }
});
$("#result").addEventListener("click", async event => {
  if (event.target.id !== "use") return;
  event.target.disabled = true;
  const by = $("#by")?.value.trim() || "";
  saved.by = by;
  try { const s = JSON.parse(localStorage.getItem(STORAGE) || "{}"); if (s.key) localStorage.setItem(STORAGE, JSON.stringify({ ...s, by })); } catch { /* fine */ }
  try {
    const r = await call("use", { code: $("#code").value, by });
    show(r, r.error || "");
    if (!r.error) { usedHere++; $("#used-here").hidden = false; $("#used-here").textContent = `${usedHere} reward${usedHere === 1 ? "" : "s"} given on this page.`; $("#code").value = ""; $("#code").focus(); }
  } catch (error) { show({ found: true, status: "ready", label: "", code: $("#code").value }, error.message); }
});

if (!base) { $("#connect-status").textContent = "GradWay's server isn't set up on this site."; $("#connect-btn").disabled = true; }
loadCampuses(config).then(({ campuses }) => {
  $("#campus").innerHTML = campuses.map(c => `<option ${c.name === saved.campus ? "selected" : ""}>${h(c.name)}</option>`).join("");
  if (saved.key) { $("#key").value = saved.key; connect(); }
}).catch(() => { $("#connect-status").textContent = "The campus list couldn't load."; });
