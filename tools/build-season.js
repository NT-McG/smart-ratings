#!/usr/bin/env node
// Builds season.js: the season performance rating per division, for the page's Season view.
//
// Usage:  node tools/build-season.js [year] [--cache <dir>] [--out <file>]
//   year     defaults to the current year
//   --cache  keep fetched hemaratings pages in <dir> and reuse them on the next run
//   --out    output file, default season.js next to index.html
// Needs Node 18+ (built-in fetch). No dependencies.
//
// Rule (approved by Nelson, 2026-12-02):
//   - Bouts from the year's events held in Australia or New Zealand, per division (all tiers of that division).
//   - A fencer's season performance rating is the rating at which their expected score against the
//     opponents they actually fenced equals their actual score (win 1, draw 0.5, loss 0; double losses ignored).
//   - Opponent strength = that opponent's current published rating in the division (worldwide list, via the worker).
//   - Each record gets PRIOR_DRAWS assumed draws against the AU/NZ median-rated fencer, so small samples are pulled toward average.
//   - Listed at MIN_BOUTS bouts or more. Fencers with bouts at only one event are marked provisional.
//   - Divisions in PROVISIONAL_DIVISIONS are shown as provisional as a whole (too few events in the season).
//
// Also writes `wins` per division for the Wins view: every AU/NZ fencer with a bout in the division, with wins,
// draws, losses and events over ALL their bouts (including opponents with no published rating). Not part of the rule above.
//
// Also writes `career`: all-time wins per division, from the record table on each fencer's hemaratings fighter page
// (all steel tournaments of the weapon: mixed, men's, women's and underrepresented genders), for every fencer in a
// wins list and every AU/NZ fencer on a division's rating list, inactive fencers included (`includeinactive=true`),
// so centurions who did not fence a division this season are covered too. `careerClubs` holds the club from the
// lists for fencers not in a wins list. Used for the Wins view's centurion crowns (one per 100 career wins).
// Only the start of each fighter page is read.

const fs = require("fs");
const path = require("path");

const WORKER_URL = "https://icy-term-5678.nt-mcguigan.workers.dev"; // same as CONFIG.dataUrl in index.html
const PRIOR_DRAWS = 4;
const MIN_BOUTS = 10;
const PROVISIONAL_DIVISIONS = new Set(["4", "6"]); // Rapier & Dagger, Sword & Buckler
const DELAY_MS = 2000; // between hemaratings page fetches
const FIGHTER_DELAY_MS = 5000; // between fighter pages: at 2 s hemaratings started refusing (HTTP 403) after ~100 pages

