#!/usr/bin/env node
// AHFL points for one event, from the top-8 order of each listed division and nothing else: everything else comes
// from HEMA Ratings (the event's city and divisions, division sizes, fencers' clubs) and the repo's data files.
//
// Usage: node tools/ahfl-points.js <results.txt> [--cache <dir>] [--json]
//
// results.txt (lines starting with # are ignored):
//   Event: 2821                      HEMA Ratings event id, or its link (https://hemaratings.com/events/details/2821/)
//   Longsword                        a listed division: a weapon name, or a tournament name as on the event page
//   1 Travis McKenzie                the top 8, in order, as named on HEMA Ratings
//   2 ...
//   Rapier
//   1 ...
// Optional, only when the tool cannot work something out: "State: VIC" after the Event line (the event's state, if its
// city is not in CITY_STATE), and "[VIC]" after a fencer's name (their state, if the tool has none for them).
//
// Rules (AHFL Guiding Documents Package, 28/02/2023; see CLAUDE.md, open item 5), applied per listed division:
//   - places 1-8 score PLACE_POINTS (10, 7, 5, 4, 3, 2, 1, 0.5);
//   - every placed fencer gets +1, +2 or +3 in divisions of 26-35, 36-45 or 46+ fencers (SIZE_BONUS);
//   - +1 to a placed fencer from another state than the event's (interstate traveller);
//   - +1 to every placed fencer at an event in an isolated state (ISOLATED_STATES).
//   Divisions under 16 fencers are not listed (a warning), and at most 3 divisions per event may be listed.
// Division size = distinct fencers in the division's open tournaments at the event (tiers counted together).
// A fencer's state: the state the AHFL recorded (ahfl.js), else their club's state (clubs.js, from their club at the
// event), else NZ for New Zealanders. For the travel bonus the ACT is its own state (NSW fencers at an ACT event
// travelled, as the league scored Capital Krieg 2026), and New Zealand is one state.
"use strict";
const fs = require("fs");
const path = require("path");

