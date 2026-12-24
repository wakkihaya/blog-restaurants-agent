// Pipeline-local shapes: Google Maps responses, topic config, discovery entries and drafts.
// Site-wide content types live in src/types/content.ts.
import type { Faq, Methodology, Topic } from '../src/types/content.js';

/** Environment variables as the pipeline reads them (process.env or a test stub). */
export type Env = Readonly<Record<string, string | undefined>>;

export type Log = (...args: unknown[]) => void;

export interface LatLng {
  latitude: number;
  longitude: number;
}

export interface Bounds {
  low: LatLng;
  high: LatLng;
}

export interface LocalizedText {
  text?: string;
}

export interface GoogleReview {
  rating?: number;
  relativePublishTimeDescription?: string;
  text?: LocalizedText;
  originalText?: LocalizedText;
  authorAttribution?: { displayName?: string; uri?: string };
}

export interface OpeningPeriod {
  open?: { day?: number; hour?: number };
  close?: { day?: number; hour: number };
}

/**
 * Places API (New) Place Details. Only the fields we read are typed; the index signature
 * covers the many boolean attributes (allowsDogs, outdoorSeating...) that scenario signals
 * refer to by name.
 */
export interface PlaceDetails {
  id: string;
  displayName?: LocalizedText;
  formattedAddress?: string;
  shortFormattedAddress?: string;
  location?: LatLng;
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  primaryType?: string;
  primaryTypeDisplayName?: LocalizedText;
  googleMapsUri?: string;
  businessStatus?: string;
  regularOpeningHours?: { periods?: OpeningPeriod[]; weekdayDescriptions?: string[] };
  reviews?: GoogleReview[];
  photos?: { name?: string; authorAttributions?: { displayName?: string; uri?: string }[] }[];
  [attribute: string]: unknown;
}

/** Text Search result: only the id is relied on. */
export interface PlaceSummary {
  id: string;
  [field: string]: unknown;
}

export interface SearchTextOptions {
  query: string;
  bounds: Bounds | Record<string, never>;
  includedType?: string;
  minRating?: number;
  maxResults?: number;
}

/** A named area (neighbourhood, district) from Text Search, with the map viewport Google gives it. */
export interface AreaMatch {
  id: string;
  name: string;
  address: string;
  types: string[];
  viewport?: Bounds;
}

export interface PlacesClient {
  searchText(options: SearchTextOptions): Promise<PlaceSummary[]>;
  getDetails(placeId: string): Promise<PlaceDetails>;
  /** Looks up a neighbourhood by name; optional so fixture clients need not provide it. */
  findArea?(query: string): Promise<AreaMatch | null>;
}

/** Anything that can call an MCP tool: the live client, a fixture or a test stub. */
export interface ToolCaller {
  callTool(name: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface GenerateOptions {
  json?: boolean;
  maxTokens?: number;
}

export interface Llm {
  provider: string;
  generate(prompt: string, options?: GenerateOptions): Promise<string>;
}

/** Signals the scorer reads; all optional so partial configs (and tests) work. */
export interface ScoreSignals {
  attributes?: Record<string, number>;
  requiredAttributes?: Record<string, unknown>;
  keywords?: string[];
  negativeKeywords?: string[];
  mcpQueries?: string[];
  openAfterHour?: number;
}

/** Signals discovery reads. */
export interface DiscoverSignals {
  mcpQueries?: string[];
  queries: string[];
  includedTypes: string[];
}

export type ScenarioSignals = ScoreSignals & DiscoverSignals & { keywords: string[] };

/** pipeline/topics.json */
export interface TopicsFile {
  scenarioSignals: Record<string, ScenarioSignals>;
  districtBounds: Record<string, Bounds>;
  queue: Topic[];
}

export type DiscoverySource = 'maps-agent-tools' | 'places-text-search';

/** A discovered candidate. notes are agent-tools research text: in memory only, never persisted. */
export interface Candidate {
  id: string;
  source: DiscoverySource;
  mapsLinks: Record<string, unknown>;
  notes: string[];
  foundBy: string[];
}

export interface Discovery {
  notes?: string[];
  foundBy?: string[];
  source?: DiscoverySource;
}

export interface DetailEntry {
  place: PlaceDetails;
  discovery?: Discovery;
}

export interface ScoreResult {
  score: number;
  reasons: string[];
  hits: string[];
}

export type RankedEntry<E extends DetailEntry = DetailEntry> = E & ScoreResult;

export interface DraftReview {
  author: string;
  authorUri?: string;
  rating?: number;
  relativeTime: string;
  text: string;
}

/** A place as the pipeline writes it, before prose is merged in. */
export interface DraftPlace {
  id: string;
  googlePlaceId: string;
  name: string;
  kind: string;
  category: string;
  rating?: number;
  reviewCount?: number;
  priceLevel: string;
  address?: string;
  hours: string;
  lat?: number;
  lng?: number;
  mapsUri?: string;
  attributes: string[];
  fitScore: number;
  signalHits: string[];
  discoveredVia: DiscoverySource;
  retrievedAt: string;
  reviews: DraftReview[];
  image: string;
  photoName?: string;
  /** Google requires the photographer's name next to the photo. */
  photoAuthor?: PhotoCredit;
}

export interface PhotoCredit { name: string; uri?: string }

export interface ProsePlace {
  whyItFits: string[];
  tip: string;
  bestFor: string;
  caption: string;
}

/** Editorial fields returned by the writer (model or template). */
export interface Prose {
  title: string;
  description: string;
  quickAnswer: string;
  intro: string[];
  places: Record<string, ProsePlace>;
  faq: Faq[];
  closing: { heading: string; body: string[] };
}

export type DraftArticlePlace = DraftPlace & Partial<ProsePlace> & { scenarioPhrase: string; imageAlt: string };

export interface DraftArticle {
  slug: string;
  dataSource: 'google-places';
  status: 'draft' | 'published';
  title: string;
  description: string;
  keywords: string[];
  scenario: string;
  district: string;
  occasion?: string;
  publishedAt: string;
  updatedAt: string;
  author: string;
  readingMinutes: number;
  heroImage: string;
  heroAlt: string;
  heroCaption: string;
  quickAnswer: string;
  intro: string[];
  methodology: Methodology;
  places: DraftArticlePlace[];
  faq: Faq[];
  closing: { heading: string; body: string[] };
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The slice of fetch the clients use; global fetch satisfies it and tests can stub it simply. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
