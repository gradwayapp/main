// GradWay Rewards: students earn points for walks they finish with turn-by-turn directions,
// then trade them for rewards at their campus bookstore.
//
// The points are counted by GradWay's server (worker/insights-worker.js, /rewards/...), which checks each
// trip with its own clock and keeps the ledger, so nothing on this device can change a balance. This file
// only signs in with a school email, starts and finishes trips, and draws the Rewards screens.

import { store } from "./store.js";
import { icon } from "./icons.js";
import { escapeHTML as h } from "./map.js";

const configs = new Map(); // campus name → Promise<config | null>
let settings = { url: null };
const fmt = n => Number(n || 0).toLocaleString("en-US");
const BADGE_ICONS = { first: "walk", early: "sun", owl: "moon", explorer: "pin", streak: "flame", stepfree: "wheelchair", marathon: "trophy", century: "star" };

export function setupRewards(url) { settings.url = url ? String(url).replace(/\/$/, "") : null; }
export const rewardsAvailable = () => Boolean(settings.url);
export const signedIn = () => Boolean(store.rewardsToken?.token);

async function api(path, { method = "GET", body, auth = true, timeout = 12000 } = {}) {
  if (!settings.url) throw new Error("Rewards are off.");
  const headers = { "Content-Type": "application/json" };
  if (auth && store.rewardsToken?.token) headers.Authorization = `Bearer ${store.rewardsToken.token}`;
  const response = await fetch(`${settings.url}/rewards${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout?.(timeout) });
  const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
  if (response.status === 401 && data.signedOut) { store.rewardsToken = null; store.rewardsMe = null; }
  if (!response.ok) { const error = new Error(data.error || "Something went wrong. Please try again."); error.status = response.status; throw error; }
  return data;
}

/** The campus's Rewards settings (on or off, the ladder, the rules); null when the server can't be reached. */
export function rewardsConfig(campusName) {
  if (!settings.url || !campusName) return Promise.resolve(null);
  if (!configs.has(campusName)) {
    configs.set(campusName, api(`/config?campus=${encodeURIComponent(campusName)}`, { auth: false }).catch(() => { configs.delete(campusName); return null; }));
  }
  return configs.get(campusName);
}
let known = {};
export function warmRewards(campusName) { return rewardsConfig(campusName).then(c => { known[campusName] = c; return c; }); }
export const rewardsNow = campusName => known[campusName];

/** Points count only at the campus the student signed up with. */
const countsHere = campusName => signedIn() && store.rewardsToken.campus === campusName;

export async function refreshMe() {
  if (!signedIn()) return null;
  const me = await api("/me");
  store.rewardsMe = me;
  return me;
}

// MARK: - Trips (called by the turn-by-turn directions)

const straight = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(x));
};
/** What a trip would earn by the same rules as the server (to tempt someone who hasn't joined). */
export function estimatePoints(config, meters, mode) {
  const r = config?.rules;
  if (!r) return 0;
  return Math.round((r.tripBase + r.perMile * (meters / 1609.34)) * (mode === "bike" ? r.bikeShare : 1));
}

let trip = null; // { campus, promise, estimate, from, destination, mode, routeMeters }

export function tripStarted({ campusName, destination, mode, from, routeMeters, stepFree }) {
  trip = null;
  const config = rewardsNow(campusName);
  if (!config?.enabled || !from || !destination || !["walk", "bike"].includes(mode)) return;
  const meters = straight(from, destination);
  const credited = Math.min(Math.max(routeMeters || meters, meters), meters * 1.8);
  trip = { campus: campusName, from, destination, mode, meters, estimate: estimatePoints(config, credited, mode), promise: null };
  if (countsHere(campusName) && meters >= config.rules.minMiles * 1609.34) {
    trip.promise = api("/trip/start", { method: "POST", body: { campus: campusName, from, dest: { name: destination.name, lat: destination.lat, lng: destination.lng }, mode, routeMeters: Math.round(routeMeters || 0), stepFree: Boolean(stepFree) } })
      .catch(() => null);
  }
}

/** Fills the arrival card's reward slot: the points just earned, or what joining would have earned. */
export async function tripArrived({ slot, position, burst, campusName }) {
  const t = trip;
  trip = null;
  const config = rewardsNow(campusName);
  if (!slot || !t || !config?.enabled || t.campus !== campusName) return;
  if (t.meters < config.rules.minMiles * 1609.34) return;
  if (!countsHere(campusName)) {
    if (signedIn()) return; // signed up at another school
    slot.innerHTML = `<a class="rw-tease" href="#/rewards">${icon("gift")}<span>This walk could have earned <b>${fmt(t.estimate)} points</b> toward a $${h(String(cardAmount(config)))} ${h(config.store)} gift card. <u>Join GradWay Rewards</u></span></a>`;
    slot.hidden = false;
    return;
  }
  slot.innerHTML = `<p class="rw-counting">${icon("gift")} Counting your points…</p>`;
  slot.hidden = false;
  const started = await t.promise;
  if (!started?.ok) {
    slot.innerHTML = started?.message ? `<p class="rw-note">${icon("gift")} ${h(started.message)}</p>` : `<p class="rw-note">${icon("gift")} Points couldn't be counted this time (no connection when you started).</p>`;
    return;
  }
  let result = null;
  for (let attempt = 0; attempt < 3 && !result; attempt++) {
    try { result = await api("/trip/finish", { method: "POST", body: { tripId: started.tripId, at: position, burst: Math.round((burst || 0) * 10) / 10 } }); }
    catch { await new Promise(r => setTimeout(r, 1500 * (attempt + 1))); }
  }
  if (!result) { slot.innerHTML = `<p class="rw-note">${icon("gift")} Points couldn't be counted: no connection. Your next walk will count.</p>`; return; }
  if (!result.ok) { slot.innerHTML = `<p class="rw-note">${icon("gift")} ${h(result.message)}</p>`; return; }
  const me = store.rewardsMe;
  if (me) store.rewardsMe = { ...me, balance: result.balance, streak: result.streak, today: result.today };
  ui.fetchedAt = 0; // the Rewards screen fetches the new history next time
  const goal = nextGoal(me?.rewards || config.rewards.map(r => ({ ...r })), result.balance);
  const b = result.breakdown;
  slot.innerHTML = `
    <div class="rw-earned${result.points ? "" : " is-zero"}">
      ${result.points ? `<span class="rw-confetti" aria-hidden="true">${"<i></i>".repeat(12)}</span>` : ""}
      <p class="rw-plus"><b>+${fmt(result.points + result.bonus)}</b> points</p>
      ${result.points ? `<p class="rw-math">${b.base} for the ${b.bike ? "ride" : "walk"} + ${fmt(b.milesPoints)} for ${b.miles} mi${b.bike ? " (bikes earn half)" : ""}${result.bonus ? ` + ${result.bonus} for a ${result.streak}-day streak` : ""}</p>` : ""}
      ${result.capped ? `<p class="rw-math">${h(result.capped)}</p>` : ""}
      ${result.newBadges?.length ? `<p class="rw-badge-new">${icon(BADGE_ICONS[result.newBadges[0].id] || "star")} Badge unlocked: <b>${h(result.newBadges.map(x => x.name).join(", "))}</b></p>` : ""}
      ${goal ? `<div class="rw-bar" role="progressbar" aria-label="Progress to ${h(goal.label)}" aria-valuemin="0" aria-valuemax="${goal.cost}" aria-valuenow="${Math.min(goal.cost, result.balance)}"><span style="width:${Math.min(100, (result.balance / goal.cost) * 100).toFixed(1)}%"></span></div>
      <p class="rw-math"><b>${fmt(result.balance)}</b> points · ${result.balance >= goal.cost ? `enough for ${h(goal.label)}` : `${fmt(goal.cost - result.balance)} to ${h(goal.label)}`}</p>` : ""}
      <a class="rw-link" href="#/rewards">Your rewards ${icon("chevronRight")}</a>
    </div>`;
}

