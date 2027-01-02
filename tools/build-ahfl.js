#!/usr/bin/env node
// Builds ahfl.js (window.AHFL) from the AHFL's season workbook (data/ahfl-<year>.xlsx).
// The workbook is the league's own: one sheet per event (columns Fencer Name | STATE | Total | one column per listed
// division, headed "<division> <size>", holding the points scored there, bonuses included), and a "Leaderboard" sheet
// (Fencer Name | Club | State | ...) that gives each fencer's club and state. Points are copied, not recalculated.
// The workbook is rough, so names and clubs come from HEMA Ratings (Nelson, 2026-12-07): every fencer is matched to a
// HEMA Ratings fighter (the six divisions' rating lists, inactive fencers included, every country), by name or by
// ALIASES, and takes that fighter's name and club. Fencers not found on HEMA Ratings are left out (and listed).
// The state is the workbook's (HEMA Ratings has none).
// Usage: node tools/build-ahfl.js [path/to/workbook.xlsx] [--year 2026] [--cache <dir>]
//        node tools/build-ahfl.js --past [--cache <dir>]   the finished seasons in PAST_FILES and LISTED_FILE -> ahfl-past.js
// Needs Node 18+ (built-in fetch). No dependencies: reads the .xlsx (a zip of XML files) with Node's zlib.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const year = Number(opt("--year")) || 2026;
const cacheDir = opt("--cache");
const file = args.find((a, i) => !a.startsWith("--") && !/^--(year|cache)$/.test(args[i - 1] || "")) ||
  path.join(__dirname, "..", "data", `ahfl-${year}.xlsx`);
const OUT = path.join(__dirname, "..", "ahfl.js");
// Finished seasons (Nelson's workbooks, 2027-01-02), written to ahfl-past.js as window.AHFL_PAST = {year: season}.
// When ahfl.js moves on to a new year, add the finished year's workbook here and run --past.
const PAST_FILES = {
  2022: "Full Leaderboard 2022.xlsx", 2023: "2023 Leaderboard.xlsx", 2024: "2024 Leaderboard.xlsx", 2025: "2025 Leaderboard.xlsx"
};
// 2016-2020: no workbooks, only images of the final leaderboards, typed into this text file (Nelson, 2027-01-02). Points per
// event, not per weapon, so each event is one division of weapon 0 (National and state tables only), except where a weapon
// leaderboard was published (2017 longsword, 2018 longsword and rapier): its points are split out of the event's total.
const LISTED_FILE = "ahfl-2016-2020.txt";
const PAST_OUT = path.join(__dirname, "..", "ahfl-past.js");

// Sheets that are not events.
const NOT_EVENTS = /^(leaderboard|rankings|cheat sheet|strongest club|copy of .*|centuri.*)$/i;
// Workbook state -> the state it counts for in state titles (NZ counts as one state; ACT counts as NSW: Nelson, 2026-12-07).
// Anyone else (overseas, or no state) scores but holds no title (Nelson, 2026-12-07).
const TITLE_STATE = { NSW: "NSW", ACT: "NSW", NT: "NT", QLD: "QLD", SA: "SA", TAS: "TAS", VIC: "VIC", WA: "WA", NZ: "NZ" };
const TITLE_STATES = ["NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA", "NZ"];

