// Pure ranking logic.
// Input entries: { place: PlaceDetails (Places API New), discovery: { notes[], foundBy[] } }.
// Hard facts (rating, attributes) come from Place Details; MCP research notes add
// situation signal for things Google has no attribute for (rainy day, solo, cozy...).
import type { DetailEntry, Discovery, PlaceDetails, RankedEntry, ScoreResult, ScoreSignals } from './types.js';

export interface BayesianOptions {
  prior?: number;
  weight?: number;
}

export interface RankThresholds {
  minRating?: number;
  minReviews?: number;
  limit?: number;
}

// Bayesian average so 4.9 from 12 reviews doesn't beat 4.7 from 900.
export function bayesianRating(rating: number | undefined, count: number | undefined, { prior = 4.2, weight = 80 }: BayesianOptions = {}): number {
  if (!rating || !count) return prior;
  return (rating * count + prior * weight) / (count + weight);
}

const reviewText = (place: PlaceDetails): string =>
  (place.reviews ?? []).map((r) => r.text?.text ?? r.originalText?.text ?? '').join(' \n ');

const hitsIn = (text: string, keywords: readonly string[] = []): string[] => {
  const lower = text.toLowerCase();
  return keywords.filter((k) => lower.includes(k.toLowerCase()));
};

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

export const keywordHits = (place: PlaceDetails, keywords: readonly string[] = []): string[] => hitsIn(reviewText(place), keywords);

// attributes: { allowsDogs: 3, outdoorSeating: 1 } -> sum of weights for attributes that are true.
export function attributeScore(place: PlaceDetails, attributes: Record<string, number> = {}): number {
  return Object.entries(attributes).reduce((sum, [key, weight]) => sum + (place[key] === true ? weight : 0), 0);
}

// requiredAttributes: { allowsDogs: true } -> every listed attribute must match exactly.
// A dog guide must never send someone to a place that turns their dog away.
export function failsRequired(place: PlaceDetails, required: Record<string, unknown> = {}): string[] {
  return Object.entries(required).filter(([key, want]) => place[key] !== want).map(([key]) => key);
}

export function closesAfter(place: PlaceDetails, hour: number): boolean {
  const periods = place.regularOpeningHours?.periods ?? [];
  return periods.some((p) => p.close && (p.close.hour >= hour || p.close.day !== p.open?.day));
}

// Weighted situation fit in 0..1 from attributes, keyword hits and query consensus.
function situationFit(attrShare: number | null, hitCount: number, consensus: number): number {
  const weighted: ReadonlyArray<readonly [number | null, number]> = [
    [attrShare, 0.35],
    [Math.min(hitCount / 3, 1), 0.45],
    [consensus, 0.2],
  ];
  const parts = weighted.filter((p): p is readonly [number, number] => p[0] !== null);
  const totalWeight = parts.reduce((s, [, w]) => s + w, 0);
  return parts.reduce((s, [v, w]) => s + v * w, 0) / totalWeight;
}

export function scorePlace(place: PlaceDetails, signals: ScoreSignals, discovery: Discovery = {}): ScoreResult {
  if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') return { score: 0, reasons: ['not operational'], hits: [] };
  const missing = failsRequired(place, signals.requiredAttributes);
  if (missing.length) return { score: 0, reasons: [`missing required: ${missing.join(', ')}`], hits: [] };

  const notesText = (discovery.notes ?? []).join(' ');
  const hits = unique([...keywordHits(place, signals.keywords), ...hitsIn(notesText, signals.keywords)]);
  const negatives = unique([...keywordHits(place, signals.negativeKeywords), ...hitsIn(notesText, signals.negativeKeywords)]);
  const attr = attributeScore(place, signals.attributes);
  const maxAttr = Object.values(signals.attributes ?? {}).reduce((a, b) => a + b, 0);
  const queryCount = signals.mcpQueries?.length || 1;
  const foundByCount = discovery.foundBy?.length ?? 0;
  const consensus = Math.min(foundByCount / queryCount, 1); // found by several situation queries

  const quality = (bayesianRating(place.rating, place.userRatingCount) - 3.5) / 1.5; // ~0..1
  const baseFit = situationFit(maxAttr ? attr / maxAttr : null, hits.length, consensus);
  const lateFit = signals.openAfterHour && !closesAfter(place, signals.openAfterHour) ? baseFit * 0.2 : baseFit;
  const fit = Math.max(0, lateFit - 0.25 * negatives.length);

  const reasons = [
    hits.length && `signals: ${hits.join(', ')}`,
    attr && `attributes ${attr}/${maxAttr}`,
    consensus && `found by ${foundByCount} queries`,
    negatives.length && `penalised: ${negatives.join(', ')}`,
  ].filter((r): r is string => typeof r === 'string');

  const score = Math.round(100 * Math.min(1, Math.max(0, 0.55 * quality + 0.45 * fit)));
  return { score, reasons, hits };
}

export function rankPlaces<E extends DetailEntry>(entries: readonly E[], signals: ScoreSignals, { minRating = 4.3, minReviews = 100, limit = 5 }: RankThresholds = {}): RankedEntry<E>[] {
  return entries
    .filter(({ place }) => (place.rating ?? 0) >= minRating && (place.userRatingCount ?? 0) >= minReviews)
    .map((entry) => ({ ...entry, ...scorePlace(entry.place, signals, entry.discovery) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
