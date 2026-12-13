// Schema check for article JSON — shared by the build and the pipeline so a bad
// generated article fails loudly instead of publishing a broken page.

const REQUIRED = ['slug', 'title', 'description', 'scenario', 'district', 'publishedAt', 'updatedAt', 'quickAnswer', 'intro', 'methodology', 'places', 'faq', 'closing'];
const PLACE_REQUIRED = ['id', 'name', 'category', 'rating', 'reviewCount', 'priceLevel', 'address', 'hours', 'lat', 'lng', 'whyItFits', 'reviews', 'bestFor'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function validateArticle(a, taxonomy) {
  const errors = [];
  REQUIRED.forEach((k) => a?.[k] === undefined && errors.push(`missing "${k}"`));
  if (errors.length) return errors;

  if (!/^[a-z0-9-]+$/.test(a.slug)) errors.push('slug must be kebab-case');
  if (!taxonomy.scenarios.some((s) => s.slug === a.scenario)) errors.push(`unknown scenario "${a.scenario}"`);
  if (!taxonomy.districts.some((d) => d.slug === a.district)) errors.push(`unknown district "${a.district}"`);
  ['publishedAt', 'updatedAt'].forEach((k) => !DATE.test(a[k]) && errors.push(`${k} must be YYYY-MM-DD`));
  if (a.description.length > 170) errors.push('description over 170 chars (meta description gets truncated)');
  if (!Array.isArray(a.places) || a.places.length < 3) errors.push('need at least 3 places');
  if (!Array.isArray(a.faq) || a.faq.length < 2) errors.push('need at least 2 FAQ entries');

  (a.places || []).forEach((p, i) => {
    PLACE_REQUIRED.forEach((k) => p[k] === undefined && errors.push(`place[${i}] missing "${k}"`));
    if (typeof p.rating === 'number' && (p.rating < 1 || p.rating > 5)) errors.push(`place[${i}] rating out of range`);
    if (p.reviews && p.reviews.length === 0) errors.push(`place[${i}] has no reviews`);
  });
  const ids = (a.places || []).map((p) => p.id);
  if (new Set(ids).size !== ids.length) errors.push('duplicate place ids');
  return errors;
}
