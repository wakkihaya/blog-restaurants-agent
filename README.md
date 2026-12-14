# Local Eatery

Niche, situation-first food guides: **one district × one situation** per article ("Rainy day cafés in Mile End", "Dog-friendly brunch in Kitsilano", "Eating alone in Shimokitazawa"), ranked from Google Maps data.

TypeScript + Preact (server-rendered to static HTML, no client framework) + SCSS. Node 22+.

```bash
npm install
npm run dev          # build + serve at http://localhost:4321
npm test             # tests + coverage
npm run typecheck    # tsc --noEmit
npm run pipeline:dry # draft a guide from fixtures (no API calls)
npm run pipeline     # live run locally with keys from .env
```

## Layout

| Path | What |
|---|---|
| `content/taxonomy.json` | Situations and neighbourhoods (cities are derived from neighbourhoods; first listed city leads) |
| `tests/fixtures/articles/*.json` | Sample guides (fictional venues) used only by tests. Every live guide is in Vercel Blob |
| Vercel Blob `articles/published/` | Guides published by the cron; merged in at build time |
| `src/build.tsx` | Static build → `dist/` (HTML, compiled CSS, sitemap, llms.txt, RSS, search index) |
| `src/pages/*.tsx` | Home, guide, guides finder, city/situation/neighbourhood hubs, methodology |
| `src/components/*.tsx` | Layout (head/SEO), finder, cards, icons, mini map |
| `src/lib/` | JSON-LD, validation, geography and formatting helpers |
| `src/styles/site.scss` | "Mixed Media" design system (partials in `src/styles/_*.scss`) |
| `src/types/content.ts` | Shared content types |
| `pipeline/*.ts` | Google Maps → scored places → LLM prose → article |
| `api/cron/pipeline.ts` + `vercel.json` | Daily Vercel Cron: generate → save to Vercel Blob → redeploy |
| `api/drafts.ts` | Review pending drafts when `AUTO_PUBLISH=0` |
| `.github/workflows/ci.yml` | Typecheck, test, build on every push / PR |

### Adding a city

Add its neighbourhoods to `content/taxonomy.json` and their bounds plus topics to `pipeline/topics.json`. The home page, `/cities/`, `/city/<slug>/`, the finder and the footer pick it up automatically; it shows as "Coming soon" until its first guide is published.

## Pipeline

```
topic ─▶ [Maps agent tools MCP] discover candidates + visitor insights   (pipeline/discover.ts)
      ─▶ [Places API (New)]     Place Details per candidate = the facts  (pipeline/places-client.ts)
      ─▶ [score]                hard requirements, rating, situation fit (pipeline/score.ts)
      ─▶ [Gemini or Claude]     prose from facts, insights as context    (pipeline/draft.ts, llm.ts)
      ─▶ Vercel Blob articles/published/*.json ─▶ Deploy Hook ─▶ build reads Blob ─▶ live
```

1. **Topic.** Next unpublished `{district, scenario}` in `pipeline/topics.json`.
2. **Discover (MCP).** `search_places` on the Google Maps *Maps Experience agent tools* MCP (`https://mapstools.googleapis.com/mcp`) with natural-language, situation-specific queries (`mcpQueries`), biased to the district. Returns place IDs + an AI summary; the summary is split into per-place notes by its `[n]` citations. Out-of-district results are dropped. If the MCP is unavailable or finds fewer than 5 places, Places Text Search fills in.
3. **Verify (Places API).** Place Details for each ID: rating, review count, price, hours, attributes (`allowsDogs`, `outdoorSeating`, …), up to 5 reviews. `requiredAttributes` (e.g. `allowsDogs: true` for dog guides) are hard filters.
4. **Score.** Bayesian rating + attribute match + keyword hits in reviews *and* MCP notes + how many situation queries found the place − negative phrases ("few outlets", "no dogs").
5. **Write.** The LLM (Gemini or Claude) gets FACTS (from Place Details) and RESEARCH NOTES (from the MCP) separately; numbers/hours/prices may only come from FACTS.
6. **Publish.** The cron saves the validated JSON to Vercel Blob and calls the Deploy Hook; the build reads every guide from Blob (`articles/published/`); the repo holds no guides. No GitHub access is needed. Placeholder copy (no writing model) is always held as a pending draft.

