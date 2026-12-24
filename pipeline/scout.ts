// Topic scout: finds new neighbourhood + situation topics with Gemini and live Google Search,
// then checks each neighbourhood against Google Maps before it can enter the plan.
//
//   coverage + reader cities (GA4) + today's regions
//                              -> [Gemini + Google Search] proposals (timely, coverage gaps)
//                              -> [Places Text Search]     real neighbourhood? map viewport, size check
//                              -> new districts (with bounds) + queued topics
//
// Nothing here writes; the caller stores the result in the plan.
import { citySlug } from '../src/lib/places.js';
import { topicKey, type District, type Taxonomy } from '../src/types/content.js';
import { extractJson, type SearchLlm, type SearchSource } from './llm.js';
import type { AudienceCity } from './audience.js';
import type { PlannedDistrict, PlannedTopic } from './plan.js';
import type { KeywordRow } from './keywords.js';
import { inFocus } from './focus.js';
import { OCCASIONS, OCCASIONS_PER_RUN, type UpcomingOccasion } from './occasions.js';
import { errorMessage, isRecord, type AreaMatch, type Bounds, type Log, type PlacesClient } from './types.js';

/** World regions the scout rotates through, two a day, so coverage spreads instead of clustering. */
export const REGIONS = [
  'East Asia', 'Southeast Asia', 'Western Europe', 'Southern Europe', 'Northern Europe', 'Central and Eastern Europe',
  'Canada and the US West Coast', 'the US East Coast and Midwest', 'Latin America', 'Australia and New Zealand', 'South Asia', 'the Middle East',
] as const;

export function regionsFor(today: string): string[] {
  const day = Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000);
  const i = ((day % REGIONS.length) + REGIONS.length) % REGIONS.length;
  return [REGIONS[i], REGIONS[(i + 5) % REGIONS.length]];
}

export interface Proposal {
  city: string;
  country: string;
  countryCode: string;
  region: string;
  neighbourhood: string;
  blurb: string;
  scenario: string;
  workingTitle: string;
  why: string;
  /** One of the offered searches, when the topic answers it. */
  keyword?: string;
  /** Slug of an offered occasion, when the guide is for that day. */
  occasion?: string;
}

const LIMITS = { short: 80, blurb: 140, title: 90, why: 300 } as const;

// Model text ends up on the site (names, blurbs): strip control characters and markup, cap the length.
const clean = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

export function parseProposals(value: unknown, scenarios: ReadonlySet<string>): Proposal[] {
  const list = isRecord(value) && Array.isArray(value.topics) ? value.topics : [];
  return list.flatMap((raw): Proposal[] => {
    if (!isRecord(raw)) return [];
    const p: Proposal = {
      city: clean(raw.city, LIMITS.short),
      country: clean(raw.country, LIMITS.short),
      countryCode: clean(raw.countryCode, LIMITS.short).toUpperCase(),
      region: clean(raw.region, LIMITS.short),
      neighbourhood: clean(raw.neighbourhood, LIMITS.short),
      blurb: clean(raw.blurb, LIMITS.blurb),
      scenario: clean(raw.scenario, LIMITS.short),
      workingTitle: clean(raw.workingTitle, LIMITS.title),
      why: clean(raw.why, LIMITS.why),
      ...(typeof raw.keyword === 'string' && raw.keyword.trim() ? { keyword: clean(raw.keyword, LIMITS.title).toLowerCase() } : {}),
      ...(typeof raw.occasion === 'string' && raw.occasion.trim() ? { occasion: clean(raw.occasion, LIMITS.short).toLowerCase() } : {}),
    };
    const complete = p.city && p.country && p.neighbourhood && p.blurb && p.workingTitle;
    return complete && /^[A-Z]{2}$/.test(p.countryCode) && scenarios.has(p.scenario) ? [p] : [];
  });
}

