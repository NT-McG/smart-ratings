# Smart Ratings: AU/NZ HEMA strength and seeding

A single-page tool that re-ranks Australian and New Zealand HEMA fencers using the published [HEMA Ratings](https://hemaratings.com) data, with the uncertainty in each rating taken into account. It is meant for local seeding and near-term match prediction, where the published rating alone can mislead: a fencer with few results has a rating that looks precise but is not.

**Open `index.html`** (or the hosted copy of it). No build step, no dependencies.

## What you can see

**Weapons:** Longsword, Rapier, Rapier & Dagger, Sabre, Sidesword, and an **Overall (Big 3)** view that combines Longsword, Rapier and Sabre into one cross-weapon estimate.

**Modes** (the same data, four lenses):

| Mode | Use it for | What it does |
|---|---|---|
| Raw | Checking the source | Published rating only, no adjustment. |
| Seeding | Seeding a tournament | Cautious. Discounts uncertain ratings (rating minus 0.75 x RD), so a fencer must show reliability to rank high. |
| Leaderboard | A balanced ranking | Pulls uncertain ratings toward the local median without discounting or inflating anyone. |
| Rising Stars | Spotting emerging talent | Gives uncertain improvers below the field average a bounded upside bonus, and removes established fencers so the list is not just the existing elite. Compared against #1 by default. |

**Columns:** Rank, Tier (S to F with +/- grades), Athlete, Club, Rating (published), Change (Skill minus Rating), Skill (the mode's estimate), Uncertainty, and a win probability against a chosen reference (median, mean, top 16 or #1). Hover a column heading for a one-line explanation; the full explanation is under the table.

**Year to date:** the *View* switch shows each fencer's change in published rating since the 1 January baseline, ranked by gain (for the Overall view, the combined rating). It compares the same weapon like for like, so a fencer who took up a new weapon this year is not credited for it. Fencers with no baseline rating are listed after the ranked fencers. Swings for fencers with few events are partly noise.

The baseline lives in `baseline.js` (AU/NZ ratings from the December 2025 HEMA Ratings lists). **At the start of each season, replace it with a fresh snapshot** and update its `label`. Fencers are matched by name, ignoring case and accents.

**Shareable links:** the page address records your selection, e.g. `index.html#w=3&m=conservative&r=top16` (weapon, mode, reference); add `v=ytd` for the Year to date view. `w` is a weapon id (1 longsword, 5 rapier, 4 rapier & dagger, 3 sabre, 9 sidesword) or `threeWeapon`.

## Method in brief

- The source confidence value is read as a Glicko-2 rating deviation (RD): lower means more trusted.
- Win probability against a reference uses a normal CDF on the rating difference with both sides' uncertainty combined.
- Overall view: each weapon's rating is weighted by inverse variance, where the variance is the rating's RD squared plus a per-weapon term (`WEAPON_SIGMA` in `index.html`, currently Longsword 90, Rapier 90, Sabre 60) for how well that weapon predicts general strength. The values were estimated from worldwide fencers rated in two or more of the three weapons: how far apart a fencer's weapon ratings are, beyond what their RDs explain. Rapier's value is the least certain. They have not been tested against match results, and the view assumes the three weapons share one rating scale, although for the same fencer longsword ratings currently run higher than rapier and sabre.
- Tiers are quantile-based over the fencers currently shown.
- Modes are analytical lenses on the published ratings. They do not replace the underlying Glicko-2 rating.

## Architecture

```
browser (index.html)  ->  Cloudflare Worker (worker.js)  ->  hemaratings.com
```

hemaratings.com has no public API and does not allow cross-origin requests, so `worker.js` fetches `periods/details/?ratingsetid=N`, parses the table and returns JSON with CORS enabled (5 minute cache). The page filters the result to Australia and New Zealand.

Worker query: `?ratingsetid=` one of `1` (longsword, default), `3` (sabre), `4` (rapier & dagger), `5` (rapier), `9` (sidesword). Anything else returns 400.

## Run and deploy

- **Page:** serve or open `index.html`. Set `CONFIG.dataUrl` near the top of the script to your worker URL.
- **Worker:** create a Cloudflare Worker, paste in `worker.js`, deploy (for example with `wrangler deploy`). It needs no secrets or bindings.

## Limitations

- Depends on the layout of hemaratings.com. If the site changes its HTML, the worker's parser will need updating (it returns 502 when it finds no players).
- Shows the current rating period only. Year to date compares against the static `baseline.js` snapshot, not a live history. The baseline holds fencers active in December 2025, so new or returning fencers appear as having no baseline. Fencers who have since gone inactive (no competition in 24 months) drop out, because the live data lists active fencers only.
- Only fencers HEMA Ratings lists as Australian or New Zealand are included. Club is shown only where HEMA Ratings has one.
- Rising Stars and Overall involve judgement calls (bonus size, `WEAPON_SIGMA`). Treat them as aids to seeding discussion, not official rankings.
- Not affiliated with HEMA Ratings or the AHFL.

## Repository layout

- `index.html` - the app
- `baseline.js` - 1 January ratings used by the Year to date view
- `worker.js` - data proxy
- `RapierIndex.html`, `RapierDaggerIndex.html`, `SabreIndex.html`, `SideswordIndex.html` - redirects from the old per-weapon pages to `index.html`
