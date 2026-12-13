// Scheduled job entry point.
//
//   topic -> [MCP agent tools] discover candidates + research notes
//         -> [Places API]      Place Details for each candidate (facts)
//         -> [score]           required attributes, rating, situation signals
//         -> [LLM]             write prose from facts + notes
//         -> content/drafts/<slug>.json (editor reviews, then moves to content/articles/)
//
//   node pipeline/run.mjs            live (GOOGLE_MAPS_API_KEY, optional ANTHROPIC_API_KEY)
//   node pipeline/run.mjs --dry-run  fixtures only, no network
//
// Env: GOOGLE_MAPS_API_KEY  key with "Places API (New)" and "Maps Experience agent tools" enabled
//      MAPS_TOOLS_API_KEY   optional separate key for the MCP (defaults to GOOGLE_MAPS_API_KEY)
//      MAPS_TOOLS_PRO=1     use Pro SKU (page_size 10, include_extended_details)
//      DISABLE_MAPS_MCP=1   skip the MCP and use Places Text Search only
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPlacesClient } from './places-client.mjs';
import { createMcpClient } from './mcp-client.mjs';
import { discover } from './discover.mjs';
import { rankPlaces } from './score.mjs';
import { toArticlePlace, writeProse, assembleArticle } from './draft.mjs';
import { validateArticle } from '../src/lib/validate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));
const log = (...a) => console.log('[pipeline]', ...a);
const THRESHOLDS = { minRating: 4.3, minReviews: 100, limit: 5 };

async function publishedKeys() {
  const files = await readdir(join(ROOT, 'content/articles'));
  const arts = await Promise.all(files.filter((f) => f.endsWith('.json')).map((f) => readJson(`content/articles/${f}`)));
  return new Set(arts.map((a) => `${a.district}:${a.scenario}`));
}

async function fetchDetails(places, candidates) {
  const entries = [];
  for (const discovery of candidates.values()) {
    try {
      entries.push({ place: await places.getDetails(discovery.id), discovery });
    } catch (err) {
      log(`details failed for ${discovery.id}: ${err.message}`);
    }
  }
  return entries;
}

// Fixture clients for --dry-run and tests: same interface as the live clients.
async function fixtureClients() {
  const details = await readJson('pipeline/fixtures/mile-end-laptop.json');
  const mcpFixture = await readJson('pipeline/fixtures/mcp-mile-end-laptop.json');
  let call = 0;
  return {
    places: {
      searchText: async () => details.places.map((p) => ({ id: p.id })),
      getDetails: async (id) => {
        const found = details.places.find((p) => p.id === id);
        if (!found) throw new Error(`no fixture for ${id}`);
        return found;
      },
    },
    mcp: { callTool: async () => mcpFixture.responses[call++ % mcpFixture.responses.length] },
  };
}

function liveClients(env) {
  const places = createPlacesClient({ apiKey: env.GOOGLE_MAPS_API_KEY });
  const mcpKey = env.MAPS_TOOLS_API_KEY || env.GOOGLE_MAPS_API_KEY;
  const mcp = env.DISABLE_MAPS_MCP === '1' ? null : createMcpClient({ apiKey: mcpKey });
  return { places, mcp };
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
  const bounds = topics.districtBounds[topic.district];
  log(`topic: ${topic.workingTitle}`);

  const { places, mcp } = dryRun ? await fixtureClients() : liveClients(env);
  const languageCode = 'en'; // site language; Japanese reviews still come through in the original

  // 1. Discover (MCP first, Text Search fallback). Notes stay in memory only.
  const candidates = await discover({ mcp, places, signals, district, bounds, languageCode, pro: env.MAPS_TOOLS_PRO === '1', log });

  // 2. Facts from Place Details, 3. verify + rank.
  const entries = await fetchDetails(places, candidates);
  const ranked = rankPlaces(entries, signals, THRESHOLDS);
  ranked.forEach((r) => log(`  ${r.score}  ${r.place.displayName?.text}  (${r.reasons.join('; ')})`));
  if (ranked.length < 3) { log(`only ${ranked.length} places passed checks — skipping topic`); return null; }

  // 4. Write.
  const currency = district.countryCode === 'JP' ? '¥' : '$';
  const articlePlaces = ranked.map((r) => toArticlePlace(r, { currency, retrievedAt: today }));
  const researchNotes = new Map(ranked.map((r) => [r.place.id, r.discovery.notes]));
  const prose = await writeProse({ topic, district, scenario, places: articlePlaces, researchNotes }, { apiKey: dryRun ? undefined : env.ANTHROPIC_API_KEY });

  const stats = {
    placesScanned: candidates.size,
    reviewsRead: entries.reduce((s, e) => s + (e.place.reviews?.length ?? 0), 0),
    minRating: THRESHOLDS.minRating,
    minReviews: THRESHOLDS.minReviews,
    signals: [
      `Found via ${mcp ? 'Google Maps agent tools (situation-specific searches)' : 'Google Maps Places search'}`,
      ...Object.keys(signals.requiredAttributes ?? {}).map((k) => `Required on Google Maps: ${k}`),
      `Review and visitor-insight signals: ${signals.keywords.slice(0, 5).join(', ')}`,
    ],
  };
  const article = assembleArticle({ topic, district, scenario, places: articlePlaces, prose, stats, today });

  const errors = validateArticle(article, taxonomy);
  if (errors.length) throw new Error(`Generated article failed validation:\n  - ${errors.join('\n  - ')}`);

  const out = join(ROOT, 'content/drafts', `${article.slug}.json`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(article, null, 2)}\n`);
  log(`draft written: content/drafts/${article.slug}.json (${articlePlaces.length} places)`);
  return article;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  run({ dryRun: process.argv.includes('--dry-run') }).catch((err) => {
    console.error('[pipeline] failed:', err.message);
    process.exitCode = 1;
  });
}