const cardAmount = config => (config.rewards.find(r => r.id === "card")?.label.match(/\$(\d+)/) || [0, 50])[1];
/** The next reward to aim for: the cheapest one still to reach, or the gift card. */
function nextGoal(list, balance) {
  const open = list.filter(r => !r.blocked || /walks and/.test(r.blocked));
  return open.find(r => r.cost > balance) || open[open.length - 1] || list[list.length - 1] || null;
}

// MARK: - The dashboard card

export function rewardsCard(campusName) {
  const config = rewardsNow(campusName);
  if (!config?.enabled) return "";
  const me = countsHere(campusName) ? store.rewardsMe : null;
  if (!me) {
    return `<a class="card glass rw-card" href="#/rewards">
      <span class="rw-card-icon">${icon("gift")}</span>
      <span class="rw-card-text"><span class="eyebrow accent">GradWay Rewards</span><span class="rw-card-title">Walk to class. Earn a $${h(String(cardAmount(config)))} ${h(config.store)} gift card.</span><span class="muted small">Every walk you finish with GradWay earns points.</span></span>
      ${icon("chevronRight", "row-chevron")}</a>`;
  }
  const goal = nextGoal(me.rewards, me.balance);
  const share = goal ? Math.min(1, me.balance / goal.cost) : 0;
  return `<a class="card glass rw-card" href="#/rewards" aria-label="GradWay Rewards: ${fmt(me.balance)} points${goal ? `, ${fmt(Math.max(0, goal.cost - me.balance))} to ${h(goal.label)}` : ""}">
      ${ring(share, fmt(me.balance), "pts")}
      <span class="rw-card-text"><span class="eyebrow accent">GradWay Rewards</span>
        <span class="rw-card-title">${goal ? (me.balance >= goal.cost ? `Ready: ${h(goal.label)}` : `${fmt(goal.cost - me.balance)} to ${h(goal.label)}`) : "Keep walking"}</span>
        <span class="rw-chips">${me.streak > 1 ? `<span class="rw-chip is-streak">${icon("flame")} ${me.streak}-day streak</span>` : ""}<span class="rw-chip">${icon("walk")} ${fmt(me.today?.points || 0)} of ${fmt(me.today?.cap || 250)} today</span></span>
      </span>
      ${icon("chevronRight", "row-chevron")}</a>`;
}
function ring(share, big, small, size = 78) {
  const r = size / 2 - 6, c = 2 * Math.PI * r;
  return `<span class="rw-ring" style="width:${size}px;height:${size}px" aria-hidden="true"><svg viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="rw-ring-track"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" class="rw-ring-fill" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(c * (1 - share)).toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/></svg><span class="rw-ring-text"><b>${big}</b><small>${small}</small></span></span>`;
}

