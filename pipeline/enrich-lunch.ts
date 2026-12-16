// Turns a "Lunch in my city" post into a full article: each restaurant named in the videos is
// matched on Google Maps (rating, address, hours, photo, two reviews), then the language model
// writes the summary, intro, per-spot write-ups, FAQ and closing from those facts and the video notes.
//   npm run lunch:enrich -- <in folder> <out folder> [--only <slug,slug>] [--skip-done]
// Facts come from Google Maps only; a spot Google can't match confidently stays a video-only mention.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { lunchTitle, validateLunchCity, type LunchCity, type LunchSpot } from '../src/lib/lunch.js';
import type { Faq } from '../src/types/content.js';
import { hoursSummary, priceSymbol } from './draft.js';
import { createLlm, extractJson } from './llm.js';
import { createPlacesClient } from './places-client.js';
import { currencySymbol } from './run.js';
import { errorMessage, isRecord, type Bounds, type Llm, type PlaceDetails, type PlacesClient } from './types.js';

export interface SpotCandidate {
  name: string;
  neighbourhood: string | null;
  videoIds: string[];
}

type SpotFacts = Omit<LunchSpot, 'summary' | 'bestFor'>;

const fold = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
const slugify = (s: string): string => fold(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const STOP = new Set(['the', 'le', 'la', 'les', 'el', 'de', 'du', 'and', 'restaurant', 'cafe', 'bar', 'kitchen', 'co', 'shop']);
// Letters of any script count, so Korean or Japanese names can match too.
const tokens = (s: string): string[] => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ').filter((t) => (t.length > 1 || /[^\x00-\x7f]/.test(t)) && !STOP.has(t));
const squash = (s: string): string => fold(s).replace(/[^\p{L}\p{N}]/gu, '');

/** Restaurants named in the videos, in first-seen order, with the videos that feature each. */
export function spotCandidates(c: Pick<LunchCity, 'videos'>): SpotCandidate[] {
  const byKey = new Map<string, SpotCandidate>();
  for (const v of c.videos) {
    for (const name of (v.spot ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
      const key = fold(name);
      const prev = byKey.get(key);
      byKey.set(key, prev ? { ...prev, videoIds: [...prev.videoIds, v.id] } : { name, neighbourhood: v.neighbourhood, videoIds: [v.id] });
    }
  }
  return [...byKey.values()];
}

/** Google's name must share the distinctive words of the name in the video, so a near miss isn't published as the spot. */
export function nameMatches(wanted: string, found: string): boolean {
  const want = tokens(wanted);
  const got = new Set(tokens(found));
  if (!want.length) return false;
  const hits = want.filter((t) => got.has(t)).length;
  const whole = squash(wanted);
  return hits / want.length >= 0.75 || (whole.length > 1 && squash(found).includes(whole));
}

export function toSpotFacts(place: PlaceDetails, candidate: SpotCandidate, { currency, retrievedAt }: { currency: string; retrievedAt: string }): SpotFacts | null {
  const name = place.displayName?.text;
  const { latitude: lat, longitude: lng } = place.location ?? {};
  if (!name || typeof lat !== 'number' || typeof lng !== 'number' || typeof place.rating !== 'number') return null;
  const photo = place.photos?.[0];
  const author = photo?.authorAttributions?.[0];
  return {
    id: slugify(name),
    googlePlaceId: place.id,
    name,
    category: place.primaryTypeDisplayName?.text ?? 'Restaurant',
    rating: place.rating,
    reviewCount: place.userRatingCount ?? 0,
    priceLevel: priceSymbol(place.priceLevel, currency),
    address: place.shortFormattedAddress ?? place.formattedAddress ?? '',
    hours: hoursSummary(place),
    lat,
    lng,
    ...(place.googleMapsUri ? { mapsUri: place.googleMapsUri } : {}),
    ...(photo?.name ? { photoName: photo.name } : {}),
    ...(author?.displayName ? { photoAuthor: { name: author.displayName.slice(0, 80), ...(author.uri?.startsWith('https://') ? { uri: author.uri } : {}) } } : {}),
    // Google requires author attribution alongside review text; keep it verbatim.
    reviews: (place.reviews ?? [])
      .map((r) => ({ author: r.authorAttribution?.displayName ?? 'Google user', rating: r.rating ?? 0, relativeTime: r.relativePublishTimeDescription ?? '', text: (r.text?.text ?? r.originalText?.text ?? '').trim() }))
      .filter((r) => r.text)
      .slice(0, 2),
    videoIds: candidate.videoIds,
    retrievedAt,
  };
}

async function findSpot(places: PlacesClient, c: SpotCandidate, city: string, bounds: Bounds): Promise<PlaceDetails | null> {
  const query = [c.name, c.neighbourhood, city].filter(Boolean).join(' ');
  const hits = await places.searchText({ query, bounds, minRating: 0, maxResults: 3 });
  const hit = hits.find((h) => h.businessStatus !== 'CLOSED_PERMANENTLY' && nameMatches(c.name, (h.displayName as { text?: string } | undefined)?.text ?? ''));
  return hit ? places.getDetails(hit.id) : null;
}

/** Every candidate Google can match, without repeats (two names can resolve to one place). */
export async function matchSpots(places: PlacesClient, city: LunchCity, today: string, log: (m: string) => void): Promise<SpotFacts[]> {
  const area = await places.findArea?.(`${city.city}, ${city.country}`);
  if (!area?.viewport) {
    log(`${city.slug}: no map area for ${city.city}, skipping spots`);
    return [];
  }
  const fmt = { currency: currencySymbol(city.countryCode), retrievedAt: today };
  const found = await Promise.all(spotCandidates(city).map(async (c) => {
    try {
      const place = await findSpot(places, c, city.city, area.viewport!);
      const facts = place && toSpotFacts(place, c, fmt);
      log(`${city.slug}: ${c.name} → ${facts ? `${facts.name} (${facts.rating}★, ${facts.reviewCount})` : 'no confident match'}`);
      return facts;
    } catch (err) {
      log(`${city.slug}: ${c.name} lookup failed: ${errorMessage(err)}`);
      return null;
    }
  }));
  const byPlace = new Map<string, SpotFacts>();
  for (const s of found) {
    if (!s) continue;
    const prev = byPlace.get(s.googlePlaceId);
    byPlace.set(s.googlePlaceId, prev ? { ...prev, videoIds: [...new Set([...prev.videoIds, ...s.videoIds])] } : s);
  }
  return pickSpots([...byPlace.values()], city);
}

export const MAX_SPOTS = 10;

/** At most MAX_SPOTS restaurants: places with a video of their own first (roundup videos name many), then by Google review count. */
export function pickSpots<T extends Pick<SpotFacts, 'videoIds' | 'reviewCount'>>(spots: readonly T[], city: Pick<LunchCity, 'videos'>): T[] {
  const named = new Map(city.videos.map((v) => [v.id, (v.spot ?? '').split(',').filter((x) => x.trim()).length]));
  const ownVideo = (s: T): boolean => s.videoIds.some((id) => named.get(id) === 1);
  const keep = new Set([...spots].sort((a, b) => Number(ownVideo(b)) - Number(ownVideo(a)) || b.reviewCount - a.reviewCount).slice(0, MAX_SPOTS));
  return spots.filter((s) => keep.has(s));
}

export function buildLunchPrompt(city: LunchCity, spots: readonly SpotFacts[], otherAngles: readonly string[] = []): string {
  const videos = city.videos.map((v) => ({ id: v.id, spot: v.spot, neighbourhood: v.neighbourhood, note: v.note, views: v.views, postedAt: v.postedAt }));
  const places = spots.map((s) => ({ id: s.id, name: s.name, category: s.category, rating: s.rating, reviewCount: s.reviewCount, price: s.priceLevel, address: s.address, hours: s.hours, videoIds: s.videoIds, reviews: s.reviews.map((r) => r.text.slice(0, 400)) }));
  return `You are an editor at Local Eatery, a food guide. Write an article titled "${lunchTitle(city)}" from the TikTok "lunch in my city" videos and Google Maps facts below.

Voice: a well-edited city food guide. Clear, specific, warm, confident. Full sentences that read like an article, not a list of video captions. Name places and neighbourhoods, say what to order and why it suits lunch. No hype words (must-try, hidden gem, foodie, vibes), no emojis, no exclamation marks, no em dashes. Do not refer to "creators" or "TikTokers" more than once in the whole piece; write about the food and the city.

Facts: use only what is in the data. Prices and dishes come only from the video notes. Ratings, review counts, addresses and hours come only from the Google Maps data. Never quote review text word for word; you may sum up what reviewers mention. If something is not in the data, leave it out.

${city.angle ? `This article's angle is "${city.angle}": keep the whole piece about that.\n\n` : ''}Return one JSON object with exactly these keys:
- "description": one sentence, at most 155 characters, for search results.
- "quickAnswer": two or three sentences that answer "where should I get lunch in ${city.city}?" naming the strongest picks.
- "intro": array of 2 or 3 paragraphs (60 to 110 words each) setting out what lunch in ${city.city} looks like in these videos: the kinds of food, neighbourhoods and price range, and how to use this guide.
- "spots": object keyed by each place id below, each value {"summary": [1 or 2 paragraphs, 50 to 100 words each, on what the videos show, what to order and what Google reviewers say], "bestFor": "at most 8 words, e.g. 'A quick €10 sandwich near the Marais'"}. Include every place id, no others.
- "faq": array of 3 or 4 {"q", "a"} about lunch in ${city.city} that this data can answer (cheap options, neighbourhoods, what to expect). Answers 1 to 3 sentences.
- "closing": {"heading": a short heading, "body": [one paragraph of 40 to 80 words]}.${city.angle ? '' : `
- "angle": the article's angle for its title "Lunch in my city | ${city.city}: <angle>". At most 40 characters, sentence case, true of every video and place here (a food type, price point, neighbourhood or lunch format)${otherAngles.length ? `, and clearly different from the city's other articles: ${otherAngles.map((a) => `"${a}"`).join(', ')}` : ''}. Write the whole piece to fit it.`}

City: ${city.city}, ${city.country}
Videos: ${JSON.stringify(videos)}
Google Maps places: ${JSON.stringify(places)}`;
}

export interface LunchProse {
  angle?: string;
  description: string;
  quickAnswer: string;
  intro: string[];
  spots: Record<string, { summary: string[]; bestFor: string }>;
  faq: Faq[];
  closing: { heading: string; body: string[] };
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isTexts = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every(isText);
/** Models sometimes return one paragraph as a plain string where a list was asked for. */
const paras = (v: unknown): unknown => (isText(v) ? [v] : v);

export function parseLunchProse(raw: unknown, spotIds: readonly string[]): LunchProse {
  if (!isRecord(raw)) throw new Error('prose is not an object');
  const { description, quickAnswer, faq } = raw;
  const intro = paras(raw.intro);
  const closing = isRecord(raw.closing) ? { ...raw.closing, body: paras(raw.closing.body) } : raw.closing;
  const spots = isRecord(raw.spots)
    ? Object.fromEntries(Object.entries(raw.spots).map(([k, v]) => [k, isRecord(v) ? { ...v, summary: paras(v.summary) } : v]))
    : raw.spots;
  if (!isText(description) || !isText(quickAnswer) || !isTexts(intro)) throw new Error('prose is missing description, quickAnswer or intro');
  if (!isRecord(spots) || !spotIds.every((id) => isRecord(spots[id]) && isTexts(spots[id].summary) && isText(spots[id].bestFor))) throw new Error('prose is missing a spot write-up');
  if (!Array.isArray(faq) || !faq.every((f) => isRecord(f) && isText(f.q) && isText(f.a))) throw new Error('prose faq is malformed');
  if (!isRecord(closing) || !isText(closing.heading) || !isTexts(closing.body)) throw new Error('prose closing is malformed');
  const angle = isText(raw.angle) && raw.angle.length <= 60 ? raw.angle.trim() : undefined;
  return { ...(angle ? { angle } : {}), description: description.slice(0, 160), quickAnswer, intro, spots: spots as LunchProse['spots'], faq: faq as Faq[], closing: closing as LunchProse['closing'] };
}

export function applyLunchProse(city: LunchCity, spots: readonly SpotFacts[], prose: LunchProse, today: string): LunchCity {
  return {
    ...city,
    ...(city.angle || !prose.angle ? {} : { angle: prose.angle }),
    description: prose.description,
    quickAnswer: prose.quickAnswer,
    intro: prose.intro,
    spots: spots.map((s) => ({ ...s, summary: prose.spots[s.id].summary, bestFor: prose.spots[s.id].bestFor })),
    faq: prose.faq,
    closing: prose.closing,
    updatedAt: today,
  };
}

export async function enrichLunchCity(city: LunchCity, { places, llm, today, log, otherAngles = [] }: { places: PlacesClient; llm: Llm; today: string; log: (m: string) => void; otherAngles?: readonly string[] }): Promise<LunchCity> {
  const spots = await matchSpots(places, city, today, log);
  const prompt = buildLunchPrompt(city, spots, otherAngles);
  const write = async (): Promise<LunchProse> => parseLunchProse(extractJson(await llm.generate(prompt, { json: true, maxTokens: 12000 })), spots.map((s) => s.id));
  // One retry: models occasionally return a cut-off or malformed reply.
  const prose = await write().catch((err: unknown) => { log(`${city.slug}: writer reply unusable (${errorMessage(err)}), retrying`); return write(); });
  const enriched = applyLunchProse(city, spots, prose, today);
  const errors = validateLunchCity(enriched);
  if (errors.length) throw new Error(`enriched post is invalid: ${errors.join('; ')}`);
  return enriched;
}

const CONCURRENCY = 4;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const [inDir, outDir] = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--only');
  if (!inDir || !outDir) throw new Error('usage: npm run lunch:enrich -- <in folder> <out folder> [--only slug,slug]');
  const only = args.includes('--only') ? new Set(args[args.indexOf('--only') + 1].split(',')) : null;
  const maybeLlm = createLlm(process.env);
  if (!maybeLlm) throw new Error('set GEMINI_API_KEY or ANTHROPIC_API_KEY in .env');
  const llm: Llm = maybeLlm;
  const places = createPlacesClient({ apiKey: process.env.GOOGLE_MAPS_API_KEY });
  const today = new Date().toISOString().slice(0, 10);
  const log = (m: string) => process.stdout.write(`${m}\n`);
  await mkdir(resolve(outDir), { recursive: true });
  const done = new Set(args.includes('--skip-done') ? await readdir(resolve(outDir)) : []);
  const files = (await readdir(resolve(inDir))).filter((f) => f.endsWith('.json') && !done.has(f)).sort();
  const failed: string[] = [];
  const all = await Promise.all((await readdir(resolve(inDir))).filter((f) => f.endsWith('.json')).map(async (f) => JSON.parse(await readFile(join(resolve(inDir), f), 'utf8')) as LunchCity));
  const anglesFor = (c: LunchCity): string[] => all.filter((o) => o.city === c.city && o.slug !== c.slug && o.angle).map((o) => o.angle!);
  const queue = [...files];
  const worker = async (): Promise<void> => {
    for (let file = queue.shift(); file; file = queue.shift()) await enrichFile(file);
  };
  async function enrichFile(file: string): Promise<void> {
    const city = JSON.parse(await readFile(join(resolve(inDir), file), 'utf8')) as LunchCity;
    if (only && !only.has(city.slug)) return;
    try {
      const enriched = await enrichLunchCity(city, { places, llm, today, log, otherAngles: anglesFor(city) });
      await writeFile(join(resolve(outDir), file), `${JSON.stringify(enriched, null, 2)}\n`);
      log(`${city.slug}: written with ${enriched.spots?.length ?? 0} Google Maps spots`);
    } catch (err) {
      failed.push(city.slug);
      log(`${city.slug}: FAILED ${errorMessage(err)}`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  if (failed.length) {
    process.stderr.write(`failed: ${failed.join(', ')}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.endsWith('enrich-lunch.ts')) main().catch((err: unknown) => { process.stderr.write(`${errorMessage(err)}\n`); process.exitCode = 1; });
