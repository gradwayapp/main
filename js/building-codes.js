// Building codes and room numbers, the way class schedules write them: "MCCL 214", "Lee 101", "SWLM 2224".
//
// Two kinds of codes:
//  - official: from the registrar's list in data/building-codes.json (exact)
//  - automatic: worked out from each building's name (initials, the first letters, the name without vowels).
//    An automatic code is used only when it fits exactly one building; otherwise GradWay asks which one.
// A room number becomes a floor hint ("Room 214 · usually on the 2nd floor").

import { matchBuilding, parseDays } from "./schedule-import.js";

const FILLER = new Set(["hall", "halls", "building", "bldg", "center", "ctr", "the", "of", "and", "at", "for", "complex",
  "auditorium", "annex", "house", "laboratory", "lab", "labs", "facility", "institute", "school", "college", "university", "memorial"]);
// Words people search for that are never building codes, even when a building's letters happen to match.
const NOT_CODES = new Set(["atm", "gym", "bus", "car", "eat", "food", "help", "park", "map", "wifi", "art", "lab", "bar", "pub", "tea", "spa", "zoo", "vet", "er", "pt"]);

const clean = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ");
const nameWords = s => clean(s).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(Boolean);
const coreWords = s => nameWords(s).filter(w => !FILLER.has(w) && !/^\d+$/.test(w));
const squash = s => clean(s).toUpperCase().replace(/[^A-Z0-9]/g, "");
const skeleton = w => w[0] + w.slice(1).replace(/[aeiouy]/g, "");

/** Codes GradWay works out from a building's name. "McCool Hall" → MCCOOL, MCCO, MCC, MCCL… */
export function autoCodes(name) {
  const words = nameWords(name);
  const core = coreWords(name);
  const codes = new Set();
  if (!core.length) return codes;
  const first = core[0].replace(/[^a-z]/g, "");
  if (first.length >= 3) {
    codes.add(first.toUpperCase());
    for (const n of [3, 4, 5]) if (first.length > n) codes.add(first.slice(0, n).toUpperCase());
    const sk = skeleton(first);
    for (const n of [3, 4]) if (sk.length >= n) codes.add(sk.slice(0, n).toUpperCase());
  }
  // Initials: "Davis Wade Stadium" → DWS; with and without filler words ("Hand Lab" → HL)
  const significant = words.filter(w => !["the", "of", "and", "at", "for"].includes(w) && !/^\d+$/.test(w));
  if (significant.length >= 2) codes.add(significant.map(w => w[0]).join("").toUpperCase());
  if (core.length >= 2) codes.add(core.map(w => w[0]).join("").toUpperCase());
  // Two-word names: first letters of each ("Butler Hall" → BUTH is rare; "Hand Lab" → HANDL is not useful)
  return new Set([...codes].filter(c => c.length >= 2 && c.length <= 8));
}

let officialPromise = null;
/** The registrar's codes for a campus: { CODE: "Official name" }, or {} when there's no list. */
export function loadOfficialCodes(campusName, url = "data/building-codes.json") {
  officialPromise ||= fetch(url).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  return officialPromise.then(all => all?.campuses?.[campusName]?.codes || {});
}

/**
 * An index from code to buildings for one campus.
 * buildings: GradWay's building names. official: { CODE: "Registrar's name" } (names are matched to GradWay's).
 */
export function buildCodeIndex(buildings, official = {}) {
  const index = new Map(); // CODE -> { official: name|null, auto: Set(names) }
  const entry = code => { if (!index.has(code)) index.set(code, { official: null, auto: new Set() }); return index.get(code); };
  for (const [code, officialName] of Object.entries(official)) {
    const match = matchBuilding(officialName, buildings);
    entry(squash(code)).official = match.match !== "none" ? match.building : officialName;
  }
  for (const name of buildings) for (const code of autoCodes(name)) entry(code).auto.add(name);
  return index;
}

