// Thin client for Google Maps Platform — Places API (New).
// Docs: https://developers.google.com/maps/documentation/places/web-service/op-overview
//
// The same calls are exposed to agents via Google Maps Platform agent tools (MCP),
// see https://mapsplatform.google.com/maps-products/agent-tools/. This client is the
// deterministic path used by the scheduled job; an agent-driven step can swap in an
// MCP client with the same two functions (searchText, getDetails).
import { isRecord, type AreaMatch, type Bounds, type FetchLike, type PlaceDetails, type PlaceSummary, type PlacesClient } from './types.js';

const BASE = 'https://places.googleapis.com/v1';

// Ask only for what we render: field masks decide the SKU you're billed for.
export const SEARCH_FIELDS = [
  'places.id', 'places.displayName', 'places.formattedAddress', 'places.location',
  'places.rating', 'places.userRatingCount', 'places.priceLevel', 'places.primaryType',
  'places.businessStatus', 'places.googleMapsUri',
].join(',');

export const DETAIL_FIELDS = [
  'id', 'displayName', 'formattedAddress', 'shortFormattedAddress', 'location', 'rating', 'userRatingCount',
  'priceLevel', 'priceRange', 'primaryType', 'primaryTypeDisplayName', 'googleMapsUri', 'regularOpeningHours',
  'reviews', 'photos', 'editorialSummary', 'allowsDogs', 'outdoorSeating', 'goodForChildren', 'servesCoffee',
  'servesBrunch', 'reservable', 'restroom', 'accessibilityOptions', 'businessStatus',
].join(',');

export const AREA_FIELDS = 'places.id,places.displayName,places.formattedAddress,places.types,places.viewport';

// Untrusted JSON from Google: build the match only from fields that have the expected shape.
function toArea(value: unknown): AreaMatch | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  const name = isRecord(value.displayName) && typeof value.displayName.text === 'string' ? value.displayName.text : '';
  const v = value.viewport;
  const viewport = isRecord(v) && isRecord(v.low) && isRecord(v.high) ? (v as unknown as Bounds) : undefined;
  return {
    id: value.id,
    name,
    address: typeof value.formattedAddress === 'string' ? value.formattedAddress : '',
    types: Array.isArray(value.types) ? value.types.filter((t): t is string => typeof t === 'string') : [],
    ...(viewport ? { viewport } : {}),
  };
}

export class PlacesError extends Error {
  readonly status: number;
  readonly body?: string;
  constructor(message: string, status: number, body?: string) {
    super(message);
    this.name = 'PlacesError';
    this.status = status;
    this.body = body;
  }
}

export interface PlacesClientOptions {
  apiKey?: string;
  fetchImpl?: FetchLike;
  languageCode?: string;
}

interface CallOptions {
  method?: 'GET' | 'POST';
  fieldMask: string;
  body?: unknown;
}

export function createPlacesClient({ apiKey, fetchImpl = fetch, languageCode = 'en' }: PlacesClientOptions = {}): PlacesClient {
  if (!apiKey) throw new PlacesError('GOOGLE_MAPS_API_KEY is not set', 0);
  const key = apiKey;

  async function call(path: string, { method = 'GET', fieldMask, body }: CallOptions): Promise<Record<string, unknown>> {
    const res = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fieldMask },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new PlacesError(`Places API ${res.status} on ${path}`, res.status, text.slice(0, 500));
    const data: unknown = text ? JSON.parse(text) : {};
    if (!isRecord(data)) throw new PlacesError(`Places API returned a non-object on ${path}`, res.status);
    return data;
  }

  return {
    // Text Search restricted to a district rectangle.
    async searchText({ query, bounds, includedType, minRating = 4.0, maxResults = 20 }) {
      const data = await call('/places:searchText', {
        method: 'POST',
        fieldMask: SEARCH_FIELDS,
        body: {
          textQuery: query,
          includedType,
          minRating,
          pageSize: maxResults,
          languageCode,
          locationRestriction: { rectangle: bounds },
        },
      });
      return Array.isArray(data.places) ? (data.places as PlaceSummary[]) : [];
    },

    async findArea(query) {
      const data = await call('/places:searchText', { method: 'POST', fieldMask: AREA_FIELDS, body: { textQuery: query, pageSize: 1, languageCode } });
      return Array.isArray(data.places) ? toArea(data.places[0]) : null;
    },

    async getDetails(placeId) {
      // Untrusted JSON from Google: the fields we read are optional and checked where used.
      return (await call(`/places/${encodeURIComponent(placeId)}?languageCode=${languageCode}`, { fieldMask: DETAIL_FIELDS })) as PlaceDetails;
    },
  };
}
