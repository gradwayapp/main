// Place search. Started as a port of GradWayMapViewController.performSearch;
// the web version now searches everything within 6 miles of campus:
//   - Exact building lookups (a class's building) stay inside the campus box.
//   - Categories show campus results at once (from the weekly campus
//     prefetch), then add places within 6 miles as they arrive.
//   - Names search a 6-mile area in one request.
// The caller sorts by distance and branches on the count: 0, 1 or many.

import { bboxOf, distanceMeters, isInside, regionAround, METERS_PER_MILE } from "./data.js";
import { isAdultPlace } from "./screen.js";

export const SEARCH_RADIUS_MILES = 6;
/** Off campus, places this close to the person are included as well. */
export const NEAR_YOU_MILES = 3;

/**
 * Tidies building codes that some campuses' map data appends to names (copied from the campus PDF map):
 * "Cafeteria- CFT" → "Cafeteria (CFT)", "Vo-Tech Complex-VTA" → "Vo-Tech Complex (VTA)",
 * "Brooks Theatre- THEA in BRH" → "Brooks Theatre (THEA in BRH)". Names like "Chick-fil-A" or "UNT-DC" stay as they are.
 */
export function tidyName(name) {
  if (typeof name !== "string") return name;
  // OpenStreetMap lists several values with ";". A bus stop named after its routes
  // ("Maroon Route;Orange Route;Purple Route") reads "Maroon, Orange and Purple routes".
  if (name.includes(";")) {
    const parts = name.split(/\s*;\s*/).filter(Boolean);
    const routes = parts.map(p => /^(.+?)\s+(route|line)$/i.exec(p));
    if (parts.length > 1 && routes.every(Boolean)) {
      const names = routes.map(m => m[1]), noun = routes[0][2].toLowerCase();
      name = `${names.length > 2 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(" and ")} ${noun}s`;
    } else name = parts.join(" / ");
  }
  return name
    .replace(/\s*-\s+([A-Z]{2,5}(?: in [A-Z]{2,5})?)\s*$/, " ($1)")        // "Hall- BRH", "Hall - BRH"
    .replace(/([a-z])-([A-Z]{3,5})\s*$/, "$1 ($2)")                         // "Complex-VTA"
    .replace(/\s*-\s+\(/g, " (")                                            // "Porter Hall- (Meat Merchandising)"
    .replace(/\s{2,}/g, " ").trim();
}
const tidyItems = list => (Array.isArray(list) ? list.map(item => (item && item.name ? { ...item, name: tidyName(item.name) } : item)) : list);
/** Small towns: when nothing is within 6 miles, look this far before giving up. */
export const WIDE_RADIUS_MILES = 15;

/**
 * Categories. Each maps to OpenStreetMap tags, the web stand-in for the Apple Maps
 * point-of-interest categories the app filters on.
 *
 * `tags` is a list of selectors; a place matches if it fits any one of them. A selector
 * is either one [key, value] pair or a list of pairs that must all fit. A value starting
 * with "~" is a pattern (case doesn't matter): ["cuisine", "~coffee"] matches
 * "coffee_shop" and "donut;coffee_shop".
 */
const COFFEE_BRANDS = "~^(starbucks|dunkin|dutch bros|peet|tim hortons|caribou|scooter|pj.?s coffee|biggby|black rifle|ziggi|human bean|7 brew|seven brew|tropical smoothie|panera)";
const EAT = "~^(restaurant|fast_food|food_court|cafe)$";
const food = (cuisine, extra = []) => [[["amenity", EAT], ["cuisine", `~${cuisine}`]], ...extra];

export const CATEGORIES = {
  library:  { label: "Library",  icon: "library",  query: "library",  tags: [["amenity", "library"]] },
  coffee:   { label: "Coffee",   icon: "coffee",   query: "coffee",
              tags: [["amenity", "cafe"], ["shop", "coffee"], [["amenity", "fast_food"], ["cuisine", "~coffee|donut"]], ["brand", COFFEE_BRANDS], ["name", COFFEE_BRANDS]] },
  food:     { label: "Food",     icon: "food",     query: "food",     tags: [["amenity", "restaurant"], ["amenity", "fast_food"], ["amenity", "food_court"]] },
  parking:  { label: "Parking",  icon: "parking",  query: "parking",  tags: [["amenity", "parking"]] },
  atm:      { label: "ATM",      icon: "atm",      query: "atm",      tags: [["amenity", "atm"], ["amenity", "bank"]] },
  books:    { label: "Bookstore", icon: "book",    query: "bookstore", tags: [["shop", "books"]] },
  pharmacy: { label: "Pharmacy", icon: "pharmacy", query: "pharmacy", tags: [["amenity", "pharmacy"], ["healthcare", "pharmacy"], ["shop", "chemist"]] },
  gym:      { label: "Gym",      icon: "gym",      query: "gym",      tags: [["leisure", "fitness_centre"], ["leisure", "sports_centre"], ["amenity", "gym"], ["sport", "fitness"]] },
  police:   { label: "Police",   icon: "shield",   query: "police",   tags: [["amenity", "police"]] },
  health:   { label: "Health",   icon: "health",   query: "clinic",   tags: [["amenity", "hospital"], ["amenity", "clinic"], ["amenity", "doctors"], ["healthcare", "~clinic|centre|hospital|doctor"]] },
  // Found by typing, not by a quick button:
  grocery:  { label: "Groceries", icon: "food",    query: "grocery",  tags: [["shop", "supermarket"], ["shop", "convenience"], ["shop", "greengrocer"]] },
  gas:      { label: "Fuel",     icon: "fuel",     query: "gas station", tags: [["amenity", "fuel"]] },
  charging: { label: "EV charging", icon: "car",   query: "charging station", tags: [["amenity", "charging_station"]] },
  hotel:    { label: "Hotels",   icon: "building", query: "hotel",    tags: [["tourism", "hotel"], ["tourism", "motel"], ["tourism", "guest_house"]] },
  restroom: { label: "Restrooms", icon: "restroom", query: "restroom", tags: [["amenity", "toilets"]] },
  water:    { label: "Water fountains", icon: "water", query: "water fountain", tags: [["amenity", "drinking_water"]] },
  bus:      { label: "Bus stops", icon: "bus",     query: "bus stop", tags: [["highway", "bus_stop"], ["public_transport", "platform"]] },
  bikes:    { label: "Bikes",    icon: "bike",     query: "bike",     tags: [["amenity", "bicycle_parking"], ["amenity", "bicycle_rental"], ["shop", "bicycle"], ["amenity", "bicycle_repair_station"]] },
  print:    { label: "Printing", icon: "book",     query: "print shop", tags: [["shop", "copyshop"], ["amenity", "printer"], ["craft", "printer"]] },
  post:     { label: "Mail",     icon: "building", query: "post office", tags: [["amenity", "post_office"], ["shop", "~^(shipping|post)"], ["amenity", "parcel_locker"]] },
  laundry:  { label: "Laundry",  icon: "building", query: "laundry",  tags: [["shop", "laundry"], ["shop", "dry_cleaning"]] },
  bar:      { label: "Bars",     icon: "food",     query: "bar",      tags: [["amenity", "bar"], ["amenity", "pub"], ["amenity", "biergarten"]] },
  dessert:  { label: "Dessert",  icon: "food",     query: "dessert",  tags: [["amenity", "ice_cream"], ["shop", "ice_cream"], ["shop", "confectionery"], ["shop", "pastry"], ...food("ice_cream|frozen_yogurt|dessert|cake")] },
  bakery:   { label: "Bakeries and donuts", icon: "food", query: "bakery", tags: [["shop", "bakery"], ...food("donut|bagel|bakery")] },
  pizza:    { label: "Pizza",    icon: "food",     query: "pizza",    tags: food("pizza", [["name", "~pizza|domino|papa john|little caesar"]]) },
  burgers:  { label: "Burgers",  icon: "food",     query: "burger",   tags: food("burger", [["name", "~burger|mcdonald|wendy|sonic|whataburger|five guys|checkers|culver"]]) },
  chicken:  { label: "Chicken",  icon: "food",     query: "chicken",  tags: food("chicken|wings", [["name", "~chick|chicken|wing|popeyes|kfc|zaxby|cane"]]) },
  mexican:  { label: "Mexican",  icon: "food",     query: "mexican",  tags: food("mexican|tex-mex|taco|burrito", [["name", "~taco|chipotle|moe.?s|qdoba|burrito"]]) },
  sandwich: { label: "Sandwiches", icon: "food",   query: "sandwich", tags: food("sandwich|sub|deli", [["name", "~subway|jimmy john|jersey mike|firehouse|potbelly|which wich"]]) },
  asian:    { label: "Asian",    icon: "food",     query: "asian",    tags: food("asian|chinese|japanese|sushi|thai|vietnamese|korean|ramen|indian|pho") },
  bbq:      { label: "Barbecue", icon: "food",     query: "bbq",      tags: food("bbq|barbecue") },
  breakfast:{ label: "Breakfast", icon: "food",    query: "breakfast", tags: food("breakfast|pancake|waffle|bagel|donut", [["name", "~waffle house|ihop|biscuit|first watch|denny"]]) },
  drinks:   { label: "Smoothies and tea", icon: "coffee", query: "smoothie", tags: food("bubble_tea|juice|smoothie|tea", [["name", "~smoothie|boba|tea|juice"]]) },
  // Found when someone describes a problem ("flat tire", "locked out", "toothache"):
  car:      { label: "Tire and auto repair", icon: "car", query: "car repair", tags: [["shop", "tyres"], ["shop", "car_repair"], ["shop", "car_parts"], ["craft", "car_repair"]] },
  locksmith:{ label: "Locksmiths", icon: "building", query: "locksmith", tags: [["shop", "locksmith"], ["craft", "locksmith"], ["craft", "key_cutter"]] },
  devices:  { label: "Phone and computer repair", icon: "building", query: "phone repair", tags: [["shop", "mobile_phone"], ["craft", "electronics_repair"], ["shop", "computer"], ["shop", "electronics"], ["service:electronics:repair", "yes"]] },
  hair:     { label: "Barbers and salons", icon: "building", query: "hair salon", tags: [["shop", "hairdresser"], ["shop", "beauty"], ["shop", "barber"]] },
  dentist:  { label: "Dentists", icon: "health", query: "dentist", tags: [["amenity", "dentist"], ["healthcare", "dentist"]] },
  vet:      { label: "Vets", icon: "health", query: "veterinary", tags: [["amenity", "veterinary"]] },
  tailor:   { label: "Tailors and shoe repair", icon: "building", query: "tailor", tags: [["shop", "tailor"], ["craft", "tailor"], ["shop", "shoe_repair"], ["craft", "shoemaker"]] },
  hospital: { label: "Hospitals and emergency rooms", icon: "health", query: "hospital", tags: [["amenity", "hospital"], ["healthcare", "hospital"], ["emergency", "yes"]] },
  supplies: { label: "School supplies", icon: "book", query: "office supplies", tags: [["shop", "stationery"], ["shop", "books"], ["shop", "variety_store"], ["shop", "department_store"]] },
  // Going out ("movie theater", "bowling", "things to do"):
  movies:   { label: "Movie theaters", icon: "play", query: "cinema", tags: [["amenity", "cinema"]] },
  theater:  { label: "Theaters", icon: "star", query: "theatre", tags: [["amenity", "theatre"], ["amenity", "cinema"], ["amenity", "arts_centre"]] },
  fun:      { label: "Things to do", icon: "sparkle", query: "entertainment", tags: [["amenity", "cinema"], ["leisure", "bowling_alley"], ["leisure", "amusement_arcade"], ["leisure", "escape_game"],
              ["leisure", "trampoline_park"], ["leisure", "miniature_golf"], ["leisure", "water_park"], ["tourism", "theme_park"], ["sport", "karting"], ["leisure", "ice_rink"]] },
  bowling:  { label: "Bowling", icon: "sports", query: "bowling alley", tags: [["leisure", "bowling_alley"], ["sport", "10pin"]] },
  arcade:   { label: "Arcades and games", icon: "sports", query: "arcade", tags: [["leisure", "amusement_arcade"], ["leisure", "escape_game"], ["leisure", "trampoline_park"], ["sport", "karting"]] },
  golf:     { label: "Golf", icon: "sports", query: "golf", tags: [["leisure", "golf_course"], ["leisure", "miniature_golf"], ["golf", "driving_range"]] },
  museum:   { label: "Museums and galleries", icon: "building", query: "museum", tags: [["tourism", "museum"], ["tourism", "gallery"], ["amenity", "arts_centre"]] },
  mall:     { label: "Shopping", icon: "tag", query: "mall", tags: [["shop", "mall"], ["shop", "department_store"]] },
  outdoors: { label: "Parks and trails", icon: "sun", query: "park", tags: [["leisure", "park"], ["leisure", "nature_reserve"], ["leisure", "dog_park"], ["highway", "trailhead"]] },
  music:    { label: "Live music and clubs", icon: "events", query: "music venue", tags: [["amenity", "music_venue"], ["amenity", "nightclub"]] },
  stadium:  { label: "Stadiums and arenas", icon: "trophy", query: "stadium", tags: [["leisure", "stadium"], ["building", "stadium"]] },
  worship:  { label: "Places of worship", icon: "building", query: "church", tags: [["amenity", "place_of_worship"]] }
};

/**
 * What people type, mapped to a category: "coffee", "starbucks near me", "fitness",
 * "where can I eat", "fast food", "textbooks"... Anything else is searched by name.
 */
const INTENTS = [
  ["coffee", "coffee coffees cafe cafes café latte espresso cappuccino coffee shop coffee shops"],
  ["food", "food foods eat eating restaurant restaurants dining dine lunch dinner meal meals fast food fastfood takeout take out drive thru drive through hungry snack snacks grub dining hall cafeteria food court"],
  ["breakfast", "breakfast brunch pancakes waffles"],
  ["pizza", "pizza pizzas"],
  ["burgers", "burger burgers hamburger hamburgers"],
  ["chicken", "chicken wings chicken tenders"],
  ["mexican", "mexican tacos taco burrito burritos tex mex"],
  ["sandwich", "sandwich sandwiches subs sub deli"],
  ["asian", "asian chinese sushi japanese thai pho ramen korean indian vietnamese hibachi"],
  ["bbq", "bbq barbecue barbeque"],
  ["dessert", "dessert desserts ice cream froyo frozen yogurt sweets candy cake"],
  ["bakery", "bakery bakeries donut donuts doughnut doughnuts bagel bagels pastry"],
  ["drinks", "smoothie smoothies boba bubble tea juice tea"],
  ["gym", "gym gyms fitness fitness center workout work out exercise weights weight room rec rec center recreation recreation center wellness center crossfit yoga"],
  ["library", "library libraries study study spot study spots quiet place study room study rooms"],
  ["parking", "parking park parking lot parking lots lot lots garage parking garage parking deck deck where to park visitor parking"],
  ["atm", "atm atms cash bank banks money withdraw"],
  ["books", "bookstore bookstores books textbook textbooks book store"],
  ["pharmacy", "pharmacy pharmacies drugstore drug store medicine prescription prescriptions"],
  ["health", "health clinic doctor doctors hospital urgent care health center student health medical er emergency room"],
  ["police", "police campus police security public safety"],
  ["grocery", "grocery groceries supermarket supermarkets grocery store convenience store corner store"],
  ["gas", "gas gas station gas stations fuel"],
  ["charging", "ev charging charger chargers charging station ev"],
  ["hotel", "hotel hotels motel motels lodging place to stay inn"],
  ["restroom", "restroom restrooms bathroom bathrooms toilet toilets washroom"],
  ["water", "water water fountain water fountains drinking water bottle filler"],
  ["bus", "bus buses bus stop bus stops shuttle shuttles transit"],
  ["bikes", "bike bikes bicycle bike rack bike racks bike rental bike share bike shop scooter scooters"],
  ["print", "print printing printer printers copy copies print shop"],
  ["post", "post office mail mailbox shipping package packages"],
  ["laundry", "laundry laundromat dry cleaning dry cleaner"],
  ["bar", "bar bars pub pubs drinks nightlife brewery"],
  ["movies", "movie movies cinema cinemas movie theater movie theaters movie theatre movie theatres imax"],
  ["theater", "theater theaters theatre theatres playhouse plays musicals"],
  ["fun", "fun entertainment activities things to do"],
  ["bowling", "bowling bowling alley"],
  ["arcade", "arcade arcades escape room escape rooms trampoline park go karts gokarts laser tag"],
  ["golf", "golf mini golf putt putt driving range"],
  ["museum", "museum museums gallery galleries art art museum exhibit exhibits"],
  ["mall", "mall malls shopping outlet outlets shopping center"],
  ["outdoors", "parks trail trails hiking hike nature dog park playground picnic"],
  ["music", "live music concert concerts nightclub nightclubs dancing music venue"],
  ["stadium", "stadium stadiums arena arenas"],
  ["worship", "church churches mosque mosques synagogue synagogues temple temples worship chapel place of worship"]
];
const FILLER = new Set("a an the near me nearby nearest closest close around on off in at by campus best good great cheap open now find where wheres where's is are some any place places spot spots i want need get to for of can go somewhere".split(" "));
const singular = w => (w.length > 4 && w.endsWith("ies") ? w.slice(0, -3) + "y" : w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const INTENT_PHRASES = new Map();
// Words that only mean something as part of a longer phrase ("food court", "bus stop", "Lee Hall").
const NOT_ALONE = new Set(("court drive thru through take out hall tim horton dutch bro shop room work lot garage deck where to park store station stop center " +
  "student office fast ice cream frozen bubble place stay care urgent emergency public safety campus corner convenience bottle filler drinking fil a raising " +
  "jersey jimmy papa little five guy mike john caesar house rental share rack repair dry cleaning cleaner weight tex quiet spot visitor caribou peet " +
  "chick wendy sonic subway target walmart kroger ups er live go kart laser tag escape trampoline mini putt driving range thing activity dog outlet exhibit").split(" "));
for (const [key, list] of INTENTS) {
  for (const word of list.split(" ").map(singular)) if (!NOT_ALONE.has(word)) INTENT_PHRASES.set(word, key);
}
for (const [key, phrases] of Object.entries({
  food: ["fast food", "drive thru", "drive through", "take out", "dining hall", "food court", "where to eat", "something to eat", "place to eat"], coffee: ["coffee shop"],
  chicken: ["chicken tender"], mexican: ["tex mex"], dessert: ["ice cream", "frozen yogurt"], drinks: ["bubble tea"],
  gym: ["fitness center", "work out", "weight room", "rec center", "recreation center", "wellness center"], library: ["study spot", "quiet place", "study room"],
  parking: ["parking lot", "parking garage", "parking deck", "where to park", "visitor parking"], books: ["book store"], pharmacy: ["drug store"],
  health: ["urgent care", "health center", "student health", "emergency room"], police: ["campus police", "public safety"],
  grocery: ["grocery store", "convenience store", "corner store"], gas: ["gas station", "fuel", "gas", "petrol"], charging: ["ev charging", "charging station"], hotel: ["place to stay"],
  water: ["water fountain", "drinking water", "bottle filler"], bus: ["bus stop"], bikes: ["bike rack", "bike rental", "bike share", "bike shop"],
  print: ["print shop"], post: ["post office"], laundry: ["dry cleaning", "dry cleaner"],
  movies: ["movie theater", "movie theatre", "movie house"], bowling: ["bowling alley"], arcade: ["escape room", "trampoline park", "go kart", "go cart", "laser tag"],
  fun: ["thing to do", "fun thing to do", "something to do", "something fun", "hang out", "date night", "date idea"], golf: ["mini golf", "putt putt", "driving range"],
  museum: ["art museum", "art gallery"], mall: ["shopping center", "shopping mall"], outdoors: ["dog park", "hiking trail", "nature trail", "walking trail", "city park"],
  music: ["live music", "music venue", "night club"], worship: ["place of worship"]
})) for (const p of phrases) INTENT_PHRASES.set(p.split(" ").map(singular).join(" "), key);

/**
 * Menu items and everyday things to buy. Two kinds:
 *  - words that just mean an existing category ("cold brew" is coffee, "nachos" is Mexican);
 *  - items that become a small category of their own: the kinds of places that usually have it, plus
 *    chains known for it ("lemonade": chicken places, Chick-fil-A, Raising Cane's, Sonic...). These show
 *    "Places that usually have lemonade", since menus change and OpenStreetMap doesn't list them.
 * A word a campus teaches on places-admin.html wins over these.
 */
const SAME_AS = {
  coffee: "iced coffee, cold brew, frappe, frappuccino, mocha, macchiato, americano, matcha, chai, hot chocolate, cocoa, cappuccino, espresso",
  drinks: "milk tea, taro, thai tea, kombucha",
  mexican: "quesadilla, quesadillas, nacho, nachos, queso, chips and salsa, enchilada, enchiladas, fajita, fajitas, tamale, tamales, churro, churros",
  asian: "fried rice, noodle, noodles, dumpling, dumplings, lo mein, orange chicken, teriyaki, poke, poke bowl, bento, curry, dim sum, egg roll, egg rolls, bibimbap, udon",
  chicken: "chicken sandwich, chicken sandwiches, fried chicken, chicken strips, chicken fingers",
  breakfast: "biscuit, biscuits, grits, eggs, omelet, omelette, hash browns, breakfast sandwich, french toast, chicken biscuit",
  bakery: "cupcake, cupcakes, pie, pies, cinnamon roll, cinnamon rolls, croissant, croissants, muffin, muffins, kolache, kolaches",
  dessert: "gelato, frozen custard, popsicle, sundae, banana split, cheesecake",
  bar: "beer, wine, cocktail, cocktails, margarita, margaritas",
  post: "stamp, stamps, envelope, envelopes, mail a letter, ship a package",
  pizza: "calzone, calzones, garlic knots",
  burgers: "cheeseburger, cheeseburgers, sliders",
  bbq: "brisket, pulled pork, ribs",
  grocery: "ice, bag of ice"
};
// [phrases, what it is (shown), kinds of places, chains known for it, extra OpenStreetMap tags, "have" or "sell"]
const MENU = [
  ["lemonade, lemonades, frozen lemonade, pink lemonade", "lemonade", ["chicken"], "chick.?fil|raising cane|sonic|chicken salad chick|panera"],
  ["sweet tea, iced tea", "sweet tea", ["chicken", "bbq"], "chick.?fil|zaxby|raising cane|bojangle|popeyes|mcdonald|sonic|waffle house|church.?s chicken"],
  ["milkshake, milkshakes, shake, shakes, malt, malts", "milkshakes", ["burgers", "dessert"], "chick.?fil|sonic|mcdonald|steak.?n.?shake|five guys|cook.?out|whataburger|freddy|culver|shake shack|dairy queen"],
  ["slushie, slushies, slushy, slush, icee", "slushies", [], "sonic|7.?eleven|circle k|dairy queen|icee"],
  ["soda, sodas, pop, coke, soft drink, soft drinks, energy drink, energy drinks, gatorade", "drinks", ["grocery"], "", [], "sell"],
  ["acai, acai bowl, acai bowls, protein shake, protein shakes", "açaí bowls and protein shakes", ["drinks"], "smoothie king|tropical smoothie|playa bowl|nekter|clean juice|robeks|jamba"],
  ["fries, french fries, nugget, nuggets, chicken nuggets", "fries and nuggets", ["burgers", "chicken"], "mcdonald|wendy|burger king|chick.?fil|sonic|five guys|cook.?out"],
  ["salad, salads", "salads", ["sandwich"], "chick.?fil|panera|salata|sweetgreen|chopt|mcalister|newk|zoe.?s|chicken salad chick|jason.?s deli|saladworks", [["cuisine", "~salad"]]],
  ["soup, soups", "soup", ["sandwich"], "panera|mcalister|newk|zoe.?s|jason.?s deli", [[["amenity", EAT], ["cuisine", "~soup|ramen|pho"]]]],
  ["wrap, wraps", "wraps", ["sandwich"], "tropical smoothie|chick.?fil|panera|zoe.?s"],
  ["pasta, spaghetti, lasagna, alfredo, italian, italian food", "pasta", [], "olive garden|fazoli|noodles &|carrabba|macaroni grill", [[["amenity", EAT], ["cuisine", "~italian|pasta"]]]],
  ["steak, steaks, steakhouse, steak house", "steak", [], "texas roadhouse|outback|longhorn|logan.?s|ruth.?s chris|steak", [[["amenity", EAT], ["cuisine", "~steak"]]]],
  ["seafood, shrimp, fish, crawfish, catfish, oyster, oysters, crab, crab legs, fish and chips", "seafood", [], "red lobster|captain d|long john|boil|crab|oyster|seafood|catfish", [[["amenity", EAT], ["cuisine", "~seafood|fish|crawfish|oyster|cajun"]]]],
  ["hot dog, hot dogs, corn dog, corn dogs", "hot dogs", [], "sonic|portillo|nathan.?s|wienerschnitzel|hot dog", [[["amenity", EAT], ["cuisine", "~hot_dog"]]]],
  ["gyro, gyros, falafel, hummus, shawarma, kebab, kebabs, mediterranean, greek food", "Mediterranean food", [], "zoe.?s|cava|garbanzo|pita|halal guys|greek", [[["amenity", EAT], ["cuisine", "~mediterranean|greek|kebab|lebanese|middle_eastern|turkish|falafel"]]]],
  ["pretzel, pretzels", "pretzels", ["bakery"], "auntie anne|wetzel"],
  ["cookie, cookies", "cookies", ["bakery", "dessert"], "crumbl|insomnia|great american cookie|tiff.?s treats|cookie"],
  ["shaved ice, snow cone, snow cones, snowball, sno ball, sno cone, italian ice", "shaved ice", ["dessert"], "sno|snow|shaved|kona ice|bahama buck|rita.?s"],
  ["vegan, vegan food, plant based", "vegan options", [], "", [[["amenity", EAT], ["diet:vegan", "~yes|only"]]], "offer"],
  ["vegetarian, vegetarian food", "vegetarian options", [], "", [[["amenity", EAT], ["diet:vegetarian", "~yes|only"]], [["amenity", EAT], ["diet:vegan", "~yes|only"]]], "offer"],
  ["gluten free", "gluten-free options", [], "", [[["amenity", EAT], ["diet:gluten_free", "~yes|only"]]], "offer"],
  ["halal, halal food", "halal food", [], "halal", [[["amenity", EAT], ["diet:halal", "~yes|only"]]], "offer"],
  ["kosher, kosher food", "kosher food", [], "", [[["amenity", EAT], ["diet:kosher", "~yes|only"]]], "offer"],
  ["phone charger, phone chargers, charging cable, charging cord, laptop charger, headphones, earbuds, airpods", "chargers and headphones", ["devices", "supplies"], "best buy|target|walmart|cvs|walgreens", [], "sell"],
  ["umbrella, umbrellas, poncho, rain jacket", "umbrellas", ["supplies"], "walgreens|cvs|target|walmart|dollar", [], "sell"],
  ["toothbrush, toothpaste, deodorant, shampoo, toiletries, razor, razors, lotion, sunscreen, soap", "toiletries", ["pharmacy", "grocery"], "", [], "sell"],
  ["battery, batteries", "batteries", ["grocery", "supplies"], "walgreens|cvs|dollar", [], "sell"],
  ["scantron, scantrons, blue book, bluebook, blue books, pencil, pencils, pen, pens, notebook, notebooks, binder, binders, calculator, graph paper, index cards, highlighter, highlighters, printer paper", "school supplies", ["supplies"], "", [], "sell"],
  ["cap and gown, graduation gown, graduation cap, school shirt, hoodie, hoodies, merch, apparel, spirit wear, tshirt, t shirt", "campus gear", ["books"], "", [["shop", "clothes"]], "sell"],
  ["flower, flowers, bouquet", "flowers", ["grocery"], "", [["shop", "florist"]], "sell"],
  ["birthday card, card, cards, gift, gifts, balloon, balloons, party supplies", "cards and gifts", ["pharmacy"], "dollar|party city|target|walmart", [["shop", "gift"], ["shop", "party"]], "sell"],
  ["clothes, clothing, shirt, shirts, jeans", "clothes", [], "target|walmart|ross|tj maxx|old navy", [["shop", "clothes"], ["shop", "department_store"]], "sell"],
  ["shoe, shoes, sneakers", "shoes", [], "", [["shop", "shoes"], ["shop", "sports"]], "sell"]
];
const MENU_ICONS = { sell: "building", offer: "food", have: "food" };
for (const [phrases, what, kinds, chains = "", extra = [], verb = "have"] of MENU) {
  const key = `menu-${what.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "")}`;
  const tags = [...kinds.flatMap(k => CATEGORIES[k].tags), ...extra, ...(chains ? [["name", `~${chains}`], ["brand", `~${chains}`]] : [])];
  CATEGORIES[key] = {
    label: what.charAt(0).toUpperCase() + what.slice(1), icon: verb === "sell" ? MENU_ICONS.sell : "food",
    query: phrases.split(",")[0].trim(), tags, menu: true,
    reason: verb === "sell" ? `Places that usually sell ${what}` : verb === "offer" ? `Places with ${what}` : `Places that usually have ${what}`
  };
  for (const p of phrases.split(",")) { const k = p.trim().split(" ").map(singular).join(" "); if (k && !INTENT_PHRASES.has(k)) INTENT_PHRASES.set(k, key); }
}
for (const [key, phrases] of Object.entries(SAME_AS)) {
  for (const p of phrases.split(",")) { const k = p.trim().split(" ").map(singular).join(" "); if (k && !INTENT_PHRASES.has(k)) INTENT_PHRASES.set(k, key); }
}

/**
 * Problems people type, mapped to what helps: [category, reason shown to them, phrases].
 * "headache" finds pharmacies, "flat tire" finds tire shops, "locked out" finds locksmiths.
 */
const NEEDS = [
  ["pharmacy", "For quick relief, here are pharmacies", "headache, migraine, fever, cold, flu, cough, coughing, sore throat, sinus, allergy, allergies, sneezing, runny nose, stuffy nose, congestion, nausea, nauseous, upset stomach, stomach ache, stomachache, diarrhea, heartburn, cramps, period, tampons, pads, pain reliever, painkillers, advil, tylenol, ibuprofen, motrin, aleve, aspirin, cold medicine, flu medicine, sunburn, rash, bug bite, bee sting, band aid, bandaid, bandage, bandages, first aid, contacts, contact solution, condoms, plan b, pregnancy test, hangover"],
  ["health", "Clinics and urgent care nearby", "sprain, sprained, sprained ankle, sprained wrist, twisted ankle, injury, injured, stitches, cut myself, ear infection, pink eye, strep, strep throat, covid test, flu shot, vaccine, vaccination, std test, sti test, physical exam, checkup, check up, sick, feel sick, feeling sick, doctors note, sick note"],
  ["car", "Tire and auto repair nearby", "flat tire, flat tyre, flat, tire, tires, tyre, popped tire, low tire pressure, tire pressure, tire repair, car repair, car trouble, car broke down, broke down, car wont start, wont start, check engine, check engine light, engine light, oil change, dead battery, car battery, jump start, mechanic, brakes, brake pads, auto repair, auto parts, car parts, windshield, wiper blades, tow, towing"],
  ["bikes", "Bike shops and repair stations", "flat bike tire, bike tire, bike repair, bike chain, broken bike, bike pump, bicycle repair"],
  ["gas", "Gas stations nearby", "low on gas, out of gas, need gas, empty tank, gas light, fill up"],
  ["locksmith", "Locksmiths nearby", "locked out, locked my keys, lost my keys, lost keys, lost my key, key copy, copy a key, spare key"],
  ["devices", "Phone and computer repair nearby", "cracked screen, broken screen, broken phone, phone repair, screen repair, phone broke, laptop repair, broken laptop, computer repair, laptop broke, charger, phone charger, laptop charger, water damage"],
  ["hair", "Barbers and salons nearby", "haircut, hair cut, barber, barbershop, barber shop, hair salon, salon, braids, lineup, line up, shave, nails, nail salon, manicure"],
  ["pharmacy", "Pharmacies nearby", "condom, condoms, plan b, morning after pill, emergency contraception, birth control, contraception, pregnancy test"],
  ["health", "Clinics nearby", "std test, std testing, sti test, sti testing, hiv test, hiv testing, sexual health, sexual health clinic, gynecologist, gyno, obgyn, ob gyn, womens health"],
  ["dentist", "Dentists nearby", "toothache, tooth ache, tooth pain, chipped tooth, broken tooth, dentist, cavity"],
  ["vet", "Vets nearby", "vet, veterinarian, sick dog, sick cat, sick pet"],
  ["tailor", "Tailors and shoe repair nearby", "hem, hemming, alterations, broken zipper, zipper, tailor, shoe repair, broken heel"],
  ["coffee", "Coffee to keep you going", "tired, sleepy, exhausted, need caffeine, caffeine, all nighter, wake me up"],
  ["food", "Food nearby", "hungry, starving, famished, munchies, craving"],
  ["drinks", "Drinks nearby", "thirsty"],
  ["library", "Quiet places to study", "need to study, study session, cram, cramming, finals week"],
  ["print", "Places to print", "print my paper, print an essay, print essay, print paper, print homework, need to print"],
  ["post", "Places to ship and mail", "ship a package, send a package, mail a letter, return a package"],
  ["grocery", "Stores for everyday things", "toilet paper, paper towels, shampoo, toothpaste, toiletries, dorm supplies, snacks for my dorm"],
  ["supplies", "School supplies nearby", "school supplies, notebook, notebooks, pens, pencils, binder, binders, calculator, graphing calculator, scantron, blue book"],
  ["atm", "ATMs and banks nearby", "need cash, need money, get cash"],
  ["hotel", "Places to stay nearby", "parents visiting, family visiting, place for my parents"],
];
// Words that could mean an emergency: a call 911 card, plus hospitals.
const EMERGENCY_PHRASES = ["chest pain", "heart attack", "cant breathe", "trouble breathing", "not breathing", "overdose", "overdosed", "heavy bleeding",
  "bleeding badly", "seizure", "unconscious", "passed out", "fainted", "stroke", "allergic reaction", "anaphylaxis", "poisoned", "poisoning", "car accident",
  "car crash", "emergency", "911", "assaulted", "assault", "attacked", "being followed", "someone following me", "on fire", "house fire", "theres a fire"];
// Sexual assault: a caring card with the national hotline, and hospitals (they can do an exam and keep evidence).
const ASSAULT_PHRASES = ["sexual assault", "sexually assaulted", "rape", "raped", "rape crisis", "date rape", "drugged", "i was drugged", "roofied",
  "molested", "sexual violence"];
// Words about not feeling safe with yourself: a caring card with the 988 Lifeline, no map search.
const CRISIS_PHRASES = ["suicide", "suicidal", "kill myself", "want to die", "end my life", "self harm", "hurt myself", "cutting myself", "dont want to live", "no reason to live", "wanna die", "want to be dead"];
// Words about stress and mental health: a support card plus campus health and nearby clinics.
const SUPPORT_PHRASES = ["stressed", "stress", "anxious", "anxiety", "panic attack", "depressed", "depression", "lonely", "overwhelmed", "cant cope",
  "mental health", "counseling", "counselor", "counselling", "therapist", "therapy", "someone to talk to", "homesick", "burnt out", "burned out"];

const clean = q => String(q).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
// Longest phrases first: "flat bike tire" before "flat tire" before "tire".
const NEED_PHRASES = NEEDS.flatMap(([key, reason, list]) => list.split(",").map(p => ({ phrase: clean(p), key, reason })).filter(n => n.phrase))
  .sort((a, b) => b.phrase.length - a.phrase.length);
const containsPhrase = (text, phrase) => (" " + text + " ").includes(" " + phrase + " ");

/**
 * What a search means. Returns { key, reason, alert } where key is a category (or null),
 * reason is a short line to show, and alert is "emergency", "crisis", "support" or null.
 */
// Swear words people add when upset ("I want to f***ing die") are skipped so help is still found.
const INTENSIFIERS = /\b(?:fucking|fuckin|fking|freaking|freakin|frickin|effing|friggin|damn|goddamn|really|so|just)\b ?/g;

export function understand(query) {
  const text = clean(query).replace(INTENSIFIERS, "").trim();
  if (!text) return null;
  if (CRISIS_PHRASES.some(p => containsPhrase(text, clean(p)))) return { key: null, reason: null, alert: "crisis" };
  if (ASSAULT_PHRASES.some(p => containsPhrase(text, clean(p)))) return { key: "hospital", reason: "Hospitals nearby", alert: "assault" };
  if (EMERGENCY_PHRASES.some(p => containsPhrase(text, clean(p)))) return { key: "hospital", reason: "Hospitals and emergency rooms nearby", alert: "emergency" };
  if (SUPPORT_PHRASES.some(p => containsPhrase(text, clean(p)))) return { key: "health", reason: "Campus health and nearby clinics", alert: "support" };
  const key = intentFor(query);
  if (key) return { key, reason: CATEGORIES[key]?.reason || null, alert: null };
  // A problem described in a sentence: "I have a headache", "got a flat tire on the way".
  const words = text.split(" ");
  if (words.length > 10) return null;
  const hit = NEED_PHRASES.find(n => containsPhrase(text, n.phrase));
  return hit ? { key: hit.key, reason: hit.reason, alert: null } : null;
}

/** The category a typed search means, or null to search by name. */
export function intentFor(query) {
  const raw = String(query).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/['’]/g, "").replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/).filter(Boolean);
  const words = raw.map(singular);
  if (INTENT_PHRASES.has(words.join(" "))) return INTENT_PHRASES.get(words.join(" "));
  const meaningful = raw.filter(w => !FILLER.has(w)).map(singular);
  if (!meaningful.length || meaningful.length > 4) return null;
  const phrase = meaningful.join(" ");
  if (INTENT_PHRASES.has(phrase)) return INTENT_PHRASES.get(phrase);
  // One known word with a modifier ("cheap pizza", "late night food", "24 hour gym").
  const MODIFIERS = new Set("late night 24 hour hours cheap quick fast healthy local student free fresh hot".split(" "));
  const rest = meaningful.filter(w => !MODIFIERS.has(w));
  if (rest.length && rest.length <= 3 && INTENT_PHRASES.has(rest.join(" "))) return INTENT_PHRASES.get(rest.join(" "));
  return null;
}

export const QUICK_CATEGORIES = ["library", "coffee", "food", "parking", "gas", "atm", "books", "pharmacy", "gym"];

// MARK: - Providers

function placeName(props) {
  if (props.name) return props.name;
  const street = [props.housenumber, props.street].filter(Boolean).join(" ");
  return street || null;
}

function photonAddress(props) {
  const line = [[props.housenumber, props.street].filter(Boolean).join(" "), props.city].filter(Boolean).join(", ");
  return line || null;
}

/** Photon (OpenStreetMap search by name). `tags` narrows to a category, e.g. [["amenity", "cafe"]]. */
async function photonSearch(config, { query, region, signal, tags = [] }) {
  const params = new URLSearchParams({
    q: query,
    lat: region.center.lat.toFixed(6),
    lon: region.center.lng.toFixed(6),
    bbox: bboxOf(region).map(n => n.toFixed(6)).join(","),
    limit: "25",
    lang: "en"
  });
  tags.forEach(([k, v]) => params.append("osm_tag", `${k}:${v}`));
  const attempt = withTimeout(signal, 10000);
  let response;
  try {
    response = await fetch(`${config.photonURL}?${params}`, { signal: attempt.signal });
  } finally {
    attempt.done();
  }
  if (!response.ok) throw new Error(`Search failed (${response.status})`);
  const json = await response.json();
  return (json.features || []).map(feature => {
    const props = feature.properties || {};
    const [lng, lat] = feature.geometry?.coordinates || [];
    return {
      id: `${props.osm_type || "x"}${props.osm_id || `${lat},${lng}`}`,
      name: tidyName(placeName(props)),
      address: photonAddress(props),
      kind: props.osm_value ? props.osm_value.replace(/_/g, " ") : null,
      adult: isAdultPlace({ osmKey: props.osm_key, osmValue: props.osm_value }) || undefined,
      osm: props.osm_type && props.osm_id ? { type: props.osm_type, id: props.osm_id } : null,
      lat, lng
    };
  }).filter(item => item.name && Number.isFinite(item.lat) && Number.isFinite(item.lng));
}

const KIND_LABELS = {
  parking: "Parking", atm: "ATM", bank: "Bank", cafe: "Cafe", restaurant: "Restaurant",
  fast_food: "Fast food", food_court: "Food court", library: "Library", books: "Bookstore",
  pharmacy: "Pharmacy", fitness_centre: "Gym", sports_centre: "Sports center",
  police: "Police", hospital: "Hospital", clinic: "Clinic", doctors: "Doctor",
  phone: "Emergency phone", defibrillator: "AED", bus_stop: "Bus stop", bicycle_parking: "Bike rack",
  toilets: "Restroom", drinking_water: "Water fountain",
  supermarket: "Grocery store", convenience: "Convenience store", greengrocer: "Grocer", fuel: "Gas station", charging_station: "EV charging",
  hotel: "Hotel", motel: "Motel", guest_house: "Guest house", copyshop: "Print shop", printer: "Printer", post_office: "Post office",
  parcel_locker: "Parcel locker", laundry: "Laundry", dry_cleaning: "Dry cleaner", bar: "Bar", pub: "Pub", ice_cream: "Ice cream",
  bakery: "Bakery", confectionery: "Sweets", pastry: "Pastry", coffee: "Coffee", chemist: "Drugstore", gym: "Gym",
  bicycle_rental: "Bike rental", bicycle: "Bike shop", bicycle_repair_station: "Bike repair", platform: "Bus stop",
  cinema: "Movie theater", theatre: "Theater", arts_centre: "Arts center", bowling_alley: "Bowling", amusement_arcade: "Arcade",
  escape_game: "Escape room", trampoline_park: "Trampoline park", miniature_golf: "Mini golf", golf_course: "Golf course",
  driving_range: "Driving range", water_park: "Water park", theme_park: "Theme park", ice_rink: "Ice rink", karting: "Go-karts",
  museum: "Museum", gallery: "Gallery", mall: "Mall", department_store: "Department store", park: "Park", nature_reserve: "Nature area",
  dog_park: "Dog park", trailhead: "Trailhead", music_venue: "Music venue", nightclub: "Nightclub", stadium: "Stadium", place_of_worship: "Place of worship"
};

/** An AbortSignal that fires on the caller's abort or after `ms`, whichever comes first. */
function withTimeout(parent, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
  const onAbort = () => controller.abort(parent.reason);
  parent?.addEventListener("abort", onAbort, { once: true });
  return {
    signal: controller.signal,
    abort: () => controller.abort(new DOMException("Not needed", "AbortError")),
    done: () => { clearTimeout(timer); parent?.removeEventListener("abort", onAbort); }
  };
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function overpassFetch(url, body, signal) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "data=" + encodeURIComponent(body),
    signal
  });
  if (!response.ok) throw new Error(`Overpass ${response.status} at ${new URL(url).host}`);
  const json = await response.json();
  if (json.remark && /runtime error|timed out/i.test(json.remark) && !(json.elements || []).length) {
    throw new Error(`Overpass busy at ${new URL(url).host}`);
  }
  return json;
}

/**
 * One Overpass query with "hedged" requests: ask the first server; if it
 * hasn't answered in 2.5 seconds (or fails), also ask the next one, and use
 * whichever answers first. The slower request is cancelled.
 */
async function overpassQuery(config, body, signal, { timeoutMs = 10000, hedgeMs = 2500 } = {}) {
  // GradWay's Worker first: it asks several Overpass servers from Cloudflare and keeps answers for hours,
  // so a phone on a busy network doesn't depend on reaching the public servers itself.
  const base = String(config.placeInfoURL || "").replace(/\/$/, "");
  if (base && body.length <= 3000 && typeof fetch !== "undefined") {
    const attempt = withTimeout(signal, Math.min(timeoutMs, 12000));
    try {
      const response = await fetch(`${base}/overpass?q=${encodeURIComponent(body)}`, { signal: attempt.signal });
      if (response.ok) {
        const json = await response.json();
        if (Array.isArray(json?.elements)) return json;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    } finally { attempt.done(); }
  }
  const servers = config.overpassURLs || [config.overpassURL].filter(Boolean);
  if (!servers.length) throw new Error("No Overpass server configured");
  const attempts = [];
  return new Promise((resolve, reject) => {
    let finished = false, failures = 0, started = 0, lastError;
    const finish = (fn, value) => {
      if (finished) return;
      finished = true;
      attempts.forEach(a => { a.abort(); a.done(); });
      fn(value);
    };
    const startNext = () => {
      if (finished || started >= servers.length) return;
      const url = servers[started++];
      const attempt = withTimeout(signal, timeoutMs);
      attempts.push(attempt);
      overpassFetch(url, body, attempt.signal)
        .then(json => finish(resolve, json))
        .catch(error => {
          if (signal?.aborted) return finish(reject, error);
          if (finished) return;
          lastError = error;
          console.warn("GradWay: Overpass server failed.", error?.message || error);
          if (++failures >= servers.length) finish(reject, lastError);
          else startNext(); // a failure moves on at once
        });
      // Hedge: if this one is slow, start the next server too.
      setTimeout(() => { if (!finished && started === servers.indexOf(url) + 1) startNext(); }, hedgeMs);
    };
    startNext();
  });
}

/** A selector is [key, value] or a list of them that must all fit. Values starting with "~" are patterns. */
const conditions = selector => (typeof selector[0] === "string" ? [selector] : selector);
const tagSelector = selector => conditions(selector)
  .map(([k, v]) => (v === "*" ? `["${k}"]` : v.startsWith("~") ? `["${k}"~"${v.slice(1).replace(/"/g, '\\"')}",i]` : `["${k}"="${v}"]`)).join("");
const patterns = new Map();
const matches = (tags, selector) => conditions(selector).every(([k, v]) => {
  if (tags[k] == null) return false;
  if (v === "*") return true;
  if (!v.startsWith("~")) return tags[k] === v;
  if (!patterns.has(v)) patterns.set(v, new RegExp(v.slice(1), "i"));
  return patterns.get(v).test(tags[k]);
});
/** The tag value that names what a place is (for its label): amenity, shop, leisure... */
const mainValue = tags => tags.amenity || tags.shop || tags.leisure || tags.tourism || tags.healthcare || tags.highway || tags.craft || null;

/** Phone, hours, website and a few useful facts from OpenStreetMap tags. */
export function infoFromTags(tags = {}) {
  const info = {
    phone: tags.phone || tags["contact:phone"] || null,
    hours: tags.opening_hours || null,
    website: tags.website || tags["contact:website"] || tags.url || null,
    cuisine: tags.cuisine ? tags.cuisine.split(";").map(c => c.replace(/_/g, " ")).join(", ") : null,
    wheelchair: tags.wheelchair || null,
    wifi: tags.internet_access === "wlan" || tags.internet_access === "yes" ? "yes" : null,
    fee: tags.fee || null,
    brand: tags.brand || null
  };
  const facts = placeFacts(tags);
  if (facts.length) info.facts = facts;
  const menu = tags["website:menu"] || tags["contact:menu"] || tags["menu:url"];
  if (menu && /^https?:\/\//i.test(menu)) info.menu = menu;
  return Object.values(info).some(v => (Array.isArray(v) ? v.length : Boolean(v))) ? info : null;
}

/** Short codes for what a place offers, from its tags: diets, takeout, payment, reservations.
 *  The app turns them into words ("Vegan options", "Takeout", "Contactless pay"). Kept short so the
 *  weekly places files stay small. */
export function placeFacts(tags = {}) {
  const yes = v => v === "yes" || v === "only";
  const facts = [];
  for (const [diet, code] of [["vegan", "vegan"], ["vegetarian", "vegetarian"], ["halal", "halal"], ["kosher", "kosher"], ["gluten_free", "gluten-free"]]) {
    const v = tags[`diet:${diet}`];
    if (yes(v)) facts.push(v === "only" && (diet === "vegan" || diet === "vegetarian") ? `${code}-only` : code);
  }
  if (facts.includes("vegan") && facts.includes("vegetarian")) facts.splice(facts.indexOf("vegetarian"), 1);
  if (yes(tags.takeaway)) facts.push("takeout");
  if (tags.delivery === "yes") facts.push("delivery");
  if (tags.drive_through === "yes") facts.push("drive-through");
  if (tags.outdoor_seating === "yes") facts.push("outdoor");
  const cards = ["payment:credit_cards", "payment:debit_cards", "payment:cards", "payment:visa", "payment:mastercard"].map(k => tags[k]);
  if (tags["payment:cash_only"] === "yes" || (tags["payment:cash"] === "yes" && cards.includes("no") && !cards.includes("yes"))) facts.push("cash-only");
  else {
    if (tags["payment:contactless"] === "yes" || tags.contactless === "yes") facts.push("contactless");
    if (tags["payment:apple_pay"] === "yes") facts.push("apple-pay");
    if (cards.includes("yes") && !facts.includes("contactless")) facts.push("cards");
  }
  if (tags.reservation === "required") facts.push("reserve-required");
  else if (["yes", "recommended"].includes(tags.reservation)) facts.push("reserve");
  return facts;
}

/** A more specific label for unnamed parking: "Parking garage", "Permit parking", ... */
/** "Coffee shop", "Fast food", "Pizza"... from a place's tags. */
function kindFor(tags, fallback) {
  const value = mainValue(tags);
  const cuisine = String(tags.cuisine || "").split(";")[0];
  if (value === "fast_food" && /coffee|donut/.test(cuisine)) return "Coffee and donuts";
  if ((value === "fast_food" || value === "restaurant") && cuisine && CUISINE_LABELS[cuisine]) return CUISINE_LABELS[cuisine];
  return KIND_LABELS[value] || fallback;
}
const CUISINE_LABELS = { pizza: "Pizza", burger: "Burgers", chicken: "Chicken", mexican: "Mexican", sandwich: "Sandwiches", sushi: "Sushi", chinese: "Chinese",
  japanese: "Japanese", thai: "Thai", indian: "Indian", bbq: "Barbecue", barbecue: "Barbecue", coffee_shop: "Coffee shop", ice_cream: "Ice cream", italian: "Italian",
  american: "American", seafood: "Seafood", breakfast: "Breakfast", donut: "Donuts", bagel: "Bagels", wings: "Wings", vietnamese: "Vietnamese", korean: "Korean", tex_mex: "Tex-Mex" };

function refineKind(kind, tags) {
  if (tags.amenity !== "parking") return kind;
  if (tags.parking === "multi-storey") return "Parking garage";
  if (tags.parking === "underground") return "Underground parking";
  if (["permit", "private", "customers"].includes(tags.access)) return tags.access === "customers" ? "Customer parking" : "Permit parking";
  return kind;
}

function elementToPlace(el, kind) {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  const tags = el.tags || {};
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  const label = refineKind(kind, tags);
  const unnamed = !tags.name && !tags.ref;
  return {
    id: `${el.type}${el.id}`,
    name: tidyName(tags.name) || (tags.ref ? `${label} ${tags.ref}` : tags.operator ? `${label} · ${tags.operator}` : street ? `${label} · ${tags["addr:street"]}` : label),
    address: street || null,
    kind: label,
    unnamed,
    adult: isAdultPlace({ tags }) || undefined,
    info: infoFromTags(tags),
    osm: { type: el.type, id: el.id },
    lat, lng
  };
}

/**
 * Unnamed places (most parking lots, many bus stops) are named after the
 * closest named campus building within about 250 m: "Parking · near Lee Hall".
 */
export function nameUnnamed(items, landmarks) {
  if (!landmarks?.length) return items;
  return items.map(item => {
    if (!item.unnamed || item.near) return item;
    let best = null, bestMeters = 250;
    for (const l of landmarks) {
      if (Math.abs(l.lat - item.lat) > 0.004 || Math.abs(l.lng - item.lng) > 0.005) continue;
      const m = distanceMeters(item, l);
      if (m < bestMeters) { best = l; bestMeters = m; }
    }
    return best ? { ...item, near: best.name, name: `${item.kind} · near ${best.name}` } : item;
  });
}

const OSM_TYPES = { N: "node", W: "way", R: "relation", node: "node", way: "way", relation: "relation" };

/**
 * Business details for a place found by name (Photon doesn't return phone or
 * hours): asked of GradWay's Worker first, which looks each place up once and keeps
 * it for a week for everyone; straight from Overpass if the Worker can't answer.
 * Kept on this device for a week too.
 */
export async function placeDetails(config, item, signal) {
  if (item.info !== undefined) return item.info || null;
  if (!item.osm && item.findByName) return detailsByName(config, item, signal);
  if (!item.osm) return null;
  const type = OSM_TYPES[item.osm.type];
  if (!type) return null;
  const key = `info.${type}${item.osm.id}`;
  const saved = cacheGet(key, 7 * 86_400_000);
  if (saved) return saved.info;
  const tags = await detailTags(config, signal, `osm=${type}/${Number(item.osm.id)}`,
    `[out:json][timeout:10];${type}(${Number(item.osm.id)});out tags;`);
  const info = infoFromTags(tags || undefined);
  cacheSet(key, { info });
  return info;
}

/** Hours and phone for a place known only by its name and spot (tapped on the map). */
async function detailsByName(config, item, signal) {
  const key = `info.name.${item.name}.${item.lat.toFixed(4)},${item.lng.toFixed(4)}`;
  const saved = cacheGet(key, 7 * 86_400_000);
  if (saved) return saved.info;
  const name = item.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const tags = await detailTags(config, signal,
    `name=${encodeURIComponent(item.name)}&lat=${item.lat.toFixed(6)}&lng=${item.lng.toFixed(6)}`,
    `[out:json][timeout:10];nwr(around:80,${item.lat.toFixed(6)},${item.lng.toFixed(6)})["name"="${name}"];out tags center 3;`);
  const info = infoFromTags(tags || undefined);
  if (tags) {
    const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
    if (street) item.address = [street, tags["addr:city"]].filter(Boolean).join(", ");
  }
  cacheSet(key, { info });
  return info;
}

/**
 * A place's OpenStreetMap tags (or null when none are listed). Throws only when nothing answered,
 * which the place card shows as "Couldn't load hours and phone right now".
 */
async function detailTags(config, signal, workerQuery, overpassBody) {
  const base = String(config.placeInfoURL || "").replace(/\/$/, "");
  let workerTried = false;
  if (base) {
    try {
      const attempt = withTimeout(signal, 15000);
      try {
        const response = await fetch(`${base}/place-info?${workerQuery}`, { signal: attempt.signal });
        if (response.ok) return (await response.json()).tags || null;
        workerTried = response.status === 502; // it already tried every Overpass server
      } finally { attempt.done(); }
    } catch (error) { if (signal?.aborted) throw error; }
  }
  // No Worker, or it couldn't answer: ask Overpass here, giving the busy servers longer and a second try
  // (one try when the Worker has just tried them all).
  let lastError;
  for (let round = 0; round < (workerTried ? 1 : 2); round++) {
    try {
      const json = await overpassQuery(config, overpassBody, signal, { timeoutMs: 12000, hedgeMs: 2000 });
      return json.elements?.[0]?.tags || null;
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
  }
  throw lastError;
}

// MARK: - Building entrances
// Walking routes end at a door, not the middle of the building. Doors come from OpenStreetMap through
// GradWay's Worker (looked up once, kept a week for everyone), or straight from Overpass without it.

const OPEN_DOOR = /^(|main|secondary|entrance|home|staircase)$/;
function doorsFrom(elements = []) {
  return elements.filter(e => e.type === "node" && Number.isFinite(e.lat) && Number.isFinite(e.lon)).map(e => ({ t: e.tags || {}, lat: e.lat, lng: e.lon }))
    .filter(({ t }) => OPEN_DOOR.test(t.entrance === "yes" ? "" : t.entrance || "") && !/^(private|no|delivery)$/.test(t.access || ""))
    .map(({ t, lat, lng }) => ({ lat, lng, main: t.entrance === "main" || undefined, name: t.name || (t.ref ? `Entrance ${t.ref}` : undefined),
      wheelchair: /^(yes|designated|limited)$/.test(t.wheelchair || "") ? t.wheelchair : t.wheelchair === "no" ? "no" : undefined,
      automatic: t.automatic_door === "yes" || t.door === "automatic" || undefined }));
}

/** A building's public doors (maybe none). Never throws: no doors just means the route ends where it always did. */
export async function buildingEntrances(config, item, signal) {
  let type = item.osm ? OSM_TYPES[item.osm.type] : null;
  // A shop mapped as a point (a Walmart pin) sits inside a building: find that building's doors by position.
  if (type === "node") type = null;
  const where = type ? `osm=${type}/${Number(item.osm.id)}` : `lat=${item.lat.toFixed(6)}&lng=${item.lng.toFixed(6)}`;
  const key = `doors.${where}`;
  const saved = cacheGet(key, 7 * 86_400_000);
  if (saved) return saved;
  let doors = null;
  const base = String(config.placeInfoURL || "").replace(/\/$/, "");
  if (base) {
    try {
      const attempt = withTimeout(signal, 8000);
      try {
        const response = await fetch(`${base}/entrances?${where}`, { signal: attempt.signal });
        if (response.ok) doors = (await response.json()).entrances || [];
      } finally { attempt.done(); }
    } catch { /* fall back below */ }
  }
  if (!doors) {
    const body = type === "way" ? `[out:json][timeout:10];way(${Number(item.osm.id)});node(w)[entrance];out;`
      : type === "relation" ? `[out:json][timeout:10];relation(${Number(item.osm.id)});way(r);node(w)[entrance];out;`
      : `[out:json][timeout:10];is_in(${item.lat.toFixed(6)},${item.lng.toFixed(6)})->.a;way(pivot.a)["building"];node(w)[entrance];out;`;
    try { doors = doorsFrom((await overpassQuery(config, body, signal, { timeoutMs: 8000, hedgeMs: 1500 })).elements); }
    catch { return []; } // unknown: not saved, so the next route tries again
  }
  // A building's doors are near it; anything far off is a different building with the same id trouble.
  doors = doors.filter(d => distanceMeters(d, item) < 250);
  cacheSet(key, doors);
  return doors;
}

/**
 * The door to walk to: the nearest one from where the walk starts. Step-free walks take a
 * wheelchair-accessible door when one is mapped. Returns null when there's nothing better than the building itself.
 */
export function chooseEntrance(doors, from, { stepFree = false } = {}) {
  if (!doors?.length || !from) return null;
  let pool = doors.filter(d => d.wheelchair !== "no" || !stepFree);
  let accessible = false;
  if (stepFree) {
    const marked = doors.filter(d => d.wheelchair === "yes" || d.wheelchair === "designated" || d.automatic);
    if (marked.length) { pool = marked; accessible = true; }
  }
  if (!pool.length) return null;
  const near = pool.map(d => ({ d, m: distanceMeters(from, d) })).sort((a, b) => a.m - b.m);
  // The main entrance wins a near tie (within 30 m): it's the door people expect.
  const main = near.find(x => x.d.main);
  const best = main && main.m - near[0].m < 30 ? main.d : near[0].d;
  const label = best.name ? best.name : best.main ? "the main entrance" : accessible ? "the accessible entrance" : "the nearest entrance";
  return { lat: best.lat, lng: best.lng, label, accessible, main: Boolean(best.main) };
}

/**
 * A building's site from OpenStreetMap, for drives: its outline, its public doors, and the biggest public parking
 * lot beside it. Looked up straight from OpenStreetMap (not from the map on screen, whose tiles near a far-off
 * place may not have loaded yet) and kept a week. Never throws: null means unknown, and the route goes to the pin.
 *   { outline: [[[lng, lat], ...]], doors: [...], lot: { lat, lng, ring } | null }
 */
export async function buildingSite(config, item, signal) {
  if (!item || !Number.isFinite(item.lat)) return null;
  const type = item.osm ? OSM_TYPES[item.osm.type] : null;
  const key = `site2.${type && type !== "node" ? `${type}/${Number(item.osm.id)}` : `${item.lat.toFixed(5)},${item.lng.toFixed(5)}`}`;
  const saved = cacheGet(key, 7 * 86_400_000);
  if (saved) return saved;
  const pick = type === "way" ? `way(${Number(item.osm.id)})["building"]->.b;`
    : `is_in(${item.lat.toFixed(6)},${item.lng.toFixed(6)})->.a;way(pivot.a)["building"]->.b;`;
  const body = `[out:json][timeout:12];${pick}.b out geom;node(w.b)[entrance];out;way(around.b:120)["amenity"="parking"];out geom tags;`;
  let json;
  try { json = await overpassQuery(config, body, signal, { timeoutMs: 8000, hedgeMs: 1500 }); }
  catch { return null; } // unknown: not saved, so the next route tries again
  const els = json.elements || [];
  const ringOf = el => (el.geometry || []).filter(p => Number.isFinite(p.lat)).map(p => [p.lon, p.lat]);
  const buildings = els.filter(e => e.type === "way" && e.tags?.building && e.geometry?.length > 3)
    .map(e => ringOf(e)).filter(r => r.length > 3);
  // The smallest building holding the pin is the store, not the shopping center around it.
  buildings.sort((a, b) => ringArea(a) - ringArea(b));
  const outline = buildings.length ? [buildings[0]] : null;
  const doors = doorsFrom(els);
  // Only a lot right beside the store counts as its own (within about 35 m of its walls): a lot across the road
  // is someone else's (a permit lot on a campus, a neighbor's).
  const lots = els.filter(e => e.type === "way" && e.tags?.amenity === "parking" && e.geometry?.length > 3
      && !/^(private|no|permit|employees|staff|delivery)$/.test(e.tags.access || "") && !/underground|rooftop/.test(e.tags.parking || ""))
    .map(e => ({ ring: ringOf(e) })).filter(l => l.ring.length > 3 && outline && ringGap(l.ring, outline[0]) < 35)
    .map(l => ({ ...l, area: ringArea(l.ring) })).sort((a, b) => b.area - a.area);
  const lot = lots[0] ? { ring: lots[0].ring } : null;
  const site = outline || doors.length ? { outline, doors, lot: outline ? lot : null } : null;
  cacheSet(key, site);
  return site;
}

/** Meters between two rings of [lng, lat] at their closest (0 if they touch); vertex-to-edge both ways, rough. */
function ringGap(a, b) {
  const k = Math.cos((a[0]?.[1] || 0) * Math.PI / 180) * 111320, ky = 110540;
  const toEdges = (p, ring) => {
    let best = Infinity;
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - p[0]) * k, ay = (ring[i - 1][1] - p[1]) * ky;
      const dx = (ring[i][0] - ring[i - 1][0]) * k, dy = (ring[i][1] - ring[i - 1][1]) * ky, len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(ax + dx * t, ay + dy * t));
    }
    return best;
  };
  let best = Infinity;
  for (const p of a) best = Math.min(best, toEdges(p, b));
  for (const p of b) best = Math.min(best, toEdges(p, a));
  return best;
}

/** Area of a ring of [lng, lat] in square meters (rough; for comparing sizes). */
function ringArea(ring) {
  const k = Math.cos((ring[0]?.[1] || 0) * Math.PI / 180) * 111320, ky = 110540;
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] * k) * (ring[i][1] * ky) - (ring[i][0] * k) * (ring[j][1] * ky);
  return Math.abs(a / 2);
}