function coverageLines(taxonomy: Taxonomy, doneKeys: ReadonlySet<string>): string {
  const byCity = new Map<string, string[]>();
  for (const d of taxonomy.districts) {
    const scenarios = taxonomy.scenarios.flatMap((s) => {
      const pair = { district: d.slug, scenario: s.slug };
      return [
        ...(doneKeys.has(topicKey(pair)) ? [s.slug] : []),
        ...OCCASIONS.filter((o) => doneKeys.has(topicKey({ ...pair, occasion: o.slug }))).map((o) => `${s.slug} for ${o.slug}`),
      ];
    });
    const line = `${d.name}${scenarios.length ? ` (done: ${scenarios.join(', ')})` : ''}`;
    const key = `${d.city}, ${d.country}`;
    byCity.set(key, [...(byCity.get(key) ?? []), line]);
  }
  return [...byCity].map(([city, ds]) => `- ${city}: ${ds.join('; ')}`).join('\n') || '- (nothing yet)';
}

export interface ScoutPromptInput {
  taxonomy: Taxonomy;
  doneKeys: ReadonlySet<string>;
  today: string;
  count: number;
  /** Real searches to aim topics at (volume = monthly searches). */
  keywords?: readonly KeywordRow[];
  /** Cities the site's readers come from (Google Analytics), most first. */
  audience?: readonly AudienceCity[];
  /** When set, every topic must be in one of these cities (see pipeline/focus.ts). */
  focus?: readonly string[];
  /** Dated occasions far enough ahead to publish for. */
  occasions?: readonly UpcomingOccasion[];
}

function keywordSection(keywords: readonly KeywordRow[]): string {
  if (!keywords.length) return '';
  const lines = keywords.map((k) => `- "${k.keyword}" (${k.volume.toLocaleString('en')}/month, ${k.location.toUpperCase()}) -> ${k.scenario}`).join('\n');
  return `\nSEARCHES PEOPLE ALREADY MAKE (from Google data):\n${lines}\nThese come first: aim as many topics as you can at one of these (at least half), working down the list. Use the city or neighbourhood the search names (or, for a city-wide search, the neighbourhood in that city that best fits it), use the search's wording in workingTitle, and set "keyword" to the exact search. Other topics need a strong timely reason.\n`;
}

/** Cities searched by name in step 1; the rest of the list is still in the prompt. */
const AUDIENCE_SEARCHES = 3;

function audienceSection(audience: readonly AudienceCity[], count: number, withKeywords: boolean): string {
  if (!audience.length) return '';
  const lines = audience.map((c) => `- ${c.city}, ${c.country} (${c.users} readers)`).join('\n');
  return `
READERS (cities this site's visitors came from recently, most first):
${lines}
At least ${Math.ceil(count / 2)} of the ${count} topics must be in these reader cities, starting from the top of the list. Pick neighbourhoods there that are not covered yet.${withKeywords ? ' A topic aimed at one of the searches above that is in a reader city counts toward both.' : ''}
`;
}

function focusSection(focus: readonly string[]): string {
  if (!focus.length) return '';
  return `
FOCUS CITIES: ${focus.join(', ')}
Every topic must be in one of these cities. Go deep, not wide: fill neighbourhood + situation pairs that are not covered yet, in neighbourhoods already listed above or new ones in these cities. Do not propose any other city.
`;
}

function occasionSection(occasions: readonly UpcomingOccasion[]): string {
  if (!occasions.length) return '';
  const lines = occasions.map((o) => `- ${o.slug}: ${o.name}, ${o.date}. Situations: ${o.scenarios.join(', ')}. Countries: ${o.countries?.join(', ') ?? 'any where people eat out for it'}`).join('\n');
  return `
UPCOMING OCCASIONS:
${lines}
Aim 1 or ${OCCASIONS_PER_RUN} topics at one of these, only in a neighbourhood where people really go out for it and only with the situations and countries listed. Search how people in that city eat out for it first. Name the occasion in workingTitle (e.g. "Valentine's Day first dates in Hayes Valley"), set "occasion" to its slug and leave "keyword" empty. A pair already covered year-round is allowed for an occasion. All other topics leave "occasion" empty and do not name a holiday in workingTitle.
`;
}

