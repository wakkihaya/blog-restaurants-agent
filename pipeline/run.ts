// Pipeline core. Used by the Vercel Cron function (api/cron/pipeline.ts) and the CLI.
//
//   topic -> [MCP agent tools] discover candidates + research notes
//         -> [Places API]      Place Details for each candidate (facts)
//         -> [score]           required attributes, rating, situation signals
//         -> [LLM]             write prose from facts + notes
//         -> article JSON (returned; the caller decides where it goes)
//
//   node --import tsx pipeline/run.ts            live, writes .drafts/<slug>.json (local preview; the cron saves to Blob)
//   node --import tsx pipeline/run.ts --dry-run  fixtures only, no network
//
// Env: GOOGLE_MAPS_API_KEY  key with "Places API (New)" and "Maps Experience agent tools" enabled
//      MAPS_TOOLS_API_KEY   optional separate key for the MCP (defaults to GOOGLE_MAPS_API_KEY)
//      MAPS_TOOLS_PRO=1     use Pro SKU (page_size 10, include_extended_details)
//      DISABLE_MAPS_MCP=1   skip the MCP and use Places Text Search only
//      GEMINI_API_KEY or ANTHROPIC_API_KEY   prose (LLM_PROVIDER to force one); without either the draft has [DRAFT] placeholders
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { topicKey, type Taxonomy, type Topic } from '../src/types/content.js';
import { validateArticle } from '../src/lib/validate.js';
import { createPlacesClient } from './places-client.js';
import { createMcpClient } from './mcp-client.js';
import { discover, fillQuery, type CandidateMap } from './discover.js';
import { rankPlaces } from './score.js';
import { findOccasion } from './occasions.js';
import { toArticlePlace, writeProse, assembleArticle, type DraftStats } from './draft.js';
import { createLlm } from './llm.js';
import {
  errorMessage,
  type Candidate, type DetailEntry, type DraftArticle, type Env, type Llm, type Log,
  type PlaceDetails, type PlacesClient, type RankedEntry, type ScenarioSignals, type ToolCaller, type TopicsFile,
} from './types.js';

export { topicKey };

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// Repo files (topics, taxonomy, articles, fixtures) are trusted config, read as their declared shape.
const readJson = async <T>(p: string): Promise<T> => JSON.parse(await readFile(join(ROOT, p), 'utf8')) as T;
const defaultLog: Log = (...a) => console.log('[pipeline]', ...a);
const THRESHOLDS = { minRating: 4.3, minReviews: 100, limit: 5 } as const;
const DETAIL_CONCURRENCY = 5;

export interface PipelineContext {
  topics: TopicsFile;
  taxonomy: Taxonomy;
}

export interface Clients {
  places: PlacesClient;
  mcp: ToolCaller | null;
  /** undefined: build from env; null: template copy. */
  llm?: Llm | null;
}

export interface DraftResult {
  topic: Topic;
  article: DraftArticle;
}

type TopicRef = Pick<Topic, 'district' | 'scenario'>;

const EURO = new Set(['AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK']);
const SYMBOLS: Readonly<Record<string, string>> = { JP: '¥', CN: '¥', GB: '£', KR: '₩', IN: '₹', TH: '฿', VN: '₫', PH: '₱', TR: '₺', IL: '₪', NG: '₦', UA: '₴' };

/** Symbol for price levels ("$$", "€€"). Countries not listed use "$". */
export const currencySymbol = (countryCode: string): string => (EURO.has(countryCode) ? '€' : SYMBOLS[countryCode] ?? '$');

export async function loadContext(): Promise<PipelineContext> {
  const [topics, taxonomy] = await Promise.all([
    readJson<TopicsFile>('pipeline/topics.json'),
    readJson<Taxonomy>('content/taxonomy.json'),
  ]);
  return { topics, taxonomy };
}

// First queued topic that is neither published nor already waiting for review.
export const nextTopic = <T extends TopicRef>(queue: readonly T[], skip: ReadonlySet<string>): T | undefined =>
  queue.find((t) => !skip.has(topicKey(t)));

type Entry = DetailEntry & { discovery: Candidate };

// Place Details (with reviews) is the expensive Google call, so it is fetched in batches,
// most promising candidates first, and stops once enough places pass the checks.
export const DETAILS_BATCH = 8;
export const MAX_DETAILS = 24;