// MARK: - The Rewards screen (#/rewards)

const ui = { step: "email", email: "", testCode: "", error: "", busy: false, confirm: null, notice: "", deleting: false, loading: false, fetchedAt: 0 };
let ctx = null;

export function renderRewards(context) {
  ctx = context;
  const { view, campus } = context;
  if (!view.dataset.rwBound) { bind(view); view.dataset.rwBound = "1"; }
  const config = rewardsNow(campus.name);
  const header = `<header class="page-header"><a class="icon-btn" href="#/" aria-label="Back">${icon("chevronLeft")}</a><div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">GradWay Rewards</h1></div></header>`;
  if (config === undefined) {
    view.innerHTML = `${header}<p class="muted">Loading…</p>`;
    warmRewards(campus.name).then(() => context.isCurrent() && renderRewards(ctx));
    return;
  }
  if (!config?.enabled) {
    view.innerHTML = `${header}<section class="card glass rw-off"><span class="rw-hero-icon">${icon("gift")}</span><h2 class="rw-h">Rewards aren't at ${h(campus.name)} yet</h2>
      <p class="muted">${config ? "GradWay Rewards pays students in points for walking to class, traded in for bookstore rewards. It's starting at a few campuses first." : "Rewards couldn't load. Check your connection and try again."}</p>
      <a class="btn btn-glass btn-block" href="partners.html">Bring Rewards to ${h(campus.name)}</a></section>${context.footer()}`;
    return;
  }
  if (!signedIn()) { view.innerHTML = `${header}${joinScreen(config, campus)}${context.footer()}`; return; }
  if (store.rewardsToken.campus !== campus.name) {
    view.innerHTML = `${header}<section class="card glass"><p>Your Rewards account is for <b>${h(store.rewardsToken.campus)}</b>. Points count only there.</p>
      <button class="btn btn-glass btn-block" type="button" data-rw="signout">Sign out of Rewards</button></section>${context.footer()}`;
    return;
  }
  const me = store.rewardsMe;
  if (!ui.loading && Date.now() - ui.fetchedAt > 15_000) {
    ui.loading = true;
    ui.fetchedAt = Date.now();
    refreshMe().then(() => { ui.loading = false; if (ctx.isCurrent()) renderRewards(ctx); })
      .catch(error => { ui.loading = false; if (!signedIn() && ctx.isCurrent()) { ui.step = "email"; renderRewards(ctx); } else if (!store.rewardsMe && ctx.isCurrent()) { view.innerHTML = `${header}<p class="muted">${h(error.message)}</p>`; } });
  }
  if (!me) { view.innerHTML = `${header}<p class="muted">Loading your points…</p>`; return; }
  view.innerHTML = `${header}${memberScreen(me, config)}${context.footer()}`;
}

