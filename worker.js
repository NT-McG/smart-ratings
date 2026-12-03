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
      // Weapon selection: ?ratingsetid=1 (longsword), 3 (sabre), 4 (rapier & dagger), 5 (rapier), 6 (sword & buckler), 9 (sidesword).
      // &region=aunz returns Australian and New Zealand fencers only. It parses about 500 rows instead of all ~8,000,
      // which keeps the worker inside the free plan's CPU limit (the full longsword list takes ~80 ms of CPU to parse;
      // the limit is 10 ms, and going over it fails with Cloudflare error 1102). Without it, the full worldwide list
      // is returned (tools/build-season.js needs overseas opponents).
      const params = new URL(request.url).searchParams;
      const ratingsetId = params.get("ratingsetid") || "1";
      const region = params.get("region");
      if (region && region !== "aunz") {
        return json({ error: "Unknown region. Use region=aunz, or leave it out for the worldwide list." }, 400);
      }
      if (!ALLOWED_RATINGSETS.has(ratingsetId)) {
        return json(
          { error: "Unknown ratingsetid. Use one of: " + [...ALLOWED_RATINGSETS].join(", ") },
          400
        );
      }
      const url = `https://hemaratings.com/periods/details/?ratingsetid=${ratingsetId}`;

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

        return json(
          {
            error: "Failed to fetch upstream data",
            message,
            upstream: url,
          },
          503
        );
      }

      clearTimeout(timeout);

      if (!res.ok) {
        const text = await safeText(res);
        return json(
          {
            error: `Upstream request failed with HTTP ${res.status}`,
            upstream: url,
            body_preview: text.slice(0, 500),
          },
          502
        );
      }

      const html = await res.text();
      const players = region === "aunz" ? parseRegion(html, AUNZ) : parsePlayers(html);

      if (!players.length) {
        return json(
          {
            error: "Parsed zero players from upstream HTML",
            upstream: url,
          },
          502
        );
      }

      const response = new Response(JSON.stringify(players), {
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
