// Calendar files for classes with leave-by alarms. Shared by the site (a one-time download)
// and the Cloudflare Worker (the calendar feed that updates itself). No imports, so both can use it.

export const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const minutesOf = time => { const [hh, mm] = String(time).split(":").map(Number); return hh * 60 + mm; };
const pad = n => String(n).padStart(2, "0");
const icsDate = d => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const icsText = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
function fold(line) {
  const out = [];
  let rest = line;
  while (rest.length > 74) { out.push(rest.slice(0, 74)); rest = " " + rest.slice(74); }
  out.push(rest);
  return out.join("\r\n");
}

/**
 * One weekly event per class meeting, each with an alarm at its leave-by time.
 * entries: [{ cls: { id, name, building, room }, day: 0-6, leadMinutes, walkMinutes, fromLabel }]
 * Times are "floating", so each calendar uses the phone's own time zone.
 * feed: true adds refresh hints for calendars that subscribe to it.
 */
export function buildICS(entries, campusName, { now = new Date(), feed = false } = {}) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Oakland Software Co.//GradWay//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    fold(`X-WR-CALNAME:${icsText(`GradWay classes · ${campusName}`)}`),
    ...(feed ? ["REFRESH-INTERVAL;VALUE=DURATION:PT2H", "X-PUBLISHED-TTL:PT2H"] : [])];
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  for (const e of entries) {
    const first = new Date(now);
    first.setHours(0, 0, 0, 0);
    while (first.getDay() !== e.day) first.setDate(first.getDate() + 1);
    const start = minutesOf(e.cls.time);
    first.setHours(Math.floor(start / 60), start % 60, 0, 0);
    const end = new Date(first.getTime() + 50 * 60_000);
    const where = [e.cls.building, e.cls.room].filter(Boolean).join(" ");
    const walk = e.walkMinutes != null ? `${e.walkMinutes} min walk${e.fromLabel ? ` from ${e.fromLabel}` : ""}` : "your walk";
    lines.push(
      "BEGIN:VEVENT",
      `UID:gradway-${e.cls.id}-${DAY_CODES[e.day]}@gradwayapp.com`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(first)}`,
      `DTEND:${icsDate(end)}`,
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