/**
 * Where a drive should end: the main entrance when one is mapped (else the door nearest the start). Returns null
 * when no door is mapped; the caller then tries the building's parking lot or its near side.
 */
export function chooseDriveEntrance(doors, from) {
  if (!doors?.length || !from) return null;
  const pool = doors.filter(d => d.main).length ? doors.filter(d => d.main) : doors;
  const best = pool.map(d => ({ d, m: distanceMeters(from, d) })).sort((a, b) => a.m - b.m)[0].d;
  return { lat: best.lat, lng: best.lng, label: best.name || (best.main ? "the main entrance" : "the entrance"), main: Boolean(best.main) };
}

/** Overpass (OpenStreetMap places by category), for parking lots and other unnamed places. */
async function overpassSearch(config, { category, region, radiusMiles, signal }) {
  const area = radiusMiles
    ? `(around:${Math.round(radiusMiles * METERS_PER_MILE)},${region.center.lat.toFixed(6)},${region.center.lng.toFixed(6)})`
    : (() => { const [w, s, e, n] = bboxOf(region); return `(${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)})`; })();
  const selectors = category.tags.map(tag => `nwr${tagSelector(tag)}${area};`).join("");
  const body = `[out:json][timeout:15][maxsize:33554432];(${selectors});out center 150;`;
  const json = await overpassQuery(config, body, signal);
  return (json.elements || []).map(el => {
    const tags = el.tags || {};
    return elementToPlace(el, kindFor(tags, category.label));
  }).filter(item => Number.isFinite(item.lat) && Number.isFinite(item.lng));
}