/**
 * Candidates most likely to make the guide first: found by the lead search (an occasion's own), then by more
 * searches, then with Maps notes. Stable otherwise.
 */
export const byPromise = (candidates: CandidateMap, lead = ''): Candidate[] =>
  [...candidates.values()]
    .map((c, i) => ({ c, i }))
    .sort((a, b) => Number(b.c.foundBy.includes(lead)) - Number(a.c.foundBy.includes(lead)) || b.c.foundBy.length - a.c.foundBy.length || b.c.notes.length - a.c.notes.length || a.i - b.i)
    .map(({ c }) => c);

export interface DetailsResult { entries: Entry[]; ranked: RankedEntry<Entry>[]; fetched: number }

/** Fetches details batch by batch until `want` places pass the checks or MAX_DETAILS is reached. */
export async function fetchUntilEnough(
  places: PlacesClient, candidates: CandidateMap, rank: (entries: readonly Entry[]) => RankedEntry<Entry>[], want: number, log: Log, lead?: string,
): Promise<DetailsResult> {
  const queue = byPromise(candidates, lead).slice(0, MAX_DETAILS);
  let entries: Entry[] = [];
  let ranked: RankedEntry<Entry>[] = [];
  let fetched = 0;
  while (fetched < queue.length && ranked.length < want) {
    const batch = queue.slice(fetched, fetched + DETAILS_BATCH);
    fetched += batch.length;
    entries = [...entries, ...(await fetchDetails(places, new Map(batch.map((c) => [c.id, c])), log))];
    ranked = rank(entries);
  }
  log(`details: fetched ${fetched} of ${candidates.size} candidates; ${ranked.length} passed`);
  return { entries, ranked, fetched };
}

async function fetchDetails(places: PlacesClient, candidates: CandidateMap, log: Log): Promise<Entry[]> {
  const list = [...candidates.values()];
  const batches: Entry[][] = [];
  for (let i = 0; i < list.length; i += DETAIL_CONCURRENCY) {
    const batch = await Promise.all(list.slice(i, i + DETAIL_CONCURRENCY).map((discovery) =>
      places.getDetails(discovery.id)
        .then((place): Entry => ({ place, discovery }))
        .catch((err: unknown) => { log(`details failed for ${discovery.id}: ${errorMessage(err)}`); return null; })));
    batches.push(batch.filter((e): e is Entry => e !== null));
  }
  return batches.flat();
}

interface DetailsFixture { places: PlaceDetails[] }
interface McpFixture { responses: unknown[] }

