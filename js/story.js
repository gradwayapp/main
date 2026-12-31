// "The GradWay story": how helping students find their way at Mississippi State became GradWay.
// Played in the same story-style player as "How GradWay works" (js/tour.js), with its own scenes.
// Facts come from Oakland Software Co.'s press kit; edit the words here.

import { icon } from "./icons.js";

const h = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** A dotted trip across a page: points [x, y, label, sub] joined by a drawn line, with a traveler moving along it. */
function journey(points, { id, w = 320, hgt = 230 } = {}) {
  const d = points.map(([x, y], i) => (i ? `Q ${(points[i - 1][0] + x) / 2} ${Math.min(points[i - 1][1], y) - 46} ${x} ${y}` : `M ${x} ${y}`)).join(" ");
  return `<svg class="story-journey" viewBox="0 0 ${w} ${hgt}" aria-hidden="true">
    <path id="${id}" class="story-path" d="${d}" pathLength="100"/>
    ${points.map(([x, y, label, sub], i) => `<g transform="translate(${x} ${y})"><g class="story-stop" style="--i:${i}">
      <circle r="${i === points.length - 1 ? 9 : 6}" class="${i === points.length - 1 ? "is-big" : ""}"/>
      <text y="${y > hgt / 2 ? 26 : -16}" text-anchor="middle" class="story-label">${h(label)}</text>
      ${sub ? `<text y="${y > hgt / 2 ? 41 : -31}" text-anchor="middle" class="story-sub">${h(sub)}</text>` : ""}</g></g>`).join("")}
    <circle r="5" class="story-traveler"><animateMotion dur="3.2s" begin="0.4s" fill="freeze" keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines=".4 0 .2 1"><mpath href="#${id}"/></animateMotion></circle>
  </svg>`;
}

