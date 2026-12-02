# GradWay server (Cloudflare Worker + D1)

This small server does three jobs:

1. **Campus Insights:** receives GradWay's anonymous campus activity and gives each university its own numbers on `insights.html`.
2. **Stored routes:** walking, biking and driving routes pass through it and are kept at Cloudflare's edge for a week,
   so a trip anyone has taken (dorm to McCool Hall) is instant for everyone after, and the free routing servers
   get far fewer requests. Later, point it at a private routing server with the secrets `OSRM_FOOT_URL`,
   `OSRM_BIKE_URL` and `OSRM_CAR_URL`; the site doesn't change.
3. **Class calendar feeds:** a student taps "Add my classes to my calendar" once; Apple, Google or Outlook Calendar
   subscribes to `/calendar/<id>.ics`, which changes whenever they change their classes in GradWay.
   Only the class list is stored (class names, buildings, rooms, times, leave-by minutes), never who the student is.

Cloudflare's free plan is enough to start (100,000 requests a day, 5 GB of storage).

`insights-worker.js` is one self-contained file, so it can be deployed with `wrangler deploy` or pasted into
the Worker's code editor on the Cloudflare dashboard.

## What it stores

One row per event: the date and hour, the campus, the event type (visit, route, search, place, action, nav),
student or visitor, and, for routes, the destination, distance (to 50 m), minutes, walk, bike or drive and a
~150 m grid square. For turn-by-turn trips ("nav"): walk or bike, distance, minutes, whether it arrived and
how many times it rerouted. Searches keep their text only when they found nothing. **No IP addresses, accounts,
device IDs or starting points are stored.** The insights answer leaves out any destination, grid square
or search seen fewer than 10 times.

## Set it up (about 15 minutes, once)

1. Make a free Cloudflare account, then on your computer install Node.js and run `npm install -g wrangler`
   and `wrangler login`.
2. In this `worker` folder: `wrangler d1 create gradway-insights`. Copy the `database_id` it prints into
   `wrangler.toml`.
3. Create the table: `wrangler d1 execute gradway-insights --remote --file=schema.sql`
4. Make the keys. One per licensed campus, plus one for you (`*` sees every campus):
   `wrangler secret put KEYS`, then paste for example
   `{"*":"a-long-random-admin-key","Mississippi State University":"another-long-random-key"}`.
   Long random keys: `openssl rand -hex 24`.
5. `wrangler deploy`. It prints the address, like `https://gradway-insights.yourname.workers.dev`.
6. Put that address in the site's `config.js` as `insightsEndpoint`, and publish the site.

## Give a university its dashboard

Send them: `https://gradwayapp.github.io/main/insights.html?campus=mississippi-state-university&key=THEIR-KEY`

The key only opens that campus. Without a key (or before there's data) the page shows sample data,
which is what you show in sales meetings.

## Before turning it on

- Update the Privacy Policy's "Campus insights" section if anything here changes.
- Have a lawyer look at your license agreement: it should say the data is anonymous and aggregated,
  and that small groups are hidden.

## Partner messages (partners.html)

With `insightsEndpoint` set, messages from the Partner with GradWay page are saved in the `leads` table.
Read them with your admin key:

```
curl -H "Authorization: Bearer YOUR-ADMIN-KEY" https://gradway-insights.yourname.workers.dev/leads
```

Already set up the server before this update? Add the new columns and table once:

```
wrangler d1 execute gradway-insights --remote --command "ALTER TABLE events ADD COLUMN arrived INTEGER; ALTER TABLE events ADD COLUMN rerouted INTEGER;"
wrangler d1 execute gradway-insights --remote --file=schema.sql
wrangler deploy
```

## Adding stored routes and calendar feeds (December 2026 update)

Already set up the server? Two steps:

1. Add the calendars table. In the Cloudflare dashboard's D1 console, paste this one line (no comments):

```
CREATE TABLE IF NOT EXISTS calendars (id TEXT PRIMARY KEY, token TEXT NOT NULL, campus TEXT, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
```

   Or from this folder: `wrangler d1 execute gradway-insights --remote --file=calendar.sql`

2. Deploy the new `insights-worker.js` (`wrangler deploy`, or paste it into the dashboard editor and press Deploy).

Nothing changes in `config.js`: `routeCacheURL` and `calendarFeedURL` are `"auto"`, which uses `insightsEndpoint`.
Until `insightsEndpoint` is set, routes go straight to the routing servers and the schedule offers a one-time calendar file.
