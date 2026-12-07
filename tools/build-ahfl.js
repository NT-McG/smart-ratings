#!/usr/bin/env node
// Builds ahfl.js (window.AHFL) from the AHFL's season workbook (data/ahfl-<year>.xlsx).
// The workbook is the league's own: one sheet per event (columns Fencer Name | STATE | Total | one column per listed
// division, headed "<division> <size>", holding the points scored there, bonuses included), and a "Leaderboard" sheet
// (Fencer Name | Club | State | ...) that gives each fencer's club and state. Points are copied, not recalculated.
// Usage: node tools/build-ahfl.js [path/to/workbook.xlsx] [--year 2026]
// No dependencies: reads the .xlsx (a zip of XML files) with Node's zlib.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const args = process.argv.slice(2);
const yearArg = args.indexOf("--year");
const year = yearArg >= 0 ? Number(args[yearArg + 1]) : 2026;
const file = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--year") ||
  path.join(__dirname, "..", "data", `ahfl-${year}.xlsx`);
const OUT = path.join(__dirname, "..", "ahfl.js");

// Sheets that are not events.
const NOT_EVENTS = /^(leaderboard|rankings|cheat sheet|copy of .*|centuri.*)$/i;
// States that can hold AHFL titles (NZ counts as one state). Anyone else (overseas, or no state) scores but holds no title.
const TITLE_STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA", "NZ"];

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
const cols = row => Object.keys(row).sort((a, b) => a.length - b.length || a.localeCompare(b));

function main() {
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
  const out = [];
  for (const [n, pts] of fencers) {
    const i = info.get(n);
    if (!i) throw new Error(`${n} scored points but is not on the Leaderboard sheet (no club or state)`);
    const total = pts.reduce((t, x) => t + x[2], 0);
    if (cTotal && Math.abs(total - lbTotal.get(n)) > 1e-9) throw new Error(`${n}: events add to ${total}, Leaderboard sheet says ${lbTotal.get(n)}`);
    out.push({ n, club: i.club, state: i.state, title: TITLE_STATES.includes(i.state), pts });
  }
  out.sort((a, b) => a.n.localeCompare(b.n));

  const data = {
    year, source: path.basename(file), generated: new Date().toISOString().slice(0, 10),
    titleStates: TITLE_STATES, events, fencers: out
  };
  fs.writeFileSync(OUT,
    "// Generated by tools/build-ahfl.js from the AHFL's season workbook. Do not edit by hand.\n" +
    `window.AHFL = ${JSON.stringify(data)};\n`);
  const nDiv = events.reduce((t, e) => t + e.divisions.length, 0);
  console.log(`Wrote ${OUT}: ${events.length} events, ${nDiv} divisions, ${out.length} fencers with points ` +
    `(${out.filter(f => !f.title).length} not eligible for titles: ${out.filter(f => !f.title).map(f => `${f.n} (${f.state || "no state"})`).join(", ")})`);
}

main();
