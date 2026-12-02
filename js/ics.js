// Calendar files for classes with leave-by alarms. Shared by the site (a one-time download)
// and the Cloudflare Worker (the calendar feed that updates itself). No imports, so both can use it.

export const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const minutesOf = time => { const [hh, mm] = String(time).split(":").map(Number); return hh * 60 + mm; };
const pad = n => String(n).padStart(2, "0");
const icsText = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
function fold(line) {
  const out = [];
  let rest = line;
  while (rest.length > 74) { out.push(rest.slice(0, 74)); rest = " " + rest.slice(74); }
  out.push(rest);
  return out.join("\r\n");
}

// MARK: - Time zones
// Class times are wall-clock times on campus ("11:00 on Wednesdays"). They are written with the
// student's time zone (TZID), so every calendar shows 11:00 there. Times without a zone ("floating")
// were read as UTC by Google Calendar, which put an 11 AM class at 5 AM in Mississippi.

/** True when the runtime knows this IANA zone name ("America/Chicago"). */
export function validTimeZone(tz) {
  if (typeof tz !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+){0,2}$/.test(tz) || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Wall-clock parts of an instant in a zone. */
function partsIn(date, tz) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date)) parts[p.type] = p.value;
  return { y: +parts.year, m: +parts.month, d: +parts.day, h: +parts.hour % 24, min: +parts.minute, s: +parts.second };
}

/** The zone's offset from UTC at an instant, in minutes (Chicago in winter: -360). */
function offsetAt(date, tz) {
  const p = partsIn(date, tz);
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

const icsOffset = minutes => `${minutes < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(minutes) / 60))}${pad(Math.abs(minutes) % 60)}`;

/**
 * A VTIMEZONE block for the zone, worked out from the runtime's own time zone data: the offsets
 * and the yearly switch to and from daylight time (as "2nd Sunday of March", "last Sunday of October").
 * Google and Apple go by the TZID name; Outlook needs this block.
 */
function vtimezone(tz, year) {
  const changes = [];
  let before = offsetAt(new Date(Date.UTC(year, 0, 1, 12)), tz);
  for (let day = 1; day <= 366; day++) {
    const at = new Date(Date.UTC(year, 0, 1 + day, 12));
    const after = offsetAt(at, tz);
    if (after === before) continue;
    let lo = at.getTime() - 86_400_000, hi = at.getTime(); // find the switch to the minute
    while (hi - lo > 60_000) { const mid = lo + Math.floor((hi - lo) / 120_000) * 60_000; if (offsetAt(new Date(mid), tz) === before) lo = mid; else hi = mid; }
    changes.push({ at: hi, from: before, to: after });
    before = after;
  }
  const lines = ["BEGIN:VTIMEZONE", `TZID:${tz}`];
  if (changes.length !== 2) {
    const off = icsOffset(before);
    lines.push("BEGIN:STANDARD", "DTSTART:19700101T000000", `TZOFFSETFROM:${off}`, `TZOFFSETTO:${off}`, "END:STANDARD");
  } else {
    for (const c of changes) {
      const local = new Date(c.at + c.from * 60_000); // the wall-clock time the switch happens at, before it
      const day = local.getUTCDate(), month = local.getUTCMonth() + 1;
      const daysInMonth = new Date(Date.UTC(local.getUTCFullYear(), month, 0)).getUTCDate();
      const nth = day + 7 > daysInMonth ? -1 : Math.ceil(day / 7);
      const kind = c.to > c.from ? "DAYLIGHT" : "STANDARD";
      lines.push(`BEGIN:${kind}`,
        `DTSTART:${local.getUTCFullYear()}${pad(month)}${pad(day)}T${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}00`,
        `TZOFFSETFROM:${icsOffset(c.from)}`, `TZOFFSETTO:${icsOffset(c.to)}`,
        `RRULE:FREQ=YEARLY;BYMONTH=${month};BYDAY=${nth}${DAY_CODES[local.getUTCDay()]}`, `END:${kind}`);
    }
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

/** "20261202T110000" for a calendar date (UTC fields used as plain date math) plus minutes after midnight. */
function wallTime(date, minutes) {
  const d = new Date(date.getTime() + minutes * 60_000);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
}

/**
 * One weekly event per class meeting, each with an alarm at its leave-by time.
 * entries: [{ cls: { id, name, building, room, time }, day: 0-6, leadMinutes, walkMinutes, fromLabel }]
 * tz: the student's IANA time zone ("America/Chicago"); times are written in it.
 * feed: true adds refresh hints for calendars that subscribe to it.
 */
export function buildICS(entries, campusName, { now = new Date(), feed = false, tz = "America/Chicago" } = {}) {
  if (!validTimeZone(tz)) tz = "America/Chicago";
  const today = partsIn(now, tz);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Oakland Software Co.//GradWay//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    fold(`X-WR-CALNAME:${icsText(`GradWay classes · ${campusName}`)}`), `X-WR-TIMEZONE:${tz}`,
    ...(feed ? ["REFRESH-INTERVAL;VALUE=DURATION:PT2H", "X-PUBLISHED-TTL:PT2H"] : []),
    ...vtimezone(tz, today.y)];
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  for (const e of entries) {
    const first = new Date(Date.UTC(today.y, today.m - 1, today.d)); // today on campus
    while (first.getUTCDay() !== e.day) first.setUTCDate(first.getUTCDate() + 1);
    const start = minutesOf(e.cls.time);
    const where = [e.cls.building, e.cls.room].filter(Boolean).join(" ");
    const walk = e.walkMinutes != null ? `${e.walkMinutes} min walk${e.fromLabel ? ` from ${e.fromLabel}` : ""}` : "your walk";
    lines.push(
      "BEGIN:VEVENT",
      `UID:gradway-${e.cls.id}-${DAY_CODES[e.day]}@gradwayapp.com`,
      `DTSTAMP:${stamp}`,
      `DTSTART;TZID=${tz}:${wallTime(first, start)}`,
      `DTEND;TZID=${tz}:${wallTime(first, start + 50)}`,
      `RRULE:FREQ=WEEKLY;BYDAY=${DAY_CODES[e.day]}`,
      fold(`SUMMARY:${icsText(e.cls.name + (where ? ` · ${where}` : ""))}`),
      ...(e.cls.building ? [fold(`LOCATION:${icsText(`${where}, ${campusName}`)}`)] : []),
      fold(`DESCRIPTION:${icsText(`Leave ${e.leadMinutes} minutes before class (${walk}, plus a few minutes to spare). From GradWay.`)}`),
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      fold(`DESCRIPTION:${icsText(`Leave now for ${e.cls.name}${where ? ` in ${where}` : ""}`)}`),
      `TRIGGER:-PT${e.leadMinutes}M`,
      "END:VALARM",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
