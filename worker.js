export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(),
      });
    }

    if (request.method !== "GET") {
      return json(
        { error: "Method not allowed. Use GET or OPTIONS." },
        405
      );
    }

    try {
      const params = new URL(request.url).searchParams;

      // Finished responses are cached for 5 minutes (keyed by the full request URL), so most visits skip the
      // download and parse. X-Smart-Ratings-Cache says hit or miss. If the Cache API is unavailable (it may be a
      // no-op on workers.dev addresses), every request is a miss and the worker behaves as before.
      const cache = typeof caches !== "undefined" ? caches.default : null;
      const cacheKey = new Request(request.url, { method: "GET" });
      if (cache) {
        const hit = await cache.match(cacheKey);
        if (hit) {
          const r = new Response(hit.body, hit);
          r.headers.set("X-Smart-Ratings-Cache", "hit");
          return r;
        }
      }

      let result;
      if (params.has("events")) result = await eventsList(params);       // ?events=aunz[&year=2026]
      else if (params.has("event")) result = await eventDetails(params);  // ?event=<HEMA Ratings event id>
      else result = await ratingsList(params);                            // ?ratingsetid=<id>[&region=aunz]
      if (result.error) return json(result.error, result.status);

      const response = new Response(JSON.stringify(result.data), {
        status: 200,
        headers: {
          ...corsHeaders(),
          "Cache-Control": "public, max-age=300",
        },
      });
      if (cache) ctx.waitUntil(cache.put(cacheKey, response.clone()).catch(() => {}));
      response.headers.set("X-Smart-Ratings-Cache", "miss");
      return response;
    } catch (err) {
      return json(
        {
          error: "Worker failed",
          message: err instanceof Error ? err.message : String(err),
        },
        500
      );
    }
  },
};

const fail = (status, error) => ({ status, error });

// Download a hemaratings.com page: { html } or a failure for the caller to return.
async function upstream(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let res;
  try {
    res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
        "Accept":
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      // Keep hemaratings' page in Cloudflare's cache for 5 minutes, so repeated visits do not re-download it.
      cf: {
        cacheTtl: 300,
        cacheEverything: true,
      },
    });
  } catch (err) {
    clearTimeout(timeout);
    const message =
      err && err.name === "AbortError"
        ? "Upstream request timed out"
        : err instanceof Error
          ? err.message
          : String(err);
    return fail(503, { error: "Failed to fetch upstream data", message, upstream: url });
  }
  clearTimeout(timeout);
  if (!res.ok) {
    const text = await safeText(res);
    return fail(502, { error: `Upstream request failed with HTTP ${res.status}`, upstream: url, body_preview: text.slice(0, 500) });
  }
  return { html: await res.text() };
}

// Weapon selection: ?ratingsetid=1 (longsword), 3 (sabre), 4 (rapier & dagger), 5 (rapier), 6 (sword & buckler), 9 (sidesword).
// &region=aunz returns Australian and New Zealand fencers only. It parses about 500 rows instead of all ~8,000,
// which keeps the worker inside the free plan's CPU limit (the full longsword list takes ~80 ms of CPU to parse;
// the limit is 10 ms, and going over it fails with Cloudflare error 1102). Without it, the full worldwide list
// is returned (tools/build-season.js needs overseas opponents).
async function ratingsList(params) {
  const ratingsetId = params.get("ratingsetid") || "1";
  const region = params.get("region");
  if (region && region !== "aunz") {
    return fail(400, { error: "Unknown region. Use region=aunz, or leave it out for the worldwide list." });
  }
  if (!ALLOWED_RATINGSETS.has(ratingsetId)) {
    return fail(400, { error: "Unknown ratingsetid. Use one of: " + [...ALLOWED_RATINGSETS].join(", ") });
  }
  const url = `https://hemaratings.com/periods/details/?ratingsetid=${ratingsetId}`;
  const up = await upstream(url);
  if (up.error) return up;
  const players = region === "aunz" ? parseRegion(up.html, AUNZ) : parsePlayers(up.html);
  if (!players.length) return fail(502, { error: "Parsed zero players from upstream HTML", upstream: url });
  return { data: players };
}

