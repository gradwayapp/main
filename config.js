// GradWay web settings. This is the only file you should need to edit.
window.GRADWAY_CONFIG = {
  // The same campus list the iPhone app downloads (CampusSelectorViewController).
  campusDataURL: "https://terencewilliams1.github.io/campus.json",
  // Used only if the live list can't be reached (for example when testing offline).
  fallbackCampusDataURL: "data/campus.sample.json",

  // Map tiles: OpenFreeMap (free, no API key). Any MapLibre style URL works here.
  mapStyleURL: "https://tiles.openfreemap.org/styles/positron",
  // More looks in the map's style picker (also from OpenFreeMap).
  navyStyleURL: "https://tiles.openfreemap.org/styles/fiord",
  streetsStyleURL: "https://tiles.openfreemap.org/styles/liberty",
  // Live traffic (optional): TomTom raster flow tiles. Sign up free at developer.tomtom.com
  // (200,000 tile requests a month, no credit card), create an API key, and paste it in place
  // of YOUR_KEY, for example:
  // trafficTilesURL: "https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=YOUR_KEY",
  // While this is null, the Traffic switch doesn't show on the map.
  trafficTilesURL: null,
  // Satellite view: USGS The National Map aerial imagery (U.S. public domain, no key).
  satelliteTilesURL: "https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}",
  // Sharper satellite photos from Esri's World Imagery (ArcGIS Location Platform). A public key, locked to
  // campus.gradwayapp.com and to the Static basemap tiles service, with pay-as-you-go off. Empty: USGS photos.
  // Expires December 23, 2027: make a new one in the gradwayapp ArcGIS portal before then.
  esriImageryKey: "AAPTafxEWn-nPDkgbd0xWQJsFoQ..2iXslWjsHSYFFSCq4KTZBjKitgq7OlE6oZ7_x-iyT2o0-dSNcqKUQW6ETT0GxjfIGxf3IUWDntCKSN8oZgib5CkxCAckjHoHjl3ueT-hnDzJ2kNbVCL9Ofur0djOCHIgdwhYCcEwT2CTbzw99PmMvSb6VeQ_UVIjLtFHNgqjTnnZ51pluPrNVhdi7cHt5whEpmRjCXB6X4EFlj04pr07q6-zJrKqGVjTpK8bAs2aj4knS90q23l0GOU8Qw2_AT1_2JIeoYSF",

  // Current weather: National Weather Service (free, no key, U.S. campuses).
  weatherURL: "https://api.weather.gov",

  // Place search (free, no API key):
  //   Photon finds names ("Mitchell Memorial Library", "Starbucks").
  //   Overpass finds categories ("Parking", "ATM"), like Apple's POI categories in the app.
  photonURL: "https://photon.komoot.io/api/",
  // Tried in order until one answers. The main overpass-api.de server is often overloaded,
  // so a mirror goes first. For heavy commercial traffic, use a paid or self-hosted server.
  overpassURLs: [
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
  ],

  // Walking and driving routes (free, no API key): the routing servers openstreetmap.org itself uses.
  osrmFootURL: "https://routing.openstreetmap.de/routed-foot",
  osrmCarURL: "https://routing.openstreetmap.de/routed-car",
  osrmBikeURL: "https://routing.openstreetmap.de/routed-bike",
  valhallaURL: "https://valhalla1.openstreetmap.de",
  // OSRM's public demo (driving only). Last resort; it's meant for light use.
  osrmDemoURL: "https://router.project-osrm.org",

  // Campus Insights: anonymous activity for insights.html (see worker/README.md to set up the
  // free Cloudflare Worker that receives it). null = nothing is sent, and insights.html shows sample data.
  insightsEndpoint: "https://gradway-insights.techwithterence.workers.dev",
  // The same Worker also keeps routes at Cloudflare's edge and serves class calendar feeds.
  // "auto" = use insightsEndpoint's Worker; null = off (routes go straight to the routing servers,
  // and the schedule offers a one-time calendar file instead of a feed); or another Worker's address.
  routeCacheURL: "auto",
  calendarFeedURL: "auto",
  // GradWay Rewards (points for walks, bookstore rewards): "auto" = the same Worker; null = off. Turn it on per campus in rewards-admin.html.
  rewardsURL: "auto",
  // Campus picks added on places-admin.html, and students' "Suggest a place". "auto" = the same Worker; null = off.
  picksURL: "auto",

  // Campus feed on the dashboard: news, athletics stories, scores and upcoming games, rebuilt every hour by
  // .github/workflows/campus-feeds.yml from each school's RSS (fix a campus's feeds in data/feeds.json). null = off.
  feedsURL: "https://raw.githubusercontent.com/gradwayapp/main/feeds",

  // Campus alerts at the top of the dashboard. Edit them with alerts-editor.html, which
  // publishes this file to the GitHub repository below.
  alertsURL: "data/alerts.json",
  alertsRepo: { owner: "gradwayapp", repo: "main", branch: "main", path: "data/alerts.json" },

  // Sponsored places shown under "Local deals" and at the top of matching categories.
  sponsorsURL: "data/sponsors.json",
  // Campus picks: places added by hand for what the map is missing (see data/curated.json).
  curatedURL: "data/curated.json",
  // Where listed buildings are when the map search is slow to find them; rebuilt weekly (tools/building-spots.mjs).
  buildingSpotsURL: "data/building-spots.json",
  // Deals of the Month: national student discounts and campus-only ones. Update monthly.
  dealsURL: "data/deals.json",
  // "Partner with GradWay" (universities, businesses, investors). null hides the footer link.
  partnersURL: "partners.html",
  // GradWay University: animated how-to lessons. null hides the links to it.
  universityURL: "university.html",
  // Official building codes ("MCCL" → McCool Hall) by campus. Campuses not listed use codes worked out from building names.
  buildingCodesURL: "data/building-codes.json",
  // Visitor and hourly parking per campus (rates, ParkMobile zones, garages).
  parkingURL: "data/parking.json",
  // Weekly files of each campus's map details and quick categories (built by the GitHub Action in
  // .github/workflows/places.yml). Phones load these first, so the map doesn't wait on busy Overpass servers.
  placesURL: "data/places",
  // GradWay's own copies of the campus photos (tools/campus-photos.mjs, weekly); the original link is the fallback.
  campusPhotosURL: "data/campus-photos.json",
  // Black history stories for each campus (js/history.js).
  historyURL: "data/black-history.json",
  // Black American inventors by state, listed under the stories (js/history.js).
  inventorsURL: "data/black-inventors.json",
  // Official floor plans per building, linked from building cards.
  floorPlansURL: "data/floor-plans.json",
  // Where partners.html sends messages if insightsEndpoint isn't set: a form service that takes JSON,
  // such as Formspree ("https://formspree.io/f/your-id"). null = the person emails contactEmail instead.
  partnerFormURL: null,
  // Enrollment for projections, and the assumptions behind them. Replace these with real
  // numbers from Mississippi State once Campus Insights has a semester of data.
  enrollmentURL: "data/enrollment.json",
  projection: {
    routesPerStudentPerDay: 0.0183,   // routes on a normal class day, per enrolled student
    weeklyActiveShare: [0.04, 0.10],  // share of students who use GradWay in a given week (low, high)
    semesterWeeks: 15
  },

  // Where "Advertise on GradWay" in the footer goes: the sign-up page in this folder. null hides it.
  advertiseURL: "advertise.html",

  // Sponsor plans on the sign-up page. The prices here are placeholders: set your own.
  // paymentURL: a Stripe Payment Link for the plan (Stripe dashboard → Payment Links → New).
  // GradWay adds the business's email and a reference to it. null = "we'll email a payment link".
  sponsorPlans: [
    { id: "monthly", name: "Monthly", price: "$49", per: "a month", months: 1, paymentURL: null, note: "Renews monthly. Cancel anytime." },
    { id: "semester", name: "Semester", price: "$179", per: "for 4 months", months: 4, paymentURL: null, note: "Fall or spring term. Save about 9%." }
  ],
  // Where sign-ups are sent. A form service that takes JSON, such as Formspree
  // ("https://formspree.io/f/your-id"); you get each listing by email. null = the business
  // emails it to contactEmail from the page instead.
  sponsorFormURL: null,

  appStoreURL: "https://apps.apple.com/us/app/gradway-college-made-easy/id1069778462",
  // Off while the web app leads: no App Store buttons or links anywhere. Set to true when iOS catches up.
  showAppStore: false,
  feedbackURL: "https://forms.gle/mjoaj1DDdrEfJWRt9",
  contactEmail: "oaklandsoftwareco@gmail.com",
  privacyURL: "privacy.html",
  termsURL: "terms.html",
  accessibilityURL: "accessibility.html",

  // Visitor counts (goatcounter.com, free, no cookies). Sign up, pick a code such as "gradway",
  // and put it here. In GoatCounter's settings, turn on "Allow adding visitor counts on your
  // website" to also show the total in the footer. null turns counting off.
  goatcounterCode: null
};
