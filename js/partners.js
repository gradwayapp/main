// "Partner with GradWay": universities and local businesses.
// The reach estimate works from enrollment (data/enrollment.json) and the
// assumptions in config.projection, and always says it's an estimate.
// Messages go to the Insights server's /lead (when insightsEndpoint is set), or to
// partnerFormURL (a form service such as Formspree), or else by email.

import { loadCampuses } from "./data.js";
import { loadEnrollment, projectReach, projectionSettings } from "./insights-data.js";
import { icon } from "./icons.js";
import { initAnalytics, trackEvent } from "./analytics.js";

const config = window.GRADWAY_CONFIG;
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n = v => Math.round(v).toLocaleString();
const range = ([a, b]) => `${n(a)}–${n(b)}`;
const OTHER = "__other";
const state = { campuses: [], enrollment: {} };

document.querySelectorAll("[data-icon]").forEach(el => { el.innerHTML = icon(el.dataset.icon); });
$("#pt-year").textContent = new Date().getFullYear();
initAnalytics(config);

// MARK: - Plans (from config.sponsorPlans, the same as the sign-up page)

const plans = (config.sponsorPlans || []).filter(p => p && p.name);
$("#pt-plans").innerHTML = plans.map(p => `<div class="pt-plan"><span class="ad-plan-name">${h(p.name)}</span><span class="ad-plan-price">${h(p.price)}<small> ${h(p.per || "")}</small></span>${p.note ? `<span class="muted small">${h(p.note)}</span>` : ""}</div>`).join("");
$("#pt-plans").hidden = !plans.length;

// MARK: - Reach estimate

boot();
async function boot() {
  const [list, enrollment] = await Promise.all([loadCampuses(config).catch(() => ({ campuses: [] })), loadEnrollment(config)]);
  state.campuses = list.campuses;
  state.enrollment = enrollment;
  const options = state.campuses.map(c => `<option value="${h(c.slug)}">${h(c.name)}</option>`).join("");
  $("#est-campus").innerHTML = `${options}<option value="${OTHER}">My school isn't listed</option>`;
  $("#pt-campus").innerHTML = `<option value="">Choose a campus</option>${options}<option value="Another school">Another school</option>`;
  const wanted = new URLSearchParams(location.search).get("campus");
  const start = state.campuses.find(c => c.slug === wanted) || state.campuses.find(c => /mississippi state/i.test(c.name)) || state.campuses[0];
  $("#est-campus").value = start ? start.slug : OTHER;
  $("#est-campus").addEventListener("change", estimate);
  $("#est-students").addEventListener("input", estimate);
  estimate();
}

function estimate() {
  const slug = $("#est-campus").value;
  const campus = state.campuses.find(c => c.slug === slug);
  const known = campus ? state.enrollment[campus.name] : null;
  const own = slug === OTHER || !known;
  $("#est-students-field").hidden = !own;
  const typed = Number($("#est-students").value);
  const students = own ? (typed >= 500 ? typed : 0) : known.students;
  const name = campus ? campus.name : "your campus";
  if (!students) {
    $("#est-out").innerHTML = `<p class="muted">Enter how many students are enrolled to see an estimate.</p>`;
    $("#est-note").textContent = "";
  } else {
    const r = projectReach(students, config);
    const p = projectionSettings(config);
    $("#est-out").innerHTML = `
      <div class="pt-est-grid">
        <div><span class="pt-est-value">${n(students)}</span><span class="pt-est-label">students${!own && known.term ? ` (${h(known.term)})` : ""}${!own && known.status === "approx" ? ", approximate" : ""}</span></div>
        <div><span class="pt-est-value">${range(r.weeklyUsers)}</span><span class="pt-est-label">students using GradWay in a typical week</span></div>
        <div><span class="pt-est-value">${range(r.routesPerWeek)}</span><span class="pt-est-label">routes per week</span></div>
        <div><span class="pt-est-value">${range(r.routesPerSemester)}</span><span class="pt-est-label">routes in a ${p.semesterWeeks}-week semester</span></div>
      </div>`;
    const [lo, hi] = p.weeklyActiveShare;
    $("#est-note").textContent = `Estimate for ${name}, not measured usage. It assumes ${Math.round(lo * 100)}–${Math.round(hi * 100)}% of students use GradWay in a given week and about ${(p.routesPerStudentPerDay * 100).toFixed(1)} routes per 100 students on a class day. Real numbers replace this estimate once a campus is live.${!own && known.source ? ` Enrollment: ${known.source}.` : ""}`;
  }
  const sample = $("#est-sample");
  sample.hidden = !campus;
  if (campus) {
    sample.href = `insights.html?campus=${encodeURIComponent(campus.slug)}`;
    sample.textContent = `See a sample Campus Insights dashboard for ${campus.name}`;
  }
}

