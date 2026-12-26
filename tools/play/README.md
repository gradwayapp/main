# GradWay on Google Play

GradWay's Android app is a Trusted Web Activity (TWA): a small Android shell that opens
https://campus.gradwayapp.com full screen in Chrome. Site updates reach the app on their own; a new
build is only needed for the shell (icon, name, splash, permissions, Android target level).

This folder isn't published with the site (build.mjs skips `tools/`).

## Files here

| File | Use |
| --- | --- |
| `feature-graphic-1024x500.png` | Play listing "Feature graphic" (required) |
| `assetlinks.template.json` | Becomes `/.well-known/assetlinks.json` on the site once the app's signing key exists |
| App icon for the listing | `icons/icon-512.png` (512 × 512, required) |

Phone screenshots (2–8, required): take them on your Android phone, portrait. Good set: dashboard, a
building card with a walking route, turn-by-turn navigation, parking card, Campus feed, a tour.

## Build the app (Bubblewrap, about 30 minutes)

1. Install Node and the Java/Android tools Bubblewrap asks for, then `npm i -g @bubblewrap/cli`.
2. `bubblewrap init --manifest https://campus.gradwayapp.com/manifest.webmanifest`
   - Package name: `com.gradwayapp.campus` (permanent: it can never change after the first upload)
   - App name `GradWay`, launcher name `GradWay`, display mode `standalone`, orientation `portrait`
   - Status bar and splash colour `#0d1322`
   - Icon: `icons/icon-512.png`; maskable icon: `icons/icon-maskable-512.png`
   - **Location delegation: yes** (Android asks for location on GradWay's behalf; the site's location
     features keep working exactly as in Chrome)
   - Notification delegation: yes (leave-by reminders)
   - Create a new signing key when asked and keep the key file and both passwords in your password manager.
3. `bubblewrap build` produces `app-release-bundle.aab`. Upload that to Play Console.
4. Turn on **Play App Signing** (the default). Google then signs the app with its own key.

## Prove the app and the site belong together (Digital Asset Links)

Without this, the app still works but shows a Chrome address bar at the top.

1. In Play Console → your app → Test and release → **App integrity** → App signing, copy the
   **SHA-256 certificate fingerprint** of the *app signing key*. Also copy the one for your *upload key*
   (Bubblewrap prints it, or run `bubblewrap fingerprint`), so test builds you install yourself verify too.
2. Send both fingerprints to Claude (they're public values, not secrets). They go into
   `assetlinks.template.json`, which is published as `/.well-known/assetlinks.json`.
3. Check it: https://developers.google.com/digital-asset-links/tools/generator

## Listing text (draft)

**App name:** GradWay: Campus Maps & Routes

**Short description (80 max):**
Find class buildings, walking routes, parking and campus life at your school.

**Full description:**
GradWay is the free campus guide for students, families and visitors. Pick your university and find
your way: class buildings, dining, coffee, libraries, fuel, ATMs and parking, with walking, biking and
driving routes and turn-by-turn directions right in the app.

- Search any building, or type what you need: printer, coffee, pharmacy, flat tire
- See what's open now, with closing times, and sort by nearest to you, nearest to campus or open first
- Vegan, vegetarian, halal and other diet tags, plus takeout, payment and menu details where listed
- Step-free routes that avoid stairs and end at an accessible entrance where one is mapped
- Preview a route before you go, then follow turn-by-turn directions with a compass and north-up option
- Driving? GradWay picks visitor parking near your building, then walks you to the door
- Add your class schedule for walk times and leave-by reminders
- Offline campus maps that keep working with no signal
- Sharp satellite photos, and a map that turns dark after sunset
- Weather and the full forecast for your campus
- Campus feed: your school's news, scores, games and events
- Self-guided campus tours you can pause and resume
- Student deals of the month
- Black American history: stories from HBCU campuses and Black American inventors from your state

No account and no sign-up. Your classes and settings stay on your phone, and you can see and delete
everything GradWay keeps there.

GradWay is independent and isn't affiliated with any university.

**Category:** Maps & Navigation (or Education) · **Contact email:** oaklandsoftwareco@gmail.com
**Privacy policy:** https://campus.gradwayapp.com/privacy.html
**Account deletion link:** https://campus.gradwayapp.com/delete-account.html

## Data safety form (draft, check against the privacy policy before submitting)

Answers below follow privacy.html as of December 24, 2026. Google counts data as *collected* when it
leaves the phone for GradWay or a service working for it; data that only stays on the phone isn't
collected. Everything is sent encrypted (HTTPS): **yes**. People can ask for deletion: **yes**
(Reset all data in the app; Rewards accounts on the account deletion page).

| Data type | Collected? | Shared? | Optional? | Why | Notes |
| --- | --- | --- | --- | --- | --- |
| Precise location | Yes | No | Yes | App functionality | Route start (rounded to ~10 m) and end go to the routing service through GradWay's server; Rewards trips send start and end. Not stored with who asked. |
| Email address | Yes | No | Yes | Account management | Rewards sign-in only; kept as a one-way hash plus first letter and domain. Ambassador applications on the website also include email. |
| Name | Yes | No | Yes | App functionality | Ambassador applications and partner messages on the website only. The dashboard first name stays on the phone (not collected). |
| Photos | Yes, processed ephemerally | No | Yes | App functionality | Snap your schedule: the picture is read by Cloudflare Workers AI and not saved. |
| Other user-generated content | Yes | No | Yes | App functionality | Class list, only for the calendar feed or leave-by notifications; suggested places. |
| App interactions | Yes | No | No | Analytics | Anonymous counts (GoatCounter visits; campus insights totals). No identifiers. |
| In-app search history | Yes | No | No | Analytics, app functionality | Only searches that found nothing, cut to 40 characters. |
| Device or other IDs | Yes | No | Yes | App functionality | The browser's push notification address, only if leave-by notifications are on. |

Not collected: financial info (sponsor payments go straight to Stripe on the website, outside the app),
health, messages, contacts, calendar (GradWay reads an imported file on the phone and never uploads it),
audio, files, web browsing.

## Other Play Console answers

- **Ads:** answer **Yes**. Sponsored listings are paid promotion inside the app, which Google counts as ads
  even though there's no ad network. The listing then shows "Contains ads".
- **Target audience:** 18 and over, plus 16–17 if you want high school campus visitors. Don't include under 13
  (that brings in the Families policy).
- **Content rating:** fill in the questionnaire; GradWay has no violence, user chat or gambling. It shares
  location with routing services, which the questionnaire asks about.
- **App access:** everything works without signing in.
- **News app:** No (the Campus feed shows a school's own headlines and links out).
