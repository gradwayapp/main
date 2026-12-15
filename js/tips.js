// First-time tips: the screen dims, one real button is highlighted, and a card explains it.
// Each set shows once per device. "Skip tips" turns them all off; GradWay University can bring them back.
// Sets wait their turn: never during the welcome screen, the tour, a dialog or turn-by-turn navigation,
// never two at once, and only once their first button is on screen.

const KEY = "gradway.tipsSeen";
const ALL_OFF = "*";
const memory = new Set();

function readSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(KEY)) || []); } catch { return memory; }
}
function markSeen(...ids) {
  const seen = readSeen();
  ids.forEach(id => seen.add(id));
  ids.forEach(id => memory.add(id));
  try { localStorage.setItem(KEY, JSON.stringify([...seen])); } catch { /* storage unavailable */ }
}
export function resetTips() {
  memory.clear();
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}
/** Marks a tip as no longer needed (the person already found the feature). */
export function dismissTip(id) { markSeen(id); pending.delete(id); }
export const tipSeen = id => { const seen = readSeen(); return seen.has(ALL_OFF) || seen.has(id); };

const pending = new Map(); // id -> { steps, done }
let timer = null;
let active = null;
let isBlocked = () => false;
let track = () => {};
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

/** blocked(): true while something else owns the screen. onEvent(name, detail) for analytics. */
export function initTips({ blocked, onEvent } = {}) {
  if (blocked) isBlocked = blocked;
  if (onEvent) track = onEvent;
}

/**
 * Queues a set of tips. steps: [{ target, title, body, eyebrow?, when? }]. Steps whose button isn't on screen are left out,
 * and so are steps whose when() is false at the moment the tips start (e.g. after the Student/Visiting question is answered).
 * done: { title, body } shows a short "all set" note after the last step.
 * onEnd(how): runs when the tips close, how = "done" or "skip" (e.g. scroll back to where they started).
 */
export function queueTips(id, steps, { done, onEnd } = {}) {
  if (tipSeen(id) || pending.has(id) || active?.id === id) return;
  pending.set(id, { steps, done, onEnd });
  if (!timer) timer = setInterval(tick, 450);
}

const visible = el => {
  if (!el) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[hidden]");
};

function tick() {
  if (!pending.size) { clearInterval(timer); timer = null; return; }
  if (active || isBlocked() || document.querySelector("dialog[open], .tips-toast") || document.hidden) return;
  for (const [id, set] of pending) {
    if (tipSeen(id)) { pending.delete(id); continue; }
    const steps = set.steps.filter(s => (!s.when || s.when()) && visible(document.querySelector(s.target)));
    if (!visible(document.querySelector(set.steps[0].target)) || !steps.length) continue;
    pending.delete(id);
    start(id, steps, set.done, set.onEnd);
    return;
  }
}

// MARK: - Showing a set

function start(id, steps, done, onEnd) {
  const layer = document.createElement("div");
  layer.className = "tips";
  layer.innerHTML = `
    <div class="tips-block"></div>
    <div class="tips-spot" aria-hidden="true"></div>
    <div class="tips-card" tabindex="-1" role="dialog" aria-modal="true" aria-labelledby="tips-title" aria-describedby="tips-body">
      <p class="tips-eyebrow" id="tips-eyebrow"></p>
      <h2 class="tips-title" id="tips-title"></h2>
      <p class="tips-body" id="tips-body"></p>
      <div class="tips-foot">
        <span class="tips-dots" aria-hidden="true">${steps.length > 1 ? steps.map(() => "<i></i>").join("") : ""}</span>
        <button type="button" class="tips-skip" data-tips="skip">Skip tips</button>
        <button type="button" class="tips-next" data-tips="next"></button>
      </div>
    </div>`;
  document.body.append(layer);
  document.body.classList.add("tips-open");
  active = { id, steps, done, onEnd, index: -1, layer, returnFocus: document.activeElement };

  layer.addEventListener("click", event => {
    const action = event.target.closest("[data-tips]")?.dataset.tips;
    if (action === "next") go(active.index + 1);
    else if (action === "skip") finish("skip");
  });
  layer.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); finish("skip"); }
    if (event.key === "Tab") { // keep focus on the two buttons
      const buttons = [...layer.querySelectorAll("button")];
      const i = Math.max(buttons.indexOf(document.activeElement), event.shiftKey ? 0 : -1);
      event.preventDefault();
      buttons[(i + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
    }
  });
  addEventListener("resize", place);
  addEventListener("scroll", place, true);
  track("tips-start", id);
  go(0);
}

