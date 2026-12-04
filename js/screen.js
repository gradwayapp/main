// Keeps map search campus-friendly: profanity, slurs, sexual terms and adult venues are
// stopped before anything is sent, and adult venues never show up in results.
//
// Careful not to block what students really need:
//  - help and health searches ("sexual assault", "title ix", "sexual health", "condoms") pass,
//  - real names pass (Sussex, Essex, Dick's Sporting Goods, Shell, Peacock, Cocktail bar, summa cum laude),
// because words only match whole ("sex" never matches inside "Sussex").
// Blocked words are never logged or sent anywhere.

// Whole words. "*" at the end also matches longer forms (fuck* → fucking, fucker).
const WORDS = `
fuck* motherfuck* fck fuk fuq phuck* fukk* shit shits shitty shitting shithead* shithole* bullshit horseshit dipshit
bitch* biatch cunt* cock cocks cocksuck* dick dickhead* dickwad pussy pussies ass asshole* asswipe jackass dumbass
arse arsehole* bastard* whore* slut* twat* wank* jizz cum cumming cumshot tits titties boob boobs
nigger* nigga* niggas faggot* fag fags kike* spic spics chink* tranny trannies retard retarded
sex sexy sext sexting sexual porn* pr0n xxx nsfw nude nudes nudity naked topless erotic* hentai milf
stripper* stripclub* striptease brothel* hooker* prostitut* orgy orgies threesome
blowjob* handjob* rimjob* bdsm fetish* dildo* vibrator* buttplug* camgirl* onlyfans horny
`.trim().split(/\s+/);

// Whole phrases (several words).
const PHRASES = [
  "strip club", "strip clubs", "strip joint", "strip bar", "gentlemens club", "gentleman club", "gentlemen club",
  "sex shop", "sex store", "sex toy", "sex toys", "adult store", "adult shop", "adult toys", "adult toy", "adult video",
  "adult videos", "adult bookstore", "adult book store", "adult entertainment", "adult superstore", "adult novelty",
  "lap dance", "lap dances", "happy ending", "happy endings", "peep show", "escort service", "massage parlor",
  "booty call", "one night stand", "blow job", "hand job", "make out spot"
];

// Place names get a shorter list: words that are never part of an ordinary name. Many real names hold
// a word people would never search alone (Van Dyke Ave, Hooker St, Naked Pizza, Horny Toad, Dick Hall).
const NAME_WORDS = `
fuck* motherfuck* shit shithole* bullshit cunt* nigger* nigga* niggas faggot* sex sexy porn* xxx erotic*
stripclub* striptease stripper* brothel* prostitut* hentai onlyfans dildo* nsfw
`.trim().split(/\s+/);
const NAME_PHRASES = ["strip club", "strip clubs", "strip joint", "gentlemens club", "gentleman club", "gentlemen club", "sex shop", "sex store",
  "adult store", "adult shop", "adult toys", "adult video", "adult videos", "adult bookstore", "adult book store", "adult entertainment",
  "adult superstore", "adult novelty", "lap dance", "peep show", "escort service"];

// Help, health and real names that contain a blocked word. Taken out before checking.
const ALLOWED = [
  "sexual assault", "sexually assaulted", "sexual harassment", "sexual violence", "sexual misconduct",
  "sexual health", "sexual health clinic", "sex ed", "sex education", "safe sex", "title ix",
  "dicks sporting goods", "dicks sporting", "cum laude", "magna cum laude", "summa cum laude"
];

const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s", "!": "i", "+": "t" };

/** Lowercase words with accents, look-alike symbols and spacing tricks undone: "F.u.c.k" → "fuck", "s3x" → "sex". */
function normalize(text, { leet = true } = {}) {
  let s = String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/['’`]/g, "");
  if (leet) s = s.replace(/[013457@$!+]/g, (c, i, all) => {
    // Only inside or next to letters ("s3x", "@ss"), so "Building 51" and "24 hour" stay numbers.
    const near = /[a-z]/.test(all[i - 1] || "") || /[a-z]/.test(all[i + 1] || "");
    return near ? LEET[c] : c;
  });
  const words = s.replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  // "f u c k", "s e x": runs of three or more single letters are read as one word.
  const out = [];
  for (let i = 0; i < words.length; ) {
    let j = i;
    while (j < words.length && words[j].length === 1 && /[a-z]/.test(words[j])) j++;
    if (j - i >= 3) { out.push(words.slice(i, j).join("")); i = j; }
    else { out.push(words[i]); i++; }
  }
  return out.join(" ");
}

// Each letter may repeat ("fuuuck", "sexxx"), but never fewer than written ("as" is not "ass").
const stretch = w => w.replace(/\*$/, "").split("").map(c => `${c}+`).join("");
const wordsRe = list => new RegExp(`(?:^| )(?:${list.map(w => stretch(w) + (w.endsWith("*") ? "[a-z]*" : "")).join("|")})(?= |$)`);
const QUERY = { words: wordsRe(WORDS), phrases: PHRASES.map(p => normalize(p, { leet: false })) };
const NAME = { words: wordsRe(NAME_WORDS), phrases: NAME_PHRASES.map(p => normalize(p, { leet: false })) };
const ALLOWED_LIST = ALLOWED.map(p => normalize(p, { leet: false })).sort((a, b) => b.length - a.length);

function withoutAllowed(text) {
  let s = ` ${text} `;
  for (const p of ALLOWED_LIST) s = s.split(` ${p} `).join(" ");
  return s.trim();
}

function hasBlocked(text, list = QUERY) {
  const s = withoutAllowed(text);
  if (!s) return false;
  if (list.words.test(s)) return true;
  const padded = ` ${s} `;
  return list.phrases.some(p => padded.includes(` ${p} `));
}

/** True when a typed search shouldn't run. Checks both the plain words and the look-alike reading. */
export function isBlockedQuery(query) {
  const plain = normalize(query, { leet: false });
  if (!plain) return false;
  return hasBlocked(plain) || hasBlocked(normalize(query));
}

// OpenStreetMap tags for adult venues.
const ADULT_TAGS = { amenity: ["stripclub", "brothel", "swingerclub", "love_hotel"], shop: ["erotic", "adult", "sex"], leisure: ["adult_gaming_centre"] };

/** True for a place that shouldn't show in GradWay: adult venues by their map tags, or a vulgar or adult name. */
export function isAdultPlace({ name, tags, osmKey, osmValue } = {}) {
  if (tags) {
    for (const [key, values] of Object.entries(ADULT_TAGS)) if (values.includes(tags[key])) return true;
    if (tags.adult === "yes" || tags["adult_entertainment"] === "yes" || tags.sex_shop === "yes") return true;
  }
  if (osmKey && ADULT_TAGS[osmKey]?.includes(osmValue)) return true;
  return !!name && hasBlocked(normalize(name, { leet: false }), NAME);
}