/** Why an occasion topic cannot be used, or null when it is fine. */
function occasionProblem(p: Proposal, offered: readonly UpcomingOccasion[], countryCode: string, taken: number): string | null {
  const occasion = offered.find((o) => o.slug === p.occasion);
  if (!occasion) return `occasion "${p.occasion}" was not offered`;
  if (!occasion.scenarios.includes(p.scenario)) return `situation does not fit the occasion ${occasion.slug}`;
  if (occasion.countries && !occasion.countries.includes(countryCode)) return `occasion ${occasion.slug} is not offered in ${countryCode}`;
  return taken >= OCCASIONS_PER_RUN ? 'enough occasion topics in this run' : null;
}

export function scoutPrompt({ taxonomy, doneKeys, today, count, keywords = [], audience = [], focus = [], occasions = [] }: ScoutPromptInput): string {
  const scenarios = taxonomy.scenarios.map((s) => `- ${s.slug}: ${s.label}. ${s.blurb}`).join('\n');
  const [r1, r2] = regionsFor(today);
  const month = new Date(`${today}T00:00:00Z`).toLocaleString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const readerSearches = (focus.length ? [] : audience).slice(0, AUDIENCE_SEARCHES).map((c) => `- "food events and new openings ${c.city} ${month}"\n`).join('');
  const spread = focus.length
    ? `Spread: only the focus cities; spread topics across their neighbourhoods and situations.`
    : audience.length
    ? `Spread: topics outside the reader cities focus on ${r1} and ${r2}.`
    : `Spread: today focus on ${r1} and ${r2}; include at most one topic from a region outside those if it has a strong timely reason. At least half the topics should be in cities not listed above.`;
  return `Step 1: run these Google searches and read the results before anything else:
${readerSearches}${focus.length ? focus.map((c) => `- "food events, holidays and new openings ${c} ${month}"\n- "weather ${c} ${month}"`).join('\n') : `- "food festivals and events ${r1} ${month}"
- "food festivals and events ${r2} ${month}"
- "weather and season ${r1} and ${r2} ${month}"
- "new restaurant and café neighbourhoods ${r1} ${r2}"`}
Add more searches for any city you are about to propose.
Step 2: using what you found, do the task below.

You plan topics for Local Eatery, an English-language site of hyper-local restaurant and café guides. Each guide ranks 3-5 places in ONE neighbourhood for ONE situation. Today is ${today}.

Find ${count} topics worth publishing in the next few weeks. Research with Google Search before answering: for each city you consider, search its weather and season right now, events and holidays in the next 2-6 weeks, and recent food news. Publish ahead: a guide needs a few weeks to be indexed before people search for it. Do not rely on memory for anything time-sensitive.

SITUATIONS (use these slugs only):
${scenarios}

ALREADY COVERED (do not repeat a neighbourhood + situation pair):
${coverageLines(taxonomy, doneKeys)}
${focusSection(focus)}${keywordSection(keywords)}${focus.length ? '' : audienceSection(audience, count, keywords.length > 0)}${occasionSection(occasions)}
WHAT MAKES A GOOD TOPIC
- Timely: the season or weather there now (rainy season, winter, heat), events, holidays, festivals or travel peaks in the next 2-6 weeks. Search for them.
- Searched for: something travellers or locals actually look up (e.g. "cafés to work from in X", "late-night food in X").
- ${spread}
- The neighbourhood must be a real, named, compact area (1-4 km across), dense with cafés and restaurants, with good Google Maps coverage. Not a whole city, not a street, not a mall.
- No two topics in the same neighbourhood.

Return JSON only:
{"topics":[{"city","country","countryCode"(ISO 3166-1 alpha-2),"region"(state/prefecture/province abbreviation or empty),"neighbourhood","blurb"(one concrete sentence about the neighbourhood's food streets, <=120 chars, no clichés),"scenario"(slug),"workingTitle"(e.g. "Rainy day cafés in Mile End"),"why"(the timely reason you found, one sentence),"keyword"(exact search from the list above, or empty)${occasions.length ? ',"occasion"(slug from UPCOMING OCCASIONS, or empty)' : ''}}]}`;
}

