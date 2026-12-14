// Keyword bank: real Google searches the planner aims topics at.
//
// Mined rarely and by hand (npm run keywords), never by the cron, to keep DataForSEO spend tiny:
// DataForSEO Labs ranked_keywords/live lists what a competitor food site ranks for, filtered on
// DataForSEO's side (volume, difficulty, position, situation words) so we only pay for useful rows.
// The result is committed as content/keywords.json; the plan run reads it for free.
import { readFile } from 'node:fs/promises';
import { isRecord } from './types.js';

export const DFS_ENDPOINT = 'https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live';
/** DataForSEO Labs price: per request plus per returned row (USD). */
export const DFS_PRICE = { request: 0.012, row: 0.00012 } as const;
export const MAX_ROWS_PER_TARGET = 500;

export const LOCATIONS: Record<string, number> = { us: 2840, uk: 2826, ca: 2124, au: 2036 };

/** Words that tie a search to one of our situations. First match wins. */
export const SCENARIO_PATTERNS: [scenario: string, pattern: RegExp][] = [
  ['with-dogs', /\bdog[- ]?friendly\b|\bdogs? allowed\b|\bwith (?:my |your )?dog\b/],
  ['laptop-friendly', /\blaptop\b|\bwork(?:ing)? from\b|\bto work\b|\bto study\b|\bstudy (?:cafe|spot)|\bwifi\b|\bremote work/],
  ['late-night', /\blate[- ]night\b|\bopen late\b|\bafter (?:10|11|midnight)|\b24[- ]?hours?\b|\bmidnight\b/],
  ['first-date', /\bdate (?:night|spot|idea|restaurant)s?\b|\bfirst date\b|\bromantic\b/],
  ['solo-dining', /\bsolo\b|\b(?:eating|dining|eat) alone\b|\bby yourself\b|\btable for one\b/],
  ['rainy-day', /\brainy\b|\bin the rain\b|\bwhen it rains\b/],
];
/** Same words as one RE2 pattern, applied by DataForSEO before rows are billed. */
export const SITUATION_REGEX = 'dog.?friendly|dogs allowed|laptop|work from|to work|to study|wifi|late.?night|open late|24 hour|midnight|date night|date spot|first date|romantic|solo|eating alone|dining alone|eat alone|table for one|rainy|in the rain|when it rains';

/** A guide is about one place, so a search must name one. Cities people search in English; extend as the site grows. */
export const CITY_NAMES = [
  'nyc', 'new york', 'manhattan', 'brooklyn', 'queens', 'chicago', 'los angeles', 'san francisco', 'sf', 'oakland', 'seattle', 'portland',
  'austin', 'houston', 'dallas', 'san antonio', 'atlanta', 'miami', 'tampa', 'orlando', 'boston', 'philadelphia', 'philly', 'dc', 'washington dc',
  'baltimore', 'pittsburgh', 'nashville', 'new orleans', 'charleston', 'savannah', 'charlotte', 'raleigh', 'denver', 'phoenix', 'las vegas',
  'san diego', 'sacramento', 'salt lake city', 'minneapolis', 'detroit', 'st louis', 'kansas city', 'columbus', 'cleveland', 'honolulu',
  'toronto', 'montreal', 'vancouver', 'london', 'manchester', 'edinburgh', 'dublin', 'paris', 'amsterdam', 'berlin', 'lisbon', 'barcelona',
  'madrid', 'rome', 'florence', 'copenhagen', 'tokyo', 'kyoto', 'osaka', 'seoul', 'bangkok', 'singapore', 'hong kong', 'sydney', 'melbourne',
  'mexico city',
] as const;
export const CITY_REGEX = `\\b(${CITY_NAMES.join('|')})\\b`;
const CITY = new RegExp(`\\b(?:${CITY_NAMES.join('|')})\\b`);
export const namesCity = (keyword: string): boolean => CITY.test(keyword) && !/\bnear me\b/.test(keyword);
const CITY_ALIASES: Record<string, string> = { nyc: 'new york', manhattan: 'new york', brooklyn: 'new york', queens: 'new york', sf: 'san francisco', philly: 'philadelphia', dc: 'washington dc' };
/** The city a search names (aliases folded: nyc -> new york), or null. */
export const cityOf = (keyword: string): string | null => {
  const m = keyword.match(CITY)?.[0];
  return m ? (CITY_ALIASES[m] ?? m) : null;
};