// ?events=aunz[&year=YYYY]: the year's Australian and New Zealand events on hemaratings.com, newest first,
// as [{ id, name, date: "Month D", country, city }]. Used by the AHFL results page to find an event.
async function eventsList(params) {
  if (params.get("events") !== "aunz") return fail(400, { error: "Use events=aunz." });
  const year = params.get("year") || String(new Date().getUTCFullYear());
  if (!/^\d{4}$/.test(year)) return fail(400, { error: "year must be four digits." });
  const url = "https://hemaratings.com/events/";
  const up = await upstream(url);
  if (up.error) return up;
  const html = up.html;
  const start = html.indexOf(`<h2>${year}</h2>`);
  if (start < 0) return { data: [] };
  const next = html.indexOf(`<h2>${Number(year) - 1}</h2>`, start);
  const section = html.slice(start, next < 0 ? undefined : next);
  const events = [];
  for (const part of section.split('<span class="event-title">').slice(1)) {
    const country = stripHtml((part.match(/<dt>Country<\/dt>\s*<dd>([^<]*)<\/dd>/) || [])[1] || "");
    if (!AUNZ.includes(country)) continue;
    const id = (part.match(/\/events\/details\/(\d+)\//) || [])[1];
    const title = stripHtml(part.slice(0, part.indexOf("</span>")));
    if (!id) continue;
    events.push({
      id,
      name: title.replace(/^[A-Z][a-z]+ \d+ - /, ""),
      date: stripHtml((part.match(/<dt>Date<\/dt>\s*<dd>([^<]*)<\/dd>/) || [])[1] || ""),
      country,
      city: stripHtml((part.match(/<dt>City<\/dt>\s*<dd>([^<]*)<\/dd>/) || [])[1] || ""),
    });
  }
  return { data: events };
}

// ?event=<id>: one event's details, as { id, name, date, country, city, tournaments: [{ name, fighters: [names] }],
// fighters: [{ name, nationality, club }] }. Fighters per tournament come from its bout table.
async function eventDetails(params) {
  const id = params.get("event");
  if (!/^\d{1,7}$/.test(id || "")) return fail(400, { error: "event must be a HEMA Ratings event id (digits)." });
  const url = `https://hemaratings.com/events/details/${id}/`;
  const up = await upstream(url);
  if (up.error) return up;
  const html = up.html;
  const name = stripHtml((html.match(/<h2>([^<]*)<\/h2>/) || [])[1] || "");
  if (!name) return fail(502, { error: "No event found on the page", upstream: url });
  const cell = (label) => stripHtml(((html.match(new RegExp(`<strong>${label}</strong></td>\\s*<td>([^<]*)`)) || [])[1]) || "");
  const fighters = [];
  const fsec = (html.split("Fighters in event")[1] || "").split("</table>")[0];
  for (const row of fsec.split("<tr").slice(1)) {
    const n = (row.match(/\/fighters\/details\/\d+\/">([^<]*)</) || [])[1];
    if (!n) continue;
    fighters.push({
      name: stripHtml(n),
      nationality: stripHtml((row.match(/data-search="([^"]*)"/) || [])[1] || ""),
      club: stripHtml((row.match(/\/clubs\/details\/\d+\/">([^<]*)</) || [])[1] || ""),
    });
  }
  const tournaments = [];
  for (const part of html.split('<h4 class="panel-title">').slice(1)) {
    const t = part.match(/^\s*<span[^>]*>([^<]*?)\s*-\s*\d+\s*fights\s*</);
    if (!t) continue;
    const names = new Set();
    for (const m of part.split("</table>")[0].matchAll(/\/fighters\/details\/\d+\/">([^<]*)</g)) names.add(stripHtml(m[1]));
    tournaments.push({ name: stripHtml(t[1]), fighters: [...names] });
  }
  return { data: { id, name, date: cell("Date"), country: cell("Country"), city: cell("City"), tournaments, fighters } };
}

const ALLOWED_RATINGSETS = new Set(["1", "3", "4", "5", "6", "9"]);

const AUNZ = ["Australia", "New Zealand"];

// Every row of the list.
function parsePlayers(html) {
  const players = [];
  const rowRe = /<tr[^>]*>(.*?)<\/tr>/gs;
  for (const match of html.matchAll(rowRe)) {
    const p = parseRow(match[1]);
    if (p) players.push(p);
  }
  return players;
}

// Only rows whose nationality cell is one of `nations` (<td data-search="Australia">), in page order.
// Same output as parsePlayers filtered to those nations, at a fraction of the CPU.
// `nations` are fixed names without regex special characters.
function parseRegion(html, nations) {
  const players = [];
  const markerRe = new RegExp(`data-search="(?:${nations.join("|")})"`, "g");
  let m;
  while ((m = markerRe.exec(html))) {
    const open = html.lastIndexOf("<tr", m.index);
    const end = html.indexOf("</tr>", m.index);
    if (open < 0 || end < 0) break;
    const p = parseRow(html.slice(html.indexOf(">", open) + 1, end));
    if (p) players.push(p);
    markerRe.lastIndex = end;
  }
  return players;
}

// One table row's inner HTML -> { athlete, nationality, club, rating, confidence }, or null if it is not a fencer row.
function parseRow(row) {
  const confMatch = row.match(/title="[^"]*\(([\d.]+)\)[^"]*"/i);
  const confidence = confMatch ? parseFloat(confMatch[1]) : 0;

  const colsRaw = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((x) => x[1]);
  if (colsRaw.length < 6) return null;

  const cols = colsRaw.map(stripHtml);
  const athlete = cols[2];
  const club = cols[4];
  const rating = parseFloat(cols[5]);

  const nationalityMatch =
    colsRaw[3].match(/data-search="([^"]+)"/i) ||
    colsRaw[3].match(/title="([^"]+)"/i);
  const nationality = nationalityMatch ? nationalityMatch[1].trim() : "";

  if (!athlete || Number.isNaN(rating)) return null;
  return { athlete, nationality, club, rating, confidence };
}

function stripHtml(value) {
  return value
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
}

async function safeText(response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function corsHeaders() {
  return {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Expose-Headers": "X-Smart-Ratings-Cache",
  };
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(),
  });
}