// Workbook names that differ from HEMA Ratings, or that match a fighter from outside AU/NZ at another club -> fighter id. All confirmed by Nelson (Katie Livingston 2026-12-07, the rest 2027-01-02); they
// are the only close match on HEMA Ratings (James Campbell: the workbook's own Centurians sheet links fighter 1770).
const ALIASES = {
  "Katie Livingston": "6795",       // Katherine Livingston
  "James Campbell": "1770",         // Jim Campbell
  "Mark Morris": "13971",           // Mark Marb Morris
  "Henry Mitchel-Hibbert": "10715", // Henry Mitchell-Hibbert
  "Yat Chung (MJ) Ma": "5103",      // Ma Yat Chung
  "Yong Jun Yeo": "8190",           // Yeo Yong Jun
  // 2022-2025 workbooks: each fighter's HEMA Ratings page lists the events where the workbook gives them points.
  "Garry Andrews": "12805",         // Gary Andrews, same club
  "Sean Ahern": "17529",            // Shaun Ahern, same club
  "Lee North Connor": "11958",      // Lee North-Connor
  "Jacinta Reynolds": "11931",      // Jacinta Critchley: same person, new surname (Nelson, 2027-01-02)
  "Michael Smallridge": "1309",     // listed under the United Kingdom, Auckland Longsword
  "Minh Nguyen": "11075"            // listed under Vietnam; the other Minh Nguyen has fenced only in the United States
};
// Spellings that differ between an event sheet and the Leaderboard sheet of the same workbook -> the Leaderboard's.
const NAME_FIXES = { "Datain Li": "Datian Li", "Chris Biggeli": "Chris Binggeli", "Gary Andrews": "Garry Andrews" };
// State left blank in a past workbook -> the one in the 2026 workbook.
const STATE_FIXES = { "Atreyu Norman": "NZ" };
// State at odds with the league's published honours ("year name" -> state): it names Geraud Lemenager the 2025 Western
// Australian champion (https://www.aushistoricalfencing.com/leaderboard-archive); the workbook still has Queensland. Confirmed by Nelson, 2027-01-02.
const STATE_OVERRIDES = { "2025 Geraud Lemenager": "WA" };
// Past seasons show the workbook's club, the fencer's club at the time (today's clubs would give 2023's Strongest Club to
// another club than the league did). Short names -> the club's HEMA Ratings name; names not listed stay.
// MSS, BMC and SOS (one fencer each: Edward Craig, Daniel Cooper, Patrick Bromfield) are unexplained: they show the fencer's
// current HEMA Ratings club (Nelson, 2027-01-02).
const PAST_CLUBS = {
  "ASSSS": "Australis Scherma Scuola di Spada e Sciabola", "Auckland Sword & Shield": "Auckland Sword and Shield",
  "Big Tree": "Big Tree Combat Academy", "BSIS": "Brisbane School of Iberian Swordsmanship",
  "Canterbury HFC": "Canterbury Historical Fencing Club", "CESA": "Cairns European Sword Academy", "CIA": "Collegium in Armis",
  "FCoA": "Fitzroy College of Arms", "FSV": "Fechtschule Victoria", "GLECA": "Glen Lachlann Estate College of Arms",
  "HEFT": "Historical European Fighting Tasmania", "Invicta": "Invicta Fencing Academy", "Invicta Fencing": "Invicta Fencing Academy",
  "Iron Folk Combat": "IronFolk Combat", "Ironclad": "Ironclad Academy Of The Sword", "MMC": "Melbourne Messer Club",
  "SdB": "Spada di Bolognese", "SHF": "The School of Historical Fencing", "Stoccata": "Stoccata School of Defence",
  "Sword Fighter": "Sword Fighter Gold Coast", "Sword-Point": "Sword-Point College of Arms", "Ursa Major": "Ursa Major HEMA Academy",
  "Vanguard": "Vanguard Swordsmanship Academy", "VHCA": "Victorian Historical Combat Academy", "WMCC": "Whangarei Medieval Combat Club",
  "MSS": "Melbourne Historical Fencing", "BMC": "Western Wolves", "SOS": "Ursa Major HEMA Academy"
};
// Points on an event sheet that the workbook's Leaderboard sheet missed: "year name" -> its (too low) total. The event sheet is used.
const SHORT_TOTALS = { "2023 Michael Smallridge": 0, "2023 Denis Antipov": 1.5, "2023 Edward Carey": 0 };
// Workbook club spellings (used only if a fighter has no club on HEMA Ratings). Confirmed by Nelson, 2026-12-07.
const CLUB_FIXES = { "Aucklan Longsword": "Auckland Longsword", "FCoA": "Fitzroy College of Arms" };
// The 2016-2020 images: names that differ from HEMA Ratings -> fighter id. Same club and state, unless noted. All confirmed by Nelson, 2027-01-02.
const LISTED_ALIASES = {
  "Chris Denby": "1762", "Chris Godwin": "1771", "Dan Arnold": "1789", "Kristian Guevarra": "1764", "Alexander Roberson": "1778",
  "Jay Mackley": "1802", "Rhys Kinslough": "1797", "Ben Keillor": "3272", "Ben Keiller": "3272", "Ben Keiler": "3272",
  "Ben Pope": "1795", "Ben Spratt": "1799", "Ken Yuen": "3079", "Max Kerault": "2750", "Carter Walsh": "1790",
  "Aloysius Gindi Wauchope": "527", "Lachy Baily": "5380", "Jeff Alvres": "3111", "Jeff Alvrez": "3111", "Samuel Webb": "8071",
  "Matt Simpson": "2739", "Tanzer, Ryan": "1763", "Sean Recihman": "1800", "Chrispher Stanley": "8675",
  "Joshua Smith-Monaghan": "3275", "Benjamin Gordon-Edwards": "8835",
  "Woody Craig": "2748",            // Edward Craig: at the 2017 events where Woody Craig scored
  "Emma Fowler": "1366",            // Emma O'Toner: at the 2016-2019 events where Emma Fowler scored; no Fowler was at the 2018 ones
  "Chanara Gettons": "3318",        // Chanara Paratz: at Sydney Super Series 2019, the only Chanara on HEMA Ratings
  "Harry Ridgeway": "943",          // Harrison Ridgeway: the only close match
  "Dimitri Pinney": "3270",         // Dimitri Blake, same club
  "Ingulf Kohlweiss": "1332",       // Ingulf Popp-Kohlweiss, INDES
  "Sky Chen": "2744",               // listed under China; at the same events
  "Jerry Gullotti": "5039"          // listed under Italy, same club
};
// Short school names in the images (PAST_CLUBS covers the rest; names not listed stay as written).
const LISTED_CLUBS = {
  "ASA": "Adelaide Sword Academy", "VSA": "Vanguard Swordsmanship Academy", "Darksun": "House Darksun",
  "Big Tree Combat": "Big Tree Combat Academy", "BTCA": "Big Tree Combat Academy", "Stocatta": "Stoccata School of Defence",
  "HERA": "Historical European Rapier Academy", "Prima Spada": "Prima Spada School of Fence", "Waterloo SG": "Waterloo Sparring Group",
  "BSS": "Bratislavsk\u00fd \u0161ermiarsky spolok", "TSC": "Trnavsk\u00fd \u0160ermiarsky Cech", "Zward&Steen": "Zwaard & Steen"
};
const LISTED_STATES = {
  "queensland": "QLD", "victoria": "VIC", "south australia": "SA", "new south wales": "NSW",
  "west australia": "WA", "western austrlia": "WA", "usa": "USA", "uk": "UK", "netherlands": "Netherlands", "": ""
};
// Row whose cells do not add up to the image's total: the total counts (it matches the printed rank) -> [cells, total].
const LISTED_TOTALS = { "2019 Christopher Robson": [2, 1.5] };
// Weapon leaderboard row whose cells do not add up to its total; the cells count (no event for the rest; same rank) -> [cells, total].
const LISTED_WEAPON_TOTALS = { "2017 Dan Arnold": [4.5, 5] };
const AUNZ = /^(Australia|New Zealand)$/;
const RATINGSETS = [1, 5, 4, 3, 9, 6];
const DELAY_MS = 2000;