/**
 * One entry per place. The same place often comes from two map sources (a building's outline and a pin
 * inside it, or the weekly file and a live search), a little apart: the same name within 150 m counts as
 * one, keeping the copy with more details (hours, phone) in the first one's place in the list.
 */
function dedupe(items) {
  const seen = new Set(), kept = [], byName = new Map();
  const norm = name => String(name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const detail = item => (item.info ? Object.values(item.info).filter(v => (Array.isArray(v) ? v.length : Boolean(v))).length : 0) + (item.kind && item.kind !== item.kind.toLowerCase() ? 0.5 : 0);
  for (const item of items) {
    if (item.adult || isAdultPlace({ name: item.name })) continue;
    const key = `${item.name.toLowerCase()}|${item.lat.toFixed(4)}|${item.lng.toFixed(4)}`;
    if (seen.has(key) || seen.has(item.id)) continue;
    seen.add(key); seen.add(item.id);
    const twins = byName.get(norm(item.name)) || [];
    const twin = twins.find(k => distanceMeters(kept[k], item) <= 150);
    if (twin !== undefined) {
      if (!kept[twin].sponsored && detail(item) > detail(kept[twin])) kept[twin] = item; // a sponsor's entry stays as it is
      continue;
    }
    byName.set(norm(item.name), [...twins, kept.length]);
    kept.push(item);
  }
  return kept;
}

// MARK: - Saved results (localStorage, wrapped so private browsing still works)

const CACHE_PREFIX = "gradway.cache.";
function cacheGet(key, maxAgeMs) {
  try {
    const entry = JSON.parse(localStorage.getItem(CACHE_PREFIX + key));
    if (entry && Date.now() - entry.t < maxAgeMs) return entry.v;
  } catch { /* storage unavailable */ }
  return null;
}
function cacheSet(key, value) {
  try { localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), v: value })); } catch { /* full or blocked */ }
}