const AREA_TYPES = new Set([
  'neighborhood', 'sublocality', 'sublocality_level_1', 'sublocality_level_2', 'sublocality_level_3', 'colloquial_area',
  'administrative_area_level_3', 'administrative_area_level_4', 'administrative_area_level_5', 'locality', 'postal_town',
]);
const MAX_SIDE_KM = 6;
const MIN_SIDE_KM = 0.8;
const KM_PER_DEG = 111.32;

const sideKm = (b: Bounds) => {
  const midLat = ((b.low.latitude + b.high.latitude) / 2) * (Math.PI / 180);
  return {
    ns: Math.abs(b.high.latitude - b.low.latitude) * KM_PER_DEG,
    ew: Math.abs(b.high.longitude - b.low.longitude) * KM_PER_DEG * Math.cos(midLat),
  };
};

/** Neighbourhood viewport, widened to a minimum walkable size; null when it is too big to be one neighbourhood. */
export function areaBounds(viewport: Bounds): Bounds | null {
  const { ns, ew } = sideKm(viewport);
  if (ns > MAX_SIDE_KM || ew > MAX_SIDE_KM) return null;
  const midLat = (viewport.low.latitude + viewport.high.latitude) / 2;
  const midLng = (viewport.low.longitude + viewport.high.longitude) / 2;
  const halfLat = Math.max(ns, MIN_SIDE_KM) / KM_PER_DEG / 2;
  const halfLng = Math.max(ew, MIN_SIDE_KM) / (KM_PER_DEG * Math.cos(midLat * (Math.PI / 180))) / 2;
  const r = (n: number) => Math.round(n * 1e5) / 1e5;
  return { low: { latitude: r(midLat - halfLat), longitude: r(midLng - halfLng) }, high: { latitude: r(midLat + halfLat), longitude: r(midLng + halfLng) } };
}