function rulesList(config) {
  const r = config.rules;
  return `<ul class="rw-rules">
    <li>${icon("walk")}<span><b>${r.tripBase} points</b> for every walk you finish with GradWay directions, <b>plus ${r.perMile} a mile</b>. Wheelchair and step-free trips count the same.</span></li>
    <li>${icon("flame")}<span><b>+${r.streakBonus}</b> for every ${r.streakDays} days in a row.</span></li>
    <li>${icon("bike")}<span>Bike trips earn half. Driving and scooters don't earn.</span></li>
    <li>${icon("clock")}<span>Up to <b>${r.dailyCap} points</b> and ${r.dailyTrips} walks a day. Each place earns once a day, and walks under ${r.minMiles} mi don't count.</span></li>
    <li>${icon("shield")}<span>Your route stays on your phone. GradWay keeps only the place, the distance and the points.</span></li>
  </ul>`;
}

function ladder(list, balance, member) {
  return `<ol class="rw-ladder">${list.map(r => {
    const state = member ? (r.canRedeem ? "ready" : r.blocked ? "blocked" : "saving") : "preview";
    const action = state === "ready"
      ? (ui.confirm === r.id
        ? `<span class="rw-confirm"><button class="btn btn-gold btn-small" type="button" data-rw="redeem" data-id="${r.id}">Trade ${fmt(r.cost)} pts</button><button class="btn btn-glass btn-small" type="button" data-rw="cancel">Cancel</button></span>`
        : `<button class="btn btn-gold btn-small" type="button" data-rw="ask" data-id="${r.id}" aria-label="Get ${h(r.label)} for ${fmt(r.cost)} points">Get it</button>`)
      : "";
    const sub = state === "blocked" ? h(r.blocked) : state === "saving" ? `${fmt(r.cost - balance)} to go` : r.approval ? "Approved by GradWay within 2 business days" : "";
    return `<li class="rw-step is-${state}">
      <span class="rw-step-icon">${icon(r.id === "card" ? "gift" : r.id === "coffee" ? "coffee" : "book")}</span>
      <span class="rw-step-text"><b>${h(r.label)}</b><span class="muted small">${fmt(r.cost)} points${sub ? ` · ${sub}` : ""}</span>
        ${state === "saving" ? `<span class="rw-bar small" aria-hidden="true"><span style="width:${Math.min(100, (balance / r.cost) * 100).toFixed(1)}%"></span></span>` : ""}</span>
      ${action}</li>`;
  }).join("")}</ol>`;
}

