// Geography helpers: cities are derived from the districts in taxonomy.json.
import type { BuiltArticle, City, District, SiteConfig, Taxonomy } from '../types/content.js';
import type { LunchCity } from './lunch.js';

/** Other names for a city, so it keeps one page (its old URL redirects in vercel.json). */
const CITY_ALIASES: Readonly<Record<string, string>> = { 'new-york-city': 'new-york' };

export function citySlug(district: Pick<District, 'city'>): string {
  const slug = district.city.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return CITY_ALIASES[slug] ?? slug;
}

export function citiesFrom(taxonomy: Taxonomy): City[] {
  const order: string[] = [];
  const bySlug = new Map<string, City>();
  for (const d of taxonomy.districts) {
    const slug = citySlug(d);
    const prev = bySlug.get(slug);
    if (!prev) order.push(slug);
    bySlug.set(slug, prev ? { ...prev, districts: [...prev.districts, d] } : { slug, name: d.city, country: d.country, districts: [d] });
  }
  return order.map((s) => bySlug.get(s)!);
}

/** Taxonomy cities, then cities that so far only have a "Lunch in my city" post. */
export function citiesWithLunch(taxonomy: Taxonomy, lunch: readonly LunchCity[]): City[] {
  const cities = citiesFrom(taxonomy);
  const known = new Set(cities.map((c) => c.slug));
  const extra = new Map(lunch.filter((l) => !known.has(citySlug(l))).map((l) => [citySlug(l), { slug: citySlug(l), name: l.city, country: l.country, districts: [] }]));
  return [...cities, ...extra.values()];
}

/** The lunch post for a city, if there is one. */
/** A city's lunch articles: the general one first, then the angled ones by title. */
export const lunchFor = (lunch: readonly LunchCity[], city: Pick<City, 'slug'>): LunchCity[] =>
  lunch.filter((l) => citySlug(l) === city.slug).sort((a, b) => Number(Boolean(a.angle)) - Number(Boolean(b.angle)) || (a.angle ?? '').localeCompare(b.angle ?? ''));

export const articlesInCity = (articles: BuiltArticle[], city: City): BuiltArticle[] =>
  articles.filter((a) => city.districts.some((d) => d.slug === a.district));

/** Compact index for client search and for agents/answer engines (/search-index.json). */
export function searchIndex(site: SiteConfig, articles: BuiltArticle[], taxonomy: Taxonomy) {
  return {
    site: site.name,
    generatedAt: new Date().toISOString(),
    guides: articles.map((a) => {
      const d = taxonomy.districts.find((x) => x.slug === a.district)!;
      return {
        url: new URL(`/guides/${a.slug}/`, site.url).href,
        title: a.title,
        city: d.city,
        district: d.name,
        situation: a.scenario,
        updatedAt: a.updatedAt,
        places: a.places.map((p) => ({ name: p.name, category: p.category, rating: p.rating, reviewCount: p.reviewCount, address: p.address, anchor: `#${p.id}` })),
      };
    }),
  };
}