export const scenarioOf = (keyword: string): string | null =>
  SCENARIO_PATTERNS.find(([, re]) => re.test(keyword.toLowerCase()))?.[0] ?? null;

export interface KeywordRow {
  keyword: string;
  scenario: string;
  volume: number;
  difficulty: number | null;
  position: number;
  /** Competitor page that ranks; shows what kind of article wins the search. */
  url: string;
  source: string;
  location: string;
  fetchedAt: string;
}

export interface KeywordBank { version: 1; keywords: KeywordRow[] }
export const emptyBank = (): KeywordBank => ({ version: 1, keywords: [] });

export interface MineFilters { minVolume: number; maxDifficulty: number; maxPosition: number }
export const DEFAULT_FILTERS: MineFilters = { minVolume: 150, maxDifficulty: 45, maxPosition: 30 };

const TARGET = /^[a-z0-9.-]+\.[a-z]{2,}(\/[\w\-/]*)?$/i;

export function rankedRequest(target: string, location: string, limit: number, f: MineFilters = DEFAULT_FILTERS): Record<string, unknown> {
  const code = LOCATIONS[location];
  if (!code) throw new Error(`unknown location "${location}" (use ${Object.keys(LOCATIONS).join(', ')})`);
  if (!TARGET.test(target)) throw new Error(`target must be a domain like theinfatuation.com, got "${target}"`);
  return {
    target,
    location_code: code,
    language_code: 'en',
    limit: Math.min(Math.max(1, Math.floor(limit)), MAX_ROWS_PER_TARGET),
    order_by: ['keyword_data.keyword_info.search_volume,desc'],
    filters: [
      ['keyword_data.keyword_info.search_volume', '>=', f.minVolume], 'and',
      ['keyword_data.keyword_properties.keyword_difficulty', '<=', f.maxDifficulty], 'and',
      ['ranked_serp_element.serp_item.rank_group', '<=', f.maxPosition], 'and',
      ['keyword_data.keyword', 'regex', SITUATION_REGEX], 'and',
      ['keyword_data.keyword', 'regex', CITY_REGEX], 'and',
      ['keyword_data.keyword', 'not_regex', 'near me'],
    ],
  };
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cleanKeyword = (v: unknown): string =>
  typeof v === 'string' ? v.toLowerCase().replace(/[^\p{L}\p{N} '&-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';

function toRow(it: unknown, meta: Pick<KeywordRow, 'source' | 'location' | 'fetchedAt'>): KeywordRow[] {
  if (!isRecord(it) || !isRecord(it.keyword_data) || !isRecord(it.ranked_serp_element)) return [];
  const kd = it.keyword_data;
  const keyword = cleanKeyword(kd.keyword);
  const scenario = keyword ? scenarioOf(keyword) : null;
  const volume = isRecord(kd.keyword_info) ? num(kd.keyword_info.search_volume) : null;
  const serp = isRecord(it.ranked_serp_element.serp_item) ? it.ranked_serp_element.serp_item : {};
  const position = num(serp.rank_group);
  if (!keyword || !scenario || !namesCity(keyword) || volume === null || position === null) return [];
  const url = typeof serp.url === 'string' && serp.url.startsWith('https://') ? serp.url.slice(0, 300) : '';
  const difficulty = isRecord(kd.keyword_properties) ? num(kd.keyword_properties.keyword_difficulty) : null;
  return [{ keyword, scenario, volume, difficulty, position, url, ...meta }];
}

/** DataForSEO response -> rows we can use. Untrusted: anything odd is dropped. */
export function parseRanked(json: unknown, meta: Pick<KeywordRow, 'source' | 'location' | 'fetchedAt'>): { rows: KeywordRow[]; cost: number; error?: string } {
  const root = isRecord(json) ? json : {};
  const task = Array.isArray(root.tasks) && isRecord(root.tasks[0]) ? root.tasks[0] : {};
  const cost = num(task.cost) ?? num(root.cost) ?? 0;
  if (task.status_code !== 20000) {
    return { rows: [], cost, error: `${String(task.status_code ?? root.status_code)} ${String(task.status_message ?? root.status_message ?? 'no task')}` };
  }
  const result = Array.isArray(task.result) && isRecord(task.result[0]) ? task.result[0] : {};
  const items = Array.isArray(result.items) ? result.items : [];
  return { rows: items.flatMap((it) => toRow(it, meta)), cost };
}

/** Upper bound on what a mine costs, before calling. */
export const maxCost = (targets: number, limit: number): number =>
  targets * (DFS_PRICE.request + Math.min(limit, MAX_ROWS_PER_TARGET) * DFS_PRICE.row);

export interface MineOptions {
  auth: string;
  targets: readonly string[];
  location: string;
  limit: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  log?: (m: string) => void;
}

export async function mineKeywords({ auth, targets, location, limit, fetchImpl = fetch, now = () => new Date(), log = () => {} }: MineOptions): Promise<{ rows: KeywordRow[]; cost: number }> {
  let rows: KeywordRow[] = [];
  let cost = 0;
  for (const target of targets) {
    const body = JSON.stringify([rankedRequest(target, location, limit)]);
    const res = await fetchImpl(DFS_ENDPOINT, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' }, body });
    if (!res.ok) throw new Error(`DataForSEO ${res.status} for ${target}: ${(await res.text()).slice(0, 200)}`);
    const parsed = parseRanked(await res.json(), { source: target, location, fetchedAt: now().toISOString().slice(0, 10) });
    cost += parsed.cost;
    if (parsed.error) {
      log(`${target}: ${parsed.error}`);
      continue;
    }
    log(`${target}: ${parsed.rows.length} keywords ($${parsed.cost.toFixed(4)})`);
    rows = [...rows, ...parsed.rows];
  }
  return { rows, cost };
}

const isRow = (v: unknown): v is KeywordRow =>
  isRecord(v) && typeof v.keyword === 'string' && typeof v.scenario === 'string' && typeof v.volume === 'number' && typeof v.source === 'string';

export const parseBank = (v: unknown): KeywordBank =>
  ({ version: 1, keywords: isRecord(v) && Array.isArray(v.keywords) ? v.keywords.filter(isRow) : [] });

/** Adds rows, one per keyword (the newest fetch wins), highest volume first. */
export function mergeBank(bank: KeywordBank, rows: readonly KeywordRow[]): KeywordBank {
  const byKeyword = new Map(bank.keywords.map((r) => [r.keyword, r] as const));
  for (const r of rows) byKeyword.set(r.keyword, r);
  const keywords = [...byKeyword.values()].sort((a, b) => b.volume - a.volume || a.keyword.localeCompare(b.keyword));
  return { version: 1, keywords };
}

/** The committed bank (content/keywords.json). Missing or malformed means no keywords, never an error. */
export async function loadKeywordBank(file: URL = new URL('../content/keywords.json', import.meta.url)): Promise<KeywordBank> {
  try {
    return parseBank(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return emptyBank();
  }
}

/**
 * Searches no queued topic has claimed yet, highest volume first, one per city and situation
 * ("late night eats atlanta" and "late night food in atlanta" are one topic). A claimed search
 * closes its whole city + situation group.
 */
export function openKeywords(bank: KeywordBank, used: ReadonlySet<string>, n: number): KeywordRow[] {
  const group = (r: KeywordRow) => `${r.scenario}|${cityOf(r.keyword) ?? r.keyword}`;
  const claimed = new Set(bank.keywords.filter((r) => used.has(r.keyword)).map(group));
  const seen = new Set<string>();
  return bank.keywords.filter((r) => {
    const g = group(r);
    if (claimed.has(g) || seen.has(g)) return false;
    seen.add(g);
    return true;
  }).slice(0, n);
}
