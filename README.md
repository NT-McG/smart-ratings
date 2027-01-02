# Smart Ratings: AU/NZ HEMA strength and seeding

A single-page tool that re-ranks Australian and New Zealand HEMA fencers using the published [HEMA Ratings](https://hemaratings.com) data, with the uncertainty in each rating taken into account. It is meant for local seeding and near-term match prediction, where the published rating alone can mislead: a fencer with few results has a rating that looks precise but is not.

**Open `index.html`** (or the hosted copy of it). No build step, no dependencies. The plain address opens a landing page that pitches what the site is for (seeding competitions, leaderboards, and insight into each fencer, all-time and this season) and walks through how to use it; `#guide` opens it from anywhere, and any link with a selection (`#w=...`) goes straight to the ratings.

## What you can see

**Weapons:** Longsword, Rapier, Rapier & Dagger, Sabre, Sidesword, Sword & Buckler, and two categories for fencers who compete across divisions: **Big 3** (Longsword, Rapier and Sabre; fencers active in all three) and **Overall** (all six divisions; fencers active in at least 3). Both start from a fencer's best 3 ratings; Overall adds a bonus for each further division.

**Modes** (the same data, three lenses):

| Mode | Use it for | What it does |
|---|---|---|
| Raw | Checking the source | Published rating only, no adjustment. |
| Seeding | Seeding a tournament | Cautious. Discounts uncertain ratings (rating minus 0.75 x RD), so a fencer must show reliability to rank high. |
| Leaderboard | A balanced ranking | Pulls uncertain ratings toward the local median without discounting or inflating anyone. |

**Columns:** Rank, Tier (skill tier from the mode's Skill, Bronze to Diamond), Athlete, Club, Rating (published), Change (Skill minus Rating), Skill (the mode's estimate), Uncertainty, and a bout win chance against a chosen reference (median, mean, top 16 or #1). Hover a column heading for a one-line explanation; the full explanation is in the guide's "How the numbers work" section (`#guide-method`, linked from the top of the ratings).

**Year to date:** the *View* switch shows each fencer's change in published rating since the 1 January baseline, ranked by gain (for Big 3 and Overall, the best-3 score). It compares the same weapon like for like, so a fencer who took up a new weapon this year is not credited for it. Fencers with no baseline rating (for Big 3 and Overall, baselines in fewer than 3 divisions) are listed after the ranked fencers. Swings for fencers with few events are partly noise.

The baseline lives in `baseline.js` (AU/NZ ratings from the December 2025 HEMA Ratings lists). **At the start of each season, replace it with a fresh snapshot** and update its `label`. Fencers are matched by name, ignoring case and accents.

**Rising Stars:** emerging talent in one weapon. It lists fencers who were outside the AU/NZ top 16 on the 1 January baseline, ranked by the published rating they have gained since, with their AU/NZ rank then and now. The fencers who were already in the top 16 have their own section, ranked by rating change (gains and losses). Below that, *New this year* shows the 10 highest-rated fencers with no 1 January rating in the weapon: newly rated, new to the weapon, or back after more than 24 months away. It uses `baseline.js` like Year to date, and is per weapon (not Big 3 or Overall). It replaced an earlier Rising Stars mode that gave uncertain ratings a small bonus and dropped the top few fencers, which did not measure improvement.

**Wins:** this season's bouts at AU/NZ events, ranked by number of wins: every bout, against rated or unrated opponents, with no minimum. Fencers with the same number of wins share a rank, fewer losses first. Big 3 and Overall add up the wins in their divisions. The data is the `wins` list per division in `season.js`, written by `tools/build-season.js` alongside the Season ratings. **Centurions:** a 👑 for every 100 career wins (all-time, from the record table on each fencer's HEMA Ratings page, all steel tournaments of the weapon including women's and underrepresented genders events; summed over the divisions for Big 3 and Overall), shown with a Career wins column. Career wins cover every AU/NZ fencer on HEMA Ratings' lists, inactive fencers included; centurions with no bouts in the division this season are listed in their own section below the table. The tool reads only the start of each fighter page (`career` in `season.js`); a full rebuild takes over an hour (about 850 fighter pages, 5 seconds apart to stay within HEMA Ratings' rate limit), so keep a `--cache` folder.

**Season:** a secondary measure to the AHFL's placings points. It shows the season's high performers by the difficulty of the matches they won, since some events make a medal much easier to win than others. For each division it takes the bouts at Australian and New Zealand events since 1 January and finds each fencer's *season performance*: the rating level their results show against the opponents they actually fenced, with each opponent judged by their published rating. Every record also counts 4 assumed draws against the AU/NZ median fencer, so a few bouts cannot produce an extreme score. Fencers need 10 or more bouts to be listed; those with bouts at only one event are marked provisional, and Rapier & Dagger and Sword & Buckler are provisional as a whole for 2026 (too few events). For Big 3 and Overall, each division's season performance is combined with the same rule as the current ratings: the average of the best 3, plus 50 for each further division in Overall. A division counts once the fencer has 10+ bouts in it (Big 3 needs all three, Overall at least 3). Provisional results count; each is marked with * and the fencer's row is marked provisional.

The season data lives in `season.js`, built by `node tools/build-season.js [year] [--cache <dir>]` (Node 18+, no dependencies). It reads hemaratings.com event pages (2 seconds apart) and the published ratings via the worker. **Rerun it after new AU/NZ events** and commit the new `season.js`; the page does not fetch event results itself.

**Fencer profile:** `#fencer=<name>` (e.g. `index.html#fencer=Edward%20Craig`) shows one fencer's figures from every view in one place: first the two tracks, the skill tier per division and this season's badges (with progress towards those not yet earned), then current ratings and ranks in each mode, year to date and Rising Stars, season performance, wins and career wins, AHFL points, and AHFL ranks in each season since 2016. Linked from the top of the ratings, with a name search.

**AHFL points:** the Australian Historical Fencing League's own season points (its National Leaderboard), copied from the league's results workbook (`data/ahfl-<year>.xlsx`), not recalculated: top 8 per listed division (10, 7, 5, 4, 3, 2, 1, 0.5, plus 1 to 3 per place for larger divisions) and travel bonuses. Calendar-year season, every result counts, no cap. Overall shows the National table (with a state filter, NZ counting as one state and the ACT as NSW), each weapon its own points. Each fencer is matched to HEMA Ratings (the six divisions' lists, inactive fencers included; differing names are mapped in `ALIASES` in the tool) and shown with the HEMA Ratings name and club; fencers not on HEMA Ratings are left out. Fencers from outside Australia and New Zealand are listed without a rank; equal points share a rank. The Season menu (`y=<year>` in the address) opens the 2022 to 2025 seasons, built from the league's earlier workbooks in `data/` into `ahfl-past.js` by `node tools/build-ahfl.js --past [--cache <dir>]`. They show each fencer's state and club as recorded that season, count divisions outside the six weapons (spear, broadsword and others) in the National table only, and agree with the league's [published honours](https://www.aushistoricalfencing.com/leaderboard-archive); 2022 used a larger points scale. The 2016 to 2020 seasons are typed from images of the league's final leaderboards (`data/leaderboard*`) into `data/ahfl-2016-2020.txt`, which the same command reads and checks against each row's total and rank; they have points per event but not per weapon, so National and state tables only, plus longsword (2017, 2018) and rapier (2018) from the weapon leaderboards on the league's archive page. They rank everyone in the league's table, including overseas fencers and fencers not on HEMA Ratings (marked `hr: false`, no profile link). There is no 2021 season. *Last year*, *Change* and *Best rank* columns give the fencer's rank in the same table the season before, the places gained or lost, and their best rank on file with its year. A points tier, this site's label and not the league's, splits each AU/NZ table by rank: top 5% Diamond, next 10% Platinum, next 20% Gold, next 30% Silver, the rest Bronze (`AHFL_TIER_SHARES`, provisional); the State filter does not change it. Club points (the sum of a club's fencers' points) are shown as Strongest Club, unconfirmed by the league. Rebuild with `node tools/build-ahfl.js [--cache <dir>]` after replacing the workbook (it reads six HEMA Ratings list pages); it writes `ahfl.js` and checks every event and fencer total against the workbook's own.

**State filter:** the State menu narrows any view to one state's fencers (NZ counts as one state, the ACT as NSW), renumbering the ranks; every rule and comparison still uses all AU/NZ fencers. A fencer's state is the one in the AHFL workbook (as in AHFL points); for fencers not in it, their club's state from HEMA Ratings' club list (`clubs.js`, built by `node tools/build-clubs.js [--cache <file>]`; the club's city when the state is blank); failing that, NZ nationality. Fencers with no known state show only under All.

**Shareable links:** the page address records your selection, e.g. `index.html#w=3&m=conservative&r=top16` (weapon, mode, reference); add `v=ytd` for the Year to date view, `v=season` for the Season view or `v=rising` for Rising Stars, `v=wins` for Wins, `v=ahfl` for AHFL points (with `y=<year>` for a past season); `s=<state>` (e.g. `s=VIC` or `s=NZ`) applies the State filter in any view (old `m=optimistic` links open Rising Stars). `w` is a weapon id (1 longsword, 5 rapier, 4 rapier & dagger, 3 sabre, 9 sidesword, 6 sword & buckler) or a category: `threeWeapon` (Big 3) or `overall` (all weapons).

## Method in brief

- The source confidence value is read as a Glicko-2 rating deviation (RD): lower means more trusted.
- The bout win chance against a reference is the Glicko expected score, 1 / (1 + 10^(-g·Δ/400)), where Δ is the skill difference and g shrinks it for both sides' combined uncertainty.
- Big 3 and Overall: meant to commend fencers who compete, and win, across several divisions, and to encourage entering more of them. Big 3 needs a rating in all of Longsword, Rapier and Sabre; Overall needs ratings in at least 3 of the six divisions. Only active fencers (competed in the last 24 months) have ratings in the data, so Big 3 fencers are active in all three. In both, the score is the average of the best 3 ratings, so entering another division can never lower it. Overall then adds 50 points for each division beyond 3 (up to +150 for all six), to reward fencing more divisions; in Year to date this bonus is the same at both ends and cancels out. A standout result in one division counts for a third of the score, so a fencer much stronger in one division than the others ranks below an even all-rounder. Its uncertainty is that of the average of those 3 ratings. Longsword ratings tend to run higher than other divisions for the same fencer, because it is most fencers' main weapon; this is treated as real skill, not corrected.
- Spread (Big 3 and Overall): a fencer's best rating minus their 3rd-best, in points, labelled among the fencers listed in that category: lowest 10% Super-generalist, next 15% Generalist, highest 10% Super-specialist, next 15% Specialist, and no label for the middle half (today, for Overall: up to 46, 46-90, 260-398 and 398+ points). It describes how specialised a fencer is and does not affect the score or rank.
- Two tracks, kept apart: badges never change a tier, rank or score (provisional values, Nelson, 2026-12-22; `SKILL_TIERS`, `TIER_LINES` and `SEASON_BADGES` in index.html):
  - **Skill tier:** the highest line the mode's Skill reaches, the same lines in every division (`TIER_LINES`). Raw and Seeding: Bronze below 1200, Silver 1200+, Gold 1400+, Platinum 1600+, Diamond 1800+. Leaderboard, which pulls every Skill toward the median: Silver 1200+, Gold 1300+, Platinum 1400+, Diamond 1500+. Seeding and Leaderboard Skill already allow for uncertainty, so the tier makes no further allowance. In Overall, Skill includes the extra-division bonus, so the tier does too and always follows the rank order. Fencer profiles show the Seeding and Leaderboard tiers. (Until 2 January 2027 the tier came from the published rating and its uncertainty, whatever the mode.)
  - **Season badges:** this season across all divisions: Active (3+ AU/NZ events, counted as the most events in any one division, since `season.js` counts events per division), Multi-weapon (bouts in 3+ divisions), Bout winner (25+ wins), AHFL scorer (an AHFL top 8; `ahfl.js` of the same year), Centurion (100+ career wins in a division, all-time). Shown in a Badges column next to the name in every view (Current ratings, Year to date, Rising Stars, Season, Wins, AHFL points), with a key under the view buttons, and on fencer profiles with progress towards those not yet earned. They change no rank or score.
- Modes are analytical lenses on the published ratings. They do not replace the underlying Glicko-2 rating.

## Architecture

```
browser (index.html)  ->  Cloudflare Worker (worker.js)  ->  hemaratings.com
```

hemaratings.com has no public API and does not allow cross-origin requests, so `worker.js` fetches `periods/details/?ratingsetid=N`, parses the table and returns JSON with CORS enabled (5 minute cache). The page filters the result to Australia and New Zealand.

Worker query: `?ratingsetid=` one of `1` (longsword, default), `3` (sabre), `4` (rapier & dagger), `5` (rapier), `6` (sword & buckler), `9` (sidesword). Anything else returns 400. For the AHFL results page: `?events=aunz&year=YYYY` lists the year's Australian and New Zealand events (id, name, date, country, city), and `?event=<id>` returns one event's details (name, date, city, each tournament's fencers, every fencer's nationality and club).

## Run and deploy

- **Page:** serve or open `index.html`. Set `CONFIG.dataUrl` near the top of the script to your worker URL.
- **Worker:** create a Cloudflare Worker, paste in `worker.js`, deploy (for example with `wrangler deploy`). It needs no secrets or bindings.

## Limitations

- Depends on the layout of hemaratings.com. If the site changes its HTML, the worker's parser will need updating (it returns 502 when it finds no players).
- Shows the current rating period only. Year to date compares against the static `baseline.js` snapshot, not a live history. The baseline holds fencers active in December 2025, so new or returning fencers appear as having no baseline. Fencers who have since gone inactive (no competition in 24 months) drop out, because the live data lists active fencers only.
- Only fencers HEMA Ratings lists as Australian or New Zealand are included. Club is shown only where HEMA Ratings has one.
- Big 3 and Overall involve judgement calls (for Big 3 and Overall, which divisions count, the best-3 rule and the 50-point division bonus). Treat them as aids to seeding discussion, not official rankings.
- Not affiliated with HEMA Ratings or the AHFL.

## Repository layout

- `index.html` - the app
- `baseline.js` - 1 January ratings used by the Year to date view
- `season.js` - season performance data used by the Season view (generated)
- `tools/build-season.js` - builds `season.js` from hemaratings.com event results
- `index.html#ahfl-entry` - AHFL results page: enter an event (name, date, state) and each listed division's size and top 8; it shows every fencer's AHFL points, saves events in the browser and downloads the season file (`ahfl.js`) to commit. Replaces the workbook for new events; same rules as `tools/ahfl-points.js`
- `tools/ahfl-points.js` - AHFL points for one event from the top-8 order of each listed division (`node tools/ahfl-points.js <results.txt>`; see `tools/ahfl-points-example.txt`): division sizes, the event's state and fencers' states come from HEMA Ratings and the repo data
- `clubs.js` - club -> state, for the State filter (generated by `tools/build-clubs.js` from HEMA Ratings' club list)
- `worker.js` - data proxy
- `RapierIndex.html`, `RapierDaggerIndex.html`, `SabreIndex.html`, `SideswordIndex.html` - redirects from the old per-weapon pages to `index.html`