// Letters NFKD does not decompose into ASCII.
const TRANSLIT: Readonly<Record<string, string>> = { 'ł': 'l', 'ø': 'o', 'æ': 'ae', 'œ': 'oe', 'ß': 'ss', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i', 'ħ': 'h' };

export const slugify = (s: string): string =>
  s.toLowerCase().replace(/[łøæœßđðþıħ]/g, (c) => TRANSLIT[c]).normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

const sameText = (a: string, b: string) => slugify(a) === slugify(b);
/** "New York City" is "New York": both share a city page. */
const sameCity = (a: string, b: string) => sameText(a, b) || citySlug({ city: a }) === citySlug({ city: b });

/** Existing district for this proposal, or a free slug for a new one. */
function placeDistrict(p: Proposal, districts: readonly District[]): { existing: District } | { slug: string } {
  const existing = districts.find((d) => sameText(d.name, p.neighbourhood) && sameCity(d.city, p.city));
  if (existing) return { existing };
  const base = slugify(p.neighbourhood);
  const taken = new Set(districts.map((d) => d.slug));
  const slug = taken.has(base) ? `${base}-${citySlug({ city: p.city })}` : base;
  return { slug };
}

export interface Rejection { proposal: string; reason: string }

export interface ScoutResult {
  districts: PlannedDistrict[];
  topics: PlannedTopic[];
  rejected: Rejection[];
  sources: SearchSource[];
  queries: string[];
  model: string;
}

export interface ScoutOptions {
  llm: SearchLlm;
  places: Pick<PlacesClient, 'findArea'>;
  taxonomy: Taxonomy;
  /** Topic keys already published, pending, queued or skipped. */
  doneKeys: ReadonlySet<string>;
  count: number;
  today: string;
  keywords?: readonly KeywordRow[];
  audience?: readonly AudienceCity[];
  focus?: readonly string[];
  occasions?: readonly UpcomingOccasion[];
  log?: Log;
}

type Checked = { ok: true; area: AreaMatch; bounds: Bounds } | { ok: false; reason: string };

async function checkArea(places: ScoutOptions['places'], p: Proposal): Promise<Checked> {
  if (!places.findArea) return { ok: false, reason: 'no area lookup available' };
  let area: AreaMatch | null;
  try {
    area = await places.findArea(`${p.neighbourhood}, ${p.city}, ${p.country}`);
  } catch (err) {
    return { ok: false, reason: `area lookup failed: ${errorMessage(err)}` };
  }
  if (!area?.viewport) return { ok: false, reason: 'not found on Google Maps' };
  if (!area.types.some((t) => AREA_TYPES.has(t))) return { ok: false, reason: `not a neighbourhood (${area.types.slice(0, 3).join(', ')})` };
  const bounds = areaBounds(area.viewport);
  if (!bounds) return { ok: false, reason: 'area too large for one neighbourhood' };
  return { ok: true, area, bounds };
}

export async function scout({ llm, places, taxonomy, doneKeys, count, today, keywords = [], audience = [], focus = [], occasions = [], log = () => {} }: ScoutOptions): Promise<ScoutResult> {
  const answer = await llm.ask(scoutPrompt({ taxonomy, doneKeys, today, count: count + 3, keywords, audience, focus, occasions }));
  const offered = new Set(keywords.map((k) => k.keyword));
  const proposals = parseProposals(extractJson(answer.text), new Set(taxonomy.scenarios.map((s) => s.slug)));
  log(`scout (${answer.model}): ${proposals.length} proposals from ${answer.queries.length} searches (${answer.sources.length} sources): ${answer.queries.slice(0, 8).join(' | ')}`);
  if (!answer.queries.length) log('scout: warning: the model answered without searching');

  const districts: PlannedDistrict[] = [];
  const topics: PlannedTopic[] = [];
  const rejected: Rejection[] = [];
  const seen = new Set(doneKeys);
  for (const p of proposals) {
    if (topics.length >= count) break;
    const label = `${p.neighbourhood}, ${p.city} / ${p.scenario}`;
    if (!inFocus(focus, p.city)) { rejected.push({ proposal: label, reason: `outside the focus cities (${focus.join(', ')})` }); continue; }
    const known = [...taxonomy.districts, ...districts];
    const placed = placeDistrict(p, known);
    const slug = 'existing' in placed ? placed.existing.slug : placed.slug;
    const key = topicKey({ district: slug, scenario: p.scenario, occasion: p.occasion });
    if (p.occasion) {
      const countryCode = 'existing' in placed ? placed.existing.countryCode : p.countryCode;
      const problem = occasionProblem(p, occasions, countryCode, topics.filter((t) => t.occasion).length);
      if (problem) { rejected.push({ proposal: label, reason: problem }); continue; }
    }
    if (seen.has(key)) { rejected.push({ proposal: label, reason: 'already covered or queued' }); continue; }
    if (!('existing' in placed)) {
      const checked = await checkArea(places, p);
      if (!checked.ok) { rejected.push({ proposal: label, reason: checked.reason }); continue; }
      districts.push({
        slug, name: p.neighbourhood, city: p.city, region: p.region, country: p.country, countryCode: p.countryCode,
        blurb: p.blurb, bounds: checked.bounds, placeId: checked.area.id, addedAt: today,
      });
    }
    seen.add(key);
    // Only searches we offered count; anything else the model wrote is dropped.
    // An occasion guide has its own wording and URL, so it never uses up a year-round search.
    const keyword = !p.occasion && p.keyword && offered.has(p.keyword) ? p.keyword : undefined;
    if (keyword) offered.delete(keyword);
    const occasionDate = occasions.find((o) => o.slug === p.occasion)?.date;
    topics.push({ district: slug, scenario: p.scenario, workingTitle: p.workingTitle, why: p.why, addedAt: today, ...(keyword ? { keyword } : {}), ...(occasionDate ? { occasion: p.occasion, occasionDate } : {}) });
  }
  rejected.forEach((r) => log(`scout: rejected ${r.proposal}: ${r.reason}`));
  return { districts, topics, rejected, sources: answer.sources, queries: answer.queries, model: answer.model };
}
