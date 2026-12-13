// JSON-LD builders. Pure functions: (data) -> plain objects.
//
// Note on reviews: Google's review-snippet guidelines do not allow marking up ratings
// or reviews that were collected on another site. Google Maps ratings are therefore
// shown visibly on the page but are deliberately NOT emitted as aggregateRating/review.

const abs = (site, path) => new URL(path, site.url).href;

const PLACE_TYPES = { cafe: 'CafeOrCoffeeShop', bakery: 'Bakery', bar: 'BarOrPub', restaurant: 'Restaurant' };

export const placeType = (kind) => PLACE_TYPES[kind] ?? 'FoodEstablishment';

export function organizationLd(site) {
  return {
    '@type': 'Organization',
    '@id': abs(site, '/#org'),
    name: site.name,
    url: site.url,
    logo: abs(site, site.publisher.logo),
  };
}

export function websiteLd(site) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organizationLd(site),
      { '@type': 'WebSite', '@id': abs(site, '/#website'), name: site.name, url: site.url, description: site.description, inLanguage: site.locale, publisher: { '@id': abs(site, '/#org') } },
    ],
  };
}

export function breadcrumbLd(site, crumbs) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: abs(site, c.path) })),
  };
}

export function placeLd(place, district) {
  return {
    '@type': placeType(place.kind),
    name: place.name,
    servesCuisine: place.cuisine || undefined,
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

export function articleLd(site, article, { district, scenario, path }) {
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
        image: [article.heroImageUrl],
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
      breadcrumbLd(site, [
        { name: 'Home', path: '/' },
        { name: `${district.name}, ${district.city}`, path: `/district/${district.slug}/` },
        { name: article.title, path },
      ]),
    ],
  };
}

export function collectionLd(site, { name, description, path, articles }) {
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
      breadcrumbLd(site, [{ name: 'Home', path: '/' }, { name, path }]),
    ],
  };
}

// Stringify safely for embedding inside <script>: drop undefined and escape "<".
export const ldScript = (obj) =>
  `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
