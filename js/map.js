// The map: MapLibre GL with OpenFreeMap vector tiles (no API key).
// Mirrors the app's region handling: start on the campus box, keep the
// camera within about 4x the campus, relax that when results are farther out.
//
// Looks: dark (the Streets map redrawn in dark colors, with every place name and icon), light,
// satellite (USGS aerial imagery, public domain, with the light style's labels on top), navy and streets.

import { bboxOf } from "./data.js";
import { registerOfflineProtocol, offlineStyle, fetchMapJSON } from "./offline-map.js";

export const MAP_STYLES = ["dark", "light", "satellite", "navy", "streets"];
// The free aerial photos are about a metre per pixel in most college towns, so zooming past this only
// stretches them into a blur. The drawn styles keep MapLibre's usual limit.
export const SATELLITE_MAX_ZOOM = 18;
// Esri's photos are sharper (often 30 cm or better), so they can go a step closer.
export const ESRI_MAX_ZOOM = 19.5;
const MAX_ZOOM = 22;

// Vector styles from OpenFreeMap. "dark" is its Liberty style (Streets) recolored on the phone by
// darkStreets() below; "navy" is OpenFreeMap's Fiord; "streets" is Liberty as published, with 3D buildings
// when zoomed in. The "#dark" marks the recolored copy (browsers never send it to the server).
const DARK_MARK = "#dark";
const STYLE_URLS = {
  dark: config => config.streetsStyleURL && config.streetsStyleURL + DARK_MARK,
  light: config => config.mapStyleURL,
  navy: config => config.navyStyleURL,
  streets: config => config.streetsStyleURL
};

// Route colors per look. Driving is a bold solid blue (the one color the maps don't use for roads, and
// what drivers know from other map apps); walking is dotted and biking dashed, so the pattern tells them apart.
const ROUTE_COLORS = {
  dark:      { casing: "#0a101c", walk: "#5cb8ff", drive: "#3d8bff", bike: "#4ade80", straight: "#c9d3de", tour: "#e4b463" },
  light:     { casing: "#ffffff", walk: "#1a73d9", drive: "#1458d0", bike: "#13893f", straight: "#6b7a8c", tour: "#c27c0e" },
  satellite: { casing: "#0d1322", walk: "#4fb3ff", drive: "#5aa9ff", bike: "#4ade80", straight: "#c9d3de", tour: "#e4b463" },
  navy:      { casing: "#0d1322", walk: "#4fb3ff", drive: "#5aa9ff", bike: "#4ade80", straight: "#c9d3de", tour: "#e4b463" },
  streets:   { casing: "#ffffff", walk: "#1a73d9", drive: "#1458d0", bike: "#13893f", straight: "#6b7a8c", tour: "#c27c0e" }
};
// Driving is seen zoomed out, among roads about as wide as a thin line: its line is thicker, with a full edge.
const ROUTE_WIDTH = { drive: { line: 9, casing: 15, edge: 1 }, other: { line: 6.5, casing: 11, edge: 0.85 } };


/** Distance left beside a moving walker (route preview, campus tours): "0.8 mi" … "250 ft" … "Arrived". */
function distanceLeftText(m) {
  return m < 3 ? "Arrived" : m >= 160.9 ? `${(m / 1609.34).toFixed(1)} mi` : `${Math.max(10, Math.round(m * 3.28084 / 10) * 10)} ft`;
}
function distancePill(head) {
  const pill = document.createElement("span");
  pill.className = "preview-left";
  head.append(pill);
  return m => { const text = distanceLeftText(m); if (pill.textContent !== text) pill.textContent = text; };
}

// MARK: - Dark Streets
// Liberty's layers, recolored for night like the big map apps: navy ground, darker water, muted parks,
// buildings a step lighter than the ground, gray roads (brighter as they get bigger), light words with a
// dark outline. Place icons keep their colors. Matched by layer id, first rule wins; anything not listed
// keeps a neutral dark color for its kind, so a layer OpenFreeMap adds later never shows up bright.
const NIGHT = { ground: "#0f1626", halo: "#0f1626" };
const DARK_RULES = [
  // Words first: label layers share names with line layers ("waterway_line_label", "highway-name-minor").
  [/^(waterway_line_label|water_name)/, { "text-color": "#6ea8d8" }],
  [/^poi_transit$/, { "text-color": "#8fbbe9" }],
  [/^poi_/, { "text-color": "#c6cfe0" }],
  [/^highway-name-path$/, { "text-color": "#98a2b4" }],
  [/^highway-name/, { "text-color": "#b6c0d2" }],
  [/^airport$/, { "text-color": "#c6cfe0" }],
  [/^label_(other|state)$/, { "text-color": "#a9b5cb" }],
  [/^label_/, { "text-color": "#e8eef8" }],
  [/^background$/, { "background-color": NIGHT.ground }],
  [/^natural_earth$/, { "raster-brightness-max": 0.32, "raster-saturation": -0.6 }],
  [/^park$/, { "fill-color": "#15281f", "fill-opacity": 0.9, "fill-outline-color": "#1d3829" }],
  [/^park_outline$/, { "line-color": "#1d3829" }],
  [/^landuse_residential$/, { "fill-color": "#131c2d" }],
  [/^landcover_(wood|grass)$/, { "fill-color": "#16301f", "fill-opacity": 0.55 }],
  [/^landcover_wetland$/, { "fill-color": "#132a2c" }],
  [/^landcover_ice$/, { "fill-color": "#1c2a3a" }],
  [/^landcover_sand$/, { "fill-color": "#26261f" }],
  [/^landuse_(pitch|track)$/, { "fill-color": "#17301f" }],
  [/^landuse_cemetery$/, { "fill-color": "#162a20" }],
  [/^landuse_hospital$/, { "fill-color": "#2a1a26" }],
  [/^landuse_school$/, { "fill-color": "#171f34" }],
  [/^waterway/, { "line-color": "#1b4a6b" }],
  [/^water$/, { "fill-color": "#0e3352" }],
  [/^aeroway_fill$/, { "fill-color": "#19212f" }],
  [/^aeroway_/, { "line-color": "#283245" }],
  [/casing$/, { "line-color": "#090e18" }],
  [/(^|_)motorway(_link)?$/, { "line-color": "#6c7a96" }],
  [/trunk_primary$/, { "line-color": "#58657e" }],
  [/(secondary_tertiary|_link)$/, { "line-color": "#4a566d" }],
  [/(minor|street)$/, { "line-color": "#3a4559" }],
  [/service_track$/, { "line-color": "#313b4e" }],
  [/path_pedestrian$/, { "line-color": "#334056" }],
  [/rail(_hatching)?$/, { "line-color": "#4a5469" }],
  [/^road_area_pattern$/, { "fill-opacity": 0.25 }],
  [/^building$/, { "fill-color": "#1e293f", "fill-outline-color": "#2a3651" }],
  [/^building-3d$/, { "fill-extrusion-color": "#212c44", "fill-extrusion-opacity": 0.85 }],
  [/^boundary/, { "line-color": "#4d5b78" }]
];
const DARK_DEFAULTS = { fill: { "fill-color": "#141d30" }, line: { "line-color": "#2e3a52" }, "fill-extrusion": { "fill-extrusion-color": "#212c44" } };

/** A copy of the Streets (Liberty) style in dark colors. Exported for tests. */
export function darkStreets(style) {
  const copy = JSON.parse(JSON.stringify(style));
  for (const layer of copy.layers || []) {
    const rule = DARK_RULES.find(([match]) => match.test(layer.id));
    const paint = rule ? rule[1] : DARK_DEFAULTS[layer.type];
    // Only the properties this kind of layer has (a "…_link" label layer must not get a line color).
    const prefix = layer.type === "symbol" ? "text-" : `${layer.type}-`;
    const fits = paint && Object.fromEntries(Object.entries(paint).filter(([key]) => key.startsWith(prefix) && (layer.type !== "fill" || !key.startsWith("fill-extrusion"))));
    if (fits && Object.keys(fits).length) layer.paint = { ...(layer.paint || {}), ...fits };
    // Highway shields keep their dark numbers on the white shield icon.
    if (layer.type === "symbol" && layer.layout?.["text-field"] && !/shield/.test(layer.id)) {
      layer.paint = { ...(layer.paint || {}), "text-halo-color": NIGHT.halo, "text-halo-width": Math.max(1.2, typeof layer.paint?.["text-halo-width"] === "number" ? layer.paint["text-halo-width"] : 0) };
      if (!layer.paint["text-color"]) layer.paint["text-color"] = "#c6cfe0";
    }
  }
  return copy;
}

/**
 * Fetches a style URL (the saved copy when offline); the dark look gets the recolored copy. Its tiles,
 * icons and fonts are pointed at gwmap:// so a saved campus map can answer them (js/offline-map.js).
 */
async function fetchStyle(url, options) {
  const style = await fetchMapJSON(url.replace(DARK_MARK, ""), options);
  return offlineStyle(url.endsWith(DARK_MARK) ? darkStreets(style) : style);
}

// MARK: - Loading the map library
// MapLibre (about 275 KB compressed) is only needed once a map opens, so the dashboard doesn't wait
// for it. The first map loads it; after the first visit the offline cache serves it instantly.
let mapLibrary = null;
export function loadMapLibrary() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  mapLibrary ||= new Promise(resolve => {
    if (!document.querySelector('link[rel="stylesheet"][href$="maplibre-gl.css"]')) {
      // Before the app's own styles, as it used to load: the app's rules (like .map's full-screen
      // position) must win over the library's defaults, which have the same specificity.
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = "vendor/maplibre-gl.css";
      const appStyles = document.querySelector('link[rel="stylesheet"][href$="css/app.css"]');
      appStyles ? appStyles.before(css) : document.head.prepend(css);
    }
    const script = document.createElement("script");
    script.src = "vendor/maplibre-gl.js";
    script.onload = () => resolve(window.maplibregl || null);
    script.onerror = () => { mapLibrary = null; script.remove(); resolve(null); };
    document.head.append(script);
  });
  return mapLibrary;
}

/**
 * Starts loading the map library as soon as the dashboard has drawn (two frames later), and right
 * away if a finger touches the search box or a map link first, so a map opened early isn't kept
 * waiting while the dashboard itself never waits for it.
 */
export function prefetchMapLibrary() {
  if (window.maplibregl || mapLibrary) return;
  const start = () => { loadMapLibrary(); document.removeEventListener("pointerdown", early, true); };
  const early = event => { if (event.target.closest?.('.dash-search, a[href^="#/map"], [data-action*="map"]')) start(); };
  document.addEventListener("pointerdown", early, true);
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(start, 0)));
}

export class CampusMap {
  constructor(container, config, { look = "dark" } = {}) {
    this.initialLook = MAP_STYLES.includes(look) ? look : "dark";
    this.container = container;
    this.config = config;
    this.markers = [];
    this.userMarker = null;
    this.selectedId = null;
    this.failed = false;
    this.styleName = "dark";
    this.loadedStyle = config.mapStyleURL;
    this.overlays = new Map(); // key -> [marker]
    this.ready = this.#create();
  }

