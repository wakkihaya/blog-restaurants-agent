// Schema check for article JSON, shared by the build and the pipeline so a bad
// generated article fails loudly instead of publishing a broken page.
import type { Taxonomy } from '../types/content.js';

const REQUIRED = ['slug', 'title', 'description', 'scenario', 'district', 'publishedAt', 'updatedAt', 'quickAnswer', 'intro', 'methodology', 'places', 'faq', 'closing'] as const;
const PLACE_REQUIRED = ['id', 'name', 'category', 'rating', 'reviewCount', 'priceLevel', 'address', 'hours', 'lat', 'lng', 'whyItFits', 'reviews', 'bestFor'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Loose = Record<string, unknown>;

function placeErrors(places: Loose[]): string[] {
  const errors: string[] = [];
  places.forEach((p, i) => {
    PLACE_REQUIRED.forEach((k) => p[k] === undefined && errors.push(`place[${i}] missing "${k}"`));
    if (typeof p.rating === 'number' && (p.rating < 1 || p.rating > 5)) errors.push(`place[${i}] rating out of range`);
    if (Array.isArray(p.reviews) && p.reviews.length === 0) errors.push(`place[${i}] has no reviews`);
  });
  const ids = places.map((p) => p.id);
  if (new Set(ids).size !== ids.length) errors.push('duplicate place ids');
  return errors;
}

/** Returns a list of problems; empty means the article is valid. Accepts untrusted input. */
export function validateArticle(input: unknown, taxonomy: Taxonomy): string[] {
  const a = (input ?? {}) as Loose;
  const missing = REQUIRED.filter((k) => a[k] === undefined).map((k) => `missing "${k}"`);
  if (missing.length) return missing;

  const errors: string[] = [];
  if (typeof a.slug !== 'string' || !/^[a-z0-9-]+$/.test(a.slug)) errors.push('slug must be kebab-case');
  if (!taxonomy.scenarios.some((s) => s.slug === a.scenario)) errors.push(`unknown scenario "${a.scenario}"`);
  if (!taxonomy.districts.some((d) => d.slug === a.district)) errors.push(`unknown district "${a.district}"`);
  (['publishedAt', 'updatedAt'] as const).forEach((k) => !DATE.test(String(a[k])) && errors.push(`${k} must be YYYY-MM-DD`));
  if (String(a.description).length > 170) errors.push('description over 170 chars (meta description gets truncated)');
  if (!Array.isArray(a.places) || a.places.length < 3) errors.push('need at least 3 places');
  if (!Array.isArray(a.faq) || a.faq.length < 2) errors.push('need at least 2 FAQ entries');
  return [...errors, ...placeErrors(Array.isArray(a.places) ? a.places : [])];
}