function joinScreen(config, campus) {
  const domains = config.domains.map(d => `@${d}`).join(" or ");
  return `
    <section class="card glass rw-hero">
      <span class="rw-hero-icon">${icon("gift")}</span>
      <h2 class="rw-h">Walk to class. Get paid in bookstore rewards.</h2>
      <p class="muted">Every walk you finish with GradWay's directions earns points. Trade them for coffee, ${h(config.store)} discounts and a <b>$${h(String(cardAmount(config)))} gift card</b>.</p>
    </section>
    <section class="section"><h2 class="section-title">The rewards</h2>${ladder(config.rewards, 0, false)}</section>
    <section class="section"><h2 class="section-title">How you earn</h2>${rulesList(config)}</section>
    <section class="card glass rw-join" aria-labelledby="rw-join-title">
      <h2 class="rw-h" id="rw-join-title">${ui.step === "code" ? "Check your email" : "Join with your school email"}</h2>
      ${config.testMode ? `<p class="rw-test">Test mode: sign-in codes show here instead of by email.</p>` : ""}
      ${ui.step === "code" ? `
        <form data-rw-form="verify" class="rw-form" novalidate>
          <p class="muted small">We sent a 6-digit code to <b>${h(ui.email)}</b>. It works for 15 minutes.${ui.testCode ? ` <span class="rw-test-code">Test code: <b>${h(ui.testCode)}</b></span>` : ""}</p>
          <label class="field"><span>6-digit code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6" required aria-describedby="rw-error"></label>
          <button class="btn btn-gold btn-block" type="submit" ${ui.busy ? "disabled" : ""}>${ui.busy ? "Checking…" : "Sign in"}</button>
          <button class="btn btn-glass btn-block" type="button" data-rw="restart">Use a different email</button>
        </form>` : `
        <form data-rw-form="join" class="rw-form" novalidate>
          <label class="field"><span>School email (${h(domains)})</span><input name="email" type="email" autocomplete="email" required value="${h(ui.email)}" aria-describedby="rw-error"></label>
          <button class="btn btn-gold btn-block" type="submit" ${ui.busy ? "disabled" : ""}>${ui.busy ? "Sending…" : "Send my code"}</button>
        </form>`}
      <p class="rw-error" id="rw-error" role="alert">${h(ui.error)}</p>
      <p class="muted small">No password. Your school email proves you're a ${h(campus.name)} student; GradWay keeps it only in a scrambled form and never emails you anything else. Rewards are earned, never drawn at random, and have no cash value. <a href="terms.html#rewards" target="_blank" rel="noopener">Rewards terms</a></p>
    </section>`;
}

