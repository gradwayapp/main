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

Send them: `https://campus.gradwayapp.com/insights.html?campus=mississippi-state-university&key=THEIR-KEY`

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

## GradWay Rewards

Students earn points for walks they finish with GradWay's directions and trade them in at the campus bookstore.
The points are kept here, in D1, so they can't be edited on a phone. Each trip is checked with the server's
own clock (it must start 0.15 mi or more away, end within 120 m of the place, take 2+ minutes and go at
walking speed), and its starting point is deleted when it ends.

**The rules** (top of the "GradWay Rewards" section in `insights-worker.js`): 50 points a walk + 100 a mile,
bikes half; 3 earning walks and 250 points a day; each place once a day; +100 every 7-day streak.
Rewards: free coffee 1,500 (only if a coffee place is set), bookstore discount 4,000, gift card 12,000
(once a term, after 20 walks and 14 days, approved by you, capped per campus per month).

### Turn it on

1. Add the tables (once): Cloudflare dashboard → **D1** → `gradway-insights` → **Console**, paste all of
   `rewards.sql`, **Execute**. (Or `wrangler d1 execute gradway-insights --remote --file=rewards.sql`.)
2. Worker → **Settings → Variables and Secrets**, add:
   - `REWARDS_PEPPER` (Secret): a long random string. Set it once and never change it; it scrambles emails.
   - For testing: `REWARDS_DEV` = `1`. Sign-in codes then show on screen instead of being emailed.
     **Remove it before real students use Rewards**, or anyone could sign in with any school address.
   - For real email: `RESEND_API_KEY` (Secret) from resend.com, and `REWARDS_FROM` like
     `GradWay Rewards <rewards@gradwayapp.com>`. Resend needs your own domain, so this comes after the
     domain and Cloudflare setup. With these set, test mode turns off by itself.
3. Paste the new `insights-worker.js` into the Worker and **Deploy**.
4. Open `rewards-admin.html`, sign in with your `*` admin key, pick the campus, fill in the settings
   (school email domain, bookstore, gift cards per month) and tick "Rewards are on".
5. Make a register key there and give it to the bookstore for `register.html`.

## Missing places, Suggest a place, and leave-by notifications

Three things that share one setup:

- **Missing places** (`places-admin.html`, admin `*` key): each month, the searches that found nothing, quick searches with nothing nearby, and students' suggestions. Approve a suggestion (or add a pick by hand) and it shows up in GradWay as a campus pick within 5 minutes, with no change to `data/curated.json`.
- **Suggest a place**: an empty search offers "Suggest a place" (name, kind, where, an optional note). At most 5 a day from one connection; the address is kept only as a one-day hash.
- **Leave-by notifications**: when a student turns on "Notify me when it's time to leave", their class list and their browser's push address go to the Worker, and a cron trigger sends each leave-by notification, even when GradWay is closed. On iPhone and iPad this works once GradWay is added to the Home Screen.

### Set it up (once)

1. **Tables:** D1 › gradway-insights › Console: paste all of `places.sql`, Execute.
2. **Worker code:** paste `insights-worker.js` into the Worker and Deploy.
3. **Signing key:** open `places-admin.html`, open **Set up leave-by notifications**, tap **Make a key** and copy it. Worker › Settings › Variables and Secrets › Add › Secret, name `VAPID_KEY`, paste. Keep a copy in your password manager. Never replace it: a new key turns off everyone's notifications until they open GradWay again.
4. **Optional:** a plain-text variable `VAPID_SUBJECT` = `mailto:oaklandsoftwareco@gmail.com` (that's the default anyway; push services use it to reach you about problems).
5. **Cron trigger:** Worker › Settings › Triggers › Cron Triggers › Add › `* * * * *` (every minute).

Check: `places-admin.html` shows "set up" next to **Set up leave-by notifications**. Then in GradWay, Plan your class day › turn on notifications › **Send a test notification**.

- **Campus news on time**: GitHub runs the hourly "Campus feed" schedule late, sometimes hours apart. With a `GH_DISPATCH_TOKEN` secret (a fine-grained GitHub token for gradwayapp/main with Actions: Read and write), the Worker's every-minute timer starts that job at :17 past each hour. places-admin shows when it last started, or GitHub's error.

## Campus Ambassadors

`ambassadors.html` takes applications and student government nominations; `ambassadors-admin.html` is the review screen (sign in with the `"*"` admin key). The tables (`amb_apps`, `amb_campuses`, `amb_noms`) are created on first use.

- **Video uploads (optional):** create an R2 bucket and bind it to the Worker as `AMB_VIDEOS` (Settings › Bindings › R2 bucket). Without it, the upload option is hidden and applicants share a link. Videos stay private; only the review screen can play them.
- **Emails (optional):** with `RESEND_API_KEY` and `REWARDS_FROM` set (the same as Rewards), the team gets an email for each new application or nomination, and the applicant gets a confirmation. `AMB_NOTIFY` changes where the team's emails go (default oaklandsoftwareco@gmail.com).
- **Starting score:** out of 100, from content and marketing interests, a link to their work, campus involvement, time, class year, a video, their answers, social reach and a student government nomination. It's a sort aid; a person makes every decision.
- Applications declined more than a year ago, and their videos, are deleted automatically each day.