// MARK: - Map details (overlays)

/** Extra things to show on the map, from OpenStreetMap. */
export const DETAIL_LAYERS = {
  phones:    { label: "Emergency phones", short: "Blue-light phones", icon: "phone",   tags: [["emergency", "phone"]] },
  aed:       { label: "AEDs",             short: "AEDs",              icon: "health",  tags: [["emergency", "defibrillator"]] },
  bus:       { label: "Bus stops",        short: "Bus stops",         icon: "bus",     tags: [["highway", "bus_stop"]] },
  bikes:     { label: "Bike racks",       short: "Bike racks",        icon: "bike",    tags: [["amenity", "bicycle_parking"]] },
  restrooms: { label: "Restrooms",        short: "Restrooms",         icon: "restroom", tags: [["amenity", "toilets"]] },
  water:     { label: "Water fountains",  short: "Water",             icon: "water",   tags: [["amenity", "drinking_water"]] },
  // Accessibility
  accessParking: { label: "Accessible parking", short: "Accessible parking", icon: "wheelchair", group: "Accessibility",
    tags: [[["amenity", "parking_space"], ["parking_space", "disabled"]], [["amenity", "parking_space"], ["wheelchair", "~^(yes|designated)$"]], [["amenity", "parking"], ["capacity:disabled", "~^([1-9]|yes)"]]] },
  entrances: { label: "Accessible entrances", short: "Accessible entrances", icon: "wheelchair", group: "Accessibility",
    tags: [[["entrance", "*"], ["wheelchair", "~^(yes|designated)$"]], [["door", "*"], ["automatic_door", "~^(yes|button|motion)"]]] },
  elevators: { label: "Elevators", short: "Elevators", icon: "elevator", group: "Accessibility", tags: [["highway", "elevator"]] }
};

