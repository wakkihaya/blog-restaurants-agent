// Turn ranked Place Details into an article draft (same JSON shape the cron saves to Vercel Blob).
// Facts come from Google Maps only; the language model writes prose around them.
import type { District, Methodology, Scenario, Topic } from '../src/types/content.js';
import { extractJson } from './llm.js';
import { findOccasion } from './occasions.js';
import {
  errorMessage, isRecord,
  type DraftArticle, type DraftPlace, type Llm, type PlaceDetails, type Prose, type ProsePlace, type RankedEntry,
} from './types.js';

const PRICE: Readonly<Record<string, number>> = { PRICE_LEVEL_FREE: 1, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
const KIND: Readonly<Record<string, string>> = { cafe: 'cafe', coffee_shop: 'cafe', tea_house: 'cafe', bakery: 'bakery', bar: 'bar', pub: 'bar' };
const ATTRS: ReadonlyArray<readonly [string, string]> = [
  ['allowsDogs', 'Allows dogs'], ['outdoorSeating', 'Outdoor seating'], ['goodForChildren', 'Kid-friendly'],
  ['reservable', 'Reservations'], ['restroom', 'Restroom'], ['servesBrunch', 'Brunch'],
];

type DistrictLike = Pick<District, 'name' | 'city'>;
type ScenarioLike = Pick<Scenario, 'label' | 'search'>;

const slugify = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const priceSymbol = (level: string | undefined, currency = '$'): string => currency.repeat((level && PRICE[level]) || 2);

export function hoursSummary(place: PlaceDetails): string {
  const lines = place.regularOpeningHours?.weekdayDescriptions;
  if (!lines?.length) return 'Check Google Maps for hours';
  const uniq = new Set(lines.map((l) => l.split(': ')[1]));
  return uniq.size === 1 ? `Daily ${[...uniq][0]}` : lines.slice(0, 2).join('; ') + '…';
}

export interface PlaceFormat {
  currency: string;
  retrievedAt: string;
}

export function toArticlePlace({ place, discovery, score, hits }: RankedEntry, { currency, retrievedAt }: PlaceFormat): DraftPlace {
  const name = place.displayName?.text ?? 'Unknown';
  return {
    id: slugify(name),
    googlePlaceId: place.id,
    name,
    kind: (place.primaryType && KIND[place.primaryType]) || 'restaurant',
    category: place.primaryTypeDisplayName?.text ?? 'Restaurant',
    rating: place.rating,
    reviewCount: place.userRatingCount,
    priceLevel: priceSymbol(place.priceLevel, currency),
    address: place.shortFormattedAddress ?? place.formattedAddress,
    hours: hoursSummary(place),
    lat: place.location?.latitude,
    lng: place.location?.longitude,
    mapsUri: place.googleMapsUri,
    attributes: ATTRS.filter(([k]) => place[k] === true).map(([, label]) => label),
    fitScore: score,
    signalHits: hits,
    discoveredVia: discovery?.source ?? 'places-text-search',
    retrievedAt,
    // Google requires author attribution alongside review text; keep it verbatim.
    reviews: (place.reviews ?? []).slice(0, 2).map((r) => ({
      author: r.authorAttribution?.displayName ?? 'Google user',
      authorUri: r.authorAttribution?.uri,
      rating: r.rating,
      relativeTime: r.relativePublishTimeDescription ?? '',
      text: r.text?.text ?? r.originalText?.text ?? '',
    })),
    image: `${slugify(name)}-photo`,
    photoName: place.photos?.[0]?.name, // served through /api/photo; the route refreshes it when it expires
    photoAuthor: photoCredit(place.photos?.[0]?.authorAttributions?.[0]),
  };
}

const photoCredit = (a?: { displayName?: string; uri?: string }): { name: string; uri?: string } | undefined =>
  a?.displayName ? { name: a.displayName.slice(0, 80), ...(a.uri?.startsWith('https://') ? { uri: a.uri } : {}) } : undefined;

/** The slice of a draft place the prompt needs. */
export type PromptPlace = Partial<Omit<DraftPlace, 'reviews'>> & Pick<DraftPlace, 'id' | 'googlePlaceId' | 'name'> & { reviews: readonly { text: string }[] };

export interface PromptInput {
  district: DistrictLike;
  scenario: ScenarioLike;
  places: readonly PromptPlace[];
  researchNotes?: ReadonlyMap<string, readonly string[]>;
  /** The real Google search this guide answers; title, description and one FAQ must use its wording. */
  keyword?: string;
  /** Slug of the dated occasion this guide is for. */
  occasion?: string;
}

/** Title and snippet rules: lead with the search people make, show the count, stay within what Google displays. */
export function searchRules(district: DistrictLike, scenario: ScenarioLike, count: number, keyword?: string): string {
  const base = `- SEARCH: the title is what decides the click in Google. 60 characters or fewer, no year. Start with the number of places (${count}) and the situation, then the neighbourhood and city (e.g. "${count} Late-Night Spots in North Beach, San Francisco"). The description is a search snippet (<=155 chars): name the neighbourhood, the situation and one concrete reason these places fit.`;
  if (!keyword) {
    return scenario.search ? `${base} People search for "${scenario.search}": use those words in the title and description, not "${scenario.label}" (keep them true: if the places are not all cafes, say "spots").` : base;
  }
  return `${base}
- TARGET SEARCH: people type "${keyword}". The title must contain that search's words in natural order: fix grammar, write "nyc" as "NYC", and add the count and "${district.name}" after a colon (e.g. for "nyc restaurants romantic": "Romantic Restaurants in NYC: ${count} Picks in Greenwich Village"). The description must contain the search's words too, and the first FAQ question must be the search phrased as a question.`;
}

/** Extra rules for a dated occasion: name it, and claim nothing about that day the facts do not show. */
function occasionRules(slug: string | undefined): string {
  const occasion = findOccasion(slug);
  if (!occasion) return '';
  return `- OCCASION: this guide is for ${occasion.name}. Name ${occasion.name} in the title (drop the city if it gets too long), the description, the quickAnswer and the first FAQ, and choose what to stress with it in mind. Never write a year.
- FACTS hold normal weekly hours only: never say or imply a place is open, closed, decorated or serving a special menu on ${occasion.name}. Tell readers once to confirm holiday hours and book with the place directly.
`;
}

// Model call: returns the editorial fields. Falls back to plain templated copy without a key.
// researchNotes (Map placeId -> string[]) are MCP agent-tools summaries: used as context
// for the writer only, never persisted, and never a source for numbers/hours/prices.
export function buildPrompt({ district, scenario, places, researchNotes = new Map(), keyword, occasion }: PromptInput): string {
  const facts = places.map(({ reviews, ...p }) => ({ ...p, reviewExcerpts: reviews.map((r) => r.text) }));
  const notes = places
    .map((p) => [p.id, researchNotes.get(p.googlePlaceId) ?? []] as const)
    .filter(([, n]) => n.length)
    .map(([id, n]) => `- ${id}: ${n.join(' ')}`)
    .join('\n');
  return `You write for Local Eatery, a hyper-local food guide. Write a guide for "${scenario.label}" in ${district.name}, ${district.city}.

RULES
- FACTS (JSON) is the only source for ratings, review counts, hours, prices, addresses and attributes. Never invent any of these.
- RESEARCH NOTES describe what visitors say about each place for this situation. Use them to decide what to emphasise and to explain why a place fits "${scenario.label}". Write in your own words: never copy a sentence, never take numbers, hours or prices from them, and phrase anything not confirmed in FACTS as what visitors report.
- Write about the places, never about how they were found: no mention of Google Maps, ratings data, review analysis, rankings or how places were picked.
- Plain, specific, warm. No clichés ("hidden gem", "elevate", "nestled", "seamless").
- Answer-engine friendly: the quickAnswer must stand alone and name the top 3 places with one concrete reason each.

${searchRules(district, scenario, places.length, keyword)}
${occasionRules(occasion)}
Return JSON only: {"title"(<=60 chars),"description"(<=155 chars),"quickAnswer"(2-3 sentences),"intro":[2 paragraphs],
"places":{"<id>":{"whyItFits":[2 short paragraphs],"tip","bestFor"(<=5 words),"caption"(<=5 words)}},
"faq":[4 {"q","a"} phrased the way people search],"closing":{"heading","body":[2 paragraphs]}}

FACTS: ${JSON.stringify(facts)}

RESEARCH NOTES:
${notes || '(none)'}`;
}

export interface ProseInput {
  topic: Pick<Topic, 'workingTitle' | 'keyword' | 'occasion'>;
  district: DistrictLike;
  scenario: ScenarioLike;
  places: readonly DraftPlace[];
  researchNotes?: ReadonlyMap<string, readonly string[]>;
}

// Model output is untrusted. Only the object shape is checked here; the assembled
// article goes through validateArticle before it is returned to any caller.
function asProse(value: unknown): Prose {
  if (!isRecord(value)) throw new SyntaxError('model JSON is not an object');
  return value as unknown as Prose;
}

const isJsonFailure = (err: unknown): boolean => err instanceof SyntaxError || /no JSON object/.test(errorMessage(err));

// llm: { provider, generate(prompt) } from ./llm.ts, or null for template copy.
// One retry on unparseable JSON; anything else fails the run loudly.
export async function writeProse({ topic, district, scenario, places, researchNotes }: ProseInput, { llm }: { llm?: Llm | null } = {}): Promise<Prose> {
  if (!llm) return templateProse({ topic, district, scenario, places });
  const prompt = buildPrompt({ district, scenario, places, researchNotes, keyword: topic.keyword, occasion: topic.occasion });
  try {
    return asProse(extractJson(await llm.generate(prompt)));
  } catch (err) {
    if (!isJsonFailure(err)) throw err;
    return asProse(extractJson(await llm.generate(`${prompt}\n\nYour previous reply was not valid JSON. Reply with the JSON object only.`)));
  }
}

function templateProse({ topic, district, scenario, places }: ProseInput): Prose {
  const top = places.slice(0, 3).map((p) => p.name);
  const label = scenario.label.toLowerCase();
  return {
    title: `${topic.workingTitle}: ${places.length} places worth it`,
    description: `${places.length} ${district.name} spots for ${label}.`.slice(0, 160),
    quickAnswer: `For ${label} in ${district.name}, start with ${top.join(', ')}. Each has a ${Math.min(...places.map((p) => p.rating ?? Number.NaN))}+ Google rating.`,
    intro: [`[DRAFT] Intro for ${topic.workingTitle}.`, '[DRAFT] Why this situation needs its own list.'],
    places: Object.fromEntries(places.map((p) => [p.id, {
      whyItFits: [`[DRAFT] Reviews mention: ${p.signalHits.join(', ') || 'n/a'}.`], tip: '[DRAFT] tip', bestFor: '[DRAFT]', caption: p.name,
    }])),
    faq: [{ q: `What is the best place in ${district.name} for ${label}?`, a: `${top[0]}.` }, { q: '[DRAFT]', a: '[DRAFT]' }],
    closing: { heading: 'Which one should you pick?', body: ['[DRAFT]'] },
  };
}

export type DraftStats = Omit<Methodology, 'summary' | 'walkRadius'>;

export interface AssembleInput {
  topic: Pick<Topic, 'workingTitle' | 'keyword' | 'occasion'>;
  district: Pick<District, 'slug' | 'name'>;
  scenario: Pick<Scenario, 'slug' | 'label' | 'short'>;
  places: readonly DraftPlace[];
  prose: Prose;
  stats: DraftStats;
  today: string;
}

const MAX_SLUG_WORDS = 10;

/**
 * URL slug. A guide aimed at a real search uses that search's words (plus the neighbourhood when the
 * search is city-wide), so the URL, title and H1 all match what people type. An occasion guide is named by
 * occasion, situation and neighbourhood, so it can never overwrite the year-round guide.
 */
export function articleSlug(
  topic: Pick<Topic, 'workingTitle' | 'keyword'> & Partial<Pick<Topic, 'scenario' | 'occasion'>>,
  district: Pick<District, 'name'> & Partial<Pick<District, 'slug'>>,
): string {
  if (topic.occasion) return [topic.occasion, topic.scenario, district.slug ?? slugify(district.name)].filter(Boolean).join('-');
  if (!topic.keyword) return slugify(topic.workingTitle).split('-').slice(0, 8).join('-');
  const kw = slugify(topic.keyword).split('-');
  const area = slugify(district.name).split('-');
  const hasArea = kw.some((_, i) => area.every((w, j) => kw[i + j] === w));
  if (hasArea) return kw.slice(0, MAX_SLUG_WORDS).join('-');
  // Keep room for the neighbourhood so two districts never share a slug.
  return [...kw.slice(0, Math.max(1, MAX_SLUG_WORDS - area.length)), ...area].join('-');
}

export function assembleArticle({ topic, district, scenario, places, prose, stats, today }: AssembleInput): DraftArticle {
  return {
    slug: articleSlug({ ...topic, scenario: scenario.slug }, district),
    dataSource: 'google-places',
    status: 'draft',
    title: prose.title,
    description: prose.description,
    keywords: topic.keyword ? [topic.keyword] : [],
    scenario: scenario.slug,
    district: district.slug,
    ...(topic.occasion ? { occasion: topic.occasion } : {}),
    publishedAt: today,
    updatedAt: today,
    author: 'Local Eatery Desk',
    readingMinutes: Math.max(4, Math.round(places.length * 1.2)),
    heroImage: `${district.slug}-${scenario.slug}`,
    heroAlt: `${scenario.label} in ${district.name}`,
    heroCaption: `${district.name}, ${scenario.short.toLowerCase()}`,
    quickAnswer: prose.quickAnswer,
    intro: prose.intro,
    methodology: {
      summary: `We searched Google Maps inside ${district.name}, kept places with a ${stats.minRating}+ rating and ${stats.minReviews}+ reviews, and scored each on situation-specific attributes and review mentions.`,
      ...stats,
      walkRadius: '15-minute',
      signals: stats.signals,
    },
    places: places.map((p) => {
      const written: Partial<ProsePlace> | undefined = prose.places[p.id]; // the model may skip a place
      return { ...p, scenarioPhrase: scenario.label.toLowerCase(), imageAlt: p.name, caption: p.name, ...written };
    }),
    faq: prose.faq,
    closing: prose.closing,
  };
}