// Division id (hemaratings ratingsetid) -> tournament names that count. "Underrepresented Genders" and women's
// tournaments belong to other rating sets and are not matched.
const DIVISIONS = {
  "1": { name: "Longsword", match: /^(Mixed|Men's) Steel Longsword\b/ },
  "5": { name: "Rapier", match: /^(Mixed|Men's) Steel Single Rapier\b/ },
  "4": { name: "Rapier & Dagger", match: /^(Mixed|Men's) Steel Rapier & Dagger\b/ },
  "3": { name: "Sabre", match: /^(Mixed|Men's) Steel Sabre\b/ },
  "9": { name: "Sidesword", match: /^(Mixed|Men's) Steel Single Sidesword\b/ },
  "6": { name: "Sword & Buckler", match: /^(Mixed|Men's) Steel .*Sword (&|and) Buckler\b/ }
};

// Career record rows (fighter page "Division" column, e.g. "Women's Steel Single Rapier") -> division id.
// Any gender category; "Sword & Buckler" is case-sensitive so "Sidesword & Buckler" does not count as sword & buckler.
const CAREER = {
  "1": /\bSteel Longsword\b/,
  "5": /\bSteel Single Rapier\b/,
  "4": /\bSteel Rapier (&|and) Dagger\b/,
  "3": /\bSteel Sabre\b/,
  "9": /\bSteel Single Sidesword\b/,
  "6": /\bSteel .*Sword (&|and) Buckler\b/
};

const fighterIds = new Map(); // norm(name)|nationality -> hemaratings fighter id, from event pages

// AU/NZ rows of a rating list page (with inactive fencers): fighter id, name, nationality, club.
function parseListFencers(html) {
  const out = [];
  for (const m of html.matchAll(/data-search="(Australia|New Zealand)"/g)) {
    const row = html.slice(html.lastIndexOf("<tr", m.index), html.indexOf("</tr>", m.index));
    const f = row.match(/\/fighters\/details\/(\d+)\/">([^<]*)</);
    if (!f) continue;
    const club = (row.match(/\/clubs\/details\/\d+\/">([^<]*)</) || [])[1] || "";
    out.push({ id: f[1], n: decode(f[2]), nat: m[1] === "New Zealand" ? "NZ" : "AU", club: decode(club) });
  }
  return out;
}

const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };

function parseArgs(argv) {
  const a = { year: new Date().getFullYear(), cache: null, out: path.join(__dirname, "..", "season.js") };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--cache") a.cache = argv[++i];
    else if (argv[i] === "--out") a.out = argv[++i];
    else if (/^\d{4}$/.test(argv[i])) a.year = Number(argv[i]);
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return a;
}

const decode = s => s.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const norm = s => (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const isAUorNZ = n => /^(Australia|New Zealand)$/.test(n);
const sleep = ms => new Promise(r => setTimeout(r, ms));

let lastFetch = 0;
async function getPage(url, cacheFile) {
  if (cacheFile && fs.existsSync(cacheFile)) return fs.readFileSync(cacheFile, "utf8");
  const wait = lastFetch + DELAY_MS - Date.now();
  if (wait > 0) await sleep(wait);
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "text/html" } });
  lastFetch = Date.now();
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const text = await res.text();
  if (cacheFile) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, text); }
  return text;
}

// Events list: one section per year (<h2>YYYY</h2>), each event a panel with Date, Country and a details link.
function parseEvents(html, year) {
  const start = html.indexOf(`<h2>${year}</h2>`);
  if (start < 0) throw new Error(`No ${year} section on the events page`);
  const next = html.indexOf(`<h2>${year - 1}</h2>`, start);
  const section = html.slice(start, next < 0 ? undefined : next);
  const events = [];
  for (const panel of section.split('<div class="panel-body">').slice(1)) {
    const id = (panel.match(/\/events\/details\/(\d+)\//) || [])[1];
    const country = decode((panel.match(/<dt>Country<\/dt>\s*<dd>([^<]*)<\/dd>/) || [])[1] || "");
    const date = ((panel.match(/<dt>Date<\/dt>\s*<dd>([^<]*)<\/dd>/) || [])[1] || "").trim();
    if (!id || !isAUorNZ(country)) continue;
    const [mon, day] = date.split(/\s+/);
    if (!MONTHS[mon]) throw new Error(`Unreadable date "${date}" for event ${id}`);
    events.push({ id, country, date: `${year}-${String(MONTHS[mon]).padStart(2, "0")}-${String(Number(day)).padStart(2, "0")}` });
  }
  return events;
}

// Event page: one panel per tournament ("<division> - N fights") with a table of
// Stage | Fighter 1 | Fighter 2 | Fighter 1 result | Fighter 2 result.
function parseBouts(html) {
  const out = [];
  for (const part of html.split('<h4 class="panel-title">').slice(1)) {
    const t = part.match(/^\s*<span[^>]*>([^<]*?)\s*-\s*(\d+)\s*fights\s*</);
    if (!t) continue;
    const tournament = decode(t[1]);
    const table = part.split("</table>")[0];
    const rowRe = /<tr>\s*<td>([^<]*)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<td>([^<]*)<\/td>\s*<td>([^<]*)<\/td>/g;
    for (const r of table.matchAll(rowRe)) {
      const fighter = cell => ({
        name: decode((cell.match(/<a[^>]*>([^<]*)<\/a>/) || [])[1] || ""),
        id: (cell.match(/\/fighters\/details\/(\d+)\//) || [])[1] || null,
        nat: (cell.match(/title="([^"]*)"/) || [])[1] || ""
      });
      out.push({ tournament, a: fighter(r[2]), b: fighter(r[3]), ra: r[4].trim(), rb: r[5].trim() });
    }
  }
  return out;
}

const expected = (r, opp) => 1 / (1 + Math.pow(10, (opp - r) / 400));

function performanceRating(games) {
  const score = games.reduce((s, g) => s + g.s, 0);
  let lo = 0, hi = 3500;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (games.reduce((s, g) => s + expected(mid, g.opp), 0) < score) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Worldwide published list for one division, via the worker. The full list is heavy for the worker (Cloudflare
// error 1102 is possible), so retry a few times.
async function getWorldwide(id) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${WORKER_URL}?ratingsetid=${id}`);
    if (res.ok) return res.json();
    if (attempt >= 4) throw new Error(`Worker HTTP ${res.status} for ratingsetid=${id}`);
    console.log(`Worker HTTP ${res.status} for ratingsetid=${id}, retrying`);
    await sleep(5000 * attempt);
  }
}

// The record table (Division | Total | Win | Loss | Draw | Other) near the top of a fighter page. Match the
// "Division" and "Total" headers together: the match history table also has a "Division" column, and on some
// pages it comes first.
const RECORD_HEADER = /<th>Division<\/th>\s*<th>Total<\/th>/;
// Reads the page only until that table ends, then stops the download; caches that part.
async function getFighterRecord(id, cacheFile) {
  let html;
  if (cacheFile && fs.existsSync(cacheFile)) html = fs.readFileSync(cacheFile, "utf8");
  else {
    let res;
    for (let attempt = 1; ; attempt++) {
      const wait = lastFetch + FIGHTER_DELAY_MS - Date.now();
      if (wait > 0) await sleep(wait);
      res = await fetch(`https://hemaratings.com/fighters/details/${id}/`, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "text/html" } });
      lastFetch = Date.now();
      if (res.ok) break;
      // 403/429: hemaratings is rate limiting. Back off (1, 2, 4, 8 minutes) and try again.
      if ((res.status === 403 || res.status === 429) && attempt <= 4) {
        const pause = 60000 * 2 ** (attempt - 1);
        console.log(`  HTTP ${res.status} for fighter ${id}: waiting ${pause / 60000} min`);
        await sleep(pause);
        continue;
      }
      throw new Error(`HTTP ${res.status} for fighter ${id}`);
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    html = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      html += dec.decode(value, { stream: true });
      const t = html.search(RECORD_HEADER);
      if (t >= 0 && html.indexOf("</table>", t) >= 0) { await reader.cancel(); break; }
      if (html.length > 400000) { await reader.cancel(); break; } // no record table near the top
    }
    if (cacheFile) { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, html); }
  }
  const t = html.search(RECORD_HEADER);
  if (t < 0) return null;
  const table = html.slice(t, html.indexOf("</table>", t));
  const rows = [];
  for (const m of table.matchAll(/<tr>\s*<td>([^<]*)<\/td>\s*<td>(\d+)<\/td>\s*<td>(\d+)<\/td>/g)) {
    rows.push({ division: decode(m[1]), total: Number(m[2]), win: Number(m[3]) });
  }
  return rows;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cache = name => (args.cache ? path.join(args.cache, name) : null);

  const events = parseEvents(await getPage("https://hemaratings.com/events/", cache("events-list.html")), args.year)
    .sort((x, y) => x.date.localeCompare(y.date));
  console.log(`${args.year}: ${events.length} AU/NZ events`);

  const bouts = [];
  for (const e of events) {
    const html = await getPage(`https://hemaratings.com/events/details/${e.id}/`, cache(`events/${e.id}.html`));
    for (const b of parseBouts(html)) bouts.push({ ...b, event: e.id });
  }

  const season = {
    year: args.year,
    generated: new Date().toISOString().slice(0, 10),
    through: events.length ? events[events.length - 1].date : null,
    events: events.length,
    rule: { priorDraws: PRIOR_DRAWS, minBouts: MIN_BOUTS, provisionalEvents: 1 },
    divisions: {}
  };

  for (const [id, div] of Object.entries(DIVISIONS)) {
    const published = await getWorldwide(id);
    const byKey = new Map();
    for (const p of published) {
      const k = norm(p.athlete) + "|" + p.nationality;
      if (!byKey.has(k)) byKey.set(k, p);
    }
    const local = published.filter(p => isAUorNZ(p.nationality)).map(p => p.rating).sort((x, y) => x - y);
    const median = local[Math.floor(local.length / 2)];

    const records = new Map();
    const tally = new Map(); // Wins view: all bouts, rated opponents or not
    let used = 0, skippedUnrated = 0, skippedResult = 0;
    for (const b of bouts) {
      if (!div.match.test(b.tournament)) continue;
      let s;
      if (b.ra === "WIN" && b.rb === "LOSS") s = 1;
      else if (b.ra === "LOSS" && b.rb === "WIN") s = 0;
      else if (b.ra === "DRAW" && b.rb === "DRAW") s = 0.5;
      else { skippedResult++; continue; }
      used++;
      for (const [me, opp, score] of [[b.a, b.b, s], [b.b, b.a, 1 - s]]) {
        if (!isAUorNZ(me.nat)) continue;
        const tk = norm(me.name) + "|" + me.nat;
        if (!tally.has(tk)) tally.set(tk, { name: me.name, nat: me.nat, w: 0, d: 0, l: 0, events: new Set() });
        const t = tally.get(tk);
        if (me.id) fighterIds.set(tk, me.id);
        if (score === 1) t.w++; else if (score === 0) t.l++; else t.d++;
        t.events.add(b.event);
        const o = byKey.get(norm(opp.name) + "|" + opp.nat);
        if (!o) { skippedUnrated++; continue; }
        const k = norm(me.name) + "|" + me.nat;
        if (!records.has(k)) records.set(k, { name: me.name, nat: me.nat, games: [], events: new Set() });
        const r = records.get(k);
        r.games.push({ opp: o.rating, s: score });
        r.events.add(b.event);
      }
    }

    const rows = [...records.values()]
      .filter(r => r.games.length >= MIN_BOUTS)
      .map(r => {
        const prior = Array.from({ length: PRIOR_DRAWS }, () => ({ opp: median, s: 0.5 }));
        const self = byKey.get(norm(r.name) + "|" + r.nat);
        return {
          n: r.name,
          club: (self && self.club) || "",
          nat: r.nat === "New Zealand" ? "NZ" : "AU",
          p: Math.round(performanceRating(r.games.concat(prior)) * 10) / 10,
          w: r.games.filter(g => g.s === 1).length,
          d: r.games.filter(g => g.s === 0.5).length,
          l: r.games.filter(g => g.s === 0).length,
          e: r.events.size,
          prov: r.events.size === 1
        };
      })
      .sort((x, y) => y.p - x.p);

    season.divisions[id] = {
      name: div.name,
      provisional: PROVISIONAL_DIVISIONS.has(id),
      bouts: used,
      fencersWithBouts: records.size,
      rows,
      wins: [...tally.values()].map(t => {
        const self = byKey.get(norm(t.name) + "|" + t.nat);
        return { n: t.name, club: (self && self.club) || "", nat: t.nat === "New Zealand" ? "NZ" : "AU",
          w: t.w, d: t.d, l: t.l, e: t.events.size };
      }).sort((x, y) => y.w - x.w || x.l - y.l || x.n.localeCompare(y.n))
    };
    console.log(`${div.name}: ${used} bouts, ${records.size} AU/NZ fencers, ${rows.length} listed` +
      (skippedResult ? `, ${skippedResult} bouts skipped (double loss or other result)` : "") +
      (skippedUnrated ? `, ${skippedUnrated} bout records skipped (opponent not on the published list)` : ""));
  }

  // Career wins for every fencer in a wins list, then every other AU/NZ fencer on a rating list (inactive included).
  const careerKeys = new Map(); // "Name|AU" -> fighter id
  const seenIds = new Set();
  for (const div of Object.values(season.divisions)) {
    for (const r of div.wins) {
      const id = fighterIds.get(norm(r.n) + "|" + (r.nat === "NZ" ? "New Zealand" : "Australia"));
      if (id) { careerKeys.set(`${r.n}|${r.nat}`, id); seenIds.add(id); }
    }
  }
  const inWins = careerKeys.size;
  season.careerClubs = {};
  for (const id of Object.keys(DIVISIONS)) {
    const html = await getPage(`https://hemaratings.com/periods/details/?ratingsetid=${id}&includeinactive=true`, cache(`lists/inactive-${id}.html`));
    for (const f of parseListFencers(html)) {
      if (seenIds.has(f.id)) continue;
      const key = `${f.n}|${f.nat}`;
      if (careerKeys.has(key)) continue; // same name and nationality as a fencer already listed
      seenIds.add(f.id);
      careerKeys.set(key, f.id);
      if (f.club) season.careerClubs[key] = f.club;
    }
  }
  console.log(`Career records: ${careerKeys.size} fencers (${inWins} with bouts this season)`);
  season.career = {};
  let done = 0, missing = 0;
  for (const [key, id] of careerKeys) {
    const record = await getFighterRecord(id, cache(`fighters/${id}.html`));
    done++;
    if (done % 50 === 0) console.log(`  ${done} / ${careerKeys.size}`);
    if (!record) { missing++; continue; }
    const byDiv = {};
    for (const [divId, re] of Object.entries(CAREER)) {
      const w = record.filter(r => re.test(r.division)).reduce((t, r) => t + r.win, 0);
      if (w) byDiv[divId] = w;
    }
    // Fencers without bouts this season are kept only with career wins, to keep season.js small.
    if (Object.keys(byDiv).length || done <= inWins) season.career[key] = byDiv;
    else delete season.careerClubs[key];
  }
  for (const key of Object.keys(season.careerClubs)) if (!season.career[key]) delete season.careerClubs[key];
  if (missing) console.log(`  ${missing} fighter pages had no record table`);

  const header =
    `// Season ${args.year} performance ratings per division, built by tools/build-season.js on ${season.generated}.\n` +
    `// Source: hemaratings.com event results (AU/NZ events) and published ratings. Regenerate; do not edit by hand.\n`;
  fs.writeFileSync(args.out, header + "window.SEASON = " + JSON.stringify(season) + ";\n");
  console.log(`Wrote ${args.out}`);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
