// Light during the day, dark from sunset to sunrise, worked out for the campus's own sky.
// Runs before the page draws (a plain script in <head>), so it never flashes the wrong theme.
//
// gradway.theme  "auto" (the default), or {"mode": "light" | "dark", "until": time} when someone taps the
//                theme button: their choice lasts until the next sunrise or sunset, then auto takes over again.
// gradway.sunAt  [lat, lng] of the chosen campus (saved by the app). Without it: light 7 AM to 7 PM.
(function () {
  var rad = Math.PI / 180, dayMs = 86400000, J1970 = 2440588, J2000 = 2451545, tilt = rad * 23.4397;
  function read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }

  /** Sunrise and sunset (ms) for the day of `date` at lat, lng (the NOAA / suncalc method, within a minute or two). */
  function sunTimes(date, lat, lng) {
    var noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
    var lw = -lng * rad, phi = lat * rad;
    var d = noon.valueOf() / dayMs - 0.5 + J1970 - J2000;
    var n = Math.round(d - 0.0009 - lw / (2 * Math.PI));
    var ds = 0.0009 + lw / (2 * Math.PI) + n;
    var M = rad * (357.5291 + 0.98560028 * ds);
    var L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + Math.PI;
    var dec = Math.asin(Math.sin(tilt) * Math.sin(L));
    var transit = function (j) { return J2000 + j + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L); };
    var cosW = (Math.sin(-0.833 * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
    if (cosW <= -1 || cosW >= 1) return null; // polar day or night
    var w = Math.acos(cosW);
    var jNoon = transit(ds), jSet = transit(0.0009 + (w + lw) / (2 * Math.PI) + n), jRise = jNoon - (jSet - jNoon);
    var ms = function (j) { return (j + 0.5 - J1970) * dayMs; };
    return { rise: ms(jRise), set: ms(jSet) };
  }

  function dayLight(date) {
    var at = read("gradway.sunAt");
    var t = at && sunTimes(date, at[0], at[1]);
    if (t) return t;
    return { rise: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 7).valueOf(), set: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 19).valueOf() };
  }

  /** What auto picks now, and when it next changes. */
  function sky(now) {
    now = now || Date.now();
    var today = dayLight(new Date(now));
    if (now < today.rise) return { mode: "dark", next: today.rise, nextName: "sunrise" };
    if (now < today.set) return { mode: "light", next: today.set, nextName: "sunset" };
    return { mode: "dark", next: dayLight(new Date(now + dayMs)).rise, nextName: "sunrise" };
  }

  function current(now) {
    now = now || Date.now();
    var saved = read("gradway.theme"), s = sky(now);
    if (saved && typeof saved === "object" && (saved.mode === "light" || saved.mode === "dark") && saved.until > now) return { mode: saved.mode, auto: false, next: saved.until, nextName: s.nextName };
    return { mode: s.mode, auto: true, next: s.next, nextName: s.nextName };
  }

  /** The theme button: switch to the other look until the next sunrise or sunset (or back to auto). */
  function toggle() {
    var now = Date.now(), c = current(now), s = sky(now);
    var mode = c.mode === "light" ? "dark" : "light";
    var value = mode === s.mode ? "auto" : { mode: mode, until: s.next };
    try { localStorage.setItem("gradway.theme", JSON.stringify(value)); } catch (e) {}
    return current(now);
  }

  function paint() {
    var mode = current().mode;
    if (mode === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    return mode;
  }

  window.gradwayTheme = { sunTimes: sunTimes, sky: sky, current: current, toggle: toggle, paint: paint };
  paint();
})();
