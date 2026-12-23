// Is there a usable connection? "offline" (none), "weak" (very slow or failing), or "online".
// Offline comes from the browser. Weak comes from the phone's own estimate where it gives one (Android
// Chrome), and from GradWay's own requests everywhere else (iPhone): several that fail or take over
// 8 seconds in a minute mean the connection is weak, until one comes back quickly.

let status = typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "online";
const listeners = new Set();
let slow = [];

function set(next) {
  if (next === status) return;
  const previous = status;
  status = next;
  for (const fn of listeners) fn(status, previous);
}

function judge() {
  if (navigator.onLine === false) return set("offline");
  const c = navigator.connection;
  const phoneSaysWeak = c && (c.effectiveType === "slow-2g" || c.effectiveType === "2g" || (c.rtt && c.rtt >= 1500));
  const now = Date.now();
  slow = slow.filter(t => now - t < 60_000);
  set(phoneSaysWeak || slow.length >= 3 ? "weak" : "online");
}

export const connectionStatus = () => status;
export function onConnectionChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** Starts watching. Wraps fetch only to time GradWay's own requests (nothing is changed or stored). */
export function watchConnection() {
  if (watchConnection.on || typeof window === "undefined") return;
  watchConnection.on = true;
  addEventListener("online", judge);
  addEventListener("offline", judge);
  navigator.connection?.addEventListener?.("change", judge);
  const realFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const started = Date.now();
    try {
      const response = await realFetch(...args);
      const took = Date.now() - started;
      if (took > 8000) { slow.push(Date.now()); judge(); }
      else if (status === "weak" && took < 2000) { slow = []; judge(); }
      return response;
    } catch (error) {
      // A request GradWay cancelled on purpose says nothing about the connection.
      if (error?.name !== "AbortError" || Date.now() - started > 8000) { slow.push(Date.now()); judge(); }
      throw error;
    }
  };
  judge();
}