// MARK: - Campus prefetch

const PREFETCH_DAYS = 7;          // a saved copy is refreshed (quietly, in the background) after this
const KEEP_DAYS = 120;            // ...but kept and used until this, so a busy server never empties the map
const SNAPSHOT_FRESH_DAYS = 14;   // the site's weekly file counts as current for this long
const prefetches = new Map();
const refreshing = new Set();
const campusKey = region => `${region.center.lat.toFixed(4)},${region.center.lng.toFixed(4)}`;
export const placesFileKey = campusKey;

/** The Overpass request for everything a campus prefetch needs, and the groups to sort the answer into. */
export function prefetchQuery(campusRegion) {
  const groups = [
    ...QUICK_CATEGORIES.map(k => [k, CATEGORIES[k].label, CATEGORIES[k].tags]),
    ...Object.entries(DETAIL_LAYERS).map(([k, d]) => [k, d.label, d.tags])
  ];
  const [w, s, e, n] = bboxOf(campusRegion);
  const area = `(${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)})`;
  const allTags = [...new Map(groups.flatMap(([, , tags]) => tags).map(t => [JSON.stringify(t), t])).values()];
  // Named buildings come along too; they're used to name unnamed lots and stops.
  const body = `[out:json][timeout:25][maxsize:67108864];(${allTags.map(t => `nwr${tagSelector(t)}${area};`).join("")}way["building"]["name"]${area};);out center 3000;`;
  return { body, groups };
}

