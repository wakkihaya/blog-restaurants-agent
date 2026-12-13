// Thin client for Google Maps Platform — Places API (New).
// Docs: https://developers.google.com/maps/documentation/places/web-service/op-overview
//
// The same calls are exposed to agents via Google Maps Platform agent tools (MCP),
// see https://mapsplatform.google.com/maps-products/agent-tools/. This client is the
// deterministic path used by the scheduled job; an agent-driven step can swap in an
// MCP client with the same two functions (searchText, getDetails).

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

export class PlacesError extends Error {
  constructor(message, status, body) { super(message); this.name = 'PlacesError'; this.status = status; this.body = body; }
}

export function createPlacesClient({ apiKey, fetchImpl = fetch, languageCode = 'en' } = {}) {
  if (!apiKey) throw new PlacesError('GOOGLE_MAPS_API_KEY is not set', 0);

  async function call(path, { method = 'GET', fieldMask, body } = {}) {
    const res = await fetchImpl(`${BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': fieldMask },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new PlacesError(`Places API ${res.status} on ${path}`, res.status, text.slice(0, 500));
    return text ? JSON.parse(text) : {};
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
      return data.places ?? [];
    },

    async getDetails(placeId) {
      return call(`/places/${encodeURIComponent(placeId)}?languageCode=${languageCode}`, { fieldMask: DETAIL_FIELDS });
    },
  };
}