// Division name -> HEMA Ratings division id (as in index.html's WEAPON_NAMES). Order matters: rapier & dagger before rapier.
// 0: a listed division outside the site's six (past seasons); it counts in the National table only.
const WEAPONS = [
  [/side\s*sword\s*(and|&)\s*dagger|broad\s*sword|single\s*sword|spear|^dagger$|dussack|^marozzo|^3 weapons$|^mixed$|^team$/i, 0],
  [/^s\s*&\s*b$/i, 6],
  [/rapier\s*(and|&)\s*dagger/i, 4], [/rapier/i, 5], [/sword\s*(and|&)\s*buckler/i, 6],
  [/side\s*sword/i, 9], [/sab(re|er)/i, 3], [/long\s*sword/i, 1]
];

function unzip(buf) {
  // Central directory: find the end record, then read each entry's local header and data.
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("Not a zip file (no end of central directory)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("Bad zip central directory");
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + csize);
    files[name] = () => (method === 0 ? data : zlib.inflateRawSync(data)).toString("utf8");
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

const decode = s => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    : ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[e.toLowerCase()]);
const textOf = xml => decode([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(""));

function readWorkbook(file) {
  const z = unzip(fs.readFileSync(file));
  const shared = z["xl/sharedStrings.xml"]
    ? [...z["xl/sharedStrings.xml"]().matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1])) : [];
  const rels = Object.fromEntries([...z["xl/_rels/workbook.xml.rels"]().matchAll(/<Relationship\b[^>]*>/g)].map(m =>
    [(m[0].match(/Id="([^"]+)"/) || [])[1], (m[0].match(/Target="([^"]+)"/) || [])[1]]));
  const sheets = [];
  for (const m of z["xl/workbook.xml"]().matchAll(/<sheet\b[^>]*>/g)) {
    const name = decode((m[0].match(/name="([^"]*)"/) || [])[1]);
    const target = rels[(m[0].match(/r:id="([^"]+)"/) || [])[1]].replace(/^\//, "");
    const xml = z[target.startsWith("xl/") ? target : "xl/" + target]();
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = {};
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = (c[1].match(/r="([A-Z]+)\d+"/) || [])[1];
        const type = (c[1].match(/t="([^"]+)"/) || [])[1];
        const inner = c[2] || "";
        const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        if (type === "inlineStr") row[ref] = textOf(inner);
        else if (v == null) continue;
        else if (type === "s") row[ref] = shared[Number(v)];
        else if (type === "str") row[ref] = decode(v);
        else row[ref] = Number(v);
      }
      rows.push(row);
    }
    sheets.push({ name, rows });
  }
  return sheets;
}