function go(index) {
  const { steps, layer } = active;
  if (index >= steps.length) return finish("done");
  active.index = index;
  const step = steps[index];
  const el = document.querySelector(step.target);
  if (!visible(el)) return go(index + 1); // the button went away; move on
  const rect = el.getBoundingClientRect();
  if (rect.top < 70 || rect.bottom > innerHeight - 240) el.scrollIntoView({ block: "center", behavior: "auto" });
  layer.querySelector("#tips-eyebrow").textContent = step.eyebrow || (steps.length > 1 ? `Tip ${index + 1} of ${steps.length}` : "Quick tip");
  layer.querySelector("#tips-title").textContent = step.title;
  layer.querySelector("#tips-body").innerHTML = step.body; // our own copy, never user text
  layer.querySelectorAll(".tips-dots i").forEach((dot, i) => dot.classList.toggle("is-on", i === index));
  const next = layer.querySelector(".tips-next");
  next.textContent = index === steps.length - 1 ? (steps.length > 1 ? "Done" : "Got it") : "Next";
  const card = layer.querySelector(".tips-card");
  card.classList.remove("is-in");
  void card.offsetWidth;
  card.classList.add("is-in");
  place();
  // The card takes focus so screen readers read it; Tab reaches the buttons, Escape skips.
  card.focus({ preventScroll: true });
}

/** Puts the spotlight on the button and the card above or below it, with its arrow pointing at it. */
function place() {
  if (!active) return;
  const step = active.steps[active.index];
  const el = document.querySelector(step.target);
  if (!el) return;
  const { layer } = active;
  const r = el.getBoundingClientRect();
  const pad = step.pad ?? 6;
  const spot = layer.querySelector(".tips-spot");
  const radius = (parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12) + pad;
  Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`, borderRadius: `${Math.min(radius, (r.height + pad * 2) / 2)}px` });

  const card = layer.querySelector(".tips-card");
  const gutter = 16, gap = pad + 16;
  const width = Math.min(380, innerWidth - gutter * 2);
  card.style.width = `${width}px`;
  const left = Math.min(Math.max(r.left + r.width / 2 - width / 2, gutter), innerWidth - width - gutter);
  card.style.left = `${left}px`;
  const height = card.offsetHeight;
  const below = r.bottom + gap + height <= innerHeight - 12 || r.top - gap - height < 12;
  card.classList.toggle("is-below", below);
  card.classList.toggle("is-above", !below);
  card.style.top = `${below ? Math.min(r.bottom + gap, innerHeight - height - 12) : Math.max(r.top - gap - height, 12)}px`;
  card.style.setProperty("--arrow", `${Math.min(Math.max(r.left + r.width / 2 - left, 26), width - 26)}px`);
}

function finish(how) {
  const { id, done, onEnd, layer, returnFocus } = active;
  removeEventListener("resize", place);
  removeEventListener("scroll", place, true);
  if (how === "skip") { markSeen(id, ALL_OFF); pending.clear(); } else markSeen(id);
  track(how === "skip" ? "tips-skip" : "tips-done", `${id}:${active.index + 1}/${active.steps.length}`);
  active = null;
  layer.classList.add("is-out");
  document.body.classList.remove("tips-open");
  setTimeout(() => layer.remove(), reducedMotion.matches ? 0 : 220);
  if (returnFocus?.focus) returnFocus.focus({ preventScroll: true });
  try { onEnd?.(how); } catch { /* a tip's follow-up never breaks the page */ }
  if (how === "done" && done) toast(done);
}

function toast({ title, body }) {
  const note = document.createElement("div");
  note.className = "tips-toast";
  note.setAttribute("role", "status");
  note.innerHTML = `<span class="tips-check" aria-hidden="true">✓</span><span class="tips-toast-text"><b>${title}</b><span>${body}</span></span><button type="button" class="tips-next">Got it</button>`;
  document.body.append(note);
  const close = () => { clearTimeout(timer); note.classList.add("is-out"); setTimeout(() => note.remove(), 250); };
  note.querySelector("button").addEventListener("click", close);
  // WCAG 2.2.1: enough time to read it. It waits while hovered or focused, and "Got it" closes it any time.
  let timer = setTimeout(close, 12000);
  const hold = () => clearTimeout(timer);
  const resume = () => { clearTimeout(timer); timer = setTimeout(close, 6000); };
  note.addEventListener("pointerenter", hold);
  note.addEventListener("focusin", hold);
  note.addEventListener("pointerleave", resume);
  note.addEventListener("focusout", resume);
}