function memberScreen(me, config) {
  const goal = nextGoal(me.rewards, me.balance);
  const share = goal ? Math.min(1, me.balance / goal.cost) : 0;
  const codes = me.redemptions.filter(r => ["ready", "pending"].includes(r.status) && !(r.expires && Date.parse(r.expires) < Date.now()));
  const earned = new Set(me.badges);
  return `
    ${ui.notice ? `<p class="rw-notice" role="status">${h(ui.notice)}</p>` : ""}
    <section class="card glass rw-points">
      ${ring(share, fmt(me.balance), "points", 132)}
      <div class="rw-points-text">
        <p class="eyebrow accent">${h(me.rank)}${me.nextRank ? ` · ${h(me.nextRank.name)} at ${fmt(me.nextRank.at)}` : ""}</p>
        <p class="rw-goal">${goal ? (me.balance >= goal.cost ? `Ready: <b>${h(goal.label)}</b>` : `<b>${fmt(goal.cost - me.balance)}</b> to ${h(goal.label)}`) : "Keep walking"}</p>
        <p class="rw-chips">${me.streak > 1 ? `<span class="rw-chip is-streak">${icon("flame")} ${me.streak}-day streak</span>` : ""}
          <span class="rw-chip">${icon("walk")} ${fmt(me.today.points)} of ${fmt(me.today.cap)} today · ${me.today.trips} of ${me.today.tripsMax} walks</span></p>
      </div>
    </section>
    <a class="btn btn-gold btn-block rw-go" href="#/map">${icon("navigate")} Walk somewhere · earn points</a>

    ${codes.length ? `<section class="section"><h2 class="section-title">Your codes</h2>${codes.map(r => r.status === "ready" ? `
      <article class="card glass rw-code-card">
        <p class="eyebrow accent">Show this at the register</p>
        <p class="rw-code-label">${h(r.label)}</p>
        <p class="rw-code" aria-label="Code ${h(r.code.split("").join(" "))}">${h(r.code)}</p>
        <p class="muted small">One use${r.expires ? ` · good through ${new Date(r.expires).toLocaleDateString(undefined, { month: "long", day: "numeric" })}` : ""}</p>
      </article>` : `
      <article class="card glass rw-code-card is-pending"><p class="eyebrow">Waiting for approval</p><p class="rw-code-label">${h(r.label)}</p>
        <p class="muted small">GradWay checks gift card requests within 2 business days. Your code shows here once it's approved.</p></article>`).join("")}</section>` : ""}

    <section class="section"><h2 class="section-title">Rewards</h2>${ladder(me.rewards, me.balance, true)}
      <p class="rw-error" id="rw-error" role="alert">${h(ui.error)}</p></section>

    <section class="section"><h2 class="section-title">Badges <span class="muted small">${earned.size} of ${config.badges.length}</span></h2>
      <ul class="rw-badges">${config.badges.map(b => `<li class="rw-badge ${earned.has(b.id) ? "is-earned" : ""}" data-badge="${b.id}"><span class="rw-badge-icon">${icon(BADGE_ICONS[b.id] || "star")}</span><b>${h(b.name)}</b><span class="muted small">${earned.has(b.id) ? "Earned" : h(b.how)}</span></li>`).join("")}</ul></section>

    ${me.cup ? `<section class="section"><h2 class="section-title">Hall Cup <span class="muted small">this week</span></h2>
      <div class="card glass rw-cup">
        <ol class="rw-cup-list">${me.cup.map((t, i) => `<li class="${t.team === me.team ? "is-mine" : ""}"><span class="rw-cup-rank">${i + 1}</span><span class="rw-cup-team">${h(t.team)}${t.team === me.team ? " · you" : ""}</span><b>${fmt(t.points)}</b></li>`).join("")}</ol>
        <label class="field"><span>Your hall</span><select data-rw="team"><option value="">Not in a hall</option>${config.teams.map(t => `<option ${t === me.team ? "selected" : ""}>${h(t)}</option>`).join("")}</select></label>
        <p class="muted small">Halls compete with their total points. No one's name is shown.</p>
      </div></section>` : ""}

    ${me.history.length ? `<section class="section"><h2 class="section-title">Recent</h2><div class="rows">${me.history.map((r, i, all) => `
      <div class="row ${all.length === 1 ? "row-only" : i === 0 ? "row-first" : i === all.length - 1 ? "row-last" : "row-middle"}">
        <span class="row-icon">${icon(r.kind === "redeem" ? "gift" : r.kind === "streak" ? "flame" : r.kind === "refund" ? "swap" : r.mode === "bike" ? "bike" : "walk")}</span>
        <span class="row-text"><span class="row-title">${h(r.kind === "trip" ? r.dest || "Walk" : r.note || r.kind)}</span><span class="row-sub">${new Date(r.created).toLocaleDateString(undefined, { month: "short", day: "numeric" })}${r.miles ? ` · ${r.miles} mi` : ""}</span></span>
        <b class="rw-delta ${r.points < 0 ? "is-minus" : ""}">${r.points > 0 ? "+" : ""}${fmt(r.points)}</b></div>`).join("")}</div></section>` : ""}

    <section class="section"><details class="card glass rw-details"><summary>How points count</summary>${rulesList(config)}
      <p class="muted small">Points come from finished walks only: they start at least ${config.rules.minMiles} mi away, end at the place, and go at walking speed. The ${h(config.rewards.find(r => r.id === "card")?.label || "gift card")} unlocks after ${config.rules.cardMinTrips} walks and ${config.rules.cardMinDays} days, once a term, while the campus's cards for the month last.</p></details></section>

    <section class="section rw-account"><p class="muted small">Signed in as ${h(me.email)}.</p>
      <div class="rw-account-actions"><button class="btn btn-glass btn-small" type="button" data-rw="signout">Sign out</button>
      ${ui.deleting ? `<button class="btn btn-danger btn-small" type="button" data-rw="delete">Delete my points and trips</button><button class="btn btn-glass btn-small" type="button" data-rw="cancel">Keep my account</button>`
        : `<button class="btn btn-glass btn-small" type="button" data-rw="ask-delete">Delete my Rewards account</button>`}</div>
      ${ui.deleting ? `<p class="muted small" role="status">This deletes your ${fmt(me.balance)} points and your trip history. Codes you already have still work.</p>` : ""}</section>`;
}