/** The pages. campuses: the campuses GradWay serves now, for the last scenes. */
export function storyPages(campuses = []) {
  const badges = campuses.slice(0, 12).map((c, i) => `<span class="story-badge" style="--badge:${h(c.theme)};--i:${i}"><span>${h(c.initials)}</span></span>`).join("");
  return [
    {
      id: "roots", ms: 14500,
      eyebrow: "Our story · Made in Mississippi",
      title: "It started with being lost",
      body: "Terence Williams grew up in Oakland, Mississippi, and arrived at Mississippi State as a first-generation college student. A big campus feels even bigger when no one in your family has walked it before.",
      scene: `<div class="scene story-scene">${journey([[70, 170, "Oakland, MS", "Home"], [250, 96, "Starkville", "Mississippi State"]], { id: "sp-roots" })}</div>`
    },
    {
      id: "learn", ms: 14500,
      eyebrow: "2012 · Starkville",
      title: "Teaching himself to build apps",
      body: "He studied electrical engineering and found iOS development in Professor Rodney Pearson's iProgram class. Over the next two years he published more than 8 apps to the App Store, built on nights and weekends.",
      scene: `<div class="scene story-scene story-learn">
        <div class="story-code" aria-hidden="true"><i style="--w:62%"></i><i style="--w:44%;--x:14%"></i><i style="--w:70%;--x:14%"></i><i style="--w:38%;--x:28%"></i><i style="--w:56%;--x:14%"></i><i style="--w:30%"></i></div>
        <div class="story-apps">${Array.from({ length: 8 }, (_, i) => `<span style="--i:${i}"></span>`).join("")}</div>
      </div>`
    },
    {
      id: "bullywalk", ms: 16500,
      eyebrow: "Fall 2015 · Bully Walk",
      title: "One student, one semester, one big idea",
      body: "In the fall of 2015 Terence started building Bully Walk, walking campus himself to collect building data and coordinates. It launched in January 2016 with walking routes to every building, live bus tracking, and campus and game-day schedules.",
      scene: `<div class="scene story-scene">
        <div class="story-phone"><div class="story-phone-top"><b>Bully Walk</b><small>MSU</small></div>
          <svg viewBox="0 0 200 240" aria-hidden="true"><rect width="200" height="240" fill="#1b2034"/>
            <g fill="#2a3452"><rect x="18" y="26" width="58" height="40" rx="5"/><rect x="118" y="20" width="64" height="48" rx="5"/><rect x="20" y="150" width="54" height="52" rx="5"/><rect x="122" y="160" width="58" height="44" rx="5"/></g>
            <g stroke="#323d5e" stroke-width="10" fill="none" stroke-linecap="round"><path d="M-10 108 H210"/><path d="M98 -10 V250"/></g>
            <path class="story-route" d="M46 196 L46 108 L98 108 L98 44 L148 44" pathLength="100" fill="none" stroke="#a63a4a" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="46" cy="196" r="7" fill="#fff"/><circle class="story-pop" cx="148" cy="44" r="9" fill="#a63a4a" stroke="#fff" stroke-width="3"/></svg>
        </div></div>`
    },
    {
      id: "routes", ms: 14500,
      eyebrow: "2016 · Between classes",
      title: "More than 1.3 million routes",
      body: "Between classes he ran user surveys and promoted the app across campus, all while finishing his engineering degree with a minor in Business Information Systems. Students gave Bully Walk more than 1.3 million routes.",
      scene: `<div class="scene story-scene story-routes">
        <p class="story-count"><span data-count="1300000" data-suffix="+">0</span><small>routes for students</small></p>
        <div class="story-paper"><b>The Reflector</b><span>Front page · February 2016</span><i></i><i></i><i style="--w:60%"></i></div>
      </div>`
    },
    {
      id: "world", ms: 14500,
      eyebrow: "2016 · Starkville to the world",
      title: "Recognized far from home",
      body: "The local press came first. In June, Apple named him a WWDC Scholar, one of 350 students chosen worldwide. While he kept improving the app, a nomination as a White House Local Frontier followed.",
      scene: `<div class="scene story-scene">${journey([[52, 170, "Starkville", "Local press"], [160, 96, "San Francisco", "Apple WWDC · June"], [268, 170, "Washington, D.C.", "White House"]], { id: "sp-world" })}</div>`
    },
    {
      id: "grow", ms: 14500,
      eyebrow: "December 2016 and after",
      title: "A career, and an app that kept going",
      body: "After graduating in December 2016, Terence built a career as a software engineer and mentor, while still maintaining and scaling the app, adding features to support students during the COVID pandemic.",
      scene: `<div class="scene story-scene story-grow"><div class="story-steps">${["Graduate", "Engineer", "Mentor", "Founder"].map((s, i) => `<span style="--i:${i}"><b>${s}</b></span>`).join("")}</div></div>`
    },
    {
      id: "leap", ms: 14000,
      eyebrow: "A leap",
      title: "A year in Thailand, funded by his own software",
      body: "Then came a leap into entrepreneurship: a year living in Thailand, paid for entirely by his own software projects, and a clear picture of what to build next.",
      scene: `<div class="scene story-scene">${journey([[60, 170, "Mississippi", "Home"], [262, 120, "Thailand", "One year"]], { id: "sp-leap" })}</div>`
    },
    {
      id: "gradway", ms: 12000,
      eyebrow: "Ten years later",
      title: "Bully Walk grew up into GradWay",
      body: "We reimagined campus navigation for every student: walking routes, class schedules, parking, safety, tours and rewards, at big universities, HBCUs and community colleges alike.",
      scene: `<div class="scene story-scene story-evolve">
        <div class="story-morph"><span class="story-old">BW</span><img class="story-new" src="icons/icon-192.png" alt=""></div>
        ${badges ? `<div class="story-badges">${badges}</div>` : ""}
      </div>`
    },
    {
      id: "home", ms: 14000,
      eyebrow: "Made in Mississippi",
      title: "From one campus to hundreds of communities",
      body: "After 10 years, this award-winning, student-tested software is ready to help students, families and visitors in hundreds of communities across the country. Built by Oakland Software Co., made in Mississippi.",
      scene: `<div class="scene story-scene story-home"><span class="story-heart">${icon("pin")}</span><p class="story-sign">From Oakland, Mississippi<br><b>to campuses everywhere</b></p></div>`,
      last: true
    }
  ];
}