**MCP notes are never written to disk.** Google's agent-tools docs say output must not be cached or stored, so notes live in memory for the writing step only (a test enforces this). Page facts come from Place Details.

### Where it runs: Vercel Cron + Vercel Blob

`vercel.json` schedules `GET /api/cron/pipeline` every day at 11:00 UTC (Hobby runs it at some point in that hour). The function (`pipeline/cron.ts`):

1. Rejects anything without `Authorization: Bearer $CRON_SECRET` (Vercel adds this header itself).
2. Skips topics already published or pending, in Blob.
3. Runs the pipeline (max 300 s on Hobby), retrying the writing model on rate limits.
4. Saves the article to Blob `articles/published/` and calls the Deploy Hook, which rebuilds the site with it.
   With `AUTO_PUBLISH=0` it saves to `articles/pending/` instead.

A failed run answers `{"ok":false,"stage":"…","error":"…"}` to the authorized caller (key-like text removed); full details are in the function logs.

Trigger runs by hand (reads `CRON_SECRET` from `.env`, or prompts):

```bash
scripts/trigger-runs.sh 3
```

### Reviewing drafts (only with `AUTO_PUBLISH=0`)

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/drafts                       # list
curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/drafts?slug=<slug>"         # read one
curl -X POST -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/drafts?slug=<slug>" # publish + redeploy
curl -X DELETE -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/drafts?slug=<slug>" # discard
```

### One-time Vercel setup

1. **Storage → Create → Blob**, connect it to this project (adds `BLOB_READ_WRITE_TOKEN` for Production *and* builds). Choose **Private**.
2. **Settings → Git → Deploy Hooks**: create one for `main`, save the URL as `VERCEL_DEPLOY_HOOK_URL`.
3. Add the other variables below, then redeploy.

### Environment variables (Vercel → Project → Settings → Environment Variables; copy `.env.example` to `.env` for local runs)

| Env | Needed | What |
|---|---|---|
| `CRON_SECRET` | yes | Random string, e.g. `openssl rand -hex 32`; Vercel sends it with cron calls |
| `BLOB_READ_WRITE_TOKEN` | yes | Added when a Blob store is connected |
| `VERCEL_DEPLOY_HOOK_URL` | yes | Rebuilds the site after a guide is published |
| `GOOGLE_MAPS_API_KEY` | yes | Key with **Places API (New)** and **Maps Experience agent tools** enabled |
| `GEMINI_API_KEY` *or* `ANTHROPIC_API_KEY` | for real prose | Gemini is used if its key is set. Without either, drafts have `[DRAFT]` placeholders and are never auto-published |
| `GEMINI_MODEL` / `ANTHROPIC_MODEL` | no | Model override (defaults: `gemini-flash-latest`, `claude-sonnet-5-5`) |
| `LLM_PROVIDER` | no | `gemini` or `anthropic`, to force one when both keys are set |
| `AUTO_PUBLISH=0` | no | Hold new guides as pending drafts for review |
| `ADMIN_SECRET` | no | Separate secret for `/api/drafts` (defaults to `CRON_SECRET`) |
| `BLOB_ACCESS` | no | `private` (default) or `public`, matching the store |
| `MAPS_TOOLS_API_KEY` | no | Separate key for the MCP (defaults to the Maps key) |
| `MAPS_TOOLS_PRO=1` | no | Pro SKU: 10 results per query + `include_extended_details` |
| `DISABLE_MAPS_MCP=1` | no | Skip the MCP, use Places Text Search only |

## SEO / AEO

- Quick-answer box at the top of every guide; question-phrased H2s; FAQ; comparison table.
- JSON-LD per page, canonical, OG, `article:modified_time`, visible "Updated" date.
- `sitemap.xml`, `robots.txt` (AI crawlers allowed), `llms.txt` + `llms-full.txt`, `rss.xml`.
- Hub pages per situation and per district for internal linking.

## Before going live

- **Google ratings are not in JSON-LD on purpose.** Google's review-snippet rules don't allow marking up reviews collected on another site.
- **Places content terms:** show Google Maps attribution and reviewer names (done), don't cache Places content beyond what the terms allow (place IDs can be stored). The scheduled refresh should re-fetch rather than keep old review text.
- Swap picsum placeholders for Place Photos (`photoName` is already captured) or your own photography.
- Sample venues and reviews are fictional and are replaced by the first pipeline run.