const clean = s => String(s ?? "").replace(/\s+/g, " ").trim();
const norm = s => clean(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Every fighter on the six divisions' rating lists, inactive included, every country: id -> {id, n, nat, club}.
async function hemaratingsFighters() {
  const people = new Map();
  let last = 0;
  for (const id of RATINGSETS) {
    const url = `https://hemaratings.com/periods/details/?ratingsetid=${id}&includeinactive=true`;
    const cached = cacheDir && path.join(cacheDir, `inactive-${id}.html`);
    let html;
    if (cached && fs.existsSync(cached)) html = fs.readFileSync(cached, "utf8");
    else {
      const wait = last + DELAY_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "text/html" } });
      last = Date.now();
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      html = await res.text();
      if (cached) { fs.mkdirSync(cacheDir, { recursive: true }); fs.writeFileSync(cached, html); }
    }
    for (const m of html.matchAll(/<a href="\/fighters\/details\/(\d+)\/">([^<]*)<\/a>/g)) {
      if (people.has(m[1])) continue;
      const row = html.slice(m.index, html.indexOf("</tr>", m.index));
      people.set(m[1], {
        id: m[1], n: clean(decode(m[2])),
        nat: decode((row.match(/data-search="([^"]*)"/) || [])[1] || ""),
        club: clean(decode((row.match(/\/clubs\/details\/\d+\/">([^<]*)</) || [])[1] || ""))
      });
    }
  }
  if (people.size < 1000) throw new Error(`Only ${people.size} fighters read from HEMA Ratings: page format changed?`);
  return people;
}
const cols = row => Object.keys(row).sort((a, b) => a.length - b.length || a.localeCompare(b));

// One season's data from its workbook. past: a finished season (events named and ordered as on the Leaderboard sheet).
function buildSeason(file, year, hr, past) {
  const sheets = readWorkbook(file);
  const lb = sheets.find(s => /^leaderboard$/i.test(s.name));
  if (!lb) throw new Error('No "Leaderboard" sheet');
  const head = lb.rows[0];
  const colOf = re => cols(head).find(c => re.test(clean(head[c])));
  const [cName, cClub, cState] = [colOf(/^fencer name$/i), colOf(/^club$/i), colOf(/^state$/i)];
  if (!cName || !cClub || !cState) throw new Error("Leaderboard sheet needs Fencer Name, Club and State columns");
  const info = new Map();
  for (const r of lb.rows.slice(1)) {
    const n = clean(r[cName]);
    if (!n) continue;
    const prev = info.get(n);
    const club = clean(r[cClub]), state = STATE_OVERRIDES[`${year} ${n}`] || clean(r[cState]).toUpperCase() || STATE_FIXES[n] || "";
    if (prev && (prev.club !== club || prev.state !== state)) console.warn(`Warning: ${n} is listed twice with different club/state; using the first`);
    if (!prev) info.set(n, { club, state });
  }

  const events = [];
  const fencers = new Map();
  for (const s of sheets) {
    if (NOT_EVENTS.test(s.name.trim()) || !s.rows.length) continue;
    const h = s.rows[0];
    const nameCol = cols(h).find(c => /^(fencer name|#REF!)$/i.test(clean(h[c]))); // #REF!: a broken link in two Marozzo Cup sheets
    const totalCol = cols(h).find(c => /^total$/i.test(clean(h[c])));
    if (!nameCol || !totalCol) { console.warn(`Skipping sheet "${s.name}": no Fencer Name / Total columns`); continue; }
    const divCols = cols(h).filter(c => c > totalCol && c.length >= totalCol.length && clean(h[c]));
    const divisions = divCols.map(c => {
      const label = clean(h[c]).replace(/\s*\+\s*\d+$/, ""); // "Rapier 33 +1": the +1 is the size bonus
      const size = Number((label.match(/(\d+)\s*\)?\s*$/) || [])[1]) || null;
      const name = label.replace(/\(?\s*\d+\s*\)?\s*$/, "").trim();
      const w = (WEAPONS.find(([re]) => re.test(name)) || [])[1];
      if (w == null) throw new Error(`Sheet "${s.name}": cannot tell the weapon of division "${label}"`);
      return { name: name.charAt(0).toUpperCase() + name.slice(1), w, size };
    });
    const e = events.length;
    events.push({ name: s.name.trim(), divisions });
    for (const r of s.rows.slice(1)) {
      const raw = clean(r[nameCol]), n = NAME_FIXES[raw] || raw;
      if (!n) continue;
      let sum = 0;
      divCols.forEach((c, d) => {
        const p = Number(r[c]) || 0;
        if (!p) return;
        sum += p;
        if (!fencers.has(n)) fencers.set(n, []);
        fencers.get(n).push([e, d, p]);
      });
      if (Math.abs(sum - (Number(r[totalCol]) || 0)) > 1e-9) throw new Error(`Sheet "${s.name}": ${n}'s divisions add to ${sum}, Total says ${r[totalCol]}`);
    }
  }

  if (past) tidyEvents(events, fencers, lb, cols(head).filter(c => !/^(fencer name|club|state|total|rank)$/i.test(clean(head[c])) && clean(head[c])));

  // Check against the Leaderboard sheet's totals (a fencer listed twice there is compared on their highest row).
  const lbTotal = new Map();
  const cTotal = colOf(/^total$/i);
  if (cTotal) for (const r of lb.rows.slice(1)) {
    const n = clean(r[cName]);
    if (n) lbTotal.set(n, Math.max(lbTotal.get(n) ?? -Infinity, Number(r[cTotal]) || 0));
  }
  // Match to HEMA Ratings: ALIASES first, then the exact name (ignoring case and accents); several fighters with
  // the name -> the one from Australia or New Zealand, else stop. A name match from another country, for a fencer the
  // workbook places in Australia or New Zealand, is accepted only at the workbook's club (e.g. a French national at an NZ
  // club); at another club it may be a namesake, so the build stops: confirm it with an ALIASES entry.
  const byName = new Map();
  for (const p of hr.values()) { const k = norm(p.n); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(p); }
  const byId = new Map(), dropped = [], renamed = [], foreign = [];
  for (const [n, pts] of fencers) {
    const i = info.get(n);
    if (!i) throw new Error(`${n} scored points but is not on the Leaderboard sheet (no club or state)`);
    const total = pts.reduce((t, x) => t + x[2], 0);
    if (cTotal && Math.abs(total - (lbTotal.get(n) ?? 0)) > 1e-9 && SHORT_TOTALS[`${year} ${n}`] !== (lbTotal.get(n) ?? 0)) throw new Error(`${n}: events add to ${total}, Leaderboard sheet says ${lbTotal.get(n)}`);
    let f = ALIASES[n] ? hr.get(ALIASES[n]) : null;
    if (ALIASES[n] && !f) throw new Error(`Alias for ${n}: fighter ${ALIASES[n]} is not on the HEMA Ratings lists`);
    if (!f) {
      let hits = byName.get(norm(n)) || [];
      const all = hits;
      if (hits.length > 1) hits = hits.filter(h => AUNZ.test(h.nat));
      if (all.length > 1 && hits.length !== 1) throw new Error(`${n}: ${all.length} HEMA Ratings fighters of that name ` +
        `(${all.map(h => `${h.id} ${h.nat || "?"}`).join(", ")}), ${hits.length} from Australia or New Zealand; add the right one to ALIASES`);
      f = hits[0];
      if (f && TITLE_STATE[i.state] && !AUNZ.test(f.nat) && norm(f.club || "") !== norm(CLUB_FIXES[i.club] || i.club || "")) {
        foreign.push(`${n} (${i.state}, club ${i.club || "none"} in the workbook): fighter ${f.id}, ${f.nat || "no country"}, club ${f.club || "none"}`);
        continue;
      }
    }
    if (!f) { dropped.push(`${n} (${i.state || "no state"}, ${total} points)`); continue; }
    if (f.n !== n) renamed.push(`${n} -> ${f.n}`);
    const prev = byId.get(f.id);
    if (prev) { prev.pts.push(...pts); continue; }
    const ts = TITLE_STATE[i.state] || null;
    byId.set(f.id, { n: f.n, id: f.id, club: (past && (PAST_CLUBS[i.club] || i.club)) || f.club || CLUB_FIXES[i.club] || i.club, state: i.state, ts, pts });
  }
  if (foreign.length) throw new Error(`Matched by name to a fighter from outside Australia and New Zealand, though the workbook ` +
    `places them there. If it is the same person, add them to ALIASES; if not, they are not on HEMA Ratings:\n  ${foreign.join("\n  ")}`);
  const out = [...byId.values()].sort((a, b) => a.n.localeCompare(b.n));
  for (const f of out) f.pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const data = {
    year, source: path.basename(file), generated: new Date().toISOString().slice(0, 10),
    titleStates: TITLE_STATES, events, fencers: out
  };
  const nDiv = events.reduce((t, e) => t + e.divisions.length, 0);
  console.log(`${year}: ${events.length} events, ${nDiv} divisions, ${out.length} fencers with points ` +
    `(${out.filter(f => !f.ts).length} not eligible for titles: ${out.filter(f => !f.ts).map(f => `${f.n} (${f.state || "no state"})`).join(", ")})`);
  if (renamed.length) console.log(`Names from HEMA Ratings: ${renamed.join("; ")}`);
  if (dropped.length) console.log(`Left out, not found on HEMA Ratings: ${dropped.join("; ")}`);
  return data;
}

// Past seasons: drop divisions with no points (planned but not scored), then name and order the events as the Leaderboard
// sheet does (its columns run in calendar order; one 2025 sheet still has the previous year's name). Each sheet is paired
// with the column whose points match it best.
function tidyEvents(events, fencers, lb, eventCols) {
  const scored = new Set([...fencers.values()].flat().map(([e, d]) => `${e} ${d}`));
  const byEvent = events.map((e, ei) => {
    const m = new Map();
    for (const [n, pts] of fencers) for (const [pe, , p] of pts) if (pe === ei) m.set(n, (m.get(n) || 0) + p);
    return m;
  });
  const nameCol = cols(lb.rows[0]).find(c => /^fencer name$/i.test(clean(lb.rows[0][c])));
  const order = events.map((e, ei) => {
    const agree = c => lb.rows.slice(1).filter(r => Number(r[c]) && byEvent[ei].get(clean(r[nameCol])) === Number(r[c])).length;
    const c = eventCols.slice().sort((a, b) => agree(b) - agree(a))[0];
    if (agree(c) < 0.75 * byEvent[ei].size) throw new Error(`Sheet "${e.name}": no Leaderboard column matches its points`);
    return { ei, c, pos: eventCols.indexOf(c), name: clean(lb.rows[0][c]) };
  }).sort((a, b) => a.pos - b.pos);
  if (new Set(order.map(o => o.c)).size !== events.length) throw new Error("Two event sheets match the same Leaderboard column");
  const newE = [], newD = [];
  const tidy = order.map((o, i) => {
    newE[o.ei] = i;
    const old = events[o.ei], divisions = [];
    newD[o.ei] = old.divisions.map((d, di) => scored.has(`${o.ei} ${di}`) ? divisions.push(d) - 1 : null);
    return { name: o.name.toLowerCase() === old.name.toLowerCase() ? old.name : o.name, divisions };
  });
  events.splice(0, events.length, ...tidy);
  for (const pts of fencers.values()) for (const p of pts) { const e = p[0]; p[0] = newE[e]; p[1] = newD[e][p[1]]; }
}

// 2016 fencers who are in no later image: the state every later fencer of their school has (Ironclad: South Australia).
const LISTED_2016_STATES = { "Dayne Lawrence": "SA", "Mark Krebbex": "SA" };
// Fencers not on HEMA Ratings are kept in these seasons, marked hr: false (Nelson, 2027-01-02: an exception for the AHFL
// points view only), so the tables match the league's.
// The 2016-2020 seasons from LISTED_FILE, each row checked against the image's total and rank.
function buildListedSeasons(hr) {
  const byName = new Map();
  for (const p of hr.values()) { const k = norm(p.n); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(p); }
  const seasons = {};
  let s = null, prev = null, pos = 0, rank = 0, w = 0, cols = []; // w: 0 for an overall leaderboard, else the weapon; cols: weapon leaderboard columns -> event
  for (const line of fs.readFileSync(path.join(__dirname, "..", "data", LISTED_FILE), "utf8").split(/\r?\n/)) {
    if (!line.trim() || line[0] === "#") continue;
    const c = line.replace(/^==/, "").split("|").map(clean);
    if (line.startsWith("==")) {
      prev = null; pos = 0;
      w = Number(c[2]) || 0;
      if (w) { s = seasons[c[0]]; s.weapons.push(w); s.source += `, ${c[1]}`; continue; }
      s = seasons[c[0]] = { year: Number(c[0]), source: c[1], generated: new Date().toISOString().slice(0, 10), totalsOnly: true,
        titleStates: TITLE_STATES, weapons: [], events: [], fencers: [] };
      continue;
    }
    if (c[0] === "events" && w) {
      cols = c.slice(1).map(name => s.events.findIndex(e => e.name === name));
      if (cols.includes(-1)) throw new Error(`${s.year} weapon ${w}: unknown event among ${c.slice(1).join(", ")}`);
      continue;
    }
    if (c[0] === "events") { s.events = c.slice(1).map(name => ({ name, divisions: [{ name: "All weapons", w: 0, size: null }] })); continue; }
    const [n, school, where] = c.slice(1), at = `${s.year} ${n}`;
    const total = Number(c[c.length - 1]), cells = c.slice(4, -1).map(Number);
    if (cells.length !== (w ? cols.length : s.events.length) || [total, ...cells].some(Number.isNaN)) throw new Error(`${at}: wrong number of columns`);
    let pts = cells.flatMap((p, e) => p ? [[e, 0, p]] : []);
    const sum = pts.reduce((t, x) => t + x[2], 0), fix = LISTED_TOTALS[at];
    if (fix && pts.length === 1 && fix[0] === sum && fix[1] === total) pts = [[pts[0][0], 0, total]];
    else if (sum !== total && !(w && (LISTED_WEAPON_TOTALS[at] || []).join() === `${sum},${total}`)) throw new Error(`${at}: events add to ${sum}, the image says ${total}`);
    pos++;
    if (total !== prev) { rank = pos; prev = total; }
    if (Number(c[0]) !== (s.year === 2020 || (s.year === 2017 && w) ? pos : rank)) throw new Error(`${at}: rank ${c[0]} in the image, ${rank} by points`); // these two number ties in turn
    if (w) { // split the weapon's points out of the event's total
      const f = s.fencers.find(x => x.src === n);
      if (!f) throw new Error(`${at}: on the weapon ${w} leaderboard but not the overall one`);
      for (const [i, , p] of pts) {
        const rest = f.pts.find(x => x[0] === cols[i] && x[1] === 0);
        if (!rest || rest[2] < p) throw new Error(`${at}: ${p} points for weapon ${w} at ${s.events[cols[i]].name}, more than the overall leaderboard gives`);
        rest[2] -= p;
        f.pts.push([cols[i], w, p]); // the weapon for now; its division below
      }
      continue;
    }
    const state = LISTED_STATES[where.toLowerCase()];
    if (state == null) throw new Error(`${at}: unknown state "${where}"`);
    const alias = LISTED_ALIASES[n] || ALIASES[n];
    let f = alias ? hr.get(alias) : null;
    if (alias && !f) throw new Error(`Alias for ${n}: fighter ${alias} is not on the HEMA Ratings lists`);
    if (!f) {
      const all = byName.get(norm(n)) || [], hits = all.length > 1 ? all.filter(h => AUNZ.test(h.nat)) : all;
      if (all.length && hits.length !== 1) throw new Error(`${at}: several HEMA Ratings fighters of that name; add the right one to LISTED_ALIASES`);
      f = hits[0];
      if (f && TITLE_STATE[state] && !AUNZ.test(f.nat)) throw new Error(`${at}: matches fighter ${f.id} from ${f.nat}; confirm in LISTED_ALIASES`);
    }
    if (!f) {
      const st = state || (s.year === 2016 && LISTED_2016_STATES[n]) || "";
      s.fencers.push({ src: n, n, id: null, hr: false, club: LISTED_CLUBS[school] || PAST_CLUBS[school] || school, state: st, ts: TITLE_STATE[st] || null, pts });
      continue;
    }
    if (s.fencers.some(x => x.id === f.id)) throw new Error(`${at}: fighter ${f.id} is listed twice`);
    s.fencers.push({ src: n, n: f.n, id: f.id, club: LISTED_CLUBS[school] || PAST_CLUBS[school] || school, state, ts: TITLE_STATE[state] || null, pts });
  }
  // The 2016 image has no states: an Australian or New Zealander takes the state of their next season.
  for (const f of seasons[2016].fencers) {
    if (!f.id || !AUNZ.test(hr.get(f.id).nat)) continue;
    const next = [2017, 2018, 2019, 2020].map(y => seasons[y].fencers.find(x => x.id === f.id)).find(Boolean);
    if (!next) throw new Error(`2016 ${f.n}: no later season to take the state from`);
    f.state = next.state; f.ts = next.ts;
  }
  for (const x of Object.values(seasons)) {
    // Weapon ids -> divisions: each event gets the weapons scored there, then what is left ("Other weapons").
    if (x.weapons.length) x.events.forEach((e, ei) => {
      const at = x.fencers.flatMap(f => f.pts.filter(p => p[0] === ei && p[2]));
      const ws = [...x.weapons, 0].filter(id => at.some(p => p[1] === id));
      e.divisions = ws.map(id => ({ name: id ? { 1: "Longsword", 5: "Rapier" }[id] : "Other weapons", w: id, size: null }));
      for (const p of at) p[1] = ws.indexOf(p[1]);
    });
    for (const f of x.fencers) { delete f.src; f.pts = f.pts.filter(p => p[2]).sort((a, b) => a[0] - b[0] || a[1] - b[1]); }
    console.log(`${x.year}: ${x.events.length} events, ${x.fencers.length} fencers with points (${x.fencers.filter(f => !f.ts).length} not eligible for titles)` +
      `. Not on HEMA Ratings: ${x.fencers.filter(f => f.hr === false).map(f => f.n).join(", ") || "none"}`);
    x.fencers.sort((a, b) => a.n.localeCompare(b.n));
  }
  return seasons;
}

async function main() {
  const hr = await hemaratingsFighters();
  const head = "// Generated by tools/build-ahfl.js from the AHFL's season workbook. Do not edit by hand.\n";
  if (args.includes("--past")) {
    const seasons = buildListedSeasons(hr);
    for (const [y, f] of Object.entries(PAST_FILES)) seasons[y] = buildSeason(path.join(__dirname, "..", "data", f), Number(y), hr, true);
    fs.writeFileSync(PAST_OUT, head.replace("season workbook", "workbooks for past seasons and data/" + LISTED_FILE) + `window.AHFL_PAST = ${JSON.stringify(seasons)};\n`);
    console.log(`Wrote ${PAST_OUT}`);
  } else {
    const data = buildSeason(file, year, hr, false);
    fs.writeFileSync(OUT, head + `window.AHFL = ${JSON.stringify(data)};\n`);
    console.log(`Wrote ${OUT}`);
  }
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
