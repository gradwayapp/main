// Black history at each campus: short stories, each with a source to read more (data/black-history.json).
// The dashboard shows one a day; #/history lists them all, with "See it on the map" where a story has a place.

let cache = null, loading = null;

export function loadHistory(url = "data/black-history.json") {
  if (cache) return Promise.resolve(cache);
  loading ||= fetch(url, { cache: "no-cache" })
    .then(r => (r.ok ? r.json() : { campuses: {} }))
    .catch(() => ({ campuses: {} }))
    .then(data => (cache = data.campuses || {}));
  return loading;
}

/** Stories for a campus, or [] (also before the file has loaded). */
export function storiesFor(campusName) {
  const list = cache?.[campusName];
  return Array.isArray(list) ? list.filter(s => s?.title && s?.text && s?.source?.url) : [];
}

/** Academic-achievement stories lead the dashboard card; the full page keeps every story. */
export const featuredStories = list => {
  const academic = list.filter(s => s.kind === "Academic achievement");
  return academic.length ? academic : list;
};

/** The story for today: the same all day, the next one tomorrow. */
export function storyOfTheDay(list, now = new Date()) {
  if (!list.length) return null;
  const day = Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  return list[day % list.length];
}
