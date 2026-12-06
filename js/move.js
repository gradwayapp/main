/* © Oakland Software Co. All rights reserved. */
// GradWay moved from gradwayapp.github.io/main to campus.gradwayapp.com.
// On the old address: carry this browser's GradWay settings (campus, classes, saved spots, teams…) to the new one
// in the link's #fragment, which browsers never send to any server, then go there.
// On the new address: save what arrived (keeping anything already saved there), then remove it from the address bar.
// Runs first on every page, before anything reads storage.
(function () {
  var NEW_SITE = "https://campus.gradwayapp.com";
  var OLD_HOST = "gradwayapp.github.io";
  var MARK = "#gwmove=";
  // Left behind: map caches (rebuilt on their own) and the admin pages' saved keys.
  var SKIP = /^gradway\.cache\.|Editor|Admin/;

  if (location.hostname === OLD_HOST) {
    var data = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && key.indexOf("gradway.") === 0 && !SKIP.test(key)) data[key] = localStorage.getItem(key);
      }
    } catch (e) { /* storage blocked: just move */ }
    var page = location.pathname.replace(/^\/main\/?/, "/");
    if (page === "/index.html") page = "/";
    var target = page + location.search + location.hash;
    var hasData = false;
    for (var k in data) { hasData = true; break; }
    location.replace(NEW_SITE + (hasData
      ? page + location.search + MARK + encodeURIComponent(JSON.stringify({ to: location.hash, d: data }))
      : target));
    return;
  }

  if (location.hash.indexOf(MARK) !== 0) return;
  var moved = null;
  try { moved = JSON.parse(decodeURIComponent(location.hash.slice(MARK.length))); } catch (e) { /* damaged link */ }
  if (moved && moved.d && typeof moved.d === "object") {
    try {
      for (var name in moved.d) {
        if (name.indexOf("gradway.") !== 0 || SKIP.test(name) || typeof moved.d[name] !== "string") continue;
        if (localStorage.getItem(name) == null) localStorage.setItem(name, moved.d[name]);
      }
      localStorage.setItem("gradway.movedFrom", JSON.stringify(OLD_HOST));
    } catch (e) { /* private browsing: start fresh */ }
  }
  var to = moved && typeof moved.to === "string" && moved.to.charAt(0) === "#" ? moved.to : "";
  try { history.replaceState(null, "", location.pathname + location.search + to); } catch (e) { location.hash = to; }
})();
