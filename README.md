# Corner Table

Niche, situation-first food guides: **one district × one situation** per article ("Rainy day cafés in Mile End", "Dog-friendly brunch in Kitsilano", "Eating alone in Shimokitazawa"), ranked from Google Maps data.

Zero dependencies — Node 20+ only.

```bash
npm run dev          # build + serve at http://localhost:4321
npm test             # tests + coverage
npm run pipeline:dry # draft a guide from fixtures (no API calls)
npm run pipeline     # live: needs GOOGLE_MAPS_API_KEY (+ optional ANTHROPIC_API_KEY)
```

## Layout

| Path | What |
|---|---|
| `content/articles/*.json` | Published guides (3 samples, `dataSource: "sample"` → banner shown) |
| `content/taxonomy.json` | Situations and districts |
| `src/build.mjs` | Static build → `dist/` |
| `src/templates/` | Layout, home, article, hub pages |
| `src/lib/schema.mjs` | JSON-LD (Article, ItemList, FAQPage, BreadcrumbList, CollectionPage) |
| `src/styles/site.css` | "Mixed Media" design system from `design.md` |
| `pipeline/` | Scheduled Google Maps → draft job |
| `.github/workflows/pipeline.yml` | Weekly cron: draft → PR for editor review |

## Pipeline

```
topic ─▶ [Maps agent tools MCP] discover candidates + visitor insights   (pipeline/discover.mjs)
      ─▶ [Places API (New)]     Place Details per candidate = the facts  (pipeline/places-client.mjs)
      ─▶ [score]                hard requirements, rating, situation fit (pipeline/score.mjs)
      ─▶ [Claude]               prose from facts, insights as context    (pipeline/draft.mjs)
      ─▶ content/drafts/*.json  → PR → editor → content/articles/
```

1. **Topic.** Next unpublished `{district, scenario}` in `pipeline/topics.json`.
2. **Discover (MCP).** `search_places` on the Google Maps *Maps Experience agent tools* MCP (`https://mapstools.googleapis.com/mcp`) with natural-language, situation-specific queries (`mcpQueries`), biased to the district. Returns place IDs + an AI summary; the summary is split into per-place notes by its `[n]` citations. Out-of-district results are dropped. If the MCP is unavailable or finds fewer than 5 places, Places Text Search fills in.
3. **Verify (Places API).** Place Details for each ID: rating, review count, price, hours, attributes (`allowsDogs`, `outdoorSeating`, …), up to 5 reviews. `requiredAttributes` (e.g. `allowsDogs: true` for dog guides) are hard filters.
4. **Score.** Bayesian rating + attribute match + keyword hits in reviews *and* MCP notes + how many situation queries found the place − negative phrases ("few outlets", "no dogs").
5. **Write.** Claude gets FACTS (from Place Details) and RESEARCH NOTES (from the MCP) separately; numbers/hours/prices may only come from FACTS.
6. **Draft → PR.** Validated JSON lands in `content/drafts/`; the workflow opens a PR.

**MCP notes are never written to disk.** Google's agent-tools docs say output must not be cached or stored, so notes live in memory for the writing step only (a test enforces this). Page facts come from Place Details.

### Keys and settings

| Env | Needed | What |
|---|---|---|
| `GOOGLE_MAPS_API_KEY` | yes | Key with **Places API (New)** and **Maps Experience agent tools** enabled |
| `ANTHROPIC_API_KEY` | for real prose | Without it the draft has `[DRAFT]` placeholders |
| `MAPS_TOOLS_API_KEY` | no | Separate key for the MCP (defaults to the Maps key) |
| `MAPS_TOOLS_PRO=1` | no | Pro SKU: 10 results per query + `include_extended_details` (richer visitor insights) |
| `DISABLE_MAPS_MCP=1` | no | Skip the MCP, use Places Text Search only |

In GitHub: keys go in *Secrets*, `MAPS_TOOLS_PRO` / `DISABLE_MAPS_MCP` in *Variables*.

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