// MARK: - Contact

$("#pt-form").addEventListener("submit", submit);
$("#pt-form").addEventListener("input", () => { $("#pt-error").hidden = true; });
$("#pt-form").addEventListener("change", () => {
  const kind = $("#pt-form").elements.kind.value;
  $("#pt-campus-field").hidden = kind === "investor";
  $("#pt-form").elements.email.placeholder = kind === "university" ? "you@university.edu" : kind === "business" ? "you@business.com" : "you@email.com";
});

async function submit(event) {
  event.preventDefault();
  const form = $("#pt-form");
  const f = Object.fromEntries(new FormData(form).entries());
  const error = text => { $("#pt-error").textContent = text; $("#pt-error").hidden = !text; };
  error("");
  if (!f.name?.trim()) return error("Please add your name."), form.elements.name.focus();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email || "")) return error("Please add an email address we can reply to."), form.elements.email.focus();
  if (f.website) return done({ sent: true }); // a bot filled the hidden field
  const campus = state.campuses.find(c => c.slug === f.campus);
  const lead = {
    kind: f.kind, name: f.name.trim(), email: f.email.trim(), organization: f.organization?.trim() || "", role: f.role?.trim() || "",
    campus: campus ? campus.name : f.campus || "", students: campus ? state.enrollment[campus.name]?.students || null : null, message: f.message?.trim() || ""
  };
  const button = $("#pt-submit");
  button.disabled = true;
  button.textContent = "Sending…";
  trackEvent("partner-lead", lead.kind);
  const targets = [
    config.insightsEndpoint ? `${config.insightsEndpoint.replace(/\/$/, "")}/lead` : null,
    config.partnerFormURL || null
  ].filter(Boolean);
  for (const url of targets) {
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(lead) });
      if (response.ok) return done({ sent: true, lead });
    } catch { /* try the next way */ }
  }
  done({ sent: false, lead });
}

function done({ sent, lead }) {
  const box = $("#pt-done");
  $("#pt-form").hidden = true;
  if (sent) {
    box.innerHTML = `<h3>Thanks${lead ? `, ${h(lead.name.split(" ")[0])}` : ""}. Your message is on its way.</h3><p class="muted">We'll reply to ${h(lead?.email || "you")} within two business days.</p>`;
  } else {
    const kindLabel = { university: "University", business: "Business", investor: "Investor", other: "Partner" }[lead.kind] || "Partner";
    const summary = [`${kindLabel} enquiry`, `Name: ${lead.name}`, `Email: ${lead.email}`, lead.organization && `Organization: ${lead.organization}`, lead.role && `Role: ${lead.role}`, lead.campus && `Campus: ${lead.campus}`, "", lead.message].filter(v => v !== "" && v != null).join("\n");
    const mail = `mailto:${config.contactEmail}?subject=${encodeURIComponent(`GradWay partnership: ${lead.organization || lead.name}`)}&body=${encodeURIComponent(summary)}`;
    box.innerHTML = `<h3>Almost there</h3>
      <p>Send your message by email to <b class="pt-email">${h(config.contactEmail)}</b>. If your email app doesn't open, copy the message and paste it into a new email.</p>
      <div class="pt-done-actions">
        <a class="btn btn-gold" href="${h(mail)}">Email us</a>
        <button type="button" class="btn btn-glass" id="pt-copy">Copy the message</button>
      </div>
      <pre class="pt-summary">${h(summary)}</pre>`;
    $("#pt-copy").addEventListener("click", async event => {
      try { await navigator.clipboard.writeText(`To: ${config.contactEmail}\n\n${summary}`); event.target.textContent = "Copied"; }
      catch { const range = document.createRange(); range.selectNodeContents(box.querySelector(".pt-summary")); getSelection().removeAllRanges(); getSelection().addRange(range); }
    });
  }
  box.hidden = false;
  box.focus();
}
