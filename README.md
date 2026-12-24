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
| `api/cron/plan.ts` + `vercel.json` | Daily Vercel Cron: scout new topics with Gemini + Google Search → Blob `planner/state.json` |
| `api/cron/pipeline.ts` + `vercel.json` | Vercel Cron, 4× a day: write the next topic → save to Vercel Blob → redeploy |
| `api/drafts.ts` | Review pending drafts when `AUTO_PUBLISH=0` |
| `api/runs.ts` | Read what recent cron runs did (Blob `runs/`) |
| `.github/workflows/ci.yml` | Typecheck, test, build on every push / PR |

### Adding a city

The planner adds cities on its own (see *Topic planner* below). To add one by hand, put its neighbourhoods in `content/taxonomy.json` and their bounds plus topics in `pipeline/topics.json`; hand-queued topics are written before scouted ones. The home page, `/cities/`, `/city/<slug>/`, the finder and the footer pick it up automatically; it shows as "Coming soon" until its first guide is published.


## Pipeline

```
topic ─▶ [Maps agent tools MCP] discover candidates + visitor insights   (pipeline/discover.ts)
      ─▶ [Places API (New)]     Place Details per candidate = the facts  (pipeline/places-client.ts)
      ─▶ [score]                hard requirements, rating, situation fit (pipeline/score.ts)
      ─▶ [Gemini or Claude]     prose from facts, insights as context    (pipeline/draft.ts, llm.ts)
      ─▶ Vercel Blob articles/published/*.json ─▶ Deploy Hook ─▶ build reads Blob ─▶ live
```

1. **Topic.** Next unpublished `{district, scenario}`: first `pipeline/topics.json`, then the topics the planner scouted (Blob `planner/state.json`).
2. **Discover (MCP).** `search_places` on the Google Maps *Maps Experience agent tools* MCP (`https://mapstools.googleapis.com/mcp`) with natural-language, situation-specific queries (`mcpQueries`), biased to the district. Returns place IDs + an AI summary; the summary is split into per-place notes by its `[n]` citations. Out-of-district results are dropped. If the MCP is unavailable or finds fewer than 5 places, Places Text Search fills in.
3. **Verify (Places API).** Place Details for each ID: rating, review count, price, hours, attributes (`allowsDogs`, `outdoorSeating`, …), up to 5 reviews. `requiredAttributes` (e.g. `allowsDogs: true` for dog guides) are hard filters.
4. **Score.** Bayesian rating + attribute match + keyword hits in reviews *and* MCP notes + how many situation queries found the place − negative phrases ("few outlets", "no dogs").
5. **Write.** The LLM (Gemini or Claude) gets FACTS (from Place Details) and RESEARCH NOTES (from the MCP) separately; numbers/hours/prices may only come from FACTS.
6. **Publish.** The cron saves the validated JSON to Vercel Blob and calls the Deploy Hook; the build reads every guide from Blob (`articles/published/`); the repo holds no guides. No GitHub access is needed. Placeholder copy (no writing model) is always held as a pending draft.

**MCP notes are never written to disk.** Google's agent-tools docs say output must not be cached or stored, so notes live in memory for the writing step only (a test enforces this). Page facts come from Place Details.

### Topic planner (`pipeline/scout.ts`, `pipeline/plan.ts`)

`GET /api/cron/plan` runs at 09:00 and 10:00 UTC (the second run only matters if the first failed). It keeps about 10 topics queued (`PLANNER_TARGET`); when fewer are open it:

1. Reads the cities readers came from over the last 28 days from the **Google Analytics 4 export in BigQuery** (`pipeline/audience.ts`, top 8 by readers, at least 3 each), when it is set up (below).
2. Asks Gemini (`gemini-flash-latest`), with **Google Search grounding**, for timely topics: the season and weather there now, events and holidays in the next 2-6 weeks, recent food news, plus the dated occasions below. Each day it focuses on two world regions (rotating through 12), and at least half the topics must be in cities not yet covered. When GA returned reader cities, at least half the topics go to those cities instead, starting from the top; the rest use the day's regions. Only the six situations in `content/taxonomy.json` are used.
3. Checks every new neighbourhood with Places Text Search: it must exist, be a neighbourhood-type place, and be at most 6 km across (whole cities are rejected). Its map viewport becomes the search bounds.
4. Saves the new neighbourhoods and topics to Blob `planner/state.json`. The build adds a scouted neighbourhood to the site once it has a published guide.

