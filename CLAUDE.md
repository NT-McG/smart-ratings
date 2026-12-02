# Smart Ratings: project notes for Claude Code

Owner: Nelson McGuigan (AHFL state rep). Purpose: a proof of concept for the AHFL board, who are taking proposals for changes to the system for next season. See README.md for what the tool does.

## Layout
- `index.html`: the whole app (HTML, CSS, JS). No build step.
- `baseline.js`: 1 Jan baseline ratings (`window.BASELINE`), used by the Year to date view. Replace each season. Each weapon's list is the AU/NZ rows of hemaratings' December list, active fighters only, in page order, as `{n, r, nat}`. Historical months: `https://hemaratings.com/periods/details/?ratingsetid=<id>&year=2025&month=12` (add `&includeinactive=true` for inactive fighters; not used for the baseline). The worker's `parsePlayers` reads these pages unchanged. Weapons in the file are stored in the order 1, 5, 4, 3, 9.
- `worker.js`: Cloudflare Worker proxy for hemaratings.com (`?ratingsetid=1|3|4|5|9`). The page's `CONFIG.dataUrl` points at the deployed worker: https://icy-term-5678.nt-mcguigan.workers.dev
- `RapierIndex.html` etc.: redirects to `index.html`.

## Rules
- Do not change model behaviour (Seeding, Leaderboard, Rising Stars, Overall weighting, `WEAPON_SIGMA`) without asking.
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
4. Done (2026-12-02): `WEAPON_SIGMA` set to Longsword 90, Rapier 90, Sabre 60 (was hand-set 40/55/60), chosen by Nelson from a worldwide calibration: Var(r_i - r_j) - mean(RD_i² + RD_j²) = σ_i² + σ_j² over fencers rated in 2+ weapons, matched on name and nationality (3,311 fencers). Estimates: LS 89 (74-101), RA 90 (74-105), SA 59 (32-77); rapier dropped to 41 among RD < 100 ratings, so it is the least certain. AU/NZ alone (247 fencers) was too noisy to use. Still open: for the same fencer longsword averages about 85 above rapier and 71 above sabre, and Overall assumes one scale. Fixing that changes Overall; ask first.
5. "Seasonal competition" layer is not built (awards, minimum events, category winners). Needs the AHFL rules. Event counts are not available from the current data.
6. Done (2026-12-02): `ui.renderTable` escapes athlete and club names with `ui.esc`.
7. Done (2026-12-02): Nelson chose Leaderboard vs Median as the default for visits with no hash (was Rising Stars vs #1, which leaves out established fencers). Choosing Rising Stars still switches the reference to #1.