/**
 * Everyday places in town, not just on campus: the weekly places file also keeps these named places
 * within SEARCH_RADIUS_MILES of campus, under "town.<category>", so a search for coffee or a Starbucks
 * 4 miles away answers from GradWay's own file even when the public map servers are busy.
 */
export const TOWN_CATEGORIES = ["coffee", "food", "atm", "pharmacy", "gym", "library", "books", "grocery", "gas", "dessert", "bakery", "bar", "laundry", "print", "post"];

export function townQuery(campusRegion, radiusMiles = SEARCH_RADIUS_MILES) {
  const groups = TOWN_CATEGORIES.filter(k => CATEGORIES[k]).map(k => [`town.${k}`, CATEGORIES[k].label, CATEGORIES[k].tags.filter(t => !(t[0] === "name"))]);
  // A box is far quicker for Overpass than a 6-mile circle; places outside the circle are dropped afterwards.
  const [w, s, e, n] = bboxOf(regionAround(campusRegion.center, radiusMiles * METERS_PER_MILE * 2));
  const box = `(${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)})`;
  // Several small requests instead of one big one, so a busy server doesn't time out.
  const bodies = [];
  for (let i = 0; i < groups.length; i += 4) {
    const tags = [...new Map(groups.slice(i, i + 4).flatMap(([, , t]) => t).map(t => [JSON.stringify(t), t])).values()];
    // Named places only: an unnamed shop in town isn't something anyone searches for.
    bodies.push(`[out:json][timeout:90];(${tags.map(t => `nwr${tagSelector(t)}["name"]${box};`).join("")});out center 2500;`);
  }
  return { bodies, groups, body: bodies[0], within: item => distanceMeters(item, campusRegion.center) <= radiusMiles * METERS_PER_MILE };
}