  /** Switches between "dark", "light" and "satellite". */
  /**
   * Switches the map's look. Returns false if that style couldn't be loaded
   * (the map then stays as it was).
   */
  async setStyleName(name) {
    if (!MAP_STYLES.includes(name)) name = "dark";
    const target = name === "satellite" ? "satellite" : STYLE_URLS[name](this.config);
    if (!target) return false;
    if (!this.map) {
      this.styleName = name;
      this.loadedStyle = target;
      this.container.classList.toggle("is-dark", name === "dark");
      this.container.dataset.look = name;
      return true;
    }
    if (target !== this.loadedStyle) {
      let style;
      try {
        if (target === "satellite") {
          style = await this.#satelliteStyle();
        } else {
          // Load the style first, so a missing one never leaves a blank map.
          style = await fetchStyle(target);
        }
      } catch (error) {
        console.warn("GradWay: map style unavailable", error);
        return false;
      }
      this.map.setStyle(style, { diff: false });
      this.loadedStyle = target;
      // A new style drops our route layers; draw the last route again once it loads.
      this.map.once("style.load", () => { this.#applyTraffic(); this.#redrawLastRoute(); this.#redrawTour(); });
    }
    this.styleName = name;
    this.container.classList.toggle("is-dark", name === "dark");
    this.container.dataset.look = name;
    if (name === "satellite" && this.esriOK) this.#watchPhotoDates();
    // Zooms out gently if the person was closer than satellite photos can show.
    this.map.setMaxZoom(name === "satellite" ? (this.satelliteMaxZoom || SATELLITE_MAX_ZOOM) : MAX_ZOOM);
    this.#recolorRoute();
    return true;
  }

  /**
   * Esri's World Imagery when GradWay has an ArcGIS key (config.esriImageryKey), checked once per visit;
   * otherwise, or if Esri doesn't answer, USGS aerial photos. Returns the raster source.
   */
  async #imagerySource() {
    const key = this.config.esriImageryKey;
    if (key && this.esriOK !== false) {
      // World Imagery's tile service (Esri's static basemap tiles carry only the labels for imagery, not the photos).
      const base = "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer";
      if (this.esriOK === undefined) {
        // The service's details aren't a tile: a cheap way to check the key works before using it.
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const res = await fetch(`${base}?f=json&token=${encodeURIComponent(key)}`, { signal: controller.signal });
          clearTimeout(timer);
          const info = await res.json().catch(() => null);
          this.esriOK = Boolean(res.ok && info && !info.error);
          this.esriCredit = String(info?.copyrightText || "").replace(/[<>]/g, "").slice(0, 200);
          // Why Esri said no (shown in the map style panel, so a bad or expired key is easy to spot).
          if (!this.esriOK) this.esriProblem = String(info?.error?.message || info?.error?.details?.[0] || `HTTP ${res.status}`).slice(0, 160);
        } catch (error) { this.esriOK = false; this.esriProblem = error?.name === "AbortError" ? "Esri didn't answer in time" : "Couldn't reach Esri"; }
        if (!this.esriOK) console.warn("GradWay: Esri satellite photos unavailable:", this.esriProblem);
      }
      if (this.esriOK) {
        return {
          esri: true,
          source: {
            type: "raster",
            tiles: [`${base}/tile/{z}/{y}/{x}?token=${encodeURIComponent(key)}`],
            tileSize: 256,
            maxzoom: 20,
            attribution: `Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a>${this.esriCredit ? ` · ${this.esriCredit}` : ""}`
          }
        };
      }
    }
    return {
      esri: false,
      source: {
        type: "raster",
        tiles: [this.config.satelliteTilesURL],
        tileSize: 256,
        maxzoom: 19,
        attribution: '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USGS The National Map</a>'
      }
    };
  }

  // MARK: When the Esri photo in the middle of the screen was taken
  // Esri publishes a metadata service for each World Imagery release (World_Imagery_Metadata_2026_r02...).
  // The newest one is found from Esri's list of services (saved for a week), then asked about the spot in the
  // middle of the screen once the map stops moving. Any problem just leaves the date out.

