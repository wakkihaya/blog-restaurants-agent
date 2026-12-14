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
import type { District } from '../src/types/content.js';
import {
  errorMessage, isRecord,
  type Bounds, type Candidate, type DiscoverSignals, type LatLng, type Log, type PlacesClient, type ToolCaller,
} from './types.js';

export type CandidateMap = Map<string, Candidate>;
type Locatable = Pick<District, 'name' | 'city'>;

interface McpPlace {
  id?: string;
  location?: LatLng;
  googleMapsLinks?: Record<string, unknown>;
}

interface SearchPlacesResult {
  summary?: string;
  places: McpPlace[];
}

const noop: Log = () => {};

export const fillQuery = (template: string, district: Locatable): string =>
  template.replaceAll('{district}', district.name).replaceAll('{city}', district.city);

const toRad = (d: number): number => (d * Math.PI) / 180;
export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function circleFor(bounds: Bounds): { center: LatLng; radius_meters: number } {
  const center = { latitude: (bounds.low.latitude + bounds.high.latitude) / 2, longitude: (bounds.low.longitude + bounds.high.longitude) / 2 };
  return { center, radius_meters: Math.round(distanceMeters(center, bounds.high)) };
}

export const inBounds = (loc: LatLng | undefined, b: Bounds): boolean =>
  !!loc && loc.latitude >= b.low.latitude && loc.latitude <= b.high.latitude && loc.longitude >= b.low.longitude && loc.longitude <= b.high.longitude;

// "A is cozy [0]. B and C have outlets [1][2]." -> ["A is cozy.", "B and C have outlets.", ...] per index.
export function splitSummaryByCitation(summary = '', count = 0): string[][] {
  const chunks = summary.split(/\n+|(?<=[.!?])\s+(?=[A-Z*"“])/).map((c) => c.trim()).filter(Boolean);
  const cited = chunks.map((chunk) => ({
    indexes: new Set([...chunk.matchAll(/\\?\[(\d+)\\?\]/g)].map((m) => Number(m[1])).filter((n) => n < count)),
    clean: chunk.replace(/\s*\\?\[\d+\\?\]/g, '').replace(/\*\*/g, '').trim(),
  }));
  return Array.from({ length: count }, (_, n) =>
    cited.filter((c) => c.clean && c.indexes.has(n)).map((c) => c.clean));
}

const mergeCandidate = (prev: Candidate | undefined, next: Candidate): Candidate => (prev
  ? { ...prev, notes: [...prev.notes, ...next.notes], foundBy: [...new Set([...prev.foundBy, ...next.foundBy])] }
  : next);

const withCandidate = (found: CandidateMap, entry: Candidate): CandidateMap =>
  new Map(found).set(entry.id, mergeCandidate(found.get(entry.id), entry));

// search_places output is untrusted JSON: keep only well-formed place entries.
function asSearchResult(value: unknown): SearchPlacesResult {
  const r = isRecord(value) ? value : {};
  const places = Array.isArray(r.places) ? r.places.map((p): McpPlace => (isRecord(p) ? p : {})) : [];
  return { summary: typeof r.summary === 'string' ? r.summary : undefined, places };
}

export interface DiscoverWithMcpOptions {
  mcp: ToolCaller;
  queries: string[];
  bounds: Bounds;
  languageCode?: string;
  pro?: boolean;
  log?: Log;
}

export async function discoverWithMcp({ mcp, queries, bounds, languageCode = 'en', pro = false, log = noop }: DiscoverWithMcpOptions): Promise<CandidateMap> {
  let found: CandidateMap = new Map();
  for (const text_query of queries) {
    const raw = await mcp.callTool('search_places', {
      text_query,
      location_bias: { circle: circleFor(bounds) },
      language_code: languageCode,
      page_size: pro ? 10 : 5,
      ...(pro ? { include_extended_details: true } : {}),
    }).catch((err: unknown) => { log(`MCP search failed for "${text_query}": ${errorMessage(err)}`); return null; });
    if (!raw) continue;

    const { summary, places } = asSearchResult(raw);
    const notes = splitSummaryByCitation(summary, places.length);
    places.forEach((p, i) => {
      if (!p.id || !inBounds(p.location, bounds)) return; // location_bias is a bias, not a fence
      found = withCandidate(found, { id: p.id, source: 'maps-agent-tools', mapsLinks: p.googleMapsLinks ?? {}, notes: notes[i], foundBy: [text_query] });
    });
  }
  log(`MCP discovery: ${found.size} candidates from ${queries.length} queries`);
  return found;
}

export interface DiscoverWithPlacesOptions {
  places: Pick<PlacesClient, 'searchText'>;
  queries: string[];
  includedTypes: string[];
  bounds: Bounds;
  log?: Log;
}

export async function discoverWithPlacesSearch({ places, queries, includedTypes, bounds, log = noop }: DiscoverWithPlacesOptions): Promise<CandidateMap> {
  let found: CandidateMap = new Map();
  for (const query of queries) {
    for (const includedType of includedTypes.slice(0, 2)) {
      const res = await places.searchText({ query, bounds, includedType })
        .catch((err: unknown) => { log(`search failed for "${query}": ${errorMessage(err)}`); return []; });
      res.forEach((p) => {
        found = withCandidate(found, { id: p.id, source: 'places-text-search', mapsLinks: {}, notes: [], foundBy: [query] });
      });
    }
  }
  log(`Places search discovery: ${found.size} candidates`);
  return found;
}

export interface DiscoverOptions {
  mcp: ToolCaller | null | undefined;
  places: Pick<PlacesClient, 'searchText'>;
  signals: DiscoverSignals;
  district: Locatable;
  bounds: Bounds;
  languageCode?: string;
  pro?: boolean;
  minCandidates?: number;
  log?: Log;
}

// MCP first; fall back to Text Search if it is unavailable or finds too little.
export async function discover({ mcp, places, signals, district, bounds, languageCode, pro, minCandidates = 5, log = noop }: DiscoverOptions): Promise<CandidateMap> {
  const viaSearch = (): Promise<CandidateMap> =>
    discoverWithPlacesSearch({ places, queries: signals.queries, includedTypes: signals.includedTypes, bounds, log });
  if (!mcp) return viaSearch();

  const queries = (signals.mcpQueries ?? []).map((q) => fillQuery(q, district));
  const viaMcp = await discoverWithMcp({ mcp, queries, bounds, languageCode, pro, log });
  if (viaMcp.size >= minCandidates) return viaMcp;
  log(`MCP found ${viaMcp.size} (< ${minCandidates}); adding Places Text Search results`);
  return new Map([...(await viaSearch()), ...viaMcp]);
}
