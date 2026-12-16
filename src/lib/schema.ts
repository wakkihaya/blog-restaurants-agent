// JSON-LD builders. Pure functions: (data) -> plain objects.
//
// Note on reviews: Google's review-snippet guidelines do not allow marking up ratings
// or reviews that were collected on another site. Google Maps ratings are therefore
// shown visibly on the page but are deliberately NOT emitted as aggregateRating/review.
import type { BuiltArticle, District, Place, Scenario, SiteConfig } from '../types/content.js';
import { articleCrumbs, type Crumb } from './seo.js';

export type JsonLd = Record<string, unknown>;

const abs = (site: SiteConfig, path: string): string => new URL(path, site.url).href;

const PLACE_TYPES: Record<string, string> = { cafe: 'CafeOrCoffeeShop', bakery: 'Bakery', bar: 'BarOrPub', restaurant: 'Restaurant' };

export const placeType = (kind?: string): string => (kind && PLACE_TYPES[kind]) || 'FoodEstablishment';

export function organizationLd(site: SiteConfig): JsonLd {
  return {
    '@type': 'Organization',
    '@id': abs(site, '/#org'),
    name: site.name,
    url: site.url,
    logo: abs(site, site.publisher.logo),
  };
}

export function websiteLd(site: SiteConfig): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organizationLd(site),
      { '@type': 'WebSite', '@id': abs(site, '/#website'), name: site.name, url: site.url, description: site.description, inLanguage: site.locale, publisher: { '@id': abs(site, '/#org') } },
    ],
  };
}

export function breadcrumbLd(site: SiteConfig, crumbs: Crumb[]): JsonLd {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: abs(site, c.path) })),
  };
}

export function placeLd(place: Place, district: District): JsonLd {
  return {
    '@type': placeType(place.kind),
    name: place.name,
    priceRange: place.priceLevel,
    address: {
      '@type': 'PostalAddress',
      streetAddress: place.address,
      addressLocality: district.city,
      addressRegion: district.region,
      addressCountry: district.countryCode,
    },
    geo: { '@type': 'GeoCoordinates', latitude: place.lat, longitude: place.lng },
    hasMap: place.mapsUri || undefined,
    amenityFeature: (place.attributes || []).map((name) => ({ '@type': 'LocationFeatureSpecification', name, value: true })),
  };
}

export function articleLd(site: SiteConfig, article: BuiltArticle, { district, scenario, path }: { district: District; scenario: Scenario; path: string }): JsonLd {
  const url = abs(site, path);
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organizationLd(site),
      {
        '@type': 'Article',
        '@id': `${url}#article`,
        headline: article.title,
        description: article.description,
        image: [new URL(article.heroImageUrl, site.url).href],
        datePublished: article.publishedAt,
        dateModified: article.updatedAt,
        inLanguage: site.locale,
        author: { '@type': 'Organization', name: site.author.name, url: abs(site, site.author.url) },
        publisher: { '@id': abs(site, '/#org') },
        mainEntityOfPage: url,
        about: [
          { '@type': 'Place', name: `${district.name}, ${district.city}` },
          { '@type': 'Thing', name: scenario.label },
        ],
        keywords: article.keywords?.join(', '),
      },
      {
        '@type': 'ItemList',
        '@id': `${url}#list`,
        name: article.title,
        numberOfItems: article.places.length,
        itemListOrder: 'https://schema.org/ItemListOrderDescending',
        itemListElement: article.places.map((p, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          url: `${url}#${p.id}`,
          item: placeLd(p, district),
        })),
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: article.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
      },
      breadcrumbLd(site, articleCrumbs(district, article.title, path)),
    ],
  };
}

interface CollectionInput { name: string; description: string; path: string; articles: Pick<BuiltArticle, 'title' | 'slug'>[]; crumbs?: Crumb[] }

export function collectionLd(site: SiteConfig, { name, description, path, articles, crumbs }: CollectionInput): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name,
        description,
        url: abs(site, path),
        hasPart: articles.map((a) => ({ '@type': 'Article', headline: a.title, url: abs(site, `/guides/${a.slug}/`) })),
      },
      breadcrumbLd(site, crumbs ?? [{ name: 'Home', path: '/' }, { name, path }]),
    ],
  };
}

/** A "Lunch in my city" page: a CollectionPage linking each video (or each city post on the index). */
export function linkListLd(site: SiteConfig, { name, description, path, links, crumbs }: { name: string; description: string; path: string; links: { name: string; url: string }[]; crumbs: Crumb[] }): JsonLd {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name,
        description,
        url: abs(site, path),
        inLanguage: site.locale,
        mainEntity: { '@type': 'ItemList', itemListElement: links.map((l, i) => ({ '@type': 'ListItem', position: i + 1, name: l.name, url: abs(site, l.url) })) },
      },
      breadcrumbLd(site, crumbs),
    ],
  };
}

/** Serialise for embedding inside <script>: undefined fields drop out and "<" is escaped. */
export const ldJson = (obj: JsonLd): string => JSON.stringify(obj).replace(/</g, '\\u003c');
