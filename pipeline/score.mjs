// Pure ranking logic.
// Input entries: { place: PlaceDetails (Places API New), discovery: { notes[], foundBy[] } }.
// Hard facts (rating, attributes) come from Place Details; MCP research notes add
// situation signal for things Google has no attribute for (rainy day, solo, cozy...).

// Bayesian average so 4.9 from 12 reviews doesn't beat 4.7 from 900.
export function bayesianRating(rating, count, { prior = 4.2, weight = 80 } = {}) {
  if (!rating || !count) return prior;
  return (rating * count + prior * weight) / (count + weight);
}

const reviewText = (place) =>
  (place.reviews ?? []).map((r) => r.text?.text ?? r.originalText?.text ?? '').join(' \n ');

const hitsIn = (text, keywords = []) => {
  const lower = text.toLowerCase();
  return keywords.filter((k) => lower.includes(k.toLowerCase()));
};

export const keywordHits = (place, keywords = []) => hitsIn(reviewText(place), keywords);

// attributes: { allowsDogs: 3, outdoorSeating: 1 } -> sum of weights for attributes that are true.
export function attributeScore(place, attributes = {}) {
  return Object.entries(attributes).reduce((sum, [key, weight]) => sum + (place[key] === true ? weight : 0), 0);
}

// requiredAttributes: { allowsDogs: true } -> every listed attribute must match exactly.
// A dog guide must never send someone to a place that turns their dog away.
export function failsRequired(place, required = {}) {
  return Object.entries(required).filter(([key, want]) => place[key] !== want).map(([key]) => key);
}

export function closesAfter(place, hour) {
  const periods = place.regularOpeningHours?.periods ?? [];
  return periods.some((p) => p.close && (p.close.hour >= hour || p.close.day !== p.open?.day));
}

export function scorePlace(place, signals, discovery = {}) {
  if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') return { score: 0, reasons: ['not operational'], hits: [] };
  const missing = failsRequired(place, signals.requiredAttributes);
  if (missing.length) return { score: 0, reasons: [`missing required: ${missing.join(', ')}`], hits: [] };

  const notesText = (discovery.notes ?? []).join(' ');
  const hits = [...new Set([...keywordHits(place, signals.keywords), ...hitsIn(notesText, signals.keywords)])];
  const negatives = [...new Set([...keywordHits(place, signals.negativeKeywords), ...hitsIn(notesText, signals.negativeKeywords)])];
  const attr = attributeScore(place, signals.attributes);
  const maxAttr = Object.values(signals.attributes ?? {}).reduce((a, b) => a + b, 0);
  const queryCount = signals.mcpQueries?.length || 1;
  const consensus = Math.min((discovery.foundBy?.length ?? 0) / queryCount, 1); // found by several situation queries

  const quality = (bayesianRating(place.rating, place.userRatingCount) - 3.5) / 1.5; // ~0..1
  const parts = [
    [maxAttr ? attr / maxAttr : null, 0.35],
    [Math.min(hits.length / 3, 1), 0.45],
    [consensus, 0.2],
  ].filter(([v]) => v !== null);
  const totalWeight = parts.reduce((s, [, w]) => s + w, 0);
  let fit = parts.reduce((s, [v, w]) => s + v * w, 0) / totalWeight;
  if (signals.openAfterHour && !closesAfter(place, signals.openAfterHour)) fit *= 0.2;
  fit = Math.max(0, fit - 0.25 * negatives.length);

  const reasons = [
    hits.length && `signals: ${hits.join(', ')}`,
    attr && `attributes ${attr}/${maxAttr}`,
    consensus && `found by ${discovery.foundBy.length} queries`,
    negatives.length && `penalised: ${negatives.join(', ')}`,
  ].filter(Boolean);

  const score = Math.round(100 * Math.min(1, Math.max(0, 0.55 * quality + 0.45 * fit)));
  return { score, reasons, hits };
}

export function rankPlaces(entries, signals, { minRating = 4.3, minReviews = 100, limit = 5 } = {}) {
  return entries
    .filter(({ place }) => (place.rating ?? 0) >= minRating && (place.userRatingCount ?? 0) >= minReviews)
    .map((entry) => ({ ...entry, ...scorePlace(entry.place, signals, entry.discovery) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
