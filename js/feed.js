// Campus feed: the latest campus news, athletics stories, scores and upcoming games for the dashboard,
// from the hourly files tools/campus-feeds.mjs publishes (config.feedsURL), plus the school's TikTok and
// Facebook, which load only after the person taps "Show posts" (they bring those companies' cookies).

import { icon } from "./icons.js";

const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Feed images that fail to load are removed (and, with a class name, that class comes off the parent).
// One capturing listener instead of inline onerror, which the Content Security Policy blocks.
document.addEventListener("error", e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.hasAttribute("data-drop-on-error")) return;
  const cls = img.getAttribute("data-drop-on-error");
  if (cls) img.parentNode?.classList.remove(cls);
  img.remove();
}, true);

const safeURL = url => (/^https:\/\//i.test(String(url || "")) ? String(url) : "");
const FRESH_MS = 15 * 60_000;
const cache = new Map(); // slug -> { at, feed (null = none), promise }

/** The feed file for a campus, or null if there isn't one. Cached for 15 minutes. */
export function loadFeed(config, campus) {
  if (!config.feedsURL || !campus) return Promise.resolve(null);
  const hit = cache.get(campus.slug);
  if (hit?.promise) return hit.promise;
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.feed);
  const url = `${String(config.feedsURL).replace(/\/$/, "")}/${campus.slug}.json`;
  const promise = fetch(url, { cache: "no-cache" })
    .then(r => (r.ok ? r.json() : null))
    .then(feed => (feed && feed.campus ? feed : null))
    .catch(() => hit?.feed ?? null)
    .then(feed => { cache.set(campus.slug, { at: Date.now(), feed }); return feed; });
  cache.set(campus.slug, { ...hit, promise });
  return promise;
}
/** Drop the cached file so the next loadFeed asks again (pull to refresh). */
export function forgetFeed(campus) { cache.delete(campus?.slug); }
/** What's already loaded (undefined = not asked yet). */
export const feedNow = campus => cache.get(campus?.slug)?.feed;

// MARK: - Formatting