function bind(view) {
  const again = () => ctx && ctx.isCurrent() && renderRewards(ctx);
  view.addEventListener("submit", async event => {
    const form = event.target.closest("[data-rw-form]");
    if (!form) return;
    event.preventDefault();
    const campus = ctx.campus.name;
    ui.error = "";
    if (form.dataset.rwForm === "join") {
      const email = form.email.value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { ui.error = "Enter your school email address."; again(); view.querySelector('input[name="email"]')?.focus(); return; }
      ui.email = email; ui.busy = true; again();
      try {
        const out = await api("/join", { method: "POST", auth: false, body: { campus, email } });
        ui.step = "code"; ui.testCode = out.testCode || "";
        ctx.track("rewards-join", campus);
      } catch (error) { ui.error = error.message; }
      ui.busy = false; again();
      view.querySelector(ui.step === "code" ? 'input[name="code"]' : 'input[name="email"]')?.focus();
    } else if (form.dataset.rwForm === "verify") {
      const code = form.code.value.replace(/\D/g, "");
      if (code.length !== 6) { ui.error = "Enter the 6-digit code from the email."; again(); view.querySelector('input[name="code"]')?.focus(); return; }
      ui.busy = true; again();
      try {
        const out = await api("/verify", { method: "POST", auth: false, body: { campus, email: ui.email, code } });
        store.rewardsToken = { token: out.token, campus: out.campus };
        store.rewardsMe = null;
        ui.fetchedAt = 0;
        Object.assign(ui, { step: "email", email: "", testCode: "", notice: "You're in. Every walk you finish with GradWay now earns points." });
        ctx.track("rewards-signed-in", campus);
      } catch (error) { ui.error = error.message; }
      ui.busy = false; again();
      if (ui.error) view.querySelector('input[name="code"]')?.focus();
    }
  });
  view.addEventListener("change", async event => {
    const select = event.target.closest('select[data-rw="team"]');
    if (!select) return;
    try { await api("/team", { method: "POST", body: { team: select.value || null } }); await refreshMe(); } catch (error) { ui.error = error.message; }
    again();
  });
  view.addEventListener("click", async event => {
    const button = event.target.closest("[data-rw]");
    if (!button || button.tagName === "SELECT") return;
    const action = button.dataset.rw;
    ui.error = "";
    if (action === "restart") { Object.assign(ui, { step: "email", testCode: "" }); again(); view.querySelector('input[name="email"]')?.focus(); }
    else if (action === "ask") { ui.confirm = button.dataset.id; again(); view.querySelector('[data-rw="redeem"]')?.focus(); }
    else if (action === "cancel") { ui.confirm = null; ui.deleting = false; again(); }
    else if (action === "redeem") {
      button.disabled = true;
      try {
        const out = await api("/redeem", { method: "POST", body: { reward: button.dataset.id } });
        ui.notice = out.status === "ready" ? `Done! Show code ${out.code} at the register.` : "Requested! GradWay checks gift card requests within 2 business days.";
        ctx.track("rewards-redeem", ctx.campus.name, button.dataset.id);
        await refreshMe();
      } catch (error) { ui.error = error.message; }
      ui.confirm = null; again();
      view.querySelector(ui.error ? "#rw-error" : ".rw-notice")?.scrollIntoView({ block: "center" });
    } else if (action === "signout") {
      try { await api("/signout", { method: "POST" }); } catch { /* sign out here anyway */ }
      store.rewardsToken = null; store.rewardsMe = null; ui.notice = ""; again();
    } else if (action === "ask-delete") { ui.deleting = true; again(); view.querySelector('[data-rw="delete"]')?.focus(); }
    else if (action === "delete") {
      try { await api("/me", { method: "DELETE" }); store.rewardsToken = null; store.rewardsMe = null; ui.deleting = false; ui.notice = ""; }
      catch (error) { ui.error = error.message; }
      again();
    }
  });
}