/** Sorts an Overpass answer into { [category or map detail]: places[], landmarks: named buildings[] }. */
export function prefetchFromOverpass(json, groups) {
  const byKey = Object.fromEntries(groups.map(([k]) => [k, []]));
  byKey.landmarks = [];
  for (const el of json.elements || []) {
    const tags = el.tags || {};
    if (tags.building && tags.name) {
      const lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
      if (Number.isFinite(lat) && Number.isFinite(lng)) byKey.landmarks.push({ name: tidyName(tags.name), lat, lng, kind: "Building", osm: { type: el.type, id: el.id }, id: `${el.type}${el.id}` });
    }
    for (const [k, label, groupTags] of groups) {
      const hit = groupTags.find(t => matches(tags, t));
      if (!hit) continue;
      const kind = kindFor(tags, label.replace(/s$/, ""));
      const place = elementToPlace(el, kind);
      if (Number.isFinite(place.lat) && Number.isFinite(place.lng)) byKey[k].push(place);
    }
  }
  for (const k of Object.keys(byKey)) if (k !== "landmarks") byKey[k] = dedupe(nameUnnamed(byKey[k], byKey.landmarks));
  return byKey;
}

/**
 * The site's weekly file for this campus (data/places/<campus>.json), built by a GitHub Action from the
 * same Overpass request. It comes from GradWay's own site, so it loads even when Overpass is overloaded.
 * Returns { byKey, built } or null.
 */
async function snapshotFor(config, campusRegion, slug) {
  if (!slug || !config.placesURL || typeof fetch === "undefined") return null;
  try {
    const response = await fetch(`${config.placesURL.replace(/\/$/, "")}/${encodeURIComponent(slug)}.json`, { cache: "no-cache" });
    if (!response.ok) return null;
    const file = await response.json();
    // The campus's box can change (a new center or size); an old file for another box isn't used.
    if (file?.v !== 1 || file.key !== campusKey(campusRegion) || !file.byKey) return null;
    // Files built before names were tidied still carry "Cafeteria- CFT".
    return { byKey: Object.fromEntries(Object.entries(file.byKey).map(([k, list]) => [k, tidyItems(list)])), built: Date.parse(file.built) || 0 };
  } catch {
    return null;
  }
}

function readSaved(key) {
  try {
    const entry = JSON.parse(localStorage.getItem(CACHE_PREFIX + key));
    return entry && entry.v ? entry : null;
  } catch { return null; }
}

/** Saves a campus's places. If the phone's storage is full, older search results make room first. */
function savePlaces(key, byKey, t = Date.now()) {
  const text = JSON.stringify({ t, v: byKey });
  try { localStorage.setItem(CACHE_PREFIX + key, text); return; } catch { /* full: make room */ }
  try {
    const mine = CACHE_PREFIX + key;
    const others = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX) && k !== mine) {
        let age = 0;
        try { age = JSON.parse(localStorage.getItem(k))?.t || 0; } catch { /* unreadable: remove first */ }
        others.push([age, k]);
      }
    }
    others.sort((a, b) => a[0] - b[0]);
    for (const [, k] of others) {
      localStorage.removeItem(k);
      try { localStorage.setItem(mine, text); return; } catch { /* still full: remove another */ }
    }
  } catch { /* storage blocked: the copy in memory still works this visit */ }
}

/** Gets fresh places: the site's weekly file if it's current, otherwise Overpass, otherwise an older weekly file. */
async function fetchPlaces(config, campusRegion, slug) {
  const snapshot = await snapshotFor(config, campusRegion, slug);
  if (snapshot && Date.now() - snapshot.built < SNAPSHOT_FRESH_DAYS * 86_400_000) return snapshot;
  try {
    const { body, groups } = prefetchQuery(campusRegion);
    const json = await overpassQuery(config, body, null, { timeoutMs: 20000, hedgeMs: 4000 });
    return { byKey: prefetchFromOverpass(json, groups), built: Date.now() };
  } catch (error) {
    if (snapshot) return snapshot; // older, but far better than nothing
    throw error;
  }
}

/**
 * Every quick category and map detail inside the campus box, saved on this device.
 * A saved copy is used at once; once it's a week old, a fresh one is fetched in the background,
 * and the old copy stays until the new one arrives. With nothing saved, it waits for
 * the site's weekly file (or Overpass). Returns { [key]: places[] } for CATEGORIES and DETAIL_LAYERS keys.
 */
export function prefetchCampus(config, campusRegion, slug) {
  const key = campusKey(campusRegion);
  if (prefetches.has(key)) return prefetches.get(key);
  const saved = readSaved(`poi4.${key}`);
  const age = saved ? Date.now() - saved.t : Infinity;
  const refresh = () => fetchPlaces(config, campusRegion, slug).then(({ byKey, built }) => {
    savePlaces(`poi4.${key}`, byKey, Math.min(Date.now(), built || Date.now()));
    return byKey;
  });

  if (saved && age < KEEP_DAYS * 86_400_000) {
    const p = Promise.resolve(saved.v);
    prefetches.set(key, p);
    if (age >= PREFETCH_DAYS * 86_400_000 && !refreshing.has(key)) {
      refreshing.add(key);
      refresh().then(byKey => { prefetches.set(key, Promise.resolve(byKey)); })
        .catch(() => { /* keep the saved copy; try again next visit */ })
        .finally(() => refreshing.delete(key));
    }
    return p;
  }

  const promise = refresh().catch(error => {
    prefetches.delete(key); // try again next time
    if (saved) return saved.v; // very old, but still better than an empty map
    throw error;
  });
  prefetches.set(key, promise);
  return promise;
}

// MARK: - Search

/** Resolves with the first promise that gives a non-empty list; [] if all are empty; rejects if all fail. */
function firstNonEmpty(promises) {
  return new Promise((resolve, reject) => {
    let pending = promises.length, anySuccess = false, lastError;
    promises.forEach(p => p.then(items => {
      anySuccess = true;
      if (items.length) resolve(items);
      if (--pending === 0) resolve([]);
    }).catch(error => {
      lastError = error;
      if (--pending === 0) anySuccess ? resolve([]) : reject(lastError);
    }));
  });
}

/**
 * Category places for one area. Overpass is complete (it finds unnamed parking
 * lots) but can be slow, so if it hasn't answered in 1.5 seconds Photon's
 * category filter runs alongside it and the first useful answer wins.
 */
async function categorySearch(config, { category, region, radiusMiles, signal }) {
  const overpass = overpassSearch(config, { category, region, radiusMiles, signal });
  const quick = await Promise.race([overpass.then(r => ({ r }), () => null), delay(1500).then(() => null)]);
  if (quick) return quick.r;
  const area = radiusMiles ? regionAround(region.center, radiusMiles * METERS_PER_MILE * 2) : region;
  const simple = category.tags.filter(t => typeof t[0] === "string" && !t[1].startsWith("~"));
  // Photon only knows plain tags. A cuisine has none ("tacos" is a cuisine on a restaurant), and a bare
  // text search reads "mexican" as "medical", so there it may only offer places whose name fits the category.
  const names = category.tags.filter(t => t[0] === "name" && t[1].startsWith("~")).map(t => new RegExp(t[1].slice(1), "i"));
  if (!simple.length && !names.length) return overpass;
  const photon = photonSearch(config, { query: category.query, region: area, signal, tags: simple })
    .then(items => simple.length ? items : items.filter(item => names.some(re => re.test(item.name || ""))));
  return firstNonEmpty([overpass, photon]);
}

/**
 * Returns { items, onCampus, radiusMiles }.
 * `onPartial` is called once with campus-only results for categories, so
 * the list shows at once while places within 6 miles are still loading.
 */
/** How far past the campus edge a building tapped in the list may be (stadiums, research parks). */
const EXACT_NEARBY_MILES = 3;