export function timeAgo(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const minutes = Math.round((now - t) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)}h ago`;
  const days = Math.round(minutes / 1440);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A game's start as a Date on this device's clock: the campus's own time when the feed has it. */
export function gameDate(game) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(game?.local || "");
  return m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : new Date(game?.start);
}

/** "Tonight · 7:00 PM", "Tomorrow · 1:00 PM", "Sat · 6:30 PM", "Dec 12". */
export function gameWhen(when, now = new Date(), allDay = false) {
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(+d)) return "";
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 86_400_000);
  const hasTime = !allDay;
  const time = hasTime ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
  const label = diff === 0 ? (d.getHours() >= 17 ? "Tonight" : "Today") : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday"
    : diff > 1 && diff < 7 ? d.toLocaleDateString(undefined, { weekday: "short" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return [label, diff >= 0 ? time : ""].filter(Boolean).join(" · ");
}

/** When a finished game was played: "Today", "Yesterday", "Sat" this past week, then "Dec 6". */
export function finalDay(when, now = new Date()) {
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(+d)) return "";
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const ago = Math.round((day(now) - day(d)) / 86_400_000);
  return ago === 0 ? "Today" : ago === 1 ? "Yesterday" : ago > 1 && ago < 7 ? d.toLocaleDateString(undefined, { weekday: "short" }) : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const outcome = result => { const c = String(result || "").trim()[0]?.toUpperCase(); return c === "W" ? "win" : c === "L" ? "loss" : c === "T" ? "tie" : ""; };
/** "3–1 (25–16, 28–30)" → ["3–1", "25–16, 28–30"]; "84–56" → ["84–56", ""]; "84–80 (OT)" → ["84–80", "OT"]. */
export function splitScore(score) {
  const m = /^(.*?)\s*\((.+)\)\s*$/.exec(String(score || ""));
  return m && m[1] ? [m[1], m[2]] : [String(score || ""), ""];
}
const scoreOf = result => String(result || "").replace(/^[WLT]\b\s*,?\s*/i, "").replace(/-/g, "–");

function opponentLine(game) {
  if (game.opponent) return `${game.home === false ? "at" : "vs"} ${game.opponent}`;
  return game.title;
}

// TikTok's frame may tell its page how tall its card is; when it does, fit the frame to it.
if (typeof window !== "undefined") window.addEventListener("message", event => {
  if (event.origin !== "https://www.tiktok.com") return;
  let data = event.data;
  try { if (typeof data === "string") data = JSON.parse(data); } catch { return; }
  const height = Number(data?.height ?? data?.value?.height);
  if (!(height > 150 && height < 1200)) return;
  for (const frame of document.querySelectorAll(".tiktok-frame")) if (frame.contentWindow === event.source) frame.style.height = `${Math.ceil(height)}px`;
});

// MARK: - Pieces

function gameCard(game, kind) {
  const link = safeURL(game.link);
  const result = kind === "recent" ? outcome(game.result) : "";
  const tag = link ? "a" : "div";
  return `<${tag} class="game-card ${result ? `is-${result}` : ""}" ${link ? `href="${h(link)}" target="_blank" rel="noopener"` : ""}>
    <span class="game-when">${kind === "recent" ? `Final${game.start ? ` · ${h(finalDay(gameDate(game)))}` : ""}` : h(gameWhen(gameDate(game), new Date(), game.allDay))}</span>
    ${kind === "recent" && game.result ? (() => {
      // "3–1 (25–16, 28–30, 25–17, 25–19)": the match score big, the set scores small underneath.
      const [main, detail] = splitScore(scoreOf(game.result));
      return `<span class="game-score"><b class="game-wl">${h(result ? result[0].toUpperCase() : "")}</b>${h(main)}</span>${detail ? `<span class="game-sets">${h(detail)}</span>` : ""}`;
    })() : ""}
    <span class="game-opp">${h(opponentLine(game))}</span>
    ${game.sport ? `<span class="game-sport">${h(game.sport)}</span>` : ""}
  </${tag}>`;
}

/** Who a story is from: "Athletics", the student paper's name ("The Reflector"), or "Campus news". */
const sourceLabel = item => item.source === "athletics" ? "Athletics" : item.source === "press" ? (item.paper || "Student press") : "Campus news";

function storyRow(item, pos, source) {
  const link = safeURL(item.link);
  if (!link) return "";
  const image = safeURL(item.image);
  return `<a class="row feed-row row-${pos}" href="${h(link)}" target="_blank" rel="noopener">
    ${image ? `<img class="feed-thumb" src="${h(image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-drop-on-error>` : `<span class="row-icon">${icon(source === "athletics" ? "sports" : source === "press" ? "news" : "events")}</span>`}
    <span class="row-text"><span class="row-title feed-title">${h(item.title)}</span><span class="row-sub">${source === "press" ? `<span class="press-tag">${h(sourceLabel({ ...item, source }))}</span> · ${h(timeAgo(item.date))}` : h([sourceLabel({ ...item, source }), timeAgo(item.date)].filter(Boolean).join(" · "))}</span></span>
  </a>`;
}

/** The student paper's stories, tagged with its name. */
const pressStories = feed => (feed?.press || []).map(x => ({ ...x, source: "press", paper: String(feed?.pressName || "") }));

const position = (i, n) => (n === 1 ? "only" : i === 0 ? "first" : i === n - 1 ? "last" : "middle");

/** Newest first, news and athletics together. */
export function mergedStories(feed, limit = 12) {
  const tagged = [...(feed?.news || []).map(x => ({ ...x, source: "news" })), ...pressStories(feed), ...(feed?.athletics || []).map(x => ({ ...x, source: "athletics" }))];
  const seen = new Set();
  return tagged.filter(x => safeURL(x.link) && !seen.has(x.link) && seen.add(x.link))
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)).slice(0, limit);
}

// MARK: - Your teams

/** The sports in a feed, most games first ("Football", "Women's Basketball", …). */
export function sportsIn(feed) {
  const counts = new Map();
  for (const g of [...(feed?.recent || []), ...(feed?.upcoming || [])]) if (g.sport) counts.set(g.sport, (counts.get(g.sport) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([sport]) => sport);
}
const sameSport = (a, b) => String(a || "").toLowerCase().replace(/[^a-z]/g, "") === String(b || "").toLowerCase().replace(/[^a-z]/g, "");
export const isTeam = (game, teams) => (teams || []).some(t => sameSport(t, game.sport));

/** With teams picked: only their games when any are on (else everything); without: everything. */
export function forTeams(games, teams) {
  if (!teams?.length) return games;
  const mine = games.filter(g => isTeam(g, teams));
  return mine.length ? mine : games;
}

export function teamsPickerHTML(feed, teams) {
  const sports = sportsIn(feed);
  if (sports.length < 2) return "";
  return `<section class="card glass teams-card" id="teams">
    <p class="card-title">Your teams</p>
    <p class="muted small">${teams?.length ? "Their scores come first, and game day follows them." : "Pick the teams you follow. Their scores come first, and game day follows them."}</p>
    <div class="chips wrap teams-chips">${sports.map(sport => {
      const on = (teams || []).some(t => sameSport(t, sport));
      return `<button type="button" class="chip team-chip ${on ? "is-on" : ""}" data-action="toggle-team" data-sport="${h(sport)}" aria-pressed="${on}">${on ? icon("checkmark") : ""}${h(sport)}</button>`;
    }).join("")}</div>
  </section>`;
}

/** Recent results from the last 3 days, then games in the next 7, for the dashboard (your teams' first). */
export function headlineGames(feed, now = Date.now(), teams = []) {
  const recent = forTeams((feed?.recent || []).filter(g => now - Date.parse(g.start) < 3 * 86_400_000), teams).slice(0, 2).map(g => ["recent", g]);
  const upcoming = forTeams((feed?.upcoming || []).filter(g => Date.parse(g.start) - now < 7 * 86_400_000), teams).slice(0, 3).map(g => ["upcoming", g]);
  return [...recent, ...upcoming].slice(0, 4);
}

function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } }

// MARK: - Dashboard card

/** The dashboard's Campus feed section body. `feed` undefined = still loading; null = no feed file. */
export function feedCardHTML(campus, feed, teams = []) {
  const newsLink = campus.links.news;
  const fallback = newsLink ? `<a class="card news-card" href="${h(newsLink)}" target="_blank" rel="noopener">
      <span class="eyebrow accent">Campus News</span>
      <span class="news-headline">Read the latest from ${h(campus.name)}</span>
      <span class="muted">${h(hostOf(newsLink))}</span></a>` : "";
  const socials = socialList(campus);
  const socialChips = socials.length ? `<div class="chips feed-social-chips">${socials.map(s => `<a class="chip" href="#/campus?tab=social">${icon(s.icon)}${s.label}</a>`).join("")}</div>` : "";
  if (!feed) return feed === undefined ? `<div class="feed-loading card glass" aria-busy="true"><span class="skeleton-line"></span><span class="skeleton-line short"></span></div>` : (fallback || socialChips ? `${fallback}${socialChips}` : "");

  const stories = mergedStories(feed, 3);
  const games = headlineGames(feed, Date.now(), teams);
  if (!stories.length && !games.length) return `${fallback}${socialChips}`;
  const [top, ...rest] = stories;
  const topImage = safeURL(top?.image);
  return `
    ${games.length ? `<div class="game-strip scroller" role="list" aria-label="Scores and games">${games.map(([kind, g]) => `<div role="listitem">${gameCard(g, kind)}</div>`).join("")}</div>
      ${sportsIn(feed).length > 1 ? `<a class="teams-link" href="#/campus?tab=athletics">${icon("star")}${teams.length ? `Your teams: ${h(teams.slice(0, 2).join(", "))}${teams.length > 2 ? ` +${teams.length - 2}` : ""} · Edit` : "Pick your teams"}</a>` : ""}` : ""}
    ${top ? `<a class="card news-card feed-top ${topImage ? "has-image" : ""}" href="${h(top.link)}" target="_blank" rel="noopener">
      ${topImage ? `<img class="feed-top-img" src="${h(topImage)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-drop-on-error="has-image">` : ""}
      <span class="feed-top-text">
        <span class="eyebrow accent">${h(top.source === "news" ? "Campus News" : sourceLabel(top))} · ${h(timeAgo(top.date))}</span>
        <span class="news-headline">${h(top.title)}</span>
      </span></a>` : ""}
    ${rest.length ? `<div class="rows feed-rows">${rest.map((s, i) => storyRow(s, position(i, rest.length), s.source)).join("")}</div>` : ""}
    <a class="feed-more" href="#/campus">${socials.length ? "All news, scores and social" : "All news and scores"}${icon("chevronRight")}</a>`;
}