const PLACE_POINTS = [10, 7, 5, 4, 3, 2, 1, 0.5];
const SIZE_BONUS = n => n >= 46 ? 3 : n >= 36 ? 2 : n >= 26 ? 1 : 0;
const MIN_SIZE = 16;
const MAX_DIVISIONS = 3;
const ISOLATED_STATES = ["WA", "TAS"];
const STATES = ["NSW", "ACT", "NT", "QLD", "SA", "TAS", "VIC", "WA", "NZ"];
// Event city (as on HEMA Ratings) -> state. Add a city here when the tool asks for it.
const CITY_STATE = {
  Sydney: "NSW", "Frenchs Forest": "NSW", Armidale: "NSW", Newcastle: "NSW", Wollongong: "NSW",
  Canberra: "ACT", Stromlo: "ACT",
  Melbourne: "VIC", Geelong: "VIC", Ballarat: "VIC", Bendigo: "VIC",
  Brisbane: "QLD", Logan: "QLD", "Gold Coast": "QLD", "Sunshine Coast": "QLD", Toowoomba: "QLD", Townsville: "QLD", Cairns: "QLD",
  Adelaide: "SA", Perth: "WA", Fremantle: "WA", Hobart: "TAS", Launceston: "TAS", Darwin: "NT", "Alice Springs": "NT"
};
// HEMA Ratings tournament names for each weapon (open steel divisions; tiers such as "(Tier A)" included).
const WEAPONS = [
  ["Longsword", /^(Mixed|Men's|Open) Steel Longsword\b/i],
  ["Rapier & Dagger", /^(Mixed|Men's|Open) Steel Rapier (&|and) Dagger\b/i],
  ["Rapier", /^(Mixed|Men's|Open) Steel Single Rapier\b/i],
  ["Sabre", /^(Mixed|Men's|Open) Steel Sabre\b/i],
  ["Sidesword", /^(Mixed|Men's|Open) Steel Single Sidesword\b/i],
  ["Sword & Buckler", /^(Mixed|Men's|Open) Steel (?!.*side\s*sword).*\bSword (&|and) Buckler\b/i] // e.g. "Any One-Handed Sword & Buckler"
];
// Not open divisions, even when the name matches a weapon above.
const NOT_OPEN = /\b(masters?|juniors?|youth|under\s*\d+|u\d{2}|novice|beginners?|rookie|women'?s)\b/i;

const decode = s => s.replace(/&(nbsp|amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    : ({ nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e.toLowerCase()]).replace(/\s+/g, " ").trim();
const norm = s => decode(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const clubKey = s => norm(s).replace(/[^a-z0-9]/g, "");

// Points for one listed division. placed: [{ name, state }] in finishing order (up to 8); size: fencers in the division;
// eventState: the event's state code. Returns one row per placed fencer with each part of the points.
function divisionPoints(placed, size, eventState) {
  return placed.map((f, i) => {
    const place = PLACE_POINTS[i] ?? 0;
    const sizeBonus = SIZE_BONUS(size);
    const interstate = f.state && f.state !== eventState ? 1 : 0; // the ACT is its own state here (as scored in 2026)
    const isolated = ISOLATED_STATES.includes(eventState) ? 1 : 0;
    return { place: i + 1, name: f.name, state: f.state, base: place, sizeBonus, interstate, isolated,
      total: place + sizeBonus + interstate + isolated };
  });
}

// ---- HEMA Ratings event page ----
async function getEventPage(id, cacheDir) {
  const file = cacheDir && path.join(cacheDir, `event-${id}.html`);
  if (file && fs.existsSync(file)) return fs.readFileSync(file, "utf8");
  const res = await fetch(`https://hemaratings.com/events/details/${id}/`, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "text/html" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for HEMA Ratings event ${id}`);
  const html = await res.text();
  if (file) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(file, html); }
  return html;
}

function parseEvent(html) {
  const title = decode((html.match(/<h2>([^<]*)<\/h2>/) || [])[1] || "");
  const cell = label => decode(((html.match(new RegExp(`<strong>${label}</strong></td>\\s*<td>([^<]*)`)) || [])[1]) || "");
  const fighters = new Map(); // norm(name) -> { name, nat, club }
  const fsec = (html.split("Fighters in event")[1] || "").split("</table>")[0];
  for (const row of fsec.split("<tr").slice(1)) {
    const name = (row.match(/\/fighters\/details\/\d+\/">([^<]*)</) || [])[1];
    if (!name) continue;
    fighters.set(norm(name), { name: decode(name), nat: decode((row.match(/data-search="([^"]*)"/) || [])[1] || ""),
      club: decode((row.match(/\/clubs\/details\/\d+\/">([^<]*)</) || [])[1] || "") });
  }
  const tournaments = new Map(); // tournament name -> Set of norm(fighter name)
  for (const part of html.split('<h4 class="panel-title">').slice(1)) {
    const t = part.match(/^\s*<span[^>]*>([^<]*?)\s*-\s*\d+\s*fights\s*</);
    if (!t) continue;
    const names = new Set();
    for (const m of part.split("</table>")[0].matchAll(/\/fighters\/details\/\d+\/">([^<]*)</g)) names.add(norm(m[1]));
    tournaments.set(decode(t[1]), names);
  }
  return { title, country: cell("Country"), city: cell("City"), fighters, tournaments };
}

// ---- input ----
function parseInput(text) {
  const out = { event: null, state: null, divisions: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    let m;
    if ((m = line.match(/^event\s*:?\s*(?:.*\/events\/details\/)?(\d+)\/?$/i))) out.event = m[1];
    else if ((m = line.match(/^state\s*:?\s*([A-Za-z]+)$/i))) out.state = m[1].toUpperCase();
    else if ((m = line.match(/^(\d+)[.)]?\s+(.+?)(?:\s*\[([A-Za-z]+)\])?$/))) {
      const d = out.divisions[out.divisions.length - 1];
      if (!d) throw new Error(`"${line}": a place before any division heading`);
      if (Number(m[1]) !== d.placed.length + 1) throw new Error(`${d.heading}: place ${m[1]} out of order (expected ${d.placed.length + 1})`);
      d.placed.push({ name: m[2], state: m[3] ? m[3].toUpperCase() : null });
    } else out.divisions.push({ heading: line, placed: [] });
  }
  if (!out.event) throw new Error("No Event line (the HEMA Ratings event id or link)");
  if (!out.divisions.length) throw new Error("No divisions");
  return out;
}

// Tournaments of the event that a heading names: an exact tournament name, or a weapon (its open tournaments, tiers included).
function tournamentsFor(heading, ev) {
  const exact = [...ev.tournaments.keys()].filter(t => norm(t) === norm(heading));
  if (exact.length) return exact;
  const w = WEAPONS.find(([name]) => norm(name.replace("&", "and")) === norm(heading.replace("&", "and")));
  if (!w) throw new Error(`"${heading}" is neither a weapon (${WEAPONS.map(x => x[0]).join(", ")}) nor a tournament at this event (${[...ev.tournaments.keys()].join("; ")})`);
  const hits = [...ev.tournaments.keys()].filter(t => w[1].test(t) && !NOT_OPEN.test(t));
  if (!hits.length) throw new Error(`No open ${w[0]} tournament at this event (tournaments: ${[...ev.tournaments.keys()].join("; ")})`);
  return hits;
}

function stateOf(f, ev, data) {
  if (f.state) return f.state;
  const fighter = ev.fighters.get(norm(f.name));
  const ahfl = data.ahfl.get(norm(f.name));
  if (ahfl) return ahfl; // may be a country code (IT, HK, SING): overseas fencers count as travellers
  const club = fighter && fighter.club && data.clubs.get(clubKey(fighter.club));
  if (club) return club;
  if (fighter && fighter.nat === "New Zealand") return "NZ";
  if (fighter && fighter.nat && fighter.nat !== "Australia") return fighter.nat; // from overseas: a traveller
  return null;
}

function loadData() {
  const read = (file, key) => {
    const p = path.join(__dirname, "..", file);
    if (!fs.existsSync(p)) return null;
    const window = {};
    new Function("window", fs.readFileSync(p, "utf8"))(window);
    return window[key];
  };
  const A = read("ahfl.js", "AHFL"), C = read("clubs.js", "CLUBS");
  return {
    ahfl: new Map(((A && A.fencers) || []).map(f => [norm(f.n), f.state])),
    clubs: new Map(Object.entries((C && C.states) || {}).map(([c, s]) => [clubKey(c), s]))
  };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--cache");
  if (!file) throw new Error("Usage: node tools/ahfl-points.js <results.txt> [--cache <dir>] [--json]");
  const input = parseInput(fs.readFileSync(file, "utf8"));
  const ev = parseEvent(await getEventPage(input.event, opt("--cache")));
  if (!ev.tournaments.size) throw new Error(`Event ${input.event}: no tournaments found on the HEMA Ratings page`);
  const eventState = input.state || (ev.country === "New Zealand" ? "NZ" : CITY_STATE[ev.city]);
  if (!eventState) throw new Error(`${ev.title}: city "${ev.city}" (${ev.country}) is not in CITY_STATE; add it, or add a "State: XX" line after the Event line`);
  if (!STATES.includes(eventState)) throw new Error(`Unknown state "${eventState}" (use one of ${STATES.join(", ")})`);
  const data = loadData();
  const warnings = [];
  if (input.divisions.length > MAX_DIVISIONS) warnings.push(`${input.divisions.length} divisions listed: the rules allow at most ${MAX_DIVISIONS} per event`);

  const result = { event: { id: input.event, title: ev.title, city: ev.city, country: ev.country, state: eventState }, divisions: [] };
  const errors = [];
  for (const d of input.divisions) {
    let tours;
    try { tours = tournamentsFor(d.heading, ev); } catch (e) { errors.push(e.message); continue; }
    const inDivision = new Set(tours.flatMap(t => [...ev.tournaments.get(t)]));
    const size = inDivision.size;
    if (size < MIN_SIZE) warnings.push(`${d.heading}: ${size} fencers, under the ${MIN_SIZE} a listed division needs`);
    if (d.placed.length !== 8) warnings.push(`${d.heading}: ${d.placed.length} places given, not 8`);
    const placed = [];
    for (const f of d.placed) {
      const key = norm(f.name);
      if (!inDivision.has(key)) {
        const close = [...inDivision].filter(n => n.split(" ").some(w => w.length > 2 && key.split(" ").includes(w)));
        errors.push(`${d.heading}: "${f.name}" did not fence ${tours.join(" / ")} at this event` +
          (close.length ? ` (similar: ${close.map(n => ev.fighters.get(n) ? ev.fighters.get(n).name : n).join(", ")})` : ""));
        continue;
      }
      const name = ev.fighters.get(key) ? ev.fighters.get(key).name : f.name;
      const state = stateOf({ ...f, name }, ev, data);
      if (!state) errors.push(`${d.heading}: no state for ${name}; add it after the name, e.g. "${name} [VIC]"`);
      placed.push({ name, state });
    }
    result.divisions.push({ heading: d.heading, tournaments: tours, size, rows: divisionPoints(placed, size, eventState) });
  }
  if (errors.length) throw new Error(errors.join("\n"));
  const totals = new Map();
  for (const d of result.divisions) for (const r of d.rows) {
    const t = totals.get(r.name) || { name: r.name, state: r.state, total: 0 };
    t.total += r.total; totals.set(r.name, t);
  }
  result.totals = [...totals.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  result.warnings = warnings;

  if (args.includes("--json")) { console.log(JSON.stringify(result, null, 2)); return; }
  const fmt = v => Number.isInteger(v) ? String(v) : v.toFixed(1);
  const pad = (s, n) => String(s).padEnd(n);
  console.log(`${ev.title} (HEMA Ratings event ${input.event}), ${ev.city}, ${eventState}${ISOLATED_STATES.includes(eventState) ? " (isolated state: +1 to every placed fencer)" : ""}`);
  for (const d of result.divisions) {
    console.log(`\n${d.heading}: ${d.size} fencers (${d.tournaments.join(" + ")})${SIZE_BONUS(d.size) ? `, size bonus +${SIZE_BONUS(d.size)}` : ""}`);
    console.log(`  ${pad("#", 3)}${pad("Fencer", 30)}${pad("State", 7)}${pad("Place", 7)}${pad("Size", 6)}${pad("Travel", 8)}${pad("Isol.", 7)}Points`);
    for (const r of d.rows) console.log(`  ${pad(r.place, 3)}${pad(r.name, 30)}${pad(r.state, 7)}${pad(fmt(r.base), 7)}${pad(r.sizeBonus || "", 6)}${pad(r.interstate || "", 8)}${pad(r.isolated || "", 7)}${fmt(r.total)}`);
  }
  console.log(`\nEvent totals`);
  for (const t of result.totals) console.log(`  ${pad(t.name, 30)}${pad(t.state, 7)}${fmt(t.total)}`);
  if (warnings.length) console.log(`\nWarnings:\n  ${warnings.join("\n  ")}`);
}

module.exports = { divisionPoints, parseEvent, parseInput, tournamentsFor, SIZE_BONUS, PLACE_POINTS, ISOLATED_STATES, CITY_STATE };
if (require.main === module) main().catch(e => { console.error(e.message || e); process.exit(1); });
