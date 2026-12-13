// Pure ranking logic: Place Details JSON + scenario signals -> fit score (0–100).

// Bayesian average so 4.9 from 12 reviews doesn't beat 4.7 from 900.
export function bayesianRating(rating, count, { prior = 4.2, weight = 80 } = {}) {
  if (!rating || !count) return prior;
  return (rating * count + prior * weight) / (count + weight);
}

const reviewText = (place) =>
  (place.reviews ?? []).map((r) => (r.text?.text ?? r.originalText?.text ?? '').toLowerCase()).join(' \n ');

export function keywordHits(place, keywords = []) {
  const text = reviewText(place);
  return keywords.filter((k) => text.includes(k.toLowerCase()));
}

// attributes: { allowsDogs: 3, outdoorSeating: 0 } -> weight per true attribute; 0 means "must not be the only seating".
export function attributeScore(place, attributes = {}) {
  return Object.entries(attributes).reduce((sum, [key, weight]) => sum + (place[key] === true ? weight : 0), 0);
}

export function closesAfter(place, hour) {
  const periods = place.regularOpeningHours?.periods ?? [];
  return periods.some((p) => p.close && (p.close.hour >= hour || p.close.day !== p.open?.day));
}

export function scorePlace(place, signals) {
  if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') return { score: 0, reasons: ['not operational'] };

  const reasons = [];
  const quality = (bayesianRating(place.rating, place.userRatingCount) - 3.5) / 1.5; // ~0..1
  const hits = keywordHits(place, signals.keywords);
  const negatives = keywordHits(place, signals.negativeKeywords);
  const attr = attributeScore(place, signals.attributes);
  const maxAttr = Object.values(signals.attributes ?? {}).reduce((a, b) => a + b, 0) || 1;

  let fit = 0.5 * (attr / maxAttr) + 0.5 * Math.min(hits.length / 3, 1);
  if (signals.openAfterHour && !closesAfter(place, signals.openAfterHour)) fit *= 0.2;
  fit = Math.max(0, fit - 0.25 * negatives.length);

  if (hits.length) reasons.push(`reviews mention: ${hits.join(', ')}`);
  if (attr) reasons.push(`matching attributes (${attr}/${maxAttr})`);
  if (negatives.length) reasons.push(`penalised for: ${negatives.join(', ')}`);

  const score = Math.round(100 * Math.min(1, Math.max(0, 0.55 * quality + 0.45 * fit)));
  return { score, reasons, hits };
}

export function rankPlaces(places, signals, { minRating = 4.3, minReviews = 100, limit = 5 } = {}) {
  return places
    .filter((p) => (p.rating ?? 0) >= minRating && (p.userRatingCount ?? 0) >= minReviews)
    .map((p) => ({ place: p, ...scorePlace(p, signals) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