export async function runSearch(config, { query, categoryKey, campusRegion, isExactLookup, signal, onPartial, near }) {
  const category = categoryKey ? CATEGORIES[categoryKey] : null;
  const radiusMeters = SEARCH_RADIUS_MILES * METERS_PER_MILE;
  const nearby = regionAround(campusRegion.center, radiusMeters * 2);
  // Someone off campus but in or near town (not across the country): places around them count too.
  const fromCenter = near && Number.isFinite(near.lat) ? distanceMeters(near, campusRegion.center) : Infinity;
  const aroundYou = fromCenter > 1.5 * METERS_PER_MILE && fromCenter < 30 * METERS_PER_MILE ? near : null;
  const youMeters = NEAR_YOU_MILES * METERS_PER_MILE;
  const withinRadius = item => distanceMeters(item, campusRegion.center) <= radiusMeters || (aroundYou && distanceMeters(item, aroundYou) <= youMeters);
  const finish = (items, radiusMiles = SEARCH_RADIUS_MILES) => {
    const list = dedupe(items).filter(radiusMiles ? withinRadius : item => isInside(item, campusRegion));
    return { items: list, onCampus: list.filter(item => isInside(item, campusRegion)).length, radiusMiles };
  };

  // Buildings and places already saved on this device answer name searches instantly and offline.
  const prefetched = cacheGet(`poi4.${campusKey(campusRegion)}`, KEEP_DAYS * 86_400_000);
  const local = query ? localNameMatches(prefetched, query) : [];

  // A class's building: campus only, so a same-named building elsewhere never wins.
  if (isExactLookup) {
    // Only places whose name has every word of the building's name: the map search also matches addresses,
    // so "Tate Hall" could otherwise land on Senatobia City Hall (in Tate County).
    const named = item => nameMatchScore(item.name || "", query) === 1;
    const onCampus = local.filter(item => named(item) && isInside(item, campusRegion));
    if (onCampus.length) return finish(onCampus, null);
    // The map's whole name inside the list's longer one ("Garner Hall - Financial Aid" → Garner Hall,
    // "Joe Frank Sanderson Center" → Sanderson Center), on campus. nameMatchScore only gives 0.8 for whole words
    // that include a real name, so "I.D. Center" or "Building A" never stand in.
    const inside = local.filter(item => nameMatchScore(item.name || "", query) === 0.8 && isInside(item, campusRegion));
    if (inside.length) return finish(inside, null);
    const found = (await nameSearch(config, { query, region: campusRegion, signal }).catch(error => { if (signal?.aborted) throw error; return []; })).filter(named);
    const live = finish(found, null);
    if (live.items.length) return live;
    // Some listed buildings sit just off the main campus (a stadium across the highway, a research park).
    // Look within a few miles, keeping only places whose name has every word of the building's name.
    const near = regionAround(campusRegion.center, EXACT_NEARBY_MILES * METERS_PER_MILE * 2);
    const nearby = [...local, ...await nameSearch(config, { query, region: near, signal })]
      .filter(item => named(item) && distanceMeters(item, campusRegion.center) <= EXACT_NEARBY_MILES * METERS_PER_MILE);
    return finish(nearby, EXACT_NEARBY_MILES);
  }

  if (category) {
    const youKey = aroundYou ? `.${aroundYou.lat.toFixed(2)},${aroundYou.lng.toFixed(2)}` : "";
    const key = `cat9.${categoryKey}.${campusKey(campusRegion)}${youKey}`;
    const saved = cacheGet(key, 86_400_000);
    if (saved) return saved;

    // Campus results, and named places in town, from the weekly places file saved on this device.
    const campusItems = [...(prefetched?.[categoryKey] || []).filter(item => isInside(item, campusRegion)), ...(prefetched?.[`town.${categoryKey}`] || [])];
    if (campusItems.length) onPartial?.(finish(campusItems));

    let found = [];
    const live = [categorySearch(config, { category, region: nearby, radiusMiles: SEARCH_RADIUS_MILES, signal })];
    if (aroundYou) live.push(categorySearch(config, { category, region: regionAround(aroundYou, youMeters * 2), radiusMiles: NEAR_YOU_MILES, signal }));
    const answers = await Promise.allSettled(live);
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    for (const a of answers) if (a.status === "fulfilled") found.push(...a.value);
    const liveFailed = answers.some(a => a.status === "rejected");
    if (answers.every(a => a.status === "rejected")) {
      if (!campusItems.length) throw answers[0].reason;
      console.warn("GradWay: nearby search failed; showing saved results.", answers[0].reason?.message || answers[0].reason);
    }
    const near = found;
    let result = finish(nameUnnamed([...campusItems, ...near], prefetched?.landmarks));
    // Nothing within 6 miles (a small town, or a place OpenStreetMap hasn't mapped yet): look further.
    if (!result.items.length && !signal?.aborted) {
      try {
        const far = await categorySearch(config, { category, region: regionAround(campusRegion.center, WIDE_RADIUS_MILES * METERS_PER_MILE * 2), radiusMiles: WIDE_RADIUS_MILES, signal });
        const wide = WIDE_RADIUS_MILES * METERS_PER_MILE;
        const items = dedupe(far).filter(item => distanceMeters(item, campusRegion.center) <= wide);
        result = { items, onCampus: 0, radiusMiles: WIDE_RADIUS_MILES, widenedFrom: SEARCH_RADIUS_MILES };
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn("GradWay: wider search failed.", error?.message || error);
      }
    }
    // Only a complete answer is kept for the day; after a failed lookup the next search tries again.
    if (result.items.length && !liveFailed) cacheSet(key, result);
    return result;
  }

  const key = `q8.${query.toLowerCase()}.${campusKey(campusRegion)}${aroundYou ? `.${aroundYou.lat.toFixed(2)},${aroundYou.lng.toFixed(2)}` : ""}`;
  const saved = cacheGet(key, 3_600_000);
  if (saved) return saved;
  if (local.length) onPartial?.(finish(local));
  let found = [];
  try {
    found = await nameSearch(config, { query, region: nearby, campusRegion, signal });
  } catch (error) {
    // The search services are busy or down: what's saved on this device is still an answer.
    if (signal?.aborted || !local.length) throw error;
    console.warn("GradWay: name search failed; showing saved campus results.", error?.message || error);
    return finish(local);
  }
  let result = finish([...local, ...found]);
  // Nothing for the full phrase: try it without the extra words ("Barnes and Noble Cafe" → "barnes and noble").
  if (!result.items.length) {
    for (const looser of looserQueries(query)) {
      if (signal?.aborted) break;
      const nearLocal = localNameMatches(prefetched, looser);
      let more = [];
      try { more = await nameSearch(config, { query: looser, region: nearby, campusRegion, signal }); } catch (error) { if (signal?.aborted) throw error; }
      const items = [...nearLocal, ...more].filter(item => nameMatchScore(item.name, query) > 0 || nameMatchScore(item.name, looser) > 0);
      result = finish(items);
      if (result.items.length) { result.closestTo = looser; break; }
    }
  }
  if (result.items.length) cacheSet(key, result);
  return result;
}

// "&" reads as "and", so "Barnes and Noble" and "Barnes & Noble" are the same name.
const normName = s => String(s || "").toLowerCase().normalize("NFKD").replace(/&/g, " and ").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const NAME_STOP = new Set(["and", "the", "of", "at", "a", "an", "n"]);
/** The words that matter in a name or a search: "Barnes & Noble Cafe" → barnes, noble, cafe. */
const nameWords = s => normName(s).split(" ").filter(w => !NAME_STOP.has(w) && (w.length > 1 || /\d/.test(w)));
// Words people add that a place's name often leaves out ("Barnes and Noble Cafe" is listed as "Barnes & Noble").
const EXTRA_WORDS = new Set(["cafe", "café", "coffee", "store", "shop", "restaurant", "grill", "bookstore", "location", "building", "bldg", "center", "centre", "campus", "near", "me", "starkville", "official"]);
const wordIn = (w, list) => list.some(n => n === w || (w.length >= 4 && n.startsWith(w)) || (n.length >= 4 && w.startsWith(n)));

/**
 * How well a place's name matches what was typed, from 0 (no match) to 1 (every typed word).
 * A place also matches when its whole name is inside what was typed ("Barnes & Noble" for
 * "barnes and noble cafe"), as long as the name is more than one short word.
 */
export function nameMatchScore(name, query) {
  // "Parking · near Herzer Dairy Science Building" is a parking lot, not the building: it only answers a search
  // that asks for what it is ("parking near herzer").
  const near = String(name || "").split(" · near ");
  if (near.length > 1 && !nameWords(near[0]).some(w => wordIn(w, nameWords(query)))) return 0;
  const typed = nameWords(query), own = nameWords(name);
  if (!typed.length || !own.length) return 0;
  const hits = typed.filter(w => wordIn(w, own)).length;
  if (hits === typed.length) return 1;
  // Greek letters spell different houses with the same few words (Delta Chi, Delta Delta Delta): all or nothing.
  if (typed.every(w => GREEK.has(w))) return 0;
  // The whole place name inside a longer search ("Garner Hall - Financial Aid" → Garner Hall): whole words only,
  // and at least one that names it ("I.D. Center" or "Building A" never stands in for another building's center or building).
  const exactIn = w => typed.some(t => t === w || t === `${w}s` || `${t}s` === w);
  const nameInside = own.every(exactIn) && own.some(w => !GENERIC_NAME_WORDS.has(w) && !GREEK.has(w)) && (own.length > 1 || own[0].length >= 5);
  if (nameInside) return 0.8;
  const named = typed.filter(w => wordIn(w, own) && !GENERIC_NAME_WORDS.has(w)).length;
  if (hits >= 2 && named >= 1 && hits / typed.length >= 0.6) return 0.5 + hits / typed.length / 10;
  return 0;
}
// Words that say what kind of place it is, not which one.
const GENERIC_NAME_WORDS = new Set(["center", "centre", "building", "bldg", "hall", "halls", "residence", "residential", "college", "campus", "park", "parking",
  "university", "complex", "facility", "lab", "laboratory", "office", "offices", "field", "house", "services", "student", "students", "suites", "tower",
  "annex", "room", "main", "north", "south", "east", "west", "new", "old", "dining", "library", "stadium", "school", "department", "science", "sciences"]);
const GREEK = new Set(["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu", "xi", "omicron", "pi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega"]);

/**
 * Saved campus buildings and places for a name search ("lee hall", "crump"). Every typed word first;
 * when nothing has them all, the closest partial matches ("barnes and noble cafe" → Barnes & Noble).
 */
function localNameMatches(prefetched, query) {
  if (!prefetched || !nameWords(query).length) return [];
  const pool = Object.values(prefetched).flat().filter(item => item && item.name);
  const scored = pool.map(item => ({ item, score: nameMatchScore(item.name, query) })).filter(x => x.score > 0);
  const best = scored.some(x => x.score === 1) ? scored.filter(x => x.score === 1) : scored;
  // Best matches first, then places with full OpenStreetMap details, so hours and phone can load.
  const hits = best.sort((a, b) => b.score - a.score || (a.item.osm ? 0 : 1) - (b.item.osm ? 0 : 1)).map(x => x.item);
  return dedupe(hits.map(item => ({ id: item.id || `local:${item.name}:${item.lat.toFixed(5)}`, kind: item.kind || "Building", ...item })));
}

/** Shorter versions of a search to try when the full one finds nothing: without the extra words, then without the last word. */
export function looserQueries(query) {
  const words = normName(query).split(" ").filter(Boolean);
  const out = [];
  const core = words.filter(w => !EXTRA_WORDS.has(w));
  if (core.length && core.length < words.length && nameWords(core.join(" ")).length) out.push(core.join(" "));
  const base = (core.length ? core : words);
  if (nameWords(base.join(" ")).length > 2) out.push(base.slice(0, -1).join(" "));
  return [...new Set(out)].filter(q => q && q !== normName(query));
}

const regexEscape = s => s.replace(/[.*+?^${}()|[\]\\"]/g, "\\$&");

/**
 * Finds places by name. Photon (OpenStreetMap search) is quick but is a free shared
 * service that can be busy, so it gets one retry, and if it hasn't answered in
 * 2.5 seconds an OpenStreetMap name lookup on campus runs alongside it.
 */
async function nameSearch(config, { query, region, campusRegion = region, signal }) {
  const photon = photonSearch(config, { query, region, signal }).catch(async error => {
    if (signal?.aborted) throw error;
    await delay(700);
    return photonSearch(config, { query, region, signal });
  });
  const quick = await Promise.race([photon.then(r => ({ r }), () => null), delay(2500).then(() => null)]);
  if (quick?.r.length) return quick.r;
  const words = nameWords(query);
  if (!words.length) return photon;
  const [w, s, e, n] = bboxOf(campusRegion);
  const pattern = words.map(regexEscape).join(".*");
  const body = `[out:json][timeout:10];nwr["name"~"${pattern}",i](${s.toFixed(6)},${w.toFixed(6)},${n.toFixed(6)},${e.toFixed(6)});out center 40;`;
  const overpass = overpassQuery(config, body, signal, { timeoutMs: 9000, hedgeMs: 2000 })
    .then(json => (json.elements || []).map(el => elementToPlace(el, kindFor(el.tags || {}, "Place"))).filter(p => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lng)));
  return firstNonEmpty([photon, overpass]);
}

export function sortByDistance(items, reference) {
  return items
    .map(item => ({ ...item, distance: distanceMeters(item, reference) }))
    .sort((a, b) => a.distance - b.distance);
}

/** For exact lookups (a class's building), prefer the closest name match over the first hit. */
export function bestNameMatch(items, name) {
  const target = name.toLowerCase().replace(/[^a-z0-9 ]/g, "");
  const score = item => {
    const n = item.name.toLowerCase().replace(/[^a-z0-9 ]/g, "");
    if (n === target) return 3;
    if (n.startsWith(target) || target.startsWith(n)) return 2;
    if (n.includes(target) || target.includes(n)) return 1;
    return 0;
  };
  return [...items].sort((a, b) => score(b) - score(a))[0];
}
