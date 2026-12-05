// Confirm Your Campus motion. Web Animations only (no color-mix or other new CSS), so it runs on
// older iPhones; nothing here is needed for the page to work, so every step is skipped if it fails.
//
// In:   the badge flies from the tapped row into the hero, the campus photo opens as a circle out of
//       the badge with a slow zoom, rings and sparks burst in the campus colors, then the text steps in.
// Back: the hero closes back into the badge and the page drops away.
// Continue: a wash of the campus color spreads from the button into the arrival welcome.

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const can = el => el && typeof el.animate === "function";
const BOUNCE = "cubic-bezier(.34,1.56,.64,1)";
const OUT = "cubic-bezier(.16,1,.3,1)";
const IN = "cubic-bezier(.7,0,.84,0)";

function play(el, frames, options) {
  if (!can(el)) return Promise.resolve();
  try {
    const a = el.animate(frames, { fill: "both", ...options });
    return a.finished.then(() => a, () => a);
  } catch { return Promise.resolve(); }
}
/** Drop the fill so later style changes (and the CSS) win again. */
const settle = list => Promise.all(list).then(all => all.forEach(a => { try { a?.cancel?.(); } catch {} }));

/** Remember where the tapped campus badge was, for the flight into the hero. */
export function rectOf(el) {
  const r = el?.getBoundingClientRect?.();
  return r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
}