const ROOM = /^(?:rm\.?|room|#|no\.?)?\s*([a-z]?\d{1,4}[a-z]?(?:-\d{1,3})?)$/i;

/** Splits "MCCL 214", "McCool Hall rm 214", "Lee-101", "BUTL102A" into { place, room }. */
export function splitRoom(text) {
  const t = clean(text).trim().replace(/\s+/g, " ");
  if (!t) return { place: "", room: "" };
  // "MCCL214" or "SWLM2224": letters stuck to the number
  const stuck = /^([A-Za-z]{2,6})(\d{2,4}[A-Za-z]?)$/.exec(t);
  if (stuck) return { place: stuck[1], room: stuck[2].toUpperCase() };
  const parts = t.replace(/([A-Za-z])-(?=\d)/g, "$1 ").split(/[\s,]+/);
  for (let take = 2; take >= 1; take--) {
    if (parts.length <= take) continue;
    const tail = parts.slice(-take).join(" ");
    const m = ROOM.exec(tail);
    if (m && (take === 1 || /^(rm\.?|room|#|no\.?)$/i.test(parts[parts.length - 2]))) {
      return { place: parts.slice(0, -take).join(" ").replace(/[-,]$/, "").trim(), room: m[1].toUpperCase() };
    }
  }
  return { place: t, room: "" };
}

/**
 * What a search or schedule location means.
 * Returns { building, room, how: "name"|"official"|"code" } for one building,
 * { choices: [names], code, room } when a code fits several, or null when it isn't a building lookup.
 * strict (searches): a lone word without a room number only counts as a code when it's official or clearly a code.
 */
export function resolveBuilding(text, buildings, index, { strict = true } = {}) {
  if (!text || !buildings?.length) return null;
  const { place, room } = splitRoom(text);
  if (!place || place.length > 60) return null;
  // A building's own name ("McCool Hall 214", "lee 101")
  const named = matchBuilding(place, buildings);
  if (named.match === "matched" && (room || !strict || nameWords(place).length > 1 || named.building.toLowerCase().startsWith(place.toLowerCase()))) {
    return room || !strict ? { building: named.building, room, how: "name" } : null;
  }
  const words = place.split(/\s+/);
  if (words.length > 2) return named.match !== "none" && room ? { building: named.building, room, how: "name" } : null;
  const code = squash(place);
  if (code.length < 2 || code.length > 8 || /\d/.test(code)) return null;
  if (strict && NOT_CODES.has(code.toLowerCase())) return null;
  const hit = index?.get(code);
  if (hit?.official) return { building: hit.official, room, how: "official", code };
  // Typed in capitals ("MCCL") or with a room number reads as a code; a plain word ("butler") is a name search.
  const looksLikeCode = room || /^[A-Z]{2,8}$/.test(place.trim()) || !strict;
  if (!hit?.auto.size || !looksLikeCode) return named.match !== "none" && room ? { building: named.building, room, how: "name" } : null;
  const names = [...hit.auto];
  if (names.length === 1) return { building: names[0], room, how: "code", code };
  return { choices: names.sort((a, b) => a.length - b.length).slice(0, 5), code, room };
}

const ordinal = n => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

/** "214" → "usually on the 2nd floor"; "B12" → "usually on the basement level". Empty when there's no good guess. */
export function floorHint(room) {
  const r = String(room || "").trim().toUpperCase();
  if (/^B\d/.test(r) || /^LL/.test(r)) return "usually on the basement level";
  const digits = /^[A-Z]?(\d{3,4})[A-Z]?(?:-\d+)?$/.exec(r)?.[1];
  if (!digits) return "";
  const floor = Number(digits[0]);
  if (floor === 0) return ""; // "0204": the zero may be padding, so no guess
  return `usually on the ${ordinal(floor)} floor`;
}

/** "Room 214 · usually on the 2nd floor" */
export function roomLine(room) {
  if (!room) return "";
  const hint = floorHint(room);
  return `Room ${room}${hint ? ` · ${hint}` : ""}`;
}

const ROOM_TOKEN = /^[a-z]?\d{1,4}[a-z]?$/i;
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A schedule location ("MCCL 214", "Lee Hall 101", or a whole pasted line) → { building, match, room }.
 * match: "matched" | "guess" | "none". ignore: the class's own course code ("CHEM 1213"), which isn't a building.
 */
export function matchLocation(location, buildings, index, { ignore = "" } = {}) {
  const none = { building: "", match: "none", room: "" };
  if (!location || !buildings?.length) return none;
  let text = clean(location);
  if (ignore) text = text.replace(new RegExp(escapeRe(ignore).replace(/\s+/g, "[\\s-]*"), "ig"), " ");
  text = text.replace(/\b\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m?\.?(?![a-z]))?\s*(?:[-–]|to)\s*\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m?\.?(?![a-z]))?/gi, " ") // time ranges
    .replace(/\b\d{1,2}:\d{2}\s*(?:[ap]\.?m?\.?(?![a-z]))?/gi, " ");
  if (/^\s*(online|tba|tbd|arr|arranged|web|virtual|remote|zoom)\b/i.test(text.trim())) return none;
  const tokens = text.split(/[\s,;|/()]+/).filter(Boolean);
  const roomAfter = i => (ROOM_TOKEN.test(tokens[i + 1] || "") ? tokens[i + 1].toUpperCase() : "");

  const named = matchBuilding(text, buildings);
  if (named.match !== "none") {
    const own = new Set(nameWords(named.building));
    let last = -1;
    tokens.forEach((t, i) => { const w = t.toLowerCase().replace(/[^a-z0-9]/g, ""); if (w.length >= 3 && [...own].some(o => o === w || (w.length >= 4 && o.startsWith(w)))) last = i; });
    return { building: named.building, match: named.match, room: last >= 0 ? roomAfter(last) : "" };
  }
  for (let i = 0; i < tokens.length; i++) {
    const stuck = /^([A-Za-z]{2,8})(\d{2,4}[A-Za-z]?)$/.exec(tokens[i]);
    const code = squash(stuck ? stuck[1] : tokens[i]);
    if (!/^[A-Z]{2,8}$/.test(code)) continue;
    const room = stuck ? stuck[2].toUpperCase() : roomAfter(i);
    // "MWF", "TR", "TH" are days unless a room number follows
    if (!room && parseDays(tokens[i])) continue;
    const hit = index?.get(code);
    if (hit?.official) {
      const match = matchBuilding(hit.official, buildings);
      return { building: match.match !== "none" ? match.building : hit.official, match: "matched", room };
    }
    if (hit?.auto.size === 1 && room) return { building: [...hit.auto][0], match: "guess", room };
  }
  return none;
}