// Fixture clients for --dry-run and tests: same interface as the live clients.
export async function fixtureClients(): Promise<Clients> {
  const details = await readJson<DetailsFixture>('pipeline/fixtures/mile-end-laptop.json');
  const mcpFixture = await readJson<McpFixture>('pipeline/fixtures/mcp-mile-end-laptop.json');
  let call = 0; // cycles through the recorded MCP responses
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

export function liveClients(env: Env): Clients {
  const places = createPlacesClient({ apiKey: env.GOOGLE_MAPS_API_KEY });
  const mcpKey = env.MAPS_TOOLS_API_KEY || env.GOOGLE_MAPS_API_KEY;
  const mcp = env.DISABLE_MAPS_MCP === '1' ? null : createMcpClient({ apiKey: mcpKey });
  return { places, mcp };
}

function resolveTopic(context: PipelineContext, topic: Topic) {
  const { topics, taxonomy } = context;
  const district = taxonomy.districts.find((d) => d.slug === topic.district);
  const scenario = taxonomy.scenarios.find((s) => s.slug === topic.scenario);
  const base: ScenarioSignals | undefined = topics.scenarioSignals[topic.scenario];
  const bounds = topics.districtBounds[topic.district];
  if (!district || !scenario || !base || !bounds) throw new Error(`topic ${topicKey(topic)} is missing taxonomy, signals or bounds`);
  const occasion = findOccasion(topic.occasion);
  const lead = occasion && fillQuery(occasion.query, district);
  const signals: ScenarioSignals = lead ? { ...base, mcpQueries: [lead, ...(base.mcpQueries ?? [])], queries: [lead, ...base.queries] } : base;
  return { district, scenario, signals, bounds, lead };
}

function buildStats(candidates: CandidateMap, entries: readonly Entry[], signals: ScenarioSignals, usedMcp: boolean): DraftStats {
  return {
    placesScanned: candidates.size,
    reviewsRead: entries.reduce((s, e) => s + (e.place.reviews?.length ?? 0), 0),
    minRating: THRESHOLDS.minRating,
    minReviews: THRESHOLDS.minReviews,
    signals: [
      `Found via ${usedMcp ? 'Google Maps agent tools (situation-specific searches)' : 'Google Maps Places search'}`,
      ...Object.keys(signals.requiredAttributes ?? {}).map((k) => `Required on Google Maps: ${k}`),
      `Review and visitor-insight signals: ${signals.keywords.slice(0, 5).join(', ')}`,
    ],
  };
}

export interface GenerateDraftOptions {
  clients: Clients;
  env?: Env;
  topic: Topic;
  context: PipelineContext;
  today?: string;
  log?: Log;
}

// Pure-ish core: no filesystem writes. Returns { topic, article } or null when there is nothing to do.
export async function generateDraft({ clients, env = {}, topic, context, today = new Date().toISOString().slice(0, 10), log = defaultLog }: GenerateDraftOptions): Promise<DraftResult | null> {
  const { district, scenario, signals, bounds, lead } = resolveTopic(context, topic);
  log(`topic: ${topic.workingTitle}`);

  const { places, mcp } = clients;
  // 1. Discover (MCP first, Text Search fallback). Notes stay in memory only.
  const candidates = await discover({ mcp, places, signals, district, bounds, languageCode: 'en', pro: env.MAPS_TOOLS_PRO === '1', log });

  // 2. Facts from Place Details, 3. verify + rank.
  const { entries, ranked } = await fetchUntilEnough(places, candidates, (e) => rankPlaces(e, signals, THRESHOLDS), THRESHOLDS.limit, log, lead);
  ranked.forEach((r) => log(`  ${r.score}  ${r.place.displayName?.text}  (${r.reasons.join('; ')})`));
  if (ranked.length < 3) { log(`only ${ranked.length} places passed checks — skipping topic`); return null; }

  // 4. Write.
  const currency = currencySymbol(district.countryCode);
  const articlePlaces = ranked.map((r) => toArticlePlace(r, { currency, retrievedAt: today }));
  const researchNotes = new Map(ranked.map((r) => [r.place.id, r.discovery.notes]));
  const llm = clients.llm === undefined ? createLlm(env) : clients.llm;
  log(`writer: ${llm ? llm.provider : 'template (no LLM key)'}`);
  const prose = await writeProse({ topic, district, scenario, places: articlePlaces, researchNotes }, { llm });

  const stats = buildStats(candidates, entries, signals, !!mcp);
  const article = assembleArticle({ topic, district, scenario, places: articlePlaces, prose, stats, today });
  const errors = validateArticle(article, context.taxonomy);
  if (errors.length) throw new Error(`Generated article failed validation:\n  - ${errors.join('\n  - ')}`);
  return { topic, article };
}

export interface RunOptions {
  dryRun?: boolean;
  env?: Env;
  today?: string;
  log?: Log;
}

// CLI: local runs write the draft to disk.
export async function run({ dryRun = false, env = process.env, today, log = defaultLog }: RunOptions = {}): Promise<DraftArticle | null> {
  const context = await loadContext();
  const topic = dryRun
    ? context.topics.queue.find((t) => t.district === 'mile-end' && t.scenario === 'laptop-friendly')
    : nextTopic(context.topics.queue, new Set());
  if (!topic) { log('queue empty — nothing to do'); return null; }

  const clients = dryRun ? await fixtureClients() : liveClients(env);
  const result = await generateDraft({ clients, env: dryRun ? {} : env, topic, context, today, log });
  if (!result) return null;

  const out = join(ROOT, '.drafts', `${result.article.slug}.json`);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(result.article, null, 2)}\n`);
  log(`draft written: .drafts/${result.article.slug}.json (${result.article.places.length} places)`);
  return result.article;
}

// The path contains spaces, so compare file URLs rather than raw paths.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run({ dryRun: process.argv.includes('--dry-run') }).catch((err: unknown) => {
    console.error('[pipeline] failed:', errorMessage(err));
    process.exitCode = 1;
  });
}
