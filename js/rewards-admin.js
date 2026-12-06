// GradWay Rewards admin (rewards-admin.html): campus settings, gift card approvals, monthly numbers.
// Uses the Worker's admin key ("*" in KEYS); it's sent only to GradWay's server.

import { loadCampuses } from "./data.js";

const config = window.GRADWAY_CONFIG;
const base = String((config.rewardsURL && config.rewardsURL !== "auto" ? config.rewardsURL : config.insightsEndpoint) || "").replace(/\/$/, "");
const $ = s => document.querySelector(s);
const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = n => Number(n || 0).toLocaleString("en-US");
const STORAGE = "gradway.rewardsAdmin";
const saved = (() => { try { return JSON.parse(localStorage.getItem(STORAGE) || "{}"); } catch { return {}; } })();
const REASONS = { "too-quick": "too quick", "too-fast": "faster than walking", "not-there": "didn't end at the place", "too-long": "over 3 hours", capped: "daily limit" };
let data = null;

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
  const response = await fetch(`${base}/rewards/admin${path}`, {
    method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminKey()}` }, body: body ? JSON.stringify(body) : undefined
  });
  const out = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(out.error || `Error ${response.status}`);
  return out;
}
const status = (el, text, bad = false) => { el.textContent = text; el.classList.toggle("warn", bad); };

async function load() {
  status($("#status"), "Loading…");
  try {
    data = await call(`?campus=${encodeURIComponent($("#campus").value)}`);
    try { localStorage.setItem(STORAGE, JSON.stringify($("#remember").checked ? { key: adminKey(), campus: $("#campus").value } : { campus: $("#campus").value })); } catch { /* private mode */ }
    status($("#status"), data.settings ? (data.settings.enabled ? "Rewards are on here." : "Rewards are off here.") : "Not set up here yet: fill in the settings below.");
    draw();
    $("#panels").hidden = false;
  } catch (error) { status($("#status"), error.message, true); $("#panels").hidden = true; }
}

function draw() {
  const s = data.settings || {};
  const by = (reward, st) => data.redemptions.filter(r => (!reward || r.reward === reward) && (!st || st.includes(r.status))).reduce((t, r) => t + r.n, 0);
  const cards = by("card", ["pending", "ready", "used"]);
  const ok = data.trips.filter(t => t.status === "ok").reduce((t, r) => t + r.n, 0);
  const rejected = data.trips.filter(t => t.status === "rejected");
  $("#stats").innerHTML = [
    [fmt(data.accounts), "students joined", `${fmt(data.activeAccounts)} active in 30 days`],
    [fmt(ok), "walks counted", `${fmt(rejected.reduce((t, r) => t + r.n, 0))} turned down`],
    [fmt(data.pointsThisMonth), "points earned", ""],
    [`${fmt(cards)} of ${fmt(s.cardsPerMonth ?? 10)}`, "gift cards", `$${fmt(cards * (s.cardAmount || 50))} so far`],
    [fmt(by("discount")), "discounts", ""], [fmt(by("coffee")), "coffees", ""]
  ].map(([n, label, sub]) => `<div class="rwa-stat"><b>${h(n)}</b><span>${h(label)}</span>${sub ? `<span class="muted small">${h(sub)}</span>` : ""}</div>`).join("");
  $("#trips").innerHTML = rejected.length ? `<p class="muted small">Turned down: ${rejected.map(r => `${fmt(r.n)} ${h(REASONS[r.reason] || r.reason)}`).join(" · ")}</p>` : "";
  $("#pending").innerHTML = data.pending.length ? data.pending.map(p => `
    <div class="admin-item" data-id="${h(p.id)}">
      <div class="admin-item-main"><p>${h(p.label)}</p>
        <span class="muted small">${h(p.email_mask || "deleted account")} · joined ${p.joined ? new Date(p.joined).toLocaleDateString() : "?"} · asked ${new Date(p.created).toLocaleDateString()}</span>
        <span class="muted small">${fmt(p.trips)} walks · ${p.miles} mi · <span class="${p.rejected > p.trips / 3 ? "rwa-flag" : ""}">${fmt(p.rejected)} turned down</span></span></div>
      <div class="admin-item-actions"><button class="btn btn-gold btn-small" type="button" data-decide="1">Approve</button><button class="btn btn-glass btn-small danger" type="button" data-decide="0">Deny</button></div>
    </div>`).join("") : `<p class="muted">Nothing waiting.</p>`;
  const f = $("#settings");
  f.enabled.checked = Boolean(s.enabled);
  f.domains.value = (s.domains || []).join(", ");
  f.tz.value = s.tz || "America/Chicago";
  f.store.value = s.store || "Campus Bookstore";
  f.coffeePlace.value = s.coffeePlace || "";
  f.discountPercent.value = s.discountPercent || 15;
  f.cardAmount.value = s.cardAmount || 50;
  f.cardsPerMonth.value = s.cardsPerMonth ?? 10;
  f.teams.value = (s.teams || []).join("\n");
  f.sponsor.value = s.sponsor || "";
  budget();
  status($("#key-status"), s.hasRegisterKey ? "This campus has a register key." : "No register key yet.");
  $("#used").innerHTML = data.used.length ? `<thead><tr><th scope="col">Used</th><th scope="col">Reward</th><th scope="col">Code</th><th scope="col">By</th></tr></thead><tbody>${data.used.map(u =>
    `<tr><td>${h(new Date(u.used_at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</td><td>${h(u.label)}</td><td class="rwa-mono">${h(u.code)}</td><td>${h(u.used_by)}</td></tr>`).join("")}</tbody>` : `<caption class="muted">Nothing given out yet.</caption>`;
}
function budget() {
  const f = $("#settings");
  $("#budget").textContent = `Most gift cards can cost in a month: ${fmt(+f.cardsPerMonth.value || 0)} × $${fmt(+f.cardAmount.value || 0)} = $${fmt((+f.cardsPerMonth.value || 0) * (+f.cardAmount.value || 0))}. Each student can get one a term, after 20 walks and 14 days.`;
}

$("#load").addEventListener("click", load);
$("#settings").addEventListener("input", budget);
$("#settings").addEventListener("submit", async event => {
  event.preventDefault();
  const f = event.target, err = $("#settings-error");
  err.hidden = true;
  const settings = { enabled: f.enabled.checked, domains: f.domains.value, tz: f.tz.value.trim(), store: f.store.value, coffeePlace: f.coffeePlace.value, discountPercent: +f.discountPercent.value,
    cardAmount: +f.cardAmount.value, cardsPerMonth: +f.cardsPerMonth.value, teams: f.teams.value, sponsor: f.sponsor.value };
  try {
    await call("/settings", { method: "PUT", body: { campus: $("#campus").value, settings } });
    status($("#settings-status"), "Saved. Phones see the change within 5 minutes.");
    await load();
  } catch (error) { err.textContent = error.message; err.hidden = false; }
});
$("#pending").addEventListener("click", async event => {
  const button = event.target.closest("[data-decide]");
  if (!button) return;
  const item = button.closest("[data-id]");
  item.querySelectorAll("button").forEach(b => { b.disabled = true; });
  try { await call("/decide", { method: "POST", body: { id: item.dataset.id, approve: button.dataset.decide === "1" } }); await load(); }
  catch (error) { status($("#status"), error.message, true); }
});
$("#new-key").addEventListener("click", async () => {
  const button = $("#new-key");
  if (button.dataset.sure !== "1") { button.dataset.sure = "1"; button.textContent = "Yes, replace the register key"; status($("#key-status"), "The old key stops working at the register right away."); return; }
  button.dataset.sure = ""; button.textContent = "Make a new register key";
  try {
    const { key } = await call("/register-key", { method: "POST", body: { campus: $("#campus").value } });
    const shown = $("#new-key-value");
    shown.textContent = key; shown.hidden = false;
    status($("#key-status"), "Copy it now and give it to the store; it won't be shown again.");
  } catch (error) { status($("#key-status"), error.message, true); }
});
$("#copy-csv").addEventListener("click", async () => {
  const rows = [["used_at", "reward", "code", "by"], ...(data?.used || []).map(u => [u.used_at, u.label, u.code, u.used_by])];
  const csv = rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
  try { await navigator.clipboard.writeText(csv); status($("#csv-status"), `Copied ${rows.length - 1} rows. Paste into a spreadsheet.`); }
  catch { status($("#csv-status"), "Copy didn't work in this browser.", true); }
});

if (!base) status($("#status"), "Set insightsEndpoint in config.js first.", true);
if (saved.key) { $("#key").value = saved.key; $("#remember").checked = true; }
loadCampuses(config).then(({ campuses }) => {
  $("#campus").innerHTML = campuses.map(c => `<option ${c.name === saved.campus ? "selected" : ""}>${h(c.name)}</option>`).join("");
  if (saved.key) load();
}).catch(() => status($("#status"), "The campus list couldn't load.", true));
