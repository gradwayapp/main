// Large page titles that collapse on scroll, like native iOS and Android apps.
// Every `header.page-header` that holds an `h1.page-title` is upgraded once:
//   - the back button and any action buttons move into a slim sticky bar above the title;
//   - the campus line and the title each stay on one line (the title shrinks to fit if it must);
//   - once the big title scrolls under the bar, the bar shows a small copy of it.
// Templates stay as they are: this runs on whatever the router renders.

const watched = new Set();

// Shrink a title until it fits on one line, but not below 24px: a title that still
// doesn't fit wraps to a second line rather than being cut off.
function fit(title) {
  if (!title.isConnected || !title.clientWidth) return;
  title.classList.remove("wraps");
  title.style.fontSize = "";
  let size = parseFloat(getComputedStyle(title).fontSize);
  while (title.scrollWidth > title.clientWidth + 1 && size > 24) {
    size -= 1;
    title.style.fontSize = `${size}px`;
  }
  if (title.scrollWidth > title.clientWidth + 1) title.classList.add("wraps");
}
const refitAll = () => { for (const w of watched) fit(w.title); };

function enhance(header) {
  const title = header.querySelector(".page-title");
  header.dataset.large = "1";
  if (!title) return;
  const text = [...header.children].find(c => c.contains(title));
  const back = header.firstElementChild?.matches(".icon-btn") ? header.firstElementChild : null;
  const actions = [...header.children].filter(c => c !== text && c !== back);

  const bar = document.createElement("div");
  bar.className = "page-bar";
  const mini = document.createElement("span");
  mini.className = "page-bar-title";
  mini.setAttribute("aria-hidden", "true");
  const tools = document.createElement("div");
  tools.className = "page-bar-actions";
  tools.append(...actions);
  if (back) bar.append(back);
  bar.append(mini, tools);
  header.classList.add("is-large");
  header.before(bar);

  requestAnimationFrame(() => fit(title));
  setTimeout(() => fit(title), 400);
  const io = new IntersectionObserver(([entry]) => {
    if (!title.isConnected) return;
    const under = !entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0) + 80;
    if (under) mini.textContent = title.textContent;
    bar.classList.toggle("is-collapsed", under);
  }, { rootMargin: "-64px 0px 0px 0px", threshold: 0 });
  io.observe(title);
  watched.add({ io, title });
}

export function setupLargeTitles(root) {
  const scan = () => {
    for (const w of watched) if (!w.title.isConnected) { w.io.disconnect(); watched.delete(w); }
    root.querySelectorAll("header.page-header:not([data-large])").forEach(enhance);
  };
  new MutationObserver(scan).observe(root, { childList: true, subtree: true });
  addEventListener("resize", refitAll);
  // The title font loads after first paint and is wider than the fallback: measure again once it's in.
  document.fonts?.ready.then(refitAll);
  document.fonts?.addEventListener?.("loadingdone", refitAll);
  scan();
}
