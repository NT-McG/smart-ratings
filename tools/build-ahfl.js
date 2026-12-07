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

// Sheets that are not events.
const NOT_EVENTS = /^(leaderboard|rankings|cheat sheet|copy of .*|centuri.*)$/i;
// Workbook state -> the state it counts for in state titles (NZ counts as one state; ACT counts as NSW: Nelson, 2026-12-07).
// Anyone else (overseas, or no state) scores but holds no title (Nelson, 2026-12-07).
const TITLE_STATE = { NSW: "NSW", ACT: "NSW", NT: "NT", QLD: "QLD", SA: "SA", TAS: "TAS", VIC: "VIC", WA: "WA", NZ: "NZ" };
const TITLE_STATES = ["NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA", "NZ"];

// Workbook names that differ from HEMA Ratings, or that match a fighter from outside AU/NZ at another club -> fighter id. Katie Livingston confirmed by Nelson; the others
// are the only close match on HEMA Ratings (James Campbell: the workbook's own Centurians sheet links fighter 1770).
const ALIASES = {
  "Katie Livingston": "6795",       // Katherine Livingston
  "James Campbell": "1770",         // Jim Campbell
  "Mark Morris": "13971",           // Mark Marb Morris
  "Henry Mitchel-Hibbert": "10715", // Henry Mitchell-Hibbert
  "Yat Chung (MJ) Ma": "5103",      // Ma Yat Chung
  "Yong Jun Yeo": "8190"            // Yeo Yong Jun
};
// Workbook club spellings (used only if a fighter has no club on HEMA Ratings). Confirmed by Nelson, 2026-12-07.
const CLUB_FIXES = { "Aucklan Longsword": "Auckland Longsword", "FCoA": "Fitzroy College of Arms" };
const AUNZ = /^(Australia|New Zealand)$/;
const RATINGSETS = [1, 5, 4, 3, 9, 6];
const DELAY_MS = 2000;

// Division name -> HEMA Ratings division id (as in index.html's WEAPON_NAMES). Order matters: rapier & dagger before rapier.
const WEAPONS = [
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

async function main() {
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
    const club = clean(r[cClub]), state = clean(r[cState]).toUpperCase();
    if (prev && (prev.club !== club || prev.state !== state)) console.warn(`Warning: ${n} is listed twice with different club/state; using the first`);
    if (!prev) info.set(n, { club, state });
  }

  const events = [];
  const fencers = new Map();
  for (const s of sheets) {
    if (NOT_EVENTS.test(s.name.trim()) || !s.rows.length) continue;
    const h = s.rows[0];
    const nameCol = cols(h).find(c => /^fencer name$/i.test(clean(h[c])));
    const totalCol = cols(h).find(c => /^total$/i.test(clean(h[c])));
    if (!nameCol || !totalCol) { console.warn(`Skipping sheet "${s.name}": no Fencer Name / Total columns`); continue; }
    const divCols = cols(h).filter(c => c > totalCol && c.length >= totalCol.length && clean(h[c]));
    const divisions = divCols.map(c => {
      const label = clean(h[c]);
      const size = Number((label.match(/(\d+)\s*\)?\s*$/) || [])[1]) || null;
      const name = label.replace(/\(?\s*\d+\s*\)?\s*$/, "").trim();
      const w = (WEAPONS.find(([re]) => re.test(name)) || [])[1];
      if (!w) throw new Error(`Sheet "${s.name}": cannot tell the weapon of division "${label}"`);
      return { name: name.charAt(0).toUpperCase() + name.slice(1), w, size };
    });
    const e = events.length;
    events.push({ name: s.name.trim(), divisions });
    for (const r of s.rows.slice(1)) {
      const n = clean(r[nameCol]);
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
  const hr = await hemaratingsFighters();
  const byName = new Map();
  for (const p of hr.values()) { const k = norm(p.n); if (!byName.has(k)) byName.set(k, []); byName.get(k).push(p); }
  const byId = new Map(), dropped = [], renamed = [], foreign = [];
  for (const [n, pts] of fencers) {
    const i = info.get(n);
    if (!i) throw new Error(`${n} scored points but is not on the Leaderboard sheet (no club or state)`);
    const total = pts.reduce((t, x) => t + x[2], 0);
    if (cTotal && Math.abs(total - lbTotal.get(n)) > 1e-9) throw new Error(`${n}: events add to ${total}, Leaderboard sheet says ${lbTotal.get(n)}`);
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
    byId.set(f.id, { n: f.n, id: f.id, club: f.club || CLUB_FIXES[i.club] || i.club, state: i.state, ts, pts });
  }
  if (foreign.length) throw new Error(`Matched by name to a fighter from outside Australia and New Zealand, though the workbook ` +
    `places them there. If it is the same person, add them to ALIASES; if not, they are not on HEMA Ratings:\n  ${foreign.join("\n  ")}`);
  const out = [...byId.values()].sort((a, b) => a.n.localeCompare(b.n));
  for (const f of out) f.pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const data = {
    year, source: path.basename(file), generated: new Date().toISOString().slice(0, 10),
    titleStates: TITLE_STATES, events, fencers: out
  };
  fs.writeFileSync(OUT,
    "// Generated by tools/build-ahfl.js from the AHFL's season workbook. Do not edit by hand.\n" +
    `window.AHFL = ${JSON.stringify(data)};\n`);
  const nDiv = events.reduce((t, e) => t + e.divisions.length, 0);
  console.log(`Wrote ${OUT}: ${events.length} events, ${nDiv} divisions, ${out.length} fencers with points ` +
    `(${out.filter(f => !f.ts).length} not eligible for titles: ${out.filter(f => !f.ts).map(f => `${f.n} (${f.state || "no state"})`).join(", ")})`);
  if (renamed.length) console.log(`Names from HEMA Ratings: ${renamed.join("; ")}`);
  if (dropped.length) console.log(`Left out, not found on HEMA Ratings: ${dropped.join("; ")}`);
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
