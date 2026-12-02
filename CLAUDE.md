# Smart Ratings: project notes for Claude Code

Owner: Nelson McGuigan (AHFL state rep). Purpose: a proof of concept for the AHFL board, who are taking proposals for changes to the system for next season. See README.md for what the tool does.

## Layout
- `index.html`: the whole app (HTML, CSS, JS). No build step.
- `baseline.js`: 1 Jan baseline ratings (`window.BASELINE`), used by the Year to date view. Replace each season.
- `worker.js`: Cloudflare Worker proxy for hemaratings.com (`?ratingsetid=1|3|4|5|9`). The page's `CONFIG.dataUrl` points at the deployed worker: https://icy-term-5678.nt-mcguigan.workers.dev
- `RapierIndex.html` etc.: redirects to `index.html`.

## Rules
- Do not change model behaviour (Seeding, Leaderboard, Rising Stars, Overall weighting, `WEAPON_SIGMA`) without asking.
- Keep it a single static page with no build step.
- Do not invent proposals or rules for the AHFL; ask.
- Names from the worker are untrusted text: escape before inserting into HTML (the YTD view does; the older table render does not yet).

## Testing
Open `index.html` directly, or `python -m http.server` and visit http://localhost:8000. Useful hashes: `#w=3&m=conservative&r=top16`, `#w=1&v=ytd`.
Earlier testing used stubbed data only. Real worker responses have not been checked by Claude.

## Status (as of 2026-12-02)
Done on branch `proof-of-concept-prep` (PR #1): README rewrite, navigation/at-a-glance changes, worker `ratingsetid` support, Year to date view.

## Open items
1. Verify the live worker honours `ratingsetid` (older versions ignored it and always returned longsword). Redeploy `worker.js` if not.
2. Test the page against real worker data, especially YTD name matching between `baseline.js` and current names.
3. `baseline.js` longsword list has no NZ fencers (the source list was Australia-only). NZ longsword fencers show "no baseline". Needs an NZ longsword Dec 2025 snapshot.
4. `WEAPON_SIGMA` is still the hand-set 40/55/60. Calibrated values were never committed; ask Nelson.
5. "Seasonal competition" layer is not built (awards, minimum events, category winners). Needs the AHFL rules. Event counts are not available from the current data.
6. Escape athlete and club names in `ui.renderTable`.
7. Consider whether the default mode (Rising Stars, Vs #1) is right for first-time viewers.
