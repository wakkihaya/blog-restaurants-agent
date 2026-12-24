// Shared content shapes: taxonomy, articles and site config.

export interface Scenario {
  slug: string;
  label: string;
  short: string;
  /** How people type this situation into Google ("laptop-friendly cafes"). */
  search?: string;
  icon: string;
  blurb: string;
}

export interface District {
  slug: string;
  name: string;
  city: string;
  region: string;
  country: string;
  countryCode: string;
  blurb: string;
}

export interface Taxonomy {
  scenarios: Scenario[];
  districts: District[];
}

export interface City {
  slug: string;
  name: string;
  country: string;
  districts: District[];
}

export interface Review {
  author: string;
  rating: number;
  relativeTime: string;
  text: string;
}

export interface Place {
  id: string;
  name: string;
  kind?: string;
  category: string;
  rating: number;
  reviewCount: number;
  priceLevel: string;
  priceNote?: string;
  address: string;
  hours: string;
  lat: number;
  lng: number;
  attributes?: string[];
  fitScore?: number;
  scenarioPhrase?: string;
  whyItFits: string[];
  tip?: string;
  bestFor: string;
  image?: string;
  imageAlt?: string;
  /** Google Place ID and photo reference, stored by the pipeline; served through /api/photo. */
  googlePlaceId?: string;
  photoName?: string;
  photoAuthor?: { name: string; uri?: string };
  /** Resolved at build time. */
  photoSrc?: string;
  caption?: string;
  retrievedAt?: string;
  reviews: Review[];
  mapsUri?: string;
  discoveredVia?: 'maps-agent-tools' | 'places-text-search';
}

export interface Methodology {
  summary: string;
  placesScanned: number;
  reviewsRead: number;
  minRating: number;
  minReviews: number;
  walkRadius: string;
  signals: string[];
}

export interface Faq {
  q: string;
  a: string;
}

export type DataSource = 'sample' | 'google-places';
export type ArticleStatus = 'draft' | 'published';

export interface Article {
  slug: string;
  dataSource?: DataSource;
  status?: ArticleStatus;
  title: string;
  seoTitle?: string;
  description: string;
  keywords?: string[];
  scenario: string;
  district: string;
  /** Set on guides for a dated occasion, e.g. "christmas". */
  occasion?: string;
  publishedAt: string;
  updatedAt: string;
  author?: string;
  readingMinutes?: number;
  heroImage: string;
  heroAlt: string;
  heroCaption?: string;
  quickAnswer: string;
  intro: string[];
  methodology: Methodology;
  places: Place[];
  faq: Faq[];
  closing: { heading: string; body: string[] };
}

/** An article ready to render: hero image URL resolved. */
export interface BuiltArticle extends Article {
  /** 1200px, for share cards and structured data. */
  heroImageUrl: string;
  /** 800px, for the hero and cards. */
  heroSrc: string;
  /** Photographer credit when the hero is a real place photo. */
  heroCredit?: { name: string; uri?: string };
  /** The place whose photo is the hero, for share cards. */
  heroPlace?: { googlePlaceId: string; photoName?: string };
  places: Place[];
}

export interface SiteConfig {
  name: string;
  tagline: string;
  description: string;
  url: string;
  locale: string;
  /** Google Tag Manager container ID (GTM-XXXXXXX); omit to load no tag. */
  gtmId?: string;
  /** Shown as the footer's Contact link. */
  contactEmail?: string;
  author: { name: string; url: string };
  publisher: { name: string; logo: string };
}

export interface ArticleContext {
  scenario: Scenario;
  district: District;
}

export interface Topic {
  district: string;
  scenario: string;
  workingTitle: string;
  /** The real Google search this guide answers (from content/keywords.json); drives slug and title. */
  keyword?: string;
  /** Dated occasion this guide is for (slug from pipeline/occasions.ts) and its day, YYYY-MM-DD. */
  occasion?: string;
  occasionDate?: string;
}

/** An occasion guide is a different topic from the year-round guide for the same pair. */
export const topicKey = (t: { district: string; scenario: string; occasion?: string }): string =>
  `${t.district}:${t.scenario}${t.occasion ? `:${t.occasion}` : ''}`;
