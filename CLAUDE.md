# Smart Ratings: project notes for Claude Code

Owner: Nelson McGuigan (AHFL state rep). Purpose: a proof of concept for the AHFL board, who are taking proposals for changes to the system for next season. See README.md for what the tool does.

## Layout
- `index.html`: the whole app (HTML, CSS, JS). No build step.
- `baseline.js`: 1 Jan baseline ratings (`window.BASELINE`), used by the Year to date view. Replace each season. Each weapon's list is the AU/NZ rows of hemaratings' December list, active fighters only, in page order, as `{n, r, nat}`. Historical months: `https://hemaratings.com/periods/details/?ratingsetid=<id>&year=2025&month=12` (add `&includeinactive=true` for inactive fighters; not used for the baseline). The worker's `parsePlayers` reads these pages unchanged. Weapons in the file are stored in the order 1, 5, 4, 3, 9.
- `worker.js`: Cloudflare Worker proxy for hemaratings.com (`?ratingsetid=1|3|4|5|9`). The page's `CONFIG.dataUrl` points at the deployed worker: https://icy-term-5678.nt-mcguigan.workers.dev
- `RapierIndex.html` etc.: redirects to `index.html`.

## Rules
- Do not change model behaviour (Seeding, Leaderboard, Rising Stars, the Big 3 and Overall formula, divisions, `OVERALL_BEST_N` and `EXTRA_DIVISION_BONUS`) without asking.
- Purpose of Big 3 and Overall (Nelson): commend fencers consistently winning in 3+ divisions and encourage entering more divisions. Entering another division must never lower a fencer's score in either.
- Keep it a single static page with no build step.
- Do not invent proposals or rules for the AHFL; ask.
- Names from the worker are untrusted text: escape before inserting into HTML (`ui.esc` in the main table; a local `esc` in the YTD view).

## Testing
Open `index.html` directly, or `python -m http.server` and visit http://localhost:8000. Useful hashes: `#w=3&m=conservative&r=top16`, `#w=1&v=ytd`.
Real worker data was checked on 2026-12-02 by running the page's YTD matching logic in Node. The page itself has not been rendered in a browser by Claude (headless Edge produced no output on this machine).

## Status (as of 2026-12-02)
Done on branch `proof-of-concept-prep` (PR #1): README rewrite, navigation/at-a-glance changes, worker `ratingsetid` support, Year to date view.

## Open items
1. Done (2026-12-02): the live worker honours `ratingsetid` for 1, 3, 4, 5 and 9. It is older than the repo `worker.js` (an unknown id gives a 502 instead of a 400). Redeploying is optional.
2. Done (2026-12-02): YTD names match exactly where both lists have the fencer. Baseline fencers missing today have gone inactive (no competition in 24 months), and the worker's default list hides inactive fighters. Whether to show them is undecided; ask Nelson.
3. Done (2026-12-02): the longsword baseline was a copy of a recent list, not December 2025. It was replaced with the real December 2025 active list (287 fencers: 218 AU, 69 NZ).
4. Done (2026-12-02), superseded: `WEAPON_SIGMA` was calibrated (worldwide: LS 89, RA 90, SA 59) and set to 90/90/60, then removed when Overall moved to the best-3 rule, which does not use it (history: commit 12b4145). Two categories now use it, at Nelson's request: Big 3 (`#w=threeWeapon`, the original link key: longsword, rapier, sabre, fencers rated in all three) and Overall (`#w=overall`: all five divisions, fencers rated in at least 3). Score = average of best 3 ratings + 50 (`EXTRA_DIVISION_BONUS`) per division beyond 3, which only Overall can reach; σ = SD of the best-3 average. Nelson asked that Big 3 insist on activity in all three (met because the worker lists active fencers only) and that Overall be more lenient but reward more divisions; he chose the bonus at 50 over 25, rank points per division, and a sum-above-division-median rule, and kept the Overall minimum at 3. Divisions per category are in `WEAPON_GROUPS`, display names in `GROUP_NAMES`. Chosen by Nelson as "option A" over a third-best-rating rule and a rank-points-per-division rule (B); B was the only one that actively rewards a 4th/5th division. The longsword-higher gap between divisions is real skill (it is most fencers' main weapon), not a scale error: do not add per-division offsets.
5. "Seasonal competition" layer is not built (awards, minimum events, category winners). Needs the AHFL rules. Event counts are not available from the current data.
6. Done (2026-12-02): `ui.renderTable` escapes athlete and club names with `ui.esc`.
7. Done (2026-12-02): Nelson chose Leaderboard vs Median as the default for visits with no hash (was Rising Stars vs #1, which leaves out established fencers). Choosing Rising Stars still switches the reference to #1.
