// Leave-by reminders: when to leave for each class, given the walk there.
//
// Three layers, because browsers can't wake a closed website without a server:
//  1. The dashboard's Next class card counts down ("Leave in 12 min", "Leave now").
//  2. A notification at leave time while GradWay is open or installed and running.
//  3. A calendar file with a "leave by" alarm on every class, which the phone's
//     calendar fires on time even when GradWay is closed.

import { distanceMeters } from "./data.js";

const WALK_METERS_PER_MINUTE = 80;   // about 3 mph
const PATH_FACTOR = 1.25;            // paths aren't straight lines

export { DAY_CODES } from "./ics.js";

export const minutesOf = time => { const [hh, mm] = String(time).split(":").map(Number); return hh * 60 + mm; };

/** Walking minutes between two points, rounded up, at least 2. */
export function walkMinutesBetween(a, b) {
  if (!a || !b) return null;
  return Math.max(2, Math.ceil((distanceMeters(a, b) * PATH_FACTOR) / WALK_METERS_PER_MINUTE));
}

/**
 * Leave-by for a class today: { leaveAt: Date, startsAt: Date, minutesLeft, state }
 * state: "later" (more than 60 min), "soon" (leave within the hour), "now" (time to go), "late" (class started).
 */
export function leaveInfo(cls, walkMinutes, bufferMinutes, now = new Date()) {
  const startsAt = new Date(now);
  const start = minutesOf(cls.time);
  startsAt.setHours(Math.floor(start / 60), start % 60, 0, 0);
  const lead = (walkMinutes ?? 10) + (bufferMinutes || 0);
  const leaveAt = new Date(startsAt.getTime() - lead * 60_000);
  const minutesLeft = Math.round((leaveAt - now) / 60_000);
  const state = now >= startsAt ? "late" : minutesLeft <= 0 ? "now" : minutesLeft <= 60 ? "soon" : "later";
  return { leaveAt, startsAt, minutesLeft, state, lead };
}

/** The previous class on the same day that starts within 3 hours before this one. */
export function previousClass(classes, cls, day) {
  const start = minutesOf(cls.time);
  return classes
    .filter(c => c !== cls && c.days.includes(day) && minutesOf(c.time) < start && start - minutesOf(c.time) <= 180)
    .sort((a, b) => minutesOf(b.time) - minutesOf(a.time))[0] || null;
}

// The calendar file itself lives in ics.js, shared with the Cloudflare Worker's calendar feed.
export { buildICS } from "./ics.js";