  async #metadataService() {
    if (this.metaService !== undefined) return this.metaService;
    const key = "gradway.cache.esriImageryMeta";
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved?.v && Date.now() - saved.t < 7 * 86_400_000) return (this.metaService = saved.v);
    } catch { /* storage blocked */ }
    this.metaService = null;
    try {
      const res = await fetch("https://metadata.maptiles.arcgis.com/arcgis/rest/services?f=json");
      const list = (await res.json())?.services || [];
      const newest = list.map(sv => /^World_Imagery_Metadata_(\d{4})_r(\d{2})$/.exec(sv.name || "")).filter(Boolean)
        .sort((a, b) => b[1] - a[1] || b[2] - a[2])[0];
      if (newest) {
        this.metaService = `https://metadata.maptiles.arcgis.com/arcgis/rest/services/${newest[0]}/MapServer`;
        try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), v: this.metaService })); } catch { /* full */ }
      }
    } catch { /* Esri's list didn't load: no date this visit */ }
    return this.metaService;
  }

  /** "Oct 2024 · Vantor · 30 cm" from a metadata record, or null. */
  static photoDateText(attrs = {}) {
    const raw = attrs.SRC_DATE2 ?? attrs.SRC_DATE;
    let when = null;
    if (typeof raw === "number" && raw > 1e11) when = new Date(raw);
    else if (/^\d{8}$/.test(String(raw ?? ""))) { const t = String(raw); when = new Date(+t.slice(0, 4), +t.slice(4, 6) - 1, +t.slice(6, 8)); }
    else if (raw) { const t = Date.parse(raw); if (Number.isFinite(t)) when = new Date(t); }
    if (!when || !(when.getFullYear() > 1990) || when > new Date(Date.now() + 86_400_000)) return null;
    const res = Number(attrs.SRC_RES);
    const sharp = String(attrs.NICE_DESC || "").trim() || (res > 0 ? (res < 1 ? `${Math.round(res * 100)} cm` : `${+res.toFixed(1)} m`) : "");
    const who = String(attrs.NICE_NAME || "").trim();
    return [when.toLocaleDateString("en-US", { month: "short", year: "numeric" }), who, sharp].filter(Boolean).join(" · ").slice(0, 90);
  }

  #watchPhotoDates() {
    if (this.photoDateWatch || !this.map) return;
    this.photoDateWatch = true;
    this.photoDates = new Map();
    const ask = async () => {
      if (this.styleName !== "satellite" || !this.esriOK || !this.map) return this.#showPhotoDate(null);
      const c = this.map.getCenter(), z = Math.round(this.map.getZoom());
      const spot = `${c.lat.toFixed(3)},${c.lng.toFixed(3)},${z}`;
      if (this.photoDates.has(spot)) return this.#showPhotoDate(this.photoDates.get(spot));
      const service = await this.#metadataService();
      if (!service) return this.#showPhotoDate(null);
      const b = this.map.getBounds(), canvas = this.map.getCanvas();
      const q = new URLSearchParams({
        geometry: `${c.lng},${c.lat}`, geometryType: "esriGeometryPoint", sr: "4326", layers: "top", tolerance: "0",
        mapExtent: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(n => n.toFixed(6)).join(","),
        imageDisplay: `${canvas.clientWidth},${canvas.clientHeight},96`, returnGeometry: "false", f: "json"
      });
      try {
        const data = await (await fetch(`${service}/identify?${q}`)).json();
        const text = CampusMap.photoDateText(data?.results?.[0]?.attributes);
        this.photoDates.set(spot, text);
        if (this.styleName === "satellite") this.#showPhotoDate(text);
      } catch { this.#showPhotoDate(null); }
    };
    let timer;
    this.map.on("moveend", () => { clearTimeout(timer); timer = setTimeout(ask, 700); });
    this.map.on("styledata", () => { clearTimeout(timer); timer = setTimeout(ask, 900); });
    ask();
  }

  /** The date line in the map's credits (MapLibre redraws the credits, so it's put back when missing). */
  #showPhotoDate(text) {
    this.photoDate = text || null;
    // An open map style panel shows it too.
    const note = document.querySelector(".imagery-note");
    if (note && this.styleName === "satellite" && this.imageryNote) note.textContent = `Photos: ${this.imageryNote}`;
    const inner = this.container.querySelector(".maplibregl-ctrl-attrib-inner");
    let el = this.container.querySelector(".gw-photo-date");
    if (!text || !inner) { el?.remove(); return; }
    if (!el || el.parentNode !== inner) { el?.remove(); el = document.createElement("span"); el.className = "gw-photo-date"; inner.prepend(el); }
    el.textContent = `Photo taken ${text} | `;
  }

  /** Which satellite photos are showing: "Esri", "USGS (…why…)" or "USGS"; null before satellite has been opened. */
  get imageryNote() {
    if (this.esriOK === true) return this.photoDate ? `Esri World Imagery · taken ${this.photoDate}` : "Esri World Imagery";
    if (this.esriOK === false) return `USGS (Esri: ${this.esriProblem || "unavailable"})`;
    return null;
  }

  /** Satellite photos with the light style's labels on top (labels only if that style loads). */
  async #satelliteStyle() {
    const { source: imagery, esri } = await this.#imagerySource();
    this.satelliteMaxZoom = esri ? ESRI_MAX_ZOOM : SATELLITE_MAX_ZOOM;
    if (esri) queueMicrotask(() => this.#watchPhotoDates());
    const style = { version: 8, sources: { imagery }, layers: [{ id: "imagery", type: "raster", source: "imagery" }] };
    try {
      if (!this.labelStyle) this.labelStyle = offlineStyle(await fetchMapJSON(this.config.mapStyleURL));
      const base = this.labelStyle;
      const labels = (base.layers || []).filter(layer => layer.type === "symbol").map(layer => ({
        ...layer,
        paint: { ...(layer.paint || {}), "text-color": "#ffffff", "text-halo-color": "rgba(0,0,0,0.75)", "text-halo-width": 1.4 }
      }));
      if (!labels.length || !base.glyphs) return style;
      return {
        ...style,
        glyphs: base.glyphs,
        ...(base.sprite ? { sprite: base.sprite } : {}),
        sources: { ...base.sources, imagery },
        layers: [...style.layers, ...labels]
      };
    } catch {
      return style;
    }
  }

  // MARK: Building outlines

  /**
   * The outline of the building drawn under a point, as rings of [lng, lat], or null when the point isn't inside one.
   * Navigation uses it to say "you've arrived" at a big building's walls, not only near its middle. A building split
   * across map tiles comes back as several pieces; that's fine for distance-to-the-walls.
   */
  buildingOutline(point) {
    const map = this.map;
    if (!map || !point) return null;
    try {
      const layer = (map.getStyle()?.layers || []).find(l => l["source-layer"] === "building" && l.source);
      if (!layer) return null;
      const at = [point.lng, point.lat];
      const pieces = [];
      for (const f of map.querySourceFeatures(layer.source, { sourceLayer: "building" })) {
        const g = f.geometry;
        const polys = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : [];
        for (const poly of polys) if (poly[0] && insideRing(at, poly[0])) pieces.push(poly[0]);
      }
      return pieces.length ? pieces : null;
    } catch { return null; }
  }

  /** The nearest parking lot the map draws within `meters` of a point ({ lat, lng }), or null. */
  parkingNear(point, meters = 150) {
    const map = this.map;
    if (!map || !point) return null;
    try {
      const layer = (map.getStyle()?.layers || []).find(l => l["source-layer"] === "poi" && l.source);
      if (!layer) return null;
      let best = null, bestM = meters;
      for (const f of map.querySourceFeatures(layer.source, { sourceLayer: "poi" })) {
        const p = f.properties || {};
        if (f.geometry?.type !== "Point" || !(p.class === "parking" || p.subclass === "parking")) continue;
        if (/private|customers?_only|permit/i.test(String(p.access || ""))) continue;
        const [lng, lat] = f.geometry.coordinates;
        const m = metersBetween(point, { lat, lng });
        if (m < bestM) { bestM = m; best = { lat, lng }; }
      }
      return best;
    } catch { return null; }
  }

  // MARK: Points of interest drawn by the map style (cafés, shops, statues...)

  /**
   * Lets people tap the map's own place icons. `onPick` gets { name, lat, lng, kind }.
   * The pointer turns into a hand over them on a laptop.
   */
  enablePlacePicking(onPick) {
    if (!this.map || this.pickingOn) return;
    this.pickingOn = true;
    const placeAt = point => {
      const box = [[point.x - 10, point.y - 10], [point.x + 10, point.y + 10]];
      let best = null, bestDistance = Infinity;
      for (const f of this.map.queryRenderedFeatures(box)) {
        if (f.sourceLayer !== "poi" || !f.properties?.name || f.geometry?.type !== "Point") continue;
        const p = this.map.project(f.geometry.coordinates);
        const d = Math.hypot(p.x - point.x, p.y - point.y);
        if (d < bestDistance) { bestDistance = d; best = f; }
      }
      return best;
    };
    this.map.on("click", event => {
      if (event.originalEvent?.target?.closest?.(".maplibregl-marker")) return;
      const f = placeAt(event.point);
      if (!f) return;
      const [lng, lat] = f.geometry.coordinates;
      onPick({ name: f.properties["name:en"] || f.properties.name, lat, lng, kind: f.properties.subclass || f.properties.class || "" });
    });
    this.map.on("mousemove", event => {
      this.map.getCanvas().style.cursor = placeAt(event.point) ? "pointer" : "";
    });
  }

  // MARK: Long press on an empty spot (right-click on a laptop)

  /**
   * Calls onPress({ lat, lng }) after a finger rests on the map (about half a second) without moving,
   * or on a right-click, but not on GradWay's own markers or a named place icon (those open with a tap).
   */
  enableLongPress(onPress) {
    if (!this.map || this.longPressOn) return;
    this.longPressOn = true;
    const map = this.map, canvas = map.getCanvasContainer();
    const namedAt = point => map.queryRenderedFeatures([[point.x - 12, point.y - 12], [point.x + 12, point.y + 12]])
      .some(f => f.sourceLayer === "poi" && f.properties?.name);
    let timer = null, start = null, fired = 0;
    const cancel = () => { clearTimeout(timer); timer = null; };
    const fire = point => {
      if (namedAt(point)) return;
      const { lng, lat } = map.unproject(point);
      fired = Date.now();
      onPress({ lat, lng });
    };
    canvas.addEventListener("touchstart", e => {
      cancel();
      if (e.touches.length !== 1 || e.target.closest?.(".maplibregl-marker")) return;
      const rect = canvas.getBoundingClientRect(), t = e.touches[0];
      start = { x: t.clientX - rect.left, y: t.clientY - rect.top };
      timer = setTimeout(() => { timer = null; fire(start); }, 550);
    }, { passive: true });
    canvas.addEventListener("touchmove", e => {
      if (!timer) return;
      const rect = canvas.getBoundingClientRect(), t = e.touches[0];
      if (e.touches.length !== 1 || Math.hypot(t.clientX - rect.left - start.x, t.clientY - rect.top - start.y) > 10) cancel();
    }, { passive: true });
    for (const type of ["touchend", "touchcancel"]) canvas.addEventListener(type, cancel, { passive: true });
    map.on("movestart", cancel);
    map.on("contextmenu", event => {
      if (Date.now() - fired < 800) return; // the touch timer already handled this press
      if (event.originalEvent?.target?.closest?.(".maplibregl-marker")) return;
      event.originalEvent?.preventDefault?.();
      fire(event.point);
    });
  }

  /** A temporary pin where someone long-pressed. null removes it. */
  dropPin(spot) {
    this.droppedPin?.remove();
    this.droppedPin = null;
    if (!spot || !this.map) return;
    const el = document.createElement("div");
    el.className = "dropped-pin";
    el.setAttribute("aria-hidden", "true");
    this.droppedPin = new window.maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([spot.lng, spot.lat]).addTo(this.map);
  }

  // MARK: Traffic (TomTom raster flow tiles, only when a key is set in config.js)

  setTraffic(on) {
    this.trafficOn = Boolean(on && this.config.trafficTilesURL);
    this.#applyTraffic();
    return this.trafficOn;
  }

  #applyTraffic() {
    const map = this.map;
    if (!map) return;
    const has = map.getLayer("gw-traffic");
    if (!this.trafficOn) {
      if (has) map.removeLayer("gw-traffic");
      if (map.getSource("gw-traffic")) map.removeSource("gw-traffic");
      return;
    }
    if (has) return;
    const add = () => {
      if (map.getLayer("gw-traffic") || !this.trafficOn) return true;
      try {
        if (!map.getSource("gw-traffic")) map.addSource("gw-traffic", {
          type: "raster", tiles: [this.config.trafficTilesURL], tileSize: 256, minzoom: 0, maxzoom: 22,
          attribution: "Traffic © TomTom"
        });
        // Under the labels and the route, over the streets.
        const firstLabel = map.getStyle().layers.find(l => l.type === "symbol")?.id;
        const before = map.getLayer("gw-route-casing") ? "gw-route-casing" : firstLabel;
        map.addLayer({ id: "gw-traffic", type: "raster", source: "gw-traffic", minzoom: 11, paint: { "raster-opacity": 0.85 } }, before);
        return true;
      } catch {
        return false;
      }
    };
    if (!add()) map.once("idle", add);
  }

  async #create() {
    const gl = await loadMapLibrary();
    if (!gl || (gl.supported && !gl.supported())) return this.#fail();
    registerOfflineProtocol(gl);
    try {
      // Open straight in the saved look when it's a style URL (Streets, Navy, Light, Dark),
      // so the map doesn't draw one style and then swap. Falls back to the default style.
      let style = this.config.mapStyleURL;
      const look = this.initialLook;
      if (look !== "satellite" && STYLE_URLS[look]?.(this.config)) {
        try {
          style = await fetchStyle(STYLE_URLS[look](this.config)); // network, or the saved copy offline
          this.loadedStyle = STYLE_URLS[look](this.config); this.styleName = look;
        } catch {
          if (look === "dark") this.styleName = "light"; // the default (light) style is what shows
          try { style = await fetchStyle(this.config.mapStyleURL); } catch { /* MapLibre tries the address itself */ }
        }
      } else {
        try { style = await fetchStyle(this.config.mapStyleURL); } catch { /* MapLibre tries the address itself */ }
      }
      this.container.dataset.look = this.styleName;
      this.map = new gl.Map({
        container: this.container,
        style,
        center: [-88.79, 33.455],
        zoom: 14,
        maxZoom: this.styleName === "satellite" ? (this.satelliteMaxZoom || SATELLITE_MAX_ZOOM) : MAX_ZOOM,
        attributionControl: { compact: true },
        // Two fingers turn the map (a right-drag on a computer); the compass button turns it back to north.
        dragRotate: true,
        pitchWithRotate: false,
        cooperativeGestures: false
      });
      this.container.classList.toggle("is-dark", this.styleName === "dark");
      this.map.on("error", event => console.warn("GradWay map:", event?.error?.message || event));
      await new Promise(resolve => {
        if (this.map.loaded()) resolve();
        this.map.once("load", resolve);
        setTimeout(resolve, 6000); // never block the app on slow tiles
      });
      if (this.styleName === "satellite" && this.esriOK) this.#watchPhotoDates();
      return this.map;
    } catch (error) {
      console.warn("GradWay: map unavailable", error);
      return this.#fail();
    }
  }

  #fail() {
    this.failed = true;
    this.container.innerHTML = `<div class="map-fallback"><p>The map can't load on this device.</p><p>Search results still show in the list, with directions.</p></div>`;
    return null;
  }

  resize() { this.map?.resize(); }

  #toBounds(region) {
    const [w, s, e, n] = bboxOf(region);
    return [[w, s], [e, n]];
  }

  /** Camera limit: about 4x the campus, at least 0.05 degrees (applyCameraLimits). */
  setCampus(campus) {
    this.campus = campus;
    if (!this.map || !campus.region) return;
    this.limitToCampus();
    this.map.jumpTo({ center: [campus.region.center.lng, campus.region.center.lat] });
    this.map.fitBounds(this.#toBounds(campus.region), { padding: 24, animate: false });
  }

  limitToCampus() {
    const region = this.campus?.region;
    if (!this.map || !region) return;
    // At least the search radius (6 miles) around campus in every direction, plus room to pan, or 4x the campus.
    const tenMilesLat = (2 * 8 * 1609.34) / 111_320 * 1.1;
    const tenMilesLng = tenMilesLat / Math.max(Math.cos(region.center.lat * Math.PI / 180), 0.2);
    const big = {
      center: region.center,
      latDelta: Math.max(region.latDelta * 4, tenMilesLat),
      lngDelta: Math.max(region.lngDelta * 4, tenMilesLng)
    };
    this.map.setMaxBounds(this.#toBounds(big));
  }

  relaxLimits() { this.map?.setMaxBounds(null); }

  setRegion(region, padding = {}) {
    if (!this.map) return;
    const camera = this.#safeCamera(this.#toBounds(region), { top: 16, bottom: 16, left: 16, right: 16, ...padding }, 18);
    this.map.easeTo({ ...camera, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700 });
  }

  /**
   * A camera showing `bounds` inside `padding`. MapLibre adds the map's own leftover padding (from
   * following during navigation, say) to ours, and when the total doesn't fit the screen (a tall
   * card on a short phone) it silently doesn't move at all. So: clear the leftover padding, shrink
   * ours to fit, and if all else fails at least center on the place.
   */
  #safeCamera(bounds, padding, maxZoom) {
    this.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    const { width, height } = this.map.getContainer().getBoundingClientRect();
    const pad = { top: 0, bottom: 0, left: 0, right: 0, ...padding };
    const scale = Math.min(1, (height - 60) / Math.max(1, pad.top + pad.bottom), (width - 60) / Math.max(1, pad.left + pad.right));
    const fit = scale < 1 ? Object.fromEntries(Object.entries(pad).map(([k, v]) => [k, Math.max(0, v * scale)])) : pad;
    const b = Array.isArray(bounds) ? bounds : bounds.toArray?.() ?? bounds;
    const camera = this.map.cameraForBounds(bounds, { padding: fit, maxZoom });
    if (camera) return { ...camera, bearing: 0, pitch: 0 };
    const [[w, s], [e, n]] = b;
    // Center the place in the open space between the padding.
    return { center: [(w + e) / 2, (s + n) / 2], zoom: Math.min(maxZoom, this.map.getZoom()), padding: fit, bearing: 0, pitch: 0 };
  }

  /** Centers exactly on the campus's center point, zoomed to show the campus. */
  /** Zoom buttons (WCAG 2.5.1: zooming without a pinch or a double tap). */
  zoomBy(delta) {
    if (!this.map) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.map.zoomTo(this.map.getZoom() + delta, { duration: reduce ? 0 : 250 });
  }

  recenter(region, padding = {}) {
    if (!this.map || !region?.center) return;
    const pad = { top: 16, bottom: 16, left: 16, right: 16, ...padding };
    const camera = this.map.cameraForBounds(this.#toBounds(region), { padding: pad, maxZoom: 17 });
    const quick = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const options = { center: [region.center.lng, region.center.lat], zoom: Math.max(camera?.zoom ?? 15, 14), bearing: 0, pitch: 0, padding: pad };
    const reset = () => this.map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    if (quick) { this.map.jumpTo(options); return; }
    // Leave the padding at zero afterwards so other camera moves aren't offset.
    this.map.once("moveend", reset);
    this.map.easeTo({ ...options, duration: 800 });
  }

  fitItems(items, padding = {}) {
    if (!this.map || !items.length) return;
    const lngs = items.map(i => i.lng), lats = items.map(i => i.lat);
    this.map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], {
      padding: { top: 60, bottom: 60, left: 50, right: 50, ...padding },
      maxZoom: 17,
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 700
    });
  }

  clearPins() {
    this.clearRoute();
    this.markers.forEach(({ marker }) => marker.remove());
    this.markers = [];
    this.selectedId = null;
  }

  setPins(items, onSelect) {
    this.clearPins();
    if (!this.map) return;
    for (const item of items) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "pin";
      el.setAttribute("aria-label", item.name);
      el.innerHTML = `<span class="pin-dot"></span><span class="pin-label">${escapeHTML(item.name)}</span>`;
      el.addEventListener("click", event => { event.stopPropagation(); onSelect(item); });
      // Centered: the dot's middle is the place, so it stays on it at every zoom (a bottom anchor left it
      // 9 px above the spot, which looked like the pins sliding across the streets while zooming).
      const marker = new window.maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([item.lng, item.lat])
        .addTo(this.map);
      this.markers.push({ id: item.id, marker, el });
    }
  }

  select(item) {
    this.hideClassPin(item?.name);
    this.selectedId = item?.id ?? null;
    for (const { id, el } of this.markers) el.classList.toggle("is-selected", id === this.selectedId);
  }

  showUser(position) {
    if (!this.map || !position) return;
    if (!this.userMarker) {
      const el = document.createElement("div");
      el.className = "user-dot";
      el.setAttribute("aria-label", "Your location");
      this.userMarker = new window.maplibregl.Marker({ element: el }).setLngLat([position.lng, position.lat]).addTo(this.map);
    } else {
      this.userMarker.setLngLat([position.lng, position.lat]);
    }
  }

  /**
   * Draws the route and animates it from the user to the destination, with a
   * small walker (or car) riding the front of the line.
   * Walking: a dotted line, like the app's dotted path. Driving: a solid line.
   * `straight` (no routing server answered): a dashed straight line.
   * The map canvas is darkened with a CSS invert filter, so the colors here are
   * the inverse of what shows: navy casing, sky-blue walking, gold driving.
   */
  showRoute(coordinates, { mode = "walk", straight = false, padding = {}, tail = null, ends = null, park = null } = {}) {
    if (!this.map || !coordinates?.length) return;
    this.clearRoute();
    this.#drawEnds(ends);
    this.#drawPark(park);
    const token = (this.routeToken = (this.routeToken || 0) + 1);

    // A "tail" is the walk after a drive (from the parking to the door), drawn as walking dots.
    const all = tail?.length ? [...coordinates, ...tail] : coordinates;
    const lngs = all.map(c => c[0]), lats = all.map(c => c[1]);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.map.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], {
      padding: (p => (ends ? { ...p, top: p.top + 60 } : p))({ top: 80, bottom: 80, left: 70, right: 70, ...padding }), // room for the Start/End labels
      maxZoom: 17.5,
      duration: reduce ? 0 : 700
    });

    const colors = ROUTE_COLORS[this.styleName] || ROUTE_COLORS.dark;
    const lineColor = straight ? colors.straight : colors[mode] || colors.walk;
    // Walking: dots. Biking: short dashes. Driving: solid.
    const dash = straight ? [1.2, 1.2] : mode === "drive" ? null : mode === "bike" ? [1.6, 1] : [0.1, 1.8];
    this.lastRoute = { coordinates, mode, straight, tail };
    const empty = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [coordinates[0], coordinates[0]] } };

    const addLayers = () => {
      if (token !== this.routeToken) return true;
      try {
        if (!this.map.getSource("gw-route")) this.map.addSource("gw-route", { type: "geojson", data: empty });
        if (!this.map.getLayer("gw-route-casing")) this.map.addLayer({
          id: "gw-route-casing", type: "line", source: "gw-route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": colors.casing, "line-width": (ROUTE_WIDTH[mode] || ROUTE_WIDTH.other).casing, "line-opacity": (ROUTE_WIDTH[mode] || ROUTE_WIDTH.other).edge }
        });
        if (!this.map.getLayer("gw-route-line")) this.map.addLayer({
          id: "gw-route-line", type: "line", source: "gw-route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": lineColor, "line-width": (ROUTE_WIDTH[mode] || ROUTE_WIDTH.other).line, ...(dash ? { "line-dasharray": dash } : {}) }
        });
        return true;
      } catch (error) {
        return false; // style still loading; try again shortly
      }
    };

    const start = () => {
      if (token !== this.routeToken) return;
      if (tail?.length) this.#drawTail(tail);
      this.#animateRoute(coordinates, { mode, straight, token, reduce });
    };

    if (addLayers()) {
      setTimeout(start, reduce ? 0 : 450);
    } else {
      let tries = 0;
      const retry = () => {
        if (token !== this.routeToken) return;
        if (addLayers()) start();
        else if (++tries < 40) setTimeout(retry, 250);
      };
      this.map.once("styledata", retry);
      setTimeout(retry, 250);
    }
  }

  #drawTail(tail) {
    const colors = ROUTE_COLORS[this.styleName] || ROUTE_COLORS.dark;
    try {
      const data = { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: tail } };
      if (this.map.getSource("gw-route-tail")) this.map.getSource("gw-route-tail").setData(data);
      else this.map.addSource("gw-route-tail", { type: "geojson", data });
      const before = this.map.getLayer("gw-route-casing") ? "gw-route-casing" : undefined;
      if (!this.map.getLayer("gw-route-tail")) this.map.addLayer({ id: "gw-route-tail", type: "line", source: "gw-route-tail", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.walk, "line-width": 6.5, "line-dasharray": [0.1, 1.8] } }, before);
    } catch { /* style reloading */ }
  }

  #animateRoute(coordinates, { mode, straight, token, reduce }) {
    const source = this.map.getSource("gw-route");
    if (!source) return;
    const cosLat = Math.cos(coordinates[0][1] * Math.PI / 180);
    const cumulative = [0];
    for (let i = 1; i < coordinates.length; i++) {
      const dx = (coordinates[i][0] - coordinates[i - 1][0]) * cosLat;
      const dy = coordinates[i][1] - coordinates[i - 1][1];
      cumulative.push(cumulative[i - 1] + Math.hypot(dx, dy));
    }
    const total = cumulative[cumulative.length - 1] || 1;
    const feature = coords => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } });

    if (reduce) { source.setData(feature(coordinates)); this.#arrive(); return; }

    const head = document.createElement("div");
    head.className = `route-head ${mode === "drive" ? "is-drive" : mode === "bike" ? "is-bike" : ""}`;
    head.innerHTML = mode === "bike" ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9 8.5 6.5H7M12.5 16 15 9"/></svg>' : mode === "drive"
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5"/><path d="M4 12h16v4.5H4z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="m9 21 2.5-6.5L14 17v4"/><path d="m11.5 14.5-1-5.5 4 1.5 2.5 3"/><path d="M10.5 9 7 11v3"/></svg>';
    this.routeHead = new window.maplibregl.Marker({ element: head }).setLngLat(coordinates[0]).addTo(this.map);

    const duration = Math.min(2600, Math.max(1300, coordinates.length * 18 + 900));
    const startedAt = performance.now();
    const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
    const frame = now => {
      if (token !== this.routeToken) return;
      const t = Math.min(1, (now - startedAt) / duration);
      const target = ease(t) * total;
      let i = 1;
      while (i < cumulative.length - 1 && cumulative[i] < target) i++;
      const segment = cumulative[i] - cumulative[i - 1] || 1;
      const f = Math.max(0, Math.min(1, (target - cumulative[i - 1]) / segment));
      const a = coordinates[i - 1], b = coordinates[i];
      const tip = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      source.setData(feature([...coordinates.slice(0, i), tip]));
      this.routeHead?.setLngLat(tip);
      if (t < 1) this.routeFrame = requestAnimationFrame(frame);
      else { source.setData(feature(coordinates)); this.routeHead?.remove(); this.routeHead = null; this.#arrive(); }
    };
    this.routeFrame = requestAnimationFrame(frame);
  }

  /** A short pulse on the destination pin when the line reaches it. */
  #arrive() {
    const selected = this.markers.find(m => m.id === this.selectedId);
    if (!selected) return;
    selected.el.classList.remove("arrived");
    void selected.el.offsetWidth;
    selected.el.classList.add("arrived");
  }

  /** After a style change: put the finished route back, without animating. */
  /** After a map style change, puts the tour's lines back (markers survive style changes). */
  #redrawTour() {
    if (!this.tourStops || !this.map) return;
    const stops = this.tourStops, legs = this.tourLegs, markers = this.tourMarkers;
    const colors = ROUTE_COLORS[this.styleName] || ROUTE_COLORS.dark;
    const data = { type: "FeatureCollection", features: legs.filter(l => l?.length > 1).map(coordinates => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } })) };
    try {
      this.map.addSource("gw-tour", { type: "geojson", data });
      this.map.addSource("gw-tour-done", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      this.map.addLayer({ id: "gw-tour-casing", type: "line", source: "gw-tour", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.casing, "line-width": 10, "line-opacity": 0.85 } });
      this.map.addLayer({ id: "gw-tour-line", type: "line", source: "gw-tour", layout: { "line-cap": "round", "line-join": "round" }, paint: this.#tourLinePaint(colors) });
      this.map.addLayer({ id: "gw-tour-done", type: "line", source: "gw-tour-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.tour, "line-width": 6 } });
    } catch (error) {
      console.warn("GradWay: couldn't redraw tour", error);
    }
    this.tourStops = stops; this.tourLegs = legs; this.tourMarkers = markers;
  }

  #redrawLastRoute() {
    const last = this.lastRoute;
    if (!last || !this.map) return;
    const colors = ROUTE_COLORS[this.styleName] || ROUTE_COLORS.dark;
    const dash = last.straight ? [1.2, 1.2] : last.mode === "drive" ? null : last.mode === "bike" ? [1.6, 1] : [0.1, 1.8];
    try {
      this.map.addSource("gw-route", { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: last.coordinates } } });
      this.map.addLayer({ id: "gw-route-casing", type: "line", source: "gw-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.casing, "line-width": (ROUTE_WIDTH[last.mode] || ROUTE_WIDTH.other).casing, "line-opacity": (ROUTE_WIDTH[last.mode] || ROUTE_WIDTH.other).edge } });
      this.map.addLayer({ id: "gw-route-line", type: "line", source: "gw-route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": last.straight ? colors.straight : colors[last.mode] || colors.walk, "line-width": (ROUTE_WIDTH[last.mode] || ROUTE_WIDTH.other).line, ...(dash ? { "line-dasharray": dash } : {}) } });
      if (last.tail?.length) this.#drawTail(last.tail);
    } catch (error) {
      console.warn("GradWay: couldn't redraw route", error);
    }
  }

  #recolorRoute() {
    const last = this.lastRoute;
    if (!last || !this.map?.getLayer("gw-route-line")) return;
    const colors = ROUTE_COLORS[this.styleName] || ROUTE_COLORS.dark;
    this.map.setPaintProperty("gw-route-casing", "line-color", colors.casing);
    this.map.setPaintProperty("gw-route-line", "line-color", last.straight ? colors.straight : colors[last.mode] || colors.walk);
    if (this.map.getLayer("gw-route-tail")) this.map.setPaintProperty("gw-route-tail", "line-color", colors.walk);
  }

  // MARK: Map details (emergency phones, bus stops, ...): small HTML markers so colors stay exact on every look.

  setOverlay(key, items, { icon, label, onSelect }) {
    this.clearOverlay(key);
    if (!this.map) return;
    const markers = items.map(item => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `detail-dot detail-${key}`;
      el.title = item.name || label;
      el.setAttribute("aria-label", item.name || label);
      el.innerHTML = icon;
      el.addEventListener("click", event => { event.stopPropagation(); onSelect?.(item); });
      return new window.maplibregl.Marker({ element: el }).setLngLat([item.lng, item.lat]).addTo(this.map);
    });
    this.overlays.set(key, markers);
  }

  /**
   * Labeled pins, like saved places on Google Maps: "classes" (My classes) and "spots" (My spots).
   * items: [{ lat, lng, name, sub, onSelect }]
   */
  setClassPins(items, { icon }) { this.setLabeledPins("classes", items, { icon }); }

  /**
   * Live campus buses: one marker per bus, moved (not redrawn) when new positions arrive, so they glide.
   * Each bus is a colored circle with its route's short name and an arrow for its heading.
   */
  setShuttles(buses, { onSelect } = {}) {
    if (!this.map) return;
    const markers = this.shuttleMarkers || (this.shuttleMarkers = new Map());
    const seen = new Set();
    for (const bus of buses) {
      seen.add(bus.id);
      let entry = markers.get(bus.id);
      if (!entry) {
        const el = document.createElement("button");
        el.type = "button";
        el.className = "bus-pin";
        el.innerHTML = `<span class="bus-arrow" aria-hidden="true"></span><span class="bus-body"><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><rect x="5" y="3.5" width="14" height="14" rx="3"/><path d="M5 11h14M8 20.5v-3M16 20.5v-3"/><circle cx="8.5" cy="14.5" r=".6"/><circle cx="15.5" cy="14.5" r=".6"/></svg><span class="bus-route"></span></span>`;
        el.addEventListener("click", event => { event.stopPropagation(); entry.onSelect?.(entry.bus); });
        const marker = new window.maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([bus.lng, bus.lat]).addTo(this.map);
        entry = { marker, el };
        markers.set(bus.id, entry);
      }
      entry.bus = bus;
      entry.onSelect = onSelect;
      entry.marker.setLngLat([bus.lng, bus.lat]);
      entry.el.style.setProperty("--route", bus.color || "#1f6feb");
      entry.el.style.setProperty("--route-text", bus.textColor || "#fff");
      entry.el.querySelector(".bus-route").textContent = bus.short || "";
      entry.el.classList.toggle("has-route", Boolean(bus.short));
      const arrow = entry.el.querySelector(".bus-arrow");
      arrow.hidden = !Number.isFinite(bus.bearing);
      if (Number.isFinite(bus.bearing)) arrow.style.transform = `rotate(${bus.bearing}deg)`;
      entry.el.setAttribute("aria-label", `${bus.routeName ? `${bus.routeName} bus` : "Campus bus"}${bus.label ? `, ${bus.label}` : ""}`);
    }
    for (const [id, entry] of markers) if (!seen.has(id)) { entry.marker.remove(); markers.delete(id); }
  }

  clearShuttles() {
    for (const entry of this.shuttleMarkers?.values() || []) entry.marker.remove();
    this.shuttleMarkers?.clear();
  }

  setLabeledPins(key, items, { icon, variant = key }) {
    this.clearOverlay(key);
    if (!this.map) return;
    const markers = items.map(item => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `class-pin pin-${variant}`;
      el.setAttribute("aria-label", `${item.name}: ${item.sub}`);
      el.innerHTML = `<span class="class-pin-dot">${icon}</span><span class="class-pin-text"><span class="class-pin-name"></span><span class="class-pin-sub"></span></span>`;
      el.querySelector(".class-pin-name").textContent = item.name;
      el.querySelector(".class-pin-sub").textContent = item.sub;
      el.addEventListener("click", event => { event.stopPropagation(); item.onSelect?.(); });
      // Anchor on the dot (the label hangs to its right), above other detail dots.
      return new window.maplibregl.Marker({ element: el, anchor: "left", offset: [-16, 0] }).setLngLat([item.lng, item.lat]).addTo(this.map);
    });
    this.overlays.set(key, markers);
    this.#watchLabels();
  }

  /**
   * Like map labels: when two labels would overlap, the later one hides its text and keeps its pin
   * (classes before spots, soonest class first). Zooming in brings them back.
   */
  #watchLabels() {
    const declutter = () => {
      const taken = [];
      for (const marker of ["classes", "spots"].flatMap(k => this.overlays.get(k) || [])) {
        const el = marker.getElement();
        if (el.hidden) continue;
        const p = this.map.project(marker.getLngLat());
        const text = el.querySelector(".class-pin-text");
        const box = { x1: p.x - 18, y1: p.y - 18, x2: p.x + 20 + (text?.offsetWidth || 0), y2: p.y + 18 };
        const clash = taken.some(t => box.x1 < t.x2 && box.x2 > t.x1 && box.y1 < t.y2 && box.y2 > t.y1);
        el.classList.toggle("no-label", clash);
        taken.push(clash ? { x1: p.x - 18, y1: p.y - 18, x2: p.x + 18, y2: p.y + 18 } : box);
      }
    };
    if (!this.labelDeclutter) {
      let frame = 0;
      this.labelDeclutter = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; declutter(); }); };
      this.map.on("move", this.labelDeclutter);
    }
    requestAnimationFrame(declutter);
  }

  /** Hides the labeled pin of the place that's selected (its own marker is there already). */
  hideClassPin(name) {
    const norm = v => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    for (const marker of ["classes", "spots"].flatMap(k => this.overlays.get(k) || [])) {
      const el = marker.getElement();
      el.hidden = Boolean(name) && norm(el.querySelector(".class-pin-name")?.textContent) === norm(name);
    }
    this.labelDeclutter?.();
  }

  clearOverlay(key) {
    (this.overlays.get(key) || []).forEach(marker => marker.remove());
    this.overlays.delete(key);
  }

  // MARK: Route preview: a tilted camera follows the route from start to finish.

  /**
   * Flies along the last route with the map tilted, turning with each bend, then
   * settles back on the whole route. Any touch, drag or scroll on the map stops it.
   * `onEnd(finished)` runs once either way.
   */
  previewRoute({ onEnd } = {}) {
    const route = this.lastRoute;
    if (!this.map || !route || route.coordinates.length < 2) return false;
    this.stopPreview();
    const map = this.map;
    const token = (this.previewToken = (this.previewToken || 0) + 1);
    const coords = route.coordinates;

    // Distances in meters along the route.
    const toRad = Math.PI / 180;
    const meters = (a, b) => {
      const x = (b[0] - a[0]) * toRad * Math.cos(((a[1] + b[1]) / 2) * toRad);
      const y = (b[1] - a[1]) * toRad;
      return Math.hypot(x, y) * 6371000;
    };
    const cumulative = [0];
    for (let i = 1; i < coords.length; i++) cumulative.push(cumulative[i - 1] + meters(coords[i - 1], coords[i]));
    const total = cumulative[cumulative.length - 1] || 1;
    const pointAt = distance => {
      const d = Math.max(0, Math.min(total, distance));
      let i = 1;
      while (i < cumulative.length - 1 && cumulative[i] < d) i++;
      const f = Math.max(0, Math.min(1, (d - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1] || 1)));
      const a = coords[i - 1], b = coords[i];
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    };
    const bearingBetween = (a, b) => {
      const y = Math.sin((b[0] - a[0]) * toRad) * Math.cos(b[1] * toRad);
      const x = Math.cos(a[1] * toRad) * Math.sin(b[1] * toRad) - Math.sin(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.cos((b[0] - a[0]) * toRad);
      return Math.atan2(y, x) / toRad;
    };
    // Look about 60 m ahead so the camera turns smoothly instead of snapping at corners.
    const lookAhead = Math.min(60, total / 3);
    const headingAt = distance => bearingBetween(pointAt(distance), pointAt(distance + lookAhead));
    const turn = (from, to, amount) => from + ((((to - from) % 360) + 540) % 360 - 180) * amount;

    // A short route plays in about 6 seconds; a 0.75-mile route in about 14.
    // Up to about 22 seconds for the longest (1.5 mile) previews; a little higher up so they don't race.
    const duration = Math.max(6000, Math.min(22000, total * 11));
    const zoom = total < 400 ? 18 : total < 1500 ? 17.4 : 16.9;
    const pitch = Math.min(60, map.getMaxPitch?.() ?? 60);

    const head = document.createElement("div");
    head.className = `route-head is-preview ${route.mode === "drive" ? "is-drive" : route.mode === "bike" ? "is-bike" : ""}`;
    head.innerHTML = route.mode === "bike" ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="16" r="3.5"/><circle cx="18" cy="16" r="3.5"/><path d="M6 16l4-7h5l3 7M10 9 8.5 6.5H7M12.5 16 15 9"/></svg>' : route.mode === "drive"
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5"/><path d="M4 12h16v4.5H4z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="m9 21 2.5-6.5L14 17v4"/><path d="m11.5 14.5-1-5.5 4 1.5 2.5 3"/><path d="M10.5 9 7 11v3"/></svg>';
    // Distance left, counting down beside the walker as the preview moves: "0.8 mi" … "250 ft" … "Arrived".
    const showLeft = distancePill(head);
    showLeft(total);
    this.previewHead = new window.maplibregl.Marker({ element: head, pitchAlignment: "viewport" }).setLngLat(coords[0]).addTo(map);

    const finish = finished => {
      if (token !== this.previewToken) return;
      this.stopPreview({ settle: true });
      onEnd?.(finished);
    };
    // The person takes over the moment they touch the map.
    const interrupt = () => finish(false);
    this.previewInterrupt = interrupt;
    for (const type of ["mousedown", "touchstart", "wheel"]) map.on(type, interrupt);
    this.previewOnEnd = onEnd;

    let bearing = headingAt(0);
    map.easeTo({ center: coords[0], zoom, pitch, bearing, duration: 1100 });
    this.previewTimer = setTimeout(() => {
      if (token !== this.previewToken) return;
      const startedAt = performance.now();
      let last = startedAt;
      const frame = now => {
        if (token !== this.previewToken) return;
        const t = Math.min(1, (now - startedAt) / duration);
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const distance = eased * total;
        const center = pointAt(distance);
        // Turn at the same speed whatever the frame rate (about 6% per 60 Hz frame).
        bearing = turn(bearing, headingAt(distance), 1 - Math.pow(0.94, (now - last) / 16.7));
        last = now;
        map.jumpTo({ center, bearing, pitch, zoom });
        this.previewHead?.setLngLat(center);
        showLeft(total - distance);
        if (t < 1) this.previewFrame = requestAnimationFrame(frame);
        else this.previewTimer = setTimeout(() => finish(true), 600);
      };
      this.previewFrame = requestAnimationFrame(frame);
    }, 1150);
    return true;
  }

  get isPreviewing() { return Boolean(this.previewHead); }

  /** Stops a preview. With `settle`, the map tilts back flat and shows the whole route. */
  stopPreview({ settle = false } = {}) {
    this.previewToken = (this.previewToken || 0) + 1;
    if (this.previewFrame) cancelAnimationFrame(this.previewFrame);
    clearTimeout(this.previewTimer);
    this.previewFrame = this.previewTimer = null;
    this.previewHead?.remove();
    this.previewHead = null;
    if (this.previewInterrupt && this.map) for (const type of ["mousedown", "touchstart", "wheel"]) this.map.off(type, this.previewInterrupt);
    this.previewInterrupt = null;
    if (!settle || !this.map) return;
    const coords = this.lastRoute?.coordinates;
    if (!coords?.length) { this.map.easeTo({ pitch: 0, bearing: 0, duration: 600 }); return; }
    const lngs = coords.map(c => c[0]), lats = coords.map(c => c[1]);
    const camera = this.map.cameraForBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], {
      padding: { top: 80, bottom: 80, left: 70, right: 70, ...(this.previewPadding || {}) },
      maxZoom: 17.5, bearing: 0
    });
    this.map.easeTo({ ...(camera || {}), pitch: 0, bearing: 0, duration: 900 });
  }

  /**
   * Pins for a route that doesn't start where the person is: a start pin and a destination pin, each labeled.
   * ends: { from: { lat, lng, name }, to: { lat, lng, name } }
   */
  #drawEnds(ends) {
    this.endPins?.forEach(m => m.remove());
    this.endPins = [];
    if (!ends?.from || !ends?.to || !this.map) return;
    const pin = (spot, kind, word) => {
      const el = document.createElement("div");
      el.className = `end-pin is-${kind}`;
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", `${word}: ${spot.name || ""}`);
      const label = document.createElement("span");
      label.className = "end-pin-label";
      label.innerHTML = `<b>${word}</b> `;
      label.append(String(spot.name || "").slice(0, 40));
      const head = document.createElement("span");
      head.className = "end-pin-head";
      el.append(label, head);
      return new window.maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([spot.lng, spot.lat]).addTo(this.map);
    };
    this.endPins = [pin(ends.from, "start", "Start"), pin(ends.to, "end", "End")];
    this.map.getContainer().classList.add("has-end-pins"); // the End pin stands in for the selected place's dot
  }

  /** Where a drive ends and the walk begins: a "Park here" pin at the garage or lot. park: { lat, lng, name } */
  #drawPark(park) {
    if (this.parkSide) { this.map?.off("moveend", this.parkSide); this.parkSide = null; }
    this.parkPin?.remove();
    this.parkPin = null;
    if (!park || !Number.isFinite(park.lat) || !Number.isFinite(park.lng) || !this.map) return;
    const el = document.createElement("div");
    el.className = "park-pin";
    el.setAttribute("role", "img");
    const garage = /garage|deck|structure|ramp/i.test(park.name || "");
    const word = garage ? "Park in garage" : "Park here";
    el.setAttribute("aria-label", `${word}: ${park.name || ""}`);
    const label = document.createElement("span");
    label.className = "park-pin-label";
    label.innerHTML = `<b>${word}</b>`;
    if (park.name) { const name = document.createElement("span"); name.className = "park-pin-name"; name.textContent = String(park.name).slice(0, 40); label.append(name); }
    const head = document.createElement("span");
    head.className = "park-pin-head";
    head.textContent = "P";
    el.append(head, label);
    // The P sits on the spot and the label reads off to its side, clear of the building's own label above its dot.
    this.parkPin = new window.maplibregl.Marker({ element: el, anchor: "left", offset: [-15, 0] }).setLngLat([park.lng, park.lat]).addTo(this.map);
    // Near the right edge (under the map buttons), the label reads to the left of the P instead.
    const side = () => {
      if (!this.parkPin || !this.map) return;
      const x = this.map.project([park.lng, park.lat]).x;
      const flip = x > this.map.getContainer().clientWidth - 260;
      if (flip === el.classList.contains("is-flipped")) return;
      el.classList.toggle("is-flipped", flip);
      this.parkPin.remove(); this.parkPin = new window.maplibregl.Marker({ element: el, anchor: flip ? "right" : "left", offset: flip ? [15, 0] : [-15, 0] }).setLngLat([park.lng, park.lat]).addTo(this.map);
    };
    this.parkSide = side;
    this.map.on("moveend", side);
    side();
  }

  clearRoute() {
    if (this.parkSide) { this.map?.off("moveend", this.parkSide); this.parkSide = null; }
    this.parkPin?.remove();
    this.parkPin = null;
    this.endPins?.forEach(m => m.remove());
    this.endPins = [];
    this.map?.getContainer().classList.remove("has-end-pins");
    if (this.previewHead || this.previewTimer) this.stopPreview();
    this.lastRoute = null;
    this.routeToken = (this.routeToken || 0) + 1;
    if (this.routeFrame) cancelAnimationFrame(this.routeFrame);
    this.routeFrame = null;
    this.routeHead?.remove();
    this.routeHead = null;
    if (!this.map) return;
    try {
      this.setNavArrow(null);
      for (const id of ["gw-route-line", "gw-route-casing", "gw-route-tail"]) if (this.map.getLayer(id)) this.map.removeLayer(id);
      for (const id of ["gw-route", "gw-route-tail"]) if (this.map.getSource(id)) this.map.removeSource(id);
    } catch { /* style reloading */ }
  }

  // MARK: Turn-by-turn navigation: a heading puck, a camera that follows and turns with the route.

  /** Draws `coordinates` as the route at once (no animation, no camera move) and enters navigation. */
  startNav(coordinates, { mode = "walk", onUserMove } = {}) {
    if (!this.map) return;
    this.clearRoute();
    this.lastRoute = { coordinates, mode, straight: false };
    this.#redrawLastRoute();
    this.navMode = mode;
    this.navFollowing = true;
    if (this.userMarker) this.userMarker.getElement().hidden = true;
    if (!this.navPuck) {
      const el = document.createElement("div");
      el.className = "nav-puck";
      el.setAttribute("aria-label", "You");
      el.innerHTML = '<span class="nav-puck-cone"></span><span class="nav-puck-dot"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 18.5 19 12 15.5 5.5 19z" fill="currentColor"/></svg></span>';
      this.navPuck = new window.maplibregl.Marker({ element: el, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat(coordinates[0]).addTo(this.map);
    }
    // A drag or tilt by the person stops following until they tap Re-center. Zooming (pinch, double-tap,
    // the + and − buttons) keeps following at the new zoom; the map turns itself, so pinches don't rotate it.
    this.navMoveHandler = event => {
      if (!event.originalEvent || !this.navFollowing) return;
      this.navFollowing = false;
      onUserMove?.();
    };
    for (const type of ["dragstart", "rotatestart", "pitchstart"]) this.map.on(type, this.navMoveHandler);
    this.navZoomStart = event => { if (event.originalEvent && this.navFollowing) this.navPinching = true; };
    this.navZoomEnd = () => {
      if (!this.navPinching) return;
      this.navPinching = false;
      this.#setNavZoomOffset(this.map.getZoom() - this.#navBaseZoom());
      this.#runNavCamera(false); // glide back onto the person at the new zoom
    };
    this.map.on("zoomstart", this.navZoomStart);
    this.map.on("zoomend", this.navZoomEnd);
    // The camera re-aims every frame while following, and each move cancels a gesture that's just starting:
    // hold it while a finger (or the mouse) is down on the map, so drags and pinches can begin.
    this.navHold = () => { this.navTouching = true; };
    this.navRelease = () => { if (!this.navTouching) return; this.navTouching = false; this.#runNavCamera(false); };
    for (const t of ["touchstart", "mousedown"]) this.map.on(t, this.navHold);
    for (const t of ["touchend", "touchcancel", "mouseup"]) this.map.on(t, this.navRelease);
    this.map.touchZoomRotate?.disableRotation?.();
  }

  // Zoom during navigation: the mode's usual zoom plus however far the person zoomed, kept per mode
  // (driving may stay zoomed out while walking stays close) for the rest of the trip and later trips.
  #navBaseZoom() { return this.navMode === "drive" ? 16.4 : this.navMode === "bike" ? 17.4 : 18.2; }
  #navZoomOffset() {
    if (this.navZoomFallback != null) return this.navZoomFallback;
    try { return Number(JSON.parse(localStorage.getItem("gradway.navZoom") || "{}")[this.navMode]) || 0; } catch { return 0; }
  }
  #setNavZoomOffset(offset) {
    const base = this.#navBaseZoom(), max = Math.min(20, this.map.getMaxZoom?.() ?? 20);
    const clamped = Math.max(-4, Math.min(max - base, offset));
    try {
      const all = JSON.parse(localStorage.getItem("gradway.navZoom") || "{}");
      all[this.navMode] = Math.round(clamped * 100) / 100;
      localStorage.setItem("gradway.navZoom", JSON.stringify(all));
    } catch { /* private mode: this trip only */ this.navZoomFallback = clamped; }
    if (this.navTarget) this.navTarget.zoom = base + clamped;
    return clamped;
  }

  /** The + and − buttons during navigation: one zoom level in or out, still following. */
  zoomNav(delta) {
    if (!this.map || !this.navMode) return;
    const offset = this.#setNavZoomOffset(this.#navZoomOffset() + delta);
    if (this.navFollowing && this.navTarget) this.#runNavCamera(false);
    else this.map.easeTo({ zoom: this.#navBaseZoom() + offset, duration: 300 });
  }

  /** Replaces the route line (after a reroute) without leaving navigation. */
  setNavRoute(coordinates) {
    if (!this.map || !this.navMode) return;
    this.lastRoute = { coordinates, mode: this.navMode, straight: false };
    const source = this.map.getSource("gw-route");
    if (source) source.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
    else this.#redrawLastRoute();
  }

  /** Shows only the part of the route still ahead. */
  trimNavRoute(remaining) {
    const source = this.map?.getSource("gw-route");
    if (source && remaining.length > 1) source.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: remaining } });
  }

  /**
   * Moves the puck, and when following, the camera: tilted, a little ahead of the person,
   * turned so the way forward points up. `heading` is where the person faces (degrees from north).
   */
  updateNav({ lngLat, bearing, heading, padding = {}, instant = false }) {
    if (!this.map || !this.navPuck) return;
    this.navPuck.setLngLat(lngLat);
    this.navPuck.setRotation(heading ?? bearing ?? 0);
    this.navPuck.getElement().classList.toggle("has-heading", heading != null);
    this.navTarget = {
      center: lngLat, bearing: bearing ?? this.navTarget?.bearing ?? this.map.getBearing(),
      zoom: this.#navBaseZoom() + this.#navZoomOffset(), pitch: Math.min(52, this.map.getMaxPitch?.() ?? 52),
      padding: { top: 0, bottom: 0, left: 0, right: 0, ...padding }
    };
    this.#runNavCamera(instant);
  }

  /** Turns the map so the way the person faces points up (compass updates, many a second). */
  turnNav(bearing, heading = bearing) {
    if (!this.map || !this.navPuck || !this.navTarget) return;
    this.navPuck.setRotation(heading);
    this.navPuck.getElement().classList.add("has-heading");
    this.navTarget.bearing = bearing;
    this.#runNavCamera(false);
  }

  // One smooth camera loop: GPS moves the center about once a second and the compass turns
  // the map many times a second; easing both toward their targets every frame keeps them
  // from interrupting each other.
  #runNavCamera(instant) {
    const t = this.navTarget;
    if (!t || !this.navFollowing || this.navPinching || this.navTouching) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (instant || reduce) { this.map.jumpTo(this.navNorthUp ? { ...t, bearing: 0 } : t); return; }
    if (this.navFrame) return;
    let last = performance.now();
    const step = now => {
      this.navFrame = null;
      const target = this.navTarget;
      if (!target || !this.navFollowing || this.navPinching || this.navTouching || !this.map) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const c = this.map.getCenter(), b = this.map.getBearing();
      const kMove = 1 - Math.exp(-dt / 0.35), kTurn = 1 - Math.exp(-dt / 0.22);
      const goal = this.navNorthUp ? 0 : target.bearing; // north up: the map stays put and only the puck turns
      const turn = ((((goal - b) % 360) + 540) % 360) - 180;
      const center = [c.lng + (target.center[0] - c.lng) * kMove, c.lat + (target.center[1] - c.lat) * kMove];
      this.map.jumpTo({
        center, bearing: b + turn * kTurn,
        zoom: this.map.getZoom() + (target.zoom - this.map.getZoom()) * kMove,
        pitch: this.map.getPitch() + (target.pitch - this.map.getPitch()) * kMove,
        padding: target.padding
      });
      const settled = Math.abs(turn) < 0.3 && Math.abs(target.center[0] - c.lng) < 1e-7 && Math.abs(target.center[1] - c.lat) < 1e-7 && Math.abs(target.zoom - this.map.getZoom()) < 0.01;
      if (!settled) this.navFrame = requestAnimationFrame(step);
    };
    this.navFrame = requestAnimationFrame(step);
  }

  recenterNav() { this.navFollowing = true; this.#runNavCamera(false); }

  /** During directions: keep north up (true) or turn the map with the way the person faces (false). */
  setNavNorthUp(on) {
    this.navNorthUp = Boolean(on);
    if (this.navTarget) this.#runNavCamera(false);
  }

  /** Turns the map back to north (and flat) with a short animation: the compass button. */
  resetNorth() {
    if (!this.map) return;
    this.map.easeTo({ bearing: 0, pitch: 0, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 450 });
  }

  /** Calls onTurn(bearing) whenever the map turns (for the compass needle). */
  onRotate(onTurn) {
    if (!this.map) return;
    const tell = () => onTurn(this.map.getBearing());
    this.map.on("rotate", tell);
    this.map.on("moveend", tell);
    tell();
  }

  /** Fits the remaining route on screen, flat and north-up (the overview button). */
  overviewNav(coordinates, padding = {}) {
    if (!this.map || !coordinates?.length) return;
    this.navFollowing = false;
    if (this.navFrame) { cancelAnimationFrame(this.navFrame); this.navFrame = null; }
    // Following leaves a big top padding on the map (to look ahead), and MapLibre adds the map's own
    // padding to ours: drop it first, or the route "can't fit" and the camera stays on the person.
    const lngs = coordinates.map(c => c[0]), lats = coordinates.map(c => c[1]);
    const bounds = [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]];
    const camera = this.#safeCamera(bounds, { top: 60, bottom: 60, left: 50, right: 50, ...padding }, 18);
    this.map.easeTo({ ...camera, duration: 800 });
  }

  /**
   * The white turn arrow on the map during navigation (a FeatureCollection with a "shaft" line and a
   * "head" polygon), or null to remove it. Drawn above the route line.
   */
  setNavArrow(data) {
    if (!this.map) return;
    const ids = ["gw-nav-arrow-casing", "gw-nav-arrow-head-casing", "gw-nav-arrow-head", "gw-nav-arrow"];
    try {
      if (!data) {
        for (const id of ids) if (this.map.getLayer(id)) this.map.removeLayer(id);
        if (this.map.getSource("gw-nav-arrow")) this.map.removeSource("gw-nav-arrow");
        return;
      }
      const source = this.map.getSource("gw-nav-arrow");
      if (source) { source.setData(data); return; }
      this.map.addSource("gw-nav-arrow", { type: "geojson", data });
      const shaft = ["==", ["get", "part"], "shaft"], head = ["==", ["get", "part"], "head"];
      const dark = "#14203a";
      this.map.addLayer({ id: "gw-nav-arrow-casing", type: "line", source: "gw-nav-arrow", filter: shaft, layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": dark, "line-width": 11 } });
      this.map.addLayer({ id: "gw-nav-arrow-head-casing", type: "line", source: "gw-nav-arrow", filter: head, layout: { "line-join": "round" }, paint: { "line-color": dark, "line-width": 4 } });
      this.map.addLayer({ id: "gw-nav-arrow-head", type: "fill", source: "gw-nav-arrow", filter: head, paint: { "fill-color": "#ffffff" } });
      this.map.addLayer({ id: "gw-nav-arrow", type: "line", source: "gw-nav-arrow", filter: shaft, layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 7 } });
    } catch { /* style reloading: the next update draws it again */ }
  }

  stopNav() {
    if (!this.map) return;
    this.setNavArrow(null);
    for (const type of ["dragstart", "rotatestart", "pitchstart"]) if (this.navMoveHandler) this.map.off(type, this.navMoveHandler);
    if (this.navZoomStart) { this.map.off("zoomstart", this.navZoomStart); this.map.off("zoomend", this.navZoomEnd); }
    if (this.navHold) {
      for (const t of ["touchstart", "mousedown"]) this.map.off(t, this.navHold);
      for (const t of ["touchend", "touchcancel", "mouseup"]) this.map.off(t, this.navRelease);
    }
    this.navMoveHandler = this.navZoomStart = this.navZoomEnd = this.navHold = this.navRelease = null;
    this.navPinching = this.navTouching = false;
    this.map.touchZoomRotate?.enableRotation?.();
    if (this.navFrame) cancelAnimationFrame(this.navFrame);
    this.navFrame = null;
    this.navTarget = null;
    this.navPuck?.remove();
    this.navPuck = null;
    this.navMode = null;
    if (this.userMarker) this.userMarker.getElement().hidden = false;
    this.map.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 600 });
  }

  // MARK: Custom tours: numbered stops, the walk between them, and an animated flyover.

  /**
   * Shows a tour: numbered stop markers and every leg as one line (dotted for walking, solid for driving).
   * stops: [{ name, lat, lng, visited }]; legs: [[lng, lat]...] per leg (stops.length - 1 of them).
   */
  showTour(stops, legs, { onSelect, padding = {}, fit = true, mode = "walk" } = {}) {
    if (!this.map) return;
    this.clearTour();
    this.clearRoute();
    this.clearPins();
    this.tourStops = stops;
    this.tourLegs = legs;
    this.tourMode = mode;
    this.tourMarkers = stops.map((stop, i) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `pin tour-pin${stop.visited ? " is-visited" : ""}`;
      el.setAttribute("aria-label", `Stop ${i + 1}: ${stop.name}`);
      el.innerHTML = `<span class="tour-num">${stop.visited ? "✓" : i + 1}</span><span class="pin-label">${escapeHTML(stop.name)}</span>`;
      el.addEventListener("click", event => { event.stopPropagation(); onSelect?.(stop, i); });
      return new window.maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([stop.lng, stop.lat]).addTo(this.map);
    });
    const colors = ROUTE_COLORS[this.styleName] || ROUTE_COLORS.dark;
    const data = { type: "FeatureCollection", features: legs.filter(l => l?.length > 1).map(coordinates => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } })) };
    const add = () => {
      try {
        if (!this.map.getSource("gw-tour")) this.map.addSource("gw-tour", { type: "geojson", data });
        else this.map.getSource("gw-tour").setData(data);
        if (!this.map.getSource("gw-tour-done")) this.map.addSource("gw-tour-done", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        if (!this.map.getLayer("gw-tour-casing")) this.map.addLayer({ id: "gw-tour-casing", type: "line", source: "gw-tour", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.casing, "line-width": 10, "line-opacity": 0.85 } });
        if (!this.map.getLayer("gw-tour-line")) this.map.addLayer({ id: "gw-tour-line", type: "line", source: "gw-tour", layout: { "line-cap": "round", "line-join": "round" }, paint: this.#tourLinePaint(colors) });
        if (!this.map.getLayer("gw-tour-done")) this.map.addLayer({ id: "gw-tour-done", type: "line", source: "gw-tour-done", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": colors.tour, "line-width": 6 } });
        return true;
      } catch { return false; }
    };
    if (!add()) { let tries = 0; const retry = () => { if (this.tourStops === stops && !add() && ++tries < 40) setTimeout(retry, 250); }; setTimeout(retry, 250); }
    if (fit) this.fitTour(padding);
  }

  /** Walking tours: a dotted blue line. Driving tours: a solid line in GradWay gold. */
  #tourLinePaint(colors) {
    return this.tourMode === "drive"
      ? { "line-color": colors.tour, "line-width": 6, "line-opacity": 0.55 }
      : { "line-color": colors.walk, "line-width": 6, "line-dasharray": [0.1, 1.8] };
  }

  fitTour(padding = {}) {
    const points = [...(this.tourStops || []).map(s => [s.lng, s.lat]), ...(this.tourLegs || []).flat()];
    if (!this.map || !points.length) return;
    const lngs = points.map(p => p[0]), lats = points.map(p => p[1]);
    if (points.length === 1) { this.map.easeTo({ center: points[0], zoom: 17, pitch: 0, bearing: 0, duration: 600 }); return; }
    const camera = this.map.cameraForBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: { top: 90, bottom: 90, left: 70, right: 70, ...padding }, maxZoom: 17.5, bearing: 0 });
    this.map.easeTo({ ...(camera || {}), pitch: 0, bearing: 0, duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 800 });
  }

  /** Highlights one stop (the one being played or opened). */
  markTourStop(index) {
    (this.tourMarkers || []).forEach((m, i) => m.getElement().classList.toggle("is-current", i === index));
  }

  /**
   * Plays the tour: the camera tilts in, visits stop 1, then walks each leg to the next stop
   * with a walker on the line and the walked part turning gold, pausing at every stop.
   * onStop(i) as each stop is reached; onEnd(finished) when it ends or the person touches the map.
   */
  playTour({ onStop, onEnd, onPause, padding = {} } = {}) {
    const stops = this.tourStops, legs = this.tourLegs;
    if (!this.map || !stops?.length) return false;
    this.stopTour();
    const map = this.map;
    const token = (this.tourToken = (this.tourToken || 0) + 1);
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const toRad = Math.PI / 180;
    const meters = (a, b) => Math.hypot((b[0] - a[0]) * toRad * Math.cos(((a[1] + b[1]) / 2) * toRad), (b[1] - a[1]) * toRad) * 6371000;
    const bearing = (a, b) => { const y = Math.sin((b[0] - a[0]) * toRad) * Math.cos(b[1] * toRad); const x = Math.cos(a[1] * toRad) * Math.sin(b[1] * toRad) - Math.sin(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.cos((b[0] - a[0]) * toRad); return Math.atan2(y, x) / toRad; };
    const turn = (from, to, amount) => from + ((((to - from) % 360) + 540) % 360 - 180) * amount;
    const pitch = reduce ? 0 : Math.min(55, map.getMaxPitch?.() ?? 55);
    const driving = this.tourMode === "drive";
    // Walking tours stay at street level. Driving tours frame each leg by its length: a short hop across
    // campus stays close (17.2), and every doubling past 400 m pulls back 0.7, never wider than 15.6.
    const zoomFor = legMeters => (driving ? Math.max(15.6, Math.min(17.2, 17.2 - 0.7 * Math.log2(Math.max(1, legMeters / 400)))) : 17.6);
    const lengthOf = coords => coords.reduce((sum, c, k) => (k ? sum + meters(coords[k - 1], c) : 0), 0);
    const done = [];
    const setDone = coords => { try { map.getSource("gw-tour-done")?.setData({ type: "FeatureCollection", features: coords.filter(c => c.length > 1).map(c => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c } })) }); } catch {} };
    setDone([]);
    const head = document.createElement("div");
    head.className = "route-head is-preview";
    head.innerHTML = driving
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5"/><path d="M4 12h16v4.5a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1V15h-9v1.5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="m9 21 2.5-6.5L14 17v4"/><path d="m11.5 14.5-1-5.5 4 1.5 2.5 3"/><path d="M10.5 9 7 11v3"/></svg>';
    // Distance left to the next stop, counting down beside the walker; "Arrived" at each stop.
    const showLeft = distancePill(head);
    const legFor = i => (legs[i]?.length > 1 ? legs[i] : [[stops[i].lng, stops[i].lat], [stops[i + 1].lng, stops[i + 1].lat]]);
    let heading = stops.length > 1 ? bearing([stops[0].lng, stops[0].lat], legFor(0)[Math.min(1, legFor(0).length - 1)]) : 0;

    const finish = finished => {
      if (token !== this.tourToken) return;
      this.stopTour();
      this.fitTour(padding);
      onEnd?.(finished);
    };
    // The tour's own clock stops while it's paused, so the walker, the countdown and the waits at
    // each stop all pick up where they left off.
    let pausedAt = null, pausedFor = 0;
    const clock = () => (pausedAt ?? performance.now()) - pausedFor;
    this.tourPause = on => {
      if (token !== this.tourToken || on === (pausedAt != null)) return;
      if (on) pausedAt = performance.now();
      else { pausedFor += performance.now() - pausedAt; pausedAt = null; }
      onPause?.(on);
    };
    // Touching the map pauses the tour (to look around) instead of ending it; Resume carries on.
    const interrupt = () => this.tourPause(true);
    this.tourInterrupt = interrupt;
    for (const type of ["mousedown", "touchstart", "wheel"]) map.on(type, interrupt);
    const wait = ms => new Promise(resolve => {
      const until = clock() + ms;
      const check = () => { if (token !== this.tourToken || clock() >= until) resolve(); else this.tourTimer = setTimeout(check, 100); };
      check();
    });
    const alive = () => token === this.tourToken;

    const walkLeg = (coords) => new Promise(resolve => {
      const cumulative = [0];
      for (let k = 1; k < coords.length; k++) cumulative.push(cumulative[k - 1] + meters(coords[k - 1], coords[k]));
      const total = cumulative[cumulative.length - 1] || 1;
      const pointAt = d => { let k = 1; while (k < cumulative.length - 1 && cumulative[k] < d) k++; const f = Math.max(0, Math.min(1, (d - cumulative[k - 1]) / (cumulative[k] - cumulative[k - 1] || 1))); const a = coords[k - 1], b = coords[k]; return { at: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], k }; };
      const ahead = Math.min(driving ? 180 : 50, total / 3);
      // The zoom glides from where it is to this leg's own during the first quarter of the leg.
      const zoomFrom = map.getZoom(), zoomTo = zoomFor(total);
      // One steady speed on screen, so long legs don't rush: walking 14 ms a meter; driving 12 ms a meter
      // at close zoom, covering more ground per second as the camera pulls back (it looks the same speed).
      // Very long legs still end within 12 s (walking) or 16 s (driving).
      const duration = driving
        ? Math.max(3000, Math.min(16000, (total * 12) / 2 ** (17.2 - zoomTo)))
        : Math.max(3000, Math.min(12000, total * 14));
      const startedAt = clock();
      let last = startedAt;
      const frame = () => {
        if (!alive()) return resolve(false);
        if (pausedAt != null) { this.tourFrame = requestAnimationFrame(frame); return; } // holds still while paused
        const now = clock();
        const t = Math.min(1, (now - startedAt) / duration);
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const d = eased * total;
        const { at, k } = pointAt(d);
        heading = turn(heading, bearing(at, pointAt(d + ahead).at), 1 - Math.pow(0.93, (now - last) / 16.7));
        last = now;
        const z = Math.min(1, t / 0.25);
        map.jumpTo({ center: at, bearing: heading, pitch, zoom: zoomFrom + (zoomTo - zoomFrom) * (z * z * (3 - 2 * z)) });
        this.tourHead?.setLngLat(at);
        showLeft(total - d);
        setDone([...done, [...coords.slice(0, k), at]]);
        if (t < 1) this.tourFrame = requestAnimationFrame(frame);
        else { done.push(coords); setDone(done); resolve(true); }
      };
      this.tourFrame = requestAnimationFrame(frame);
    });

    (async () => {
      this.markTourStop(0);
      onStop?.(0);
      map.easeTo({ center: [stops[0].lng, stops[0].lat], zoom: zoomFor(stops.length > 1 ? lengthOf(legFor(0)) : 0), pitch, bearing: heading, duration: reduce ? 0 : 1200 });
      await wait(reduce ? 1800 : 2600);
      if (stops.length > 1) showLeft(lengthOf(legFor(0)));
      if (!reduce && alive()) this.tourHead = new window.maplibregl.Marker({ element: head, pitchAlignment: "viewport" }).setLngLat([stops[0].lng, stops[0].lat]).addTo(map);
      for (let i = 0; i < stops.length - 1 && alive(); i++) {
        const coords = legFor(i);
        if (reduce) { done.push(coords); setDone(done); map.jumpTo({ center: [stops[i + 1].lng, stops[i + 1].lat], zoom: zoomFor(lengthOf(coords)), pitch: 0, bearing: 0 }); }
        else if (!(await walkLeg(coords))) return;
        if (!alive()) return;
        this.markTourStop(i + 1);
        onStop?.(i + 1);
        await wait(reduce ? 2200 : 1900);
      }
      if (alive()) finish(true);
    })();
    return true;
  }

  get isTourPlaying() { return Boolean(this.tourInterrupt); }

  /** Pauses (true) or resumes (false) the tour that's playing. */
  pauseTour(on) { this.tourPause?.(Boolean(on)); }

  stopTour() {
    this.tourToken = (this.tourToken || 0) + 1;
    if (this.tourFrame) cancelAnimationFrame(this.tourFrame);
    clearTimeout(this.tourTimer);
    this.tourFrame = this.tourTimer = null;
    this.tourHead?.remove();
    this.tourHead = null;
    if (this.tourInterrupt && this.map) for (const type of ["mousedown", "touchstart", "wheel"]) this.map.off(type, this.tourInterrupt);
    this.tourInterrupt = null;
    this.tourPause = null;
  }

  clearTour() {
    this.stopTour();
    (this.tourMarkers || []).forEach(m => m.remove());
    this.tourMarkers = [];
    this.tourStops = this.tourLegs = null;
    if (!this.map) return;
    try {
      for (const id of ["gw-tour-done", "gw-tour-line", "gw-tour-casing"]) if (this.map.getLayer(id)) this.map.removeLayer(id);
      for (const id of ["gw-tour-done", "gw-tour"]) if (this.map.getSource(id)) this.map.removeSource(id);
    } catch { /* style reloading */ }
  }

  flyTo(position, zoom = 16.5) {
    this.map?.flyTo({ center: [position.lng, position.lat], zoom, duration: 700 });
  }
}

export function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Is [lng, lat] inside the ring (a list of [lng, lat])? Ray casting; good enough at building scale. */
function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function metersBetween(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(x));
}