**Dated occasions** (`pipeline/occasions.ts`): New Year's Eve, Lunar New Year, Valentine's Day, St. Patrick's Day, Halloween, Thanksgiving and Christmas. The dates are computed in code and offered to the planner 10 to 60 days ahead, each only with the situations and countries that fit it. A run takes at most 2 occasion topics, and each occasion gets at most 12 guides a year. An occasion guide sits beside the year-round guide for the same neighbourhood and situation, at `/guides/<occasion>-<situation>-<neighbourhood>/`, with no year in its title. A queued one is dropped once its day has passed. The writer may not claim anything about opening hours or menus on the day, because Place Details only gives normal weekly hours. Lunar New Year dates are a table that runs to 2035.

If that model is overloaded or takes longer than 110 s, `gemini-flash-lite-latest` answers instead (fast, but it usually skips searching, so its picks rely on the model's own knowledge); the whole call stays within 240 s. The response's `model` and `searches` fields show which happened. Writing runs never search, so a slow Gemini response can't eat into the 300 s a guide needs. A topic that yields fewer than 3 qualifying places is recorded as skipped in the plan and never retried. The plan run's response lists what it added, what it rejected and why, the searches it ran, and the reader cities it used (`audience`). If GA can't be read, the run still plans and reports the reason in `audienceError`.

**Setting up Google Analytics for the planner** (once). The planner reads GA's BigQuery export rather than GA itself, because GA would not accept a service account as a user:
1. GA → Admin → **BigQuery links** → link the property to a Google Cloud project; export type **Daily** only (free). GA creates the dataset `analytics_<property id>` on its first export, within about a day.
2. In that project, create a service account and a JSON key for it. Give it **BigQuery Job User** on the project and **BigQuery Data Viewer** limited to the export dataset, for example:
   `gcloud projects add-iam-policy-binding PROJECT --member=serviceAccount:EMAIL --role=roles/bigquery.dataViewer --condition='expression=resource.name.startsWith("projects/PROJECT/datasets/analytics_PROPERTY"),title=ga-export-only'`
3. Set `GA_PROPERTY_ID` (GA → Admin → Property details) and `GA_SERVICE_ACCOUNT_JSON` (the key file's contents on one line, or its base64) in Vercel. Until the first export lands, plan runs report `audienceError` and plan as before.

### Where it runs: Vercel Cron + Vercel Blob

`vercel.json` schedules `GET /api/cron/pipeline` at 11:00, 12:00, 13:00 and 14:00 UTC, one guide per run (Hobby runs each at some point in its hour). The function (`pipeline/cron.ts`):

1. Rejects anything without `Authorization: Bearer $CRON_SECRET` (Vercel adds this header itself).
2. Skips topics already published, pending or skipped. If a topic is skipped early in the run, it tries one more.
3. Runs the pipeline (max 300 s on Hobby), retrying the writing model on rate limits.
4. Saves the article to Blob `articles/published/` and calls the Deploy Hook, which rebuilds the site with it.
   With `AUTO_PUBLISH=0` it saves to `articles/pending/` instead.

A failed run answers `{"ok":false,"stage":"…","error":"…"}` to the authorized caller (key-like text removed); full details are in the function logs.

Trigger runs by hand (reads `CRON_SECRET` from `.env`, or prompts):

```bash
scripts/trigger-runs.sh 3
```

### Checking what the crons did

Vercel's Hobby plan keeps runtime logs for one hour, so each cron run also saves a record to Blob
`runs/<start time>-<job>.json`. The record is written as `running` before the run does any work, so a
run that hits the 300 s limit still shows up, stuck at `running`. When the run ends, the record is
replaced with the HTTP status and the JSON the run returned: `published`, `skipped` with the topics
and reasons, `idle`, or the failing `stage` and its error.

```bash
curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/runs?limit=10"   # newest first, max 100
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
| `GEMINI_API_KEY` *or* `ANTHROPIC_API_KEY` | for real prose | Gemini is used if its key is set. Without either, drafts have `[DRAFT]` placeholders and are never auto-published. The topic planner needs `GEMINI_API_KEY` (Google Search grounding) |
| `GEMINI_MODEL` / `ANTHROPIC_MODEL` | no | Model override (defaults: `gemini-flash-latest`, `claude-sonnet-5-5`) |
| `LLM_PROVIDER` | no | `gemini` or `anthropic`, to force one when both keys are set |
| `AUTO_PUBLISH=0` | no | Hold new guides as pending drafts for review |
| `ADMIN_SECRET` | no | Separate secret for `/api/drafts` and `/api/runs` (defaults to `CRON_SECRET`) |
| `BLOB_ACCESS` | no | `private` (default) or `public`, matching the store |
| `MAPS_TOOLS_API_KEY` | no | Separate key for the MCP (defaults to the Maps key) |
| `MAPS_TOOLS_PRO=1` | no | Pro SKU: 10 results per query + `include_extended_details` |
| `DISABLE_MAPS_MCP=1` | no | Skip the MCP, use Places Text Search only |
| `PLANNER_TARGET` | no | Topics the planner keeps queued (default 10) |
| `FOCUS_CITIES` | no | Cities the planner fills, comma-separated, or `off` (default: the 3 with the most guides; see *Focus cities*) |
| `FOCUS_CITY_COUNT` | no | How many cities the automatic focus picks (default 3) |
| `PLANNER_MODEL` | no | Model for the planner's search calls (defaults to `GEMINI_MODEL`) |
| `PLANNER_FALLBACK_MODEL` | no | Used when that model is overloaded or slow (default `gemini-flash-lite-latest`) |
| `DISABLE_PLANNER=1` | no | Turn the planner off; only `pipeline/topics.json` is written |
| `GA_PROPERTY_ID` + `GA_SERVICE_ACCOUNT_JSON` | no | GA4 property and a service account key that can read its BigQuery export; the planner then favours the cities readers come from |
| `GA_BQ_PROJECT` | no | Project holding the export (defaults to the key's own project) |
| `GA_DAYS` / `GA_TOP_CITIES` / `GA_MIN_USERS` | no | Look-back window (default 28 days), cities passed to the planner (default 8), fewest readers per city (default 3) |

## Lunch in my city (TikTok)

One guide per city, titled `Lunch in my city | <City>`, at `/guides/lunch-in-my-city-<slug>/`, built only from TikTok videos whose caption or hashtags say "lunch in my city" / #lunchinmycity (one is enough), shown in TikTok's own player. A city can have several articles, each with an angle in its title (`Lunch in my city | Paris: Sandwich counters`, slug `paris-sandwich-counters`). Each is listed on its city's page (`/city/<city>/`), on `/cities/` and in the home city grid; a city with no neighbourhood guides yet gets a city page from its lunch guide alone.

The posts live in Vercel Blob with the other guides, at `articles/published/lunch-in-my-city-<slug>.json` with `"kind": "lunch-in-my-city"` (`pipeline/lunch-store.ts`); the Maps-guide loader skips them by that `kind`. They are validated at build time by `src/lib/lunch.ts`; an invalid one is skipped. They are gathered by hand with Monid's free TikTok search (`sft` `/free/tiktok/search`, query `lunch in my city <City>`); notes and intros are paraphrased, never copied captions. Each post is then turned into a full article with `npm run lunch:enrich -- <in folder> <out folder> [--only paris,tokyo]` (`pipeline/enrich-lunch.ts`, needs `GOOGLE_MAPS_API_KEY` and an LLM key). Every restaurant named in the videos is looked up on Google Maps (Text Search inside the city's map area, then Place Details); a result is used only when its name shares nearly every distinctive word with the name in the video, otherwise the spot stays a video-only mention. The model then writes the description, quick answer, intro, one write-up per restaurant, FAQ and closing from the video notes and Google facts; the post is validated before it is written. The page shows each restaurant like a Maps guide (photo, rating, address, hours, two Google reviews with attribution) with its videos underneath, then the remaining videos.

The Blob store only trusts the deployment itself, so uploads go through the site's `POST /api/lunch` (Bearer `ADMIN_SECRET`, or `CRON_SECRET`; `GET` lists what is stored). Upload a folder of posts; every file is checked first and nothing is saved if one is invalid:

```bash
npm run lunch:push -- <folder>            # uses CRON_SECRET from .env, posts to localeatery.food
npm run lunch:push -- <folder> --deploy   # then rebuild the site via the Deploy Hook
npm run lunch:push -- <folder> --deploy --prune   # also remove posts from Blob that aren't in the folder
```

## Keyword bank (DataForSEO)

The planner aims topics at real Google searches listed in `content/keywords.json`. The list is mined **by hand, rarely**, from what competitor food sites rank for; the cron never calls DataForSEO.

```bash
npm run keywords -- theinfatuation.com                       # dry run: prints the most it could cost
npm run keywords -- theinfatuation.com --limit 150 --go      # mines and merges into content/keywords.json
npm run keywords -- timeout.com --location uk --go           # us (default), uk, ca, au
```

- Uses DataForSEO Labs `ranked_keywords/live` ($0.012 per request + $0.00012 per row), with every filter applied on DataForSEO's side so only useful rows are billed: 30+ monthly searches, difficulty 35 or less, competitor in the top 30, one of our situations in the wording, a city **or a known food neighbourhood** (`AREA_CITY` in `pipeline/keywords.ts`) named, no "near me". DataForSEO caps regex length, so place names go out as a few shorter patterns: one request per domain per pattern.
- Locally, a search must also be about eating or drinking out (drops spas, hotels, bar names) and at most 7 words (drops glued-together searches). Rows that fail today's checks drop out when the bank is loaded.
- Long-tail on purpose: city-wide head terms ("romantic restaurants chicago", thousands a month) belong to The Infatuation, Eater and Time Out. Neighbourhood searches ("romantic restaurants in greenwich village", 260 a month, difficulty 2) are the ones a new site can win.
- At most 5 domains and 500 rows per request. The December 2026 mine (theinfatuation.com, timeout.com, eater.com, US) cost $0.50.
- Needs `DATAFORSEO_AUTH` (the API key from the DataForSEO dashboard) in `.env`. It isn't needed in Vercel.
- Review the diff and commit `content/keywords.json`. Each plan run offers the planner up to 25 unclaimed searches in the focus cities, one per place and situation: neighbourhood searches first, then searches with a trustworthy difficulty (DataForSEO's 0 at 1,000+ searches means "no data"), then by volume.
- **The search drives the guide.** A topic that answers a search keeps it (`keyword`) through the queue to the writer: the slug is the search's words (plus the neighbourhood when the search is city-wide), and the title, description and first FAQ must use its wording.

## Focus cities

The planner goes deep in a few cities instead of adding a new city every day: Google trusts a site on a city once it covers many of that city's neighbourhoods and situations, and the hubs only help with depth.

| `FOCUS_CITIES` | Effect |
|---|---|
| unset | The `FOCUS_CITY_COUNT` (default 3) cities with the most guides |
| `New York,Chicago,San Francisco` | Only these cities (names as in the taxonomy; accents and case don't matter) |
| `off` | Old behaviour: rotate world regions, add new cities, follow reader cities |

With a focus, the scout searches events and weather for those cities, proposes only uncovered neighbourhood + situation pairs there, and rejects anything else (`outside the focus cities` in the plan run's `rejected`). The plan run's response lists the `focus` it used. Timely topics look 2-6 weeks ahead so a guide is indexed before people search for it.

## Featured-restaurant outreach

```bash
npm run outreach                        # every featured place -> outreach/featured.csv (git-ignored)
npm run outreach -- --city "New York"
```

Reads the live site's `search-index.json` and writes one row per featured place: its spot in the guide, a short message, and HTML for the "Featured on Local Eatery" badge (`/assets/featured-badge.svg`), which links back to the guide. Nothing is sent: reach out by hand (Instagram DM or the place's contact form). A place that shares the guide or adds the badge brings readers and a backlink.

## SEO / AEO

- Quick-answer box at the top of every guide; question-phrased H2s; FAQ; comparison table.
- JSON-LD per page, canonical, OG, `article:modified_time`, visible "Updated" date.
- Guide titles lead with the number of places; the `<title>` adds the year of the last check when it fits ("… (2026)").
- `content/seo-titles.json` overrides the `<title>` and share card of a published guide by slug, for guides whose slug targets a search their title doesn't say. The H1 is unchanged. Lunch pages use their page slug (`lunch-in-my-city-dallas`).
- Each situation in `content/taxonomy.json` has a `search` phrase ("laptop-friendly cafes"); new guide titles and neighbourhood pages use it instead of the label.
- Neighbourhood pages (`src/lib/district.ts`) are titled "Where to Eat in …" and list every place in that neighbourhood's guides.
- `sitemap.xml`, `robots.txt` (AI crawlers allowed), `llms.txt` + `llms-full.txt`, `rss.xml`.
- Hub pages per situation and per district for internal linking.

## Before going live

- **Google ratings are not in JSON-LD on purpose.** Google's review-snippet rules don't allow marking up reviews collected on another site.
- **Places content terms:** show Google Maps attribution and reviewer names (done), don't cache Places content beyond what the terms allow (place IDs can be stored). The scheduled refresh should re-fetch rather than keep old review text.
- Swap picsum placeholders for Place Photos (`photoName` is already captured) or your own photography.
- Sample venues and reviews are fictional and are replaced by the first pipeline run.
