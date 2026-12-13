// Scheduled job entry point.
//   node pipeline/run.mjs            -> live: Google Places API (+ Claude for prose if ANTHROPIC_API_KEY)
//   node pipeline/run.mjs --dry-run  -> uses pipeline/fixtures, no network
// Output goes to content/drafts/<slug>.json for an editor to review, then move to content/articles/.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPlacesClient } from './places-client.mjs';
import { rankPlaces } from './score.mjs';
import { toArticlePlace, writeProse, assembleArticle } from './draft.mjs';
import { validateArticle } from '../src/lib/validate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));
const log = (...a) => console.log('[pipeline]', ...a);

async function publishedKeys() {
  const files = await readdir(join(ROOT, 'content/articles'));
  const arts = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => readJson(`content/articles/${f}`)));
  return new Set(arts.map((a) => `${a.district}:${a.scenario}`));
}

async function collectCandidates({ client, signals, bounds }) {
  const seen = new Map();
  for (const query of signals.queries) {
    for (const includedType of signals.includedTypes.slice(0, 2)) {
      const found = await client.searchText({ query, bounds, includedType }).catch((err) => {
        log(`search failed for "${query}" (${includedType}): ${err.message}`);
        return [];
      });
      found.forEach((p) => seen.set(p.id, p));
    }
  }
  log(`${seen.size} unique candidates`);
  const details = [];
  for (const id of seen.keys()) {
    try { details.push(await client.getDetails(id)); } catch (err) { log(`details failed for ${id}: ${err.message}`); }
  }
  return details;
}

function fixtureClient(fixture) {
  return {
    searchText: async () => fixture.places.map((p) => ({ id: p.id })),
    getDetails: async (id) => fixture.places.find((p) => p.id === id),
  };
}

export async function run({ dryRun = false, env = process.env, today = new Date().toISOString().slice(0, 10) } = {}) {
  const topics = await readJson('pipeline/topics.json');
  const taxonomy = await readJson('content/taxonomy.json');
  const done = await publishedKeys();

  const topic = dryRun
    ? topics.queue.find((t) => t.district === 'mile-end' && t.scenario === 'laptop-friendly')
    : topics.queue.find((t) => !done.has(`${t.district}:${t.scenario}`));
  if (!topic) { log('queue empty — nothing to do'); return null; }

  const district = taxonomy.districts.find((d) => d.slug === topic.district);
  const scenario = taxonomy.scenarios.find((s) => s.slug === topic.scenario);
  const signals = topics.scenarioSignals[topic.scenario];
  log(`topic: ${topic.workingTitle}`);

  const client = dryRun
    ? fixtureClient(await readJson('pipeline/fixtures/mile-end-laptop.json'))
    : createPlacesClient({ apiKey: env.GOOGLE_MAPS_API_KEY });

  const candidates = await collectCandidates({ client, signals, bounds: topics.districtBounds[topic.district] });
  const thresholds = { minRating: 4.3, minReviews: 100, limit: 5 };
  const ranked = rankPlaces(candidates, signals, thresholds);
  if (ranked.length < 3) { log(`only ${ranked.length} places passed thresholds — skipping topic`); return null; }

  const currency = district.countryCode === 'JP' ? '¥' : '$';
  const places = ranked.map((r) => toArticlePlace(r, { currency, retrievedAt: today }));
  const prose = await writeProse({ topic, district, scenario, places }, { apiKey: dryRun ? undefined : env.ANTHROPIC_API_KEY });
  const stats = {
    placesScanned: candidates.length,
    reviewsRead: candidates.reduce((s, p) => s + (p.reviews?.length ?? 0), 0),
    minRating: thresholds.minRating,
    minReviews: thresholds.minReviews,
    signals: [`Google Maps attributes: ${Object.keys(signals.attributes).join(', ') || 'none'}`, `Review keywords: ${signals.keywords.slice(0, 5).join(', ')}`],
  };
  const article = assembleArticle({ topic, district, scenario, places, prose, stats, today });

  const errors = validateArticle(article, taxonomy);
  if (errors.length) throw new Error(`Generated article failed validation:\n  - ${errors.join('\n  - ')}`);

  const out = join(ROOT, 'content/drafts', `${article.slug}.json`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(article, null, 2)}\n`);
  log(`draft written: content/drafts/${article.slug}.json (${places.length} places)`);
  return article;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  run({ dryRun: process.argv.includes('--dry-run') }).catch((err) => {
    console.error('[pipeline] failed:', err.message);
    process.exitCode = 1;
  });
}