// MARK: - Feed page

export function socialList(campus) {
  const s = campus.socials || {};
  const handle = (url, re) => { try { return decodeURIComponent(new URL(url).pathname.match(re)?.[1] || ""); } catch { return ""; } };
  return [
    s.tiktok && { key: "tiktok", label: "TikTok", icon: "tiktok", url: s.tiktok, handle: handle(s.tiktok, /^\/@([^/?#]+)/) },
    s.facebook && { key: "facebook", label: "Facebook", icon: "facebook", url: s.facebook, handle: handle(s.facebook, /^\/([^/?#]+)/) },
    s.instagram && { key: "instagram", label: "Instagram", icon: "instagram", url: s.instagram, handle: handle(s.instagram, /^\/([^/?#]+)/) }
  ].filter(Boolean);
}

export const FEED_TABS = [["all", "All"], ["news", "News"], ["athletics", "Athletics"], ["events", "Events"], ["social", "Social"]];

/** The Campus page: ways in to tours, history and GradWay University, then the campus feed. */
function exploreHTML(campus) {
  const card = (href, ic, title, sub) => `<a class="card glass explore-card" href="${href}">${icon(ic)}<b>${title}</b><span>${sub}</span></a>`;
  return `<div class="explore">
    ${card("#/tours", "flyover", "Campus tours", "Self-guided tours, stop by stop")}
    ${campus?.hbcu ? card("#/history", "book", "Black American history", "Stories and inventors tied to campus") : ""}
    ${card("university.html", "student", "GradWay University", "Quick lessons for getting around")}
  </div>`;
}

export function feedPageHTML({ campus, feed, tab, allowEmbeds, privacyURL, teams = [] }) {
  const socials = socialList(campus);
  const tabs = FEED_TABS.filter(([key]) => (key !== "social" || socials.length) && (key !== "events" || feed === undefined || upcomingEvents(feed).length));
  if (!tabs.some(([key]) => key === tab)) tab = "all";
  const header = `<header class="page-header">
      <a class="icon-btn hub-back" href="#/" aria-label="Back">${icon("chevronLeft")}</a>
      <div><p class="eyebrow accent">${h(campus.name)}</p><h1 class="page-title">Campus</h1></div>
      <button type="button" class="pill weather-pill hub-weather" id="weather-pill" data-action="weather" aria-haspopup="dialog" hidden></button>
    </header>
    ${tab === "all" ? exploreHTML(campus) : ""}
    <h2 class="section-title feed-heading">Campus feed</h2>
    <div class="segmented feed-tabs" role="tablist" aria-label="Show">${tabs.map(([key, label]) => `<a role="tab" class="seg ${key === tab ? "is-on" : ""}" aria-selected="${key === tab}" href="#/campus?tab=${key}">${label}</a>`).join("")}</div>`;
  if (feed === undefined && tab !== "social") return `${header}<div class="feed-loading card glass" aria-busy="true"><span class="skeleton-line"></span><span class="skeleton-line short"></span></div>`;

  const parts = [];
  const games = section => {
    const recent = forTeams(feed?.recent || [], teams).slice(0, 4), upcoming = forTeams(feed?.upcoming || [], teams).slice(0, 4);
    if (!recent.length && !upcoming.length) return "";
    return `<section class="section"><h2 class="section-title">${section}</h2>
      ${recent.length ? `<p class="feed-sub">Recent results</p><div class="game-grid">${recent.map(g => gameCard(g, "recent")).join("")}</div>` : ""}
      ${upcoming.length ? `<p class="feed-sub">Coming up</p><div class="game-grid">${upcoming.map(g => gameCard(g, "upcoming")).join("")}</div>` : ""}
    </section>`;
  };
  const list = (title, items) => items.length ? `<section class="section">${title ? `<h2 class="section-title">${title}</h2>` : ""}<div class="rows feed-rows">${items.map((s, i) => storyRow(s, position(i, items.length), s.source)).join("")}</div></section>` : "";

  if (tab === "all") {
    parts.push(games("Scores"));
    parts.push(list("Latest", mergedStories(feed, 12)));
    if (socials.length) parts.push(`<a class="card glass feed-social-teaser" href="#/campus?tab=social"><span class="feed-social-icons">${socials.map(s => icon(s.icon)).join("")}</span><span><span class="card-title">${h(campus.name)} on social</span><span class="muted small">Latest ${socials.map(s => s.label).join(", ").replace(/, ([^,]*)$/, " and $1")} posts</span></span>${icon("chevronRight", "row-chevron")}</a>`);
  } else if (tab === "events") {
    parts.push(eventsByDay(feed));
  } else if (tab === "news") {
    const press = pressStories(feed);
    parts.push(list(press.length ? "Campus news" : "", (feed?.news || []).map(x => ({ ...x, source: "news" }))));
    if (press.length) {
      const site = safeURL(feed.pressSite);
      parts.push(`<section class="section press-section"><h2 class="section-title">From ${h(feed.pressName || "the student paper")}</h2>
        <p class="muted small press-note">Written by ${h(campus.name)} students.${site ? ` <a href="${h(site)}" target="_blank" rel="noopener">Read ${h(feed.pressName || "the paper")}</a>` : ""}</p>
        <div class="rows feed-rows">${press.map((x, i) => storyRow(x, position(i, press.length), "press")).join("")}</div></section>`);
    }
  } else if (tab === "athletics") {
    parts.push(teamsPickerHTML(feed, teams));
    parts.push(games(teams.length ? "Your teams" : "Scores"));
    parts.push(list("Stories", (feed?.athletics || []).map(x => ({ ...x, source: "athletics" }))));
    if (campus.links.sports) parts.push(`<a class="btn btn-glass btn-block" href="${h(campus.links.sports)}" target="_blank" rel="noopener">${icon("sports")} Schedules and tickets</a>`);
  } else {
    parts.push(socialPanels(campus, socials, allowEmbeds, privacyURL));
  }
  const body = parts.filter(Boolean).join("");
  const empty = tab !== "social" && !body ? `<section class="card glass"><p>GradWay can't read ${h(campus.name)}'s ${tab === "athletics" ? "athletics" : tab === "events" ? "events calendar" : "news"} feed yet.</p>${campus.links.news && tab !== "athletics" ? `<a class="btn btn-glass btn-block" href="${h(campus.links.news)}" target="_blank" rel="noopener">Open ${h(hostOf(campus.links.news))}</a>` : ""}</section>` : "";
  const sources = (tab === "events" ? [feed?.sources?.events] : [feed?.sources?.news, feed?.sources?.press, feed?.sources?.athletics]).map(hostOf).filter(Boolean);
  const note = tab !== "social" && sources.length ? `<p class="muted small feed-note">From ${[...new Set(sources)].map(h).join(" and ")}. ${feed?.updated ? `Updated ${h(timeAgo(feed.updated).replace(/^Just/, "just"))}` : "Updated hourly"}.</p>` : "";
  return `${header}${body}${empty}${note}`;
}

function socialPanels(campus, socials, allowEmbeds, privacyURL) {
  const embeddable = socials.filter(s => s.key !== "instagram");
  const consent = embeddable.length && !allowEmbeds ? `<div class="card glass feed-consent">
      <p><b>See ${h(campus.name)}'s latest posts here</b></p>
      <p class="muted small">Posts load from ${embeddable.map(s => s.label).join(" and ")}, which can set cookies and see that you visited. GradWay doesn't load them until you tap. <a href="${h(privacyURL || "privacy.html")}">Privacy</a></p>
      <button class="btn btn-gold btn-block" type="button" data-action="feed-embeds-on">Show posts</button>
    </div>` : "";
  const panel = s => {
    const head = `<div class="social-head"><span class="social-badge social-${s.key}">${icon(s.icon)}</span><span><span class="card-title">${h(s.handle ? (s.key === "facebook" ? s.handle : "@" + s.handle) : campus.name)}</span><span class="muted small">${s.label}</span></span>
      <a class="btn btn-glass btn-small" href="${h(s.url)}" target="_blank" rel="noopener">Follow</a></div>`;
    if (s.key === "instagram") return `<article class="card glass social-panel">${head}<p class="muted small">Open Instagram for ${h(campus.name)}'s newest posts and stories.</p></article>`;
    return `<article class="card glass social-panel">${head}<div class="social-embed" data-embed="${s.key}" data-url="${h(s.url)}" data-handle="${h(s.handle)}">${allowEmbeds ? `<p class="muted small">Loading ${s.label}…</p>` : ""}</div></article>`;
  };
  const off = allowEmbeds && embeddable.length ? `<p class="muted small feed-note"><button class="link-btn" type="button" data-action="feed-embeds-off">Stop loading social posts</button> on this device.</p>` : "";
  return `${consent}${socials.map(panel).join("")}${off}`;
}

/** Fill the TikTok and Facebook boxes on the page (call after the person agreed). */
export function mountEmbeds(root) {
  for (const box of root.querySelectorAll(".social-embed[data-embed]")) {
    if (box.dataset.mounted) continue;
    box.dataset.mounted = "1";
    const url = box.dataset.url, handle = box.dataset.handle;
    if (box.dataset.embed === "facebook") {
      const width = Math.max(180, Math.min(500, Math.floor(box.clientWidth || 340)));
      const src = `https://www.facebook.com/plugins/page.php?href=${encodeURIComponent(url)}&tabs=timeline&width=${width}&height=620&small_header=true&adapt_container_width=true&hide_cover=false&show_facepile=false`;
      box.innerHTML = `<iframe title="${h(handle || "Facebook")} on Facebook" src="${h(src)}" width="${width}" height="620" style="border:none;overflow:hidden;max-width:100%" scrolling="no" allow="encrypted-media; clipboard-write; picture-in-picture; web-share" loading="lazy"></iframe>`;
    } else if (box.dataset.embed === "tiktok" && handle) {
      // TikTok's creator card as a plain frame. Its usual embed needs TikTok's script, which privacy
      // browsers (DuckDuckGo, Brave, Firefox strict) block, leaving only a bare link.
      const src = `https://www.tiktok.com/embed/@${encodeURIComponent(handle)}`;
      box.innerHTML = `<iframe class="tiktok-frame" title="@${h(handle)} on TikTok" src="${h(src)}" allow="encrypted-media; fullscreen; picture-in-picture; web-share" loading="lazy"></iframe>`;
    }
  }
}

// MARK: - This week on campus (events)

/** "Today", "Tomorrow", "Mon, Dec 8": the day an event is on, by the campus clock when the feed has it. */
export function dayLabel(date, now = new Date()) {
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(date) - day(now)) / 86_400_000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}
// A time between midnight and 5 AM is almost always a calendar entry with the wrong time zone or
// no real time (an exhibition "at 2:00 AM"): show just the day.
const eventTime = e => (e.allDay ? "All day" : gameDate(e).getHours() < 5 ? "" : gameDate(e).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));

/** Events still to come (or on now), soonest first. */
export function upcomingEvents(feed, now = Date.now()) {
  // Leave out alumni chapters elsewhere and game listings (those are in Scores already).
  const offCampus = e => /\b(alumni\s+)?chapter\b/i.test(e.title) || /\b(vs\.?|at)\s+[A-Z]/.test(e.title) && MARQUEE_ANY.test(e.title);
  return (feed?.events || []).filter(e => (Date.parse(e.end) || Date.parse(e.start) + (e.allDay ? 24 : 2) * 3600_000) > now && !offCampus(e));
}
const MARQUEE_ANY = /football|basketball|baseball|softball|volleyball|soccer|tennis|golf|track|swim|gymnastics|hockey|lacrosse/i;

function eventCard(e) {
  const d = gameDate(e), link = safeURL(e.link), tag = link ? "a" : "div";
  return `<${tag} class="event-card" ${link ? `href="${h(link)}" target="_blank" rel="noopener"` : ""}>
    <span class="event-date" aria-hidden="true"><span class="event-month">${h(d.toLocaleDateString(undefined, { month: "short" }))}</span><span class="event-day">${d.getDate()}</span></span>
    <span class="event-text">
      <span class="event-title">${h(e.title)}</span>
      <span class="event-meta">${h([dayLabel(d), eventTime(e)].filter(Boolean).join(" · "))}</span>
      ${e.location ? `<span class="event-meta">${h(e.location)}</span>` : ""}
    </span>
  </${tag}>`;
}

/** The dashboard strip ("" when there's nothing this week). */
export function eventsStripHTML(feed) {
  const list = upcomingEvents(feed).slice(0, 8);
  if (!list.length) return "";
  return `<div class="event-strip scroller" role="list" aria-label="Events this week">${list.map(e => `<div role="listitem">${eventCard(e)}</div>`).join("")}</div>
    <a class="feed-more" href="#/campus?tab=events">All events this week${icon("chevronRight")}</a>`;
}

function eventsByDay(feed) {
  const groups = new Map();
  for (const e of upcomingEvents(feed)) {
    const label = dayLabel(gameDate(e));
    groups.set(label, [...(groups.get(label) || []), e]);
  }
  return [...groups].map(([label, list]) => `<section class="section"><h2 class="section-title">${h(label)}</h2><div class="event-list">${list.map(eventCard).join("")}</div></section>`).join("");
}

// MARK: - Game day

const MARQUEE = /football|basketball|baseball|softball|volleyball|soccer/i;
const VERB = [[/football|soccer/i, "Kickoff"], [/basketball/i, "Tip-off"], [/baseball|softball/i, "First pitch"], [/volleyball/i, "First serve"]];
export const startVerb = sport => (VERB.find(([re]) => re.test(sport || "")) || [, "Starts"])[1];

/** Where the school plays at home: the most common location of its home games ("Athens, Ga."). */
function homeCity(feed) {
  const counts = new Map();
  for (const g of [...(feed?.recent || []), ...(feed?.upcoming || [])]) if (g.home && g.location) counts.set(g.location, (counts.get(g.location) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
}

/**
 * Today's big game, with its state ("before", "live", "final") and whether it's on campus.
 * Football counts wherever it's played (a championship in Atlanta is still game day); other
 * marquee sports only at home on campus.
 */
export function gameDay(feed, now = new Date(), teams = []) {
  const today = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const home = homeCity(feed);
  const onCampus = g => g.home && (!home || !g.location || g.location === home);
  const games = [...(feed?.recent || []), ...(feed?.upcoming || [])]
    .filter(g => !g.allDay && (teams.length ? isTeam(g, teams) : MARQUEE.test(g.sport || "")) && today(gameDate(g)) === today(now))
    // Picked teams: their games, home or away (on campus for non-football). Otherwise the big sports.
    .filter(g => (teams.length ? isTeam(g, teams) : true) && (/football/i.test(g.sport) || onCampus(g) || (teams.length && isTeam(g, teams) && g.home)));
  if (!games.length) return null;
  const rank = g => (/football/i.test(g.sport) ? 0 : 1);
  const game = games.sort((a, b) => rank(a) - rank(b) || gameDate(a) - gameDate(b))[0];
  const start = Date.parse(game.start), t = +now;
  const state = /^[WLT]/.test(game.result || "") || t > start + 3.5 * 3600_000 ? "final" : t >= start ? "live" : "before";
  return { game, state, onCampus: onCampus(game) };
}

/** "Kickoff in 3h 12m", "Tip-off in 25m". */
export function countdown(startISO, verb, now = Date.now()) {
  const minutes = Math.max(1, Math.round((Date.parse(startISO) - now) / 60_000));
  const hours = Math.floor(minutes / 60), mins = minutes % 60;
  return `${verb} in ${hours ? `${hours}h ` : ""}${hours && !mins ? "" : `${mins}m`}`.trim();
}

/** The game day banner for the top of the dashboard ("" on other days). */
export function gameDayHTML(campus, feed, parkingInfo, now = new Date(), teams = []) {
  const day = gameDay(feed, now, teams);
  if (!day) return "";
  const { game, state, onCampus } = day;
  const verb = startVerb(game.sport);
  const time = gameDate(game).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const line = state === "before" ? `<span data-countdown="${h(game.start)}" data-verb="${h(verb)}">${h(countdown(game.start, verb, +now))}</span> · ${h(time)}`
    : state === "live" ? `<span class="gd-live"><span class="gd-dot"></span>Live now</span> · started ${h(time)}`
    : `Final${game.result ? ` · ${h(game.result.replace(/^([WLT])\s*/, "$1 ").replace(/-/g, "–"))}` : ""}`;
  const parkingLink = (parkingInfo?.links || []).find(([label]) => /game ?day/i.test(label));
  const actions = [
    state !== "final" && onCampus && (parkingLink ? `<a class="btn gd-btn" href="${h(parkingLink[1])}" target="_blank" rel="noopener">${icon("parking")} Game day parking</a>`
      : parkingInfo ? `<a class="btn gd-btn" href="#/parking">${icon("parking")} Parking</a>` : ""),
    safeURL(game.link) && `<a class="btn gd-btn" href="${h(game.link)}" target="_blank" rel="noopener">${icon("sports")} ${state === "final" ? "Recap and stats" : "Game info"}</a>`
  ].filter(Boolean);
  return `<section class="gameday is-${state}" aria-label="Game day">
    <span class="gd-stripes" aria-hidden="true"></span>
    <p class="gd-eyebrow">${state === "final" ? "Game day" : "It's game day"} · ${h(game.sport || "Home game")}</p>
    <h2 class="gd-title">${game.opponent ? `${game.home === false ? "at" : "vs"} ${h(game.opponent)}` : h(game.title)}</h2>
    <p class="gd-line">${line}</p>
    ${!onCampus && game.location ? `<p class="gd-where">${icon("pin")} In ${h(game.location.split(",").slice(0, 2).join(",").trim())}</p>` : ""}
    ${actions.length ? `<div class="gd-actions">${actions.join("")}</div>` : ""}
  </section>`;
}

/** Keeps "Kickoff in …" current while the dashboard is open. */
export function tickCountdowns(root = document) {
  for (const el of root.querySelectorAll("[data-countdown]")) {
    if (Date.parse(el.dataset.countdown) <= Date.now()) return false; // started: the caller redraws
    el.textContent = countdown(el.dataset.countdown, el.dataset.verb);
  }
  return true;
}
