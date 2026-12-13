// Turn ranked Place Details into an article draft (same JSON shape as content/articles).
// Facts come from Google Maps only; the language model writes prose around them.

const PRICE = { PRICE_LEVEL_FREE: 1, PRICE_LEVEL_INEXPENSIVE: 1, PRICE_LEVEL_MODERATE: 2, PRICE_LEVEL_EXPENSIVE: 3, PRICE_LEVEL_VERY_EXPENSIVE: 4 };
const KIND = { cafe: 'cafe', coffee_shop: 'cafe', tea_house: 'cafe', bakery: 'bakery', bar: 'bar', pub: 'bar' };
const ATTRS = [
  ['allowsDogs', 'Allows dogs'], ['outdoorSeating', 'Outdoor seating'], ['goodForChildren', 'Kid-friendly'],
  ['reservable', 'Reservations'], ['restroom', 'Restroom'], ['servesBrunch', 'Brunch'],
];

const slugify = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const priceSymbol = (level, currency = '$') => currency.repeat(PRICE[level] ?? 2);

export function hoursSummary(place) {
  const lines = place.regularOpeningHours?.weekdayDescriptions;
  if (!lines?.length) return 'Check Google Maps for hours';
  const uniq = new Set(lines.map((l) => l.split(': ')[1]));
  return uniq.size === 1 ? `Daily ${[...uniq][0]}` : lines.slice(0, 2).join('; ') + '…';
}

export function toArticlePlace({ place, discovery, score, hits }, { currency, retrievedAt }) {
  const name = place.displayName?.text ?? 'Unknown';
  return {
    id: slugify(name),
    googlePlaceId: place.id,
    name,
    kind: KIND[place.primaryType] ?? 'restaurant',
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
    photoName: place.photos?.[0]?.name, // fetch via /v1/{photoName}/media at render time; don't cache long-term
  };
}

// Model call: returns the editorial fields. Falls back to plain templated copy without a key.
// researchNotes (Map placeId -> string[]) are MCP agent-tools summaries: used as context
// for the writer only, never persisted, and never a source for numbers/hours/prices.
export function buildPrompt({ district, scenario, places, researchNotes = new Map() }) {
  const facts = places.map(({ reviews, ...p }) => ({ ...p, reviewExcerpts: reviews.map((r) => r.text) }));
  const notes = places
    .map((p) => [p.id, researchNotes.get(p.googlePlaceId) ?? []])
    .filter(([, n]) => n.length)
    .map(([id, n]) => `- ${id}: ${n.join(' ')}`)
    .join('\n');
  return `You write for Corner Table, a hyper-local food guide. Write a guide for "${scenario.label}" in ${district.name}, ${district.city}.

RULES
- FACTS (JSON) is the only source for ratings, review counts, hours, prices, addresses and attributes. Never invent any of these.
- RESEARCH NOTES describe what visitors say about each place for this situation. Use them to decide what to emphasise and to explain why a place fits "${scenario.label}". Write in your own words: never copy a sentence, never take numbers, hours or prices from them, and phrase anything not confirmed in FACTS as what visitors report.
- Plain, specific, warm. No clichés ("hidden gem", "elevate", "nestled", "seamless").
- Answer-engine friendly: the quickAnswer must stand alone and name the top 3 places with one concrete reason each.

Return JSON only: {"title","description"(<=160 chars),"quickAnswer"(2-3 sentences),"intro":[2 paragraphs],
"places":{"<id>":{"whyItFits":[2 short paragraphs],"tip","bestFor"(<=5 words),"caption"(<=5 words)}},
"faq":[4 {"q","a"} phrased the way people search],"closing":{"heading","body":[2 paragraphs]}}

FACTS: ${JSON.stringify(facts)}

RESEARCH NOTES:
${notes || '(none)'}`;
}

export async function writeProse({ topic, district, scenario, places, researchNotes }, { apiKey, fetchImpl = fetch, model = 'claude-sonnet-5-5' } = {}) {
  if (!apiKey) return templateProse({ topic, district, scenario, places });
  const prompt = buildPrompt({ district, scenario, places, researchNotes });

  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] }),
  });
  if (!res.ok) throw new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const text = data.content?.find((c) => c.type === 'text')?.text ?? '';
  const json = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  return JSON.parse(json);
}

function templateProse({ topic, district, scenario, places }) {
  const top = places.slice(0, 3).map((p) => p.name);
  return {
    title: `${topic.workingTitle}: ${places.length} places worth it`,
    description: `${places.length} ${district.name} spots for ${scenario.label.toLowerCase()}, ranked from Google Maps ratings and reviews.`.slice(0, 160),
    quickAnswer: `For ${scenario.label.toLowerCase()} in ${district.name}, start with ${top.join(', ')}. Each has a ${Math.min(...places.map((p) => p.rating))}+ Google rating.`,
    intro: [`[DRAFT] Intro for ${topic.workingTitle}.`, '[DRAFT] Why this situation needs its own list.'],
    places: Object.fromEntries(places.map((p) => [p.id, {
      whyItFits: [`[DRAFT] Reviews mention: ${p.signalHits.join(', ') || 'n/a'}.`], tip: '[DRAFT] tip', bestFor: '[DRAFT]', caption: p.name,
    }])),
    faq: [{ q: `What is the best place in ${district.name} for ${scenario.label.toLowerCase()}?`, a: `${top[0]}.` }, { q: '[DRAFT]', a: '[DRAFT]' }],
    closing: { heading: 'Which one should you pick?', body: ['[DRAFT]'] },
  };
}

export function assembleArticle({ topic, district, scenario, places, prose, stats, today }) {
  return {
    slug: slugify(topic.workingTitle).split("-").slice(0, 8).join("-"),
    dataSource: 'google-places',
    status: 'draft',
    title: prose.title,
    description: prose.description,
    keywords: [],
    scenario: scenario.slug,
    district: district.slug,
    publishedAt: today,
    updatedAt: today,
    author: 'Corner Table Desk',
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
    places: places.map((p) => ({ ...p, scenarioPhrase: scenario.label.toLowerCase(), imageAlt: p.name, caption: p.name, ...prose.places[p.id] })),
    faq: prose.faq,
    closing: prose.closing,
  };
}
