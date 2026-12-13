// Discovery: find candidate places for a {district, situation} and collect research notes.
//
// Primary path: Maps Experience agent tools (MCP) `search_places` with natural-language,
// situation-specific queries. It returns place IDs plus an AI summary with [n] citations;
// we split that summary into per-place notes.
//
// Research notes are kept IN MEMORY only, handed to the writer and discarded: Google's
// terms for agent-tools output say not to cache or store it. Facts printed on the page
// come from Places API (New) Place Details, fetched separately by ID.
//
// Fallback path: Places API Text Search (no notes) when the MCP is unavailable.

export const fillQuery = (template, district) =>
  template.replaceAll('{district}', district.name).replaceAll('{city}', district.city);

const toRad = (d) => (d * Math.PI) / 180;
export function distanceMeters(a, b) {
  const R = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function circleFor(bounds) {
  const center = { latitude: (bounds.low.latitude + bounds.high.latitude) / 2, longitude: (bounds.low.longitude + bounds.high.longitude) / 2 };
  return { center, radius_meters: Math.round(distanceMeters(center, bounds.high)) };
}

export const inBounds = (loc, b) =>
  !!loc && loc.latitude >= b.low.latitude && loc.latitude <= b.high.latitude && loc.longitude >= b.low.longitude && loc.longitude <= b.high.longitude;

// "A is cozy [0]. B and C have outlets [1][2]." -> ["A is cozy.", "B and C have outlets.", ...] per index.
export function splitSummaryByCitation(summary = '', count = 0) {
  const notes = Array.from({ length: count }, () => []);
  const chunks = summary.split(/\n+|(?<=[.!?])\s+(?=[A-Z*"“])/).map((c) => c.trim()).filter(Boolean);
  for (const chunk of chunks) {
    const cited = [...chunk.matchAll(/\\?\[(\d+)\\?\]/g)].map((m) => Number(m[1])).filter((n) => n < count);
    const clean = chunk.replace(/\s*\\?\[\d+\\?\]/g, '').replace(/\*\*/g, '').trim();
    new Set(cited).forEach((n) => clean && notes[n].push(clean));
  }
  return notes;
}

const mergeCandidate = (prev, next) => (prev
  ? { ...prev, notes: [...prev.notes, ...next.notes], foundBy: [...new Set([...prev.foundBy, ...next.foundBy])] }
  : next);

export async function discoverWithMcp({ mcp, queries, bounds, languageCode = 'en', pro = false, log = () => {} }) {
  let found = new Map();
  for (const text_query of queries) {
    const res = await mcp.callTool('search_places', {
      text_query,
      location_bias: { circle: circleFor(bounds) },
      language_code: languageCode,
      page_size: pro ? 10 : 5,
      ...(pro ? { include_extended_details: true } : {}),
    }).catch((err) => { log(`MCP search failed for "${text_query}": ${err.message}`); return null; });
    if (!res) continue;

    const places = res.places ?? [];
    const notes = splitSummaryByCitation(res.summary, places.length);
    places.forEach((p, i) => {
      if (!p.id || !inBounds(p.location, bounds)) return; // location_bias is a bias, not a fence
      const entry = { id: p.id, source: 'maps-agent-tools', mapsLinks: p.googleMapsLinks ?? {}, notes: notes[i], foundBy: [text_query] };
      found = new Map(found).set(p.id, mergeCandidate(found.get(p.id), entry));
    });
  }
  log(`MCP discovery: ${found.size} candidates from ${queries.length} queries`);
  return found;
}

export async function discoverWithPlacesSearch({ places, queries, includedTypes, bounds, log = () => {} }) {
  let found = new Map();
  for (const query of queries) {
    for (const includedType of includedTypes.slice(0, 2)) {
      const res = await places.searchText({ query, bounds, includedType }).catch((err) => { log(`search failed for "${query}": ${err.message}`); return []; });
      res.forEach((p) => {
        const entry = { id: p.id, source: 'places-text-search', mapsLinks: {}, notes: [], foundBy: [query] };
        found = new Map(found).set(p.id, mergeCandidate(found.get(p.id), entry));
      });
    }
  }
  log(`Places search discovery: ${found.size} candidates`);
  return found;
}

// MCP first; fall back to Text Search if it is unavailable or finds too little.
export async function discover({ mcp, places, signals, district, bounds, languageCode, pro, minCandidates = 5, log }) {
  if (mcp) {
    const queries = (signals.mcpQueries ?? []).map((q) => fillQuery(q, district));
    const viaMcp = await discoverWithMcp({ mcp, queries, bounds, languageCode, pro, log });
    if (viaMcp.size >= minCandidates) return viaMcp;
    log(`MCP found ${viaMcp.size} (< ${minCandidates}); adding Places Text Search results`);
    const viaSearch = await discoverWithPlacesSearch({ places, queries: signals.queries, includedTypes: signals.includedTypes, bounds, log });
    return new Map([...viaSearch, ...viaMcp]);
  }
  return discoverWithPlacesSearch({ places, queries: signals.queries, includedTypes: signals.includedTypes, bounds, log });
}