export function animateConfirmIn(root, { from } = {}) {
  const hero = root.querySelector(".confirm-hero");
  const badge = root.querySelector(".confirm-badge .badge");
  if (!hero || !badge || !can(hero)) return;
  // The weather pill is still hidden while the forecast loads; animating it anyway keeps it in step when it appears.
  const steps = [root.querySelector(".confirm-name"), root.querySelector("#confirm-weather"),
    root.querySelector(".confirm > .eyebrow:not(.gold)"), ...root.querySelectorAll(".confirm-features li"), ...root.querySelectorAll(".confirm-actions .btn")].filter(Boolean);

  if (reduced()) {
    settle(steps.concat(hero).map((el, i) => play(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: Math.min(i, 6) * 20 })));
    return;
  }
  const heroBox = hero.getBoundingClientRect();
  const b = badge.getBoundingClientRect();
  const cx = b.left + b.width / 2 - heroBox.left, cy = b.top + b.height / 2 - heroBox.top;
  const running = [];

  // 1. The badge: from the list row (or out of nowhere) with a springy landing.
  if (from) {
    const dx = from.left + from.width / 2 - (b.left + b.width / 2), dy = from.top + from.height / 2 - (b.top + b.height / 2);
    const s = from.width / b.width;
    running.push(play(badge, [
      { transform: `translate(${dx}px, ${dy}px) scale(${s})` },
      { transform: `translate(${dx * 0.25}px, ${dy * 0.25 - 24}px) scale(1.25)`, offset: 0.55 },
      { transform: "none" }
    ], { duration: 720, easing: OUT }));
  } else {
    running.push(play(badge, [{ transform: "scale(.2) rotate(-25deg)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 620, easing: BOUNCE }));
  }

  // 2. The photo opens as a circle out of the badge, with a slow push-in.
  const far = Math.hypot(Math.max(cx, heroBox.width - cx), Math.max(cy, heroBox.height - cy)) + 4;
  running.push(play(hero, [{ clipPath: `circle(0px at ${cx}px ${cy}px)` }, { clipPath: `circle(${far}px at ${cx}px ${cy}px)` }], { duration: 700, delay: 120, easing: OUT }));
  const photo = hero.querySelector(".confirm-photo");
  if (photo) running.push(play(photo, [{ transform: "scale(1.28)", filter: "saturate(1.5) brightness(1.15)" }, { transform: "scale(1)", filter: "none" }], { duration: 1600, delay: 120, easing: OUT }));

  // 3. Rings and sparks in the campus colors, from the badge.
  burst(hero.parentElement, cx, cy, 380);

  // 4. Everything else steps in.
  steps.forEach((el, i) => running.push(play(el, [{ opacity: 0, transform: "translateY(18px)" }, { opacity: 1, transform: "none" }], { duration: 480, delay: 280 + Math.min(i, 9) * 50, easing: OUT })));
  settle(running);
}

function burst(hero, x, y, delay) {
  const layer = document.createElement("div");
  layer.className = "confirm-burst";
  layer.setAttribute("aria-hidden", "true");
  hero.append(layer);
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const ring = document.createElement("span");
    ring.className = "confirm-ring";
    ring.style.left = `${x}px`; ring.style.top = `${y}px`;
    layer.append(ring);
    parts.push(play(ring, [{ transform: "translate(-50%,-50%) scale(.4)", opacity: 0.9 }, { transform: "translate(-50%,-50%) scale(5)", opacity: 0 }], { duration: 1100, delay: delay + i * 180, easing: "cubic-bezier(.2,.7,.3,1)" }));
  }
  const count = 18;
  for (let i = 0; i < count; i++) {
    const spark = document.createElement("span");
    spark.className = `confirm-spark${i % 3 === 0 ? " is-accent" : i % 3 === 1 ? " is-gold" : ""}`;
    spark.style.left = `${x}px`; spark.style.top = `${y}px`;
    layer.append(spark);
    const angle = (i / count) * Math.PI * 2 + Math.random() * 0.3;
    const dist = 70 + Math.random() * 90;
    const tx = Math.cos(angle) * dist, ty = Math.sin(angle) * dist;
    parts.push(play(spark, [
      { transform: "translate(-50%,-50%) scale(0)", opacity: 1 },
      { transform: `translate(calc(-50% + ${tx * 0.8}px), calc(-50% + ${ty * 0.8}px)) scale(1.2)`, opacity: 1, offset: 0.6 },
      { transform: `translate(calc(-50% + ${tx}px), calc(-50% + ${ty + 26}px)) scale(.3)`, opacity: 0 }
    ], { duration: 900 + Math.random() * 300, delay: delay + 60, easing: "cubic-bezier(.15,.8,.3,1)" }));
  }
  Promise.all(parts).then(() => layer.remove());
}

/** Back to the campus list: the hero closes into the badge. Resolves when it's done. */
export function animateConfirmOut(root) {
  const hero = root.querySelector(".confirm-hero");
  const badge = root.querySelector(".confirm-badge .badge");
  if (!hero || !can(hero) || reduced()) return Promise.resolve();
  const heroBox = hero.getBoundingClientRect(), b = badge?.getBoundingClientRect() || heroBox;
  const cx = b.left + b.width / 2 - heroBox.left, cy = b.top + b.height / 2 - heroBox.top;
  const far = Math.hypot(Math.max(cx, heroBox.width - cx), Math.max(cy, heroBox.height - cy)) + 4;
  const rest = [...root.querySelectorAll(".confirm > :not(.confirm-stage)")];
  return Promise.all([
    play(hero, [{ clipPath: `circle(${far}px at ${cx}px ${cy}px)` }, { clipPath: `circle(${b.width / 2}px at ${cx}px ${cy}px)` }], { duration: 300, easing: IN }),
    badge && play(badge, [{ transform: "none", opacity: 1 }, { transform: "scale(1.15)", opacity: 1, offset: 0.6 }, { transform: "scale(.3)", opacity: 0 }], { duration: 360, easing: IN }),
    ...rest.map((el, i) => play(el, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(24px)" }], { duration: 240, delay: i * 18, easing: IN }))
  ]);
}

/**
 * Continue: a circle of the campus color spreads from the button over the screen. Resolves once the
 * screen is covered; call the returned clear() after the arrival welcome is up to fade the wash away.
 */
export function washFrom(button, campus) {
  const wash = document.createElement("div");
  wash.className = "confirm-wash";
  wash.setAttribute("aria-hidden", "true");
  wash.style.cssText = `--campus:${campus.theme};--accent:${campus.accent}`;
  document.body.append(wash);
  const clear = () => play(wash, [{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease" }).then(() => wash.remove());
  if (!can(wash) || reduced()) { wash.remove(); return { covered: Promise.resolve(), clear: () => {} }; }
  const r = button.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) + 10;
  try { button.animate([{ transform: "scale(1)" }, { transform: "scale(.94)" }, { transform: "scale(1.04)" }], { duration: 220, easing: "ease-out" }); } catch {}
  const covered = play(wash, [{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${far}px at ${x}px ${y}px)` }], { duration: 520, easing: "cubic-bezier(.65,0,.35,1)" });
  return { covered, clear };
}
