# Corner Table

Niche, situation-first food guides: **one district × one situation** per article ("Rainy day cafés in Mile End", "Dog-friendly brunch in Kitsilano", "Eating alone in Shimokitazawa"), ranked from Google Maps data.

Zero dependencies — Node 20+ only.

```bash
npm run dev          # build + serve at http://localhost:4321
npm test             # 17 tests + coverage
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

1. Pick the next unpublished `{district, scenario}` from `pipeline/topics.json`.
2. Places API (New) **Text Search**, restricted to the district rectangle, for each scenario query.
3. **Place Details** per candidate: rating, review count, hours, attributes (`allowsDogs`, `outdoorSeating`, …), up to 5 reviews.
4. `score.mjs`: Bayesian-adjusted rating + scenario attributes + review keyword hits − negative keywords. Closed and low-review places drop out.
5. `draft.mjs`: facts from Maps; Claude writes the prose (template fallback without a key).
6. Validated draft written to `content/drafts/` → PR → editor moves it to `content/articles/`.

`places-client.mjs` exposes `searchText` / `getDetails`; an agent step using the Google Maps agent tools (MCP) can implement the same two functions.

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
