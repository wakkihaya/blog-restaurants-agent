// Focus cities: the planner fills a few cities deeply instead of adding a new city every day.
// Google trusts a site on a city once it covers many of its neighbourhoods and situations, and the
// city, neighbourhood and situation hubs only become useful with depth.
//
//   FOCUS_CITIES=San Francisco,Tokyo   plan only in these cities
//   FOCUS_CITIES=off                   old behaviour: rotate world regions, add new cities
//   (unset)                            the FOCUS_CITY_COUNT (default 3) cities with the most guides
import { type Taxonomy } from '../src/types/content.js';
import type { Env } from './types.js';

const DEFAULT_COUNT = 3;
const MAX_COUNT = 10;

/** "Montréal" and "montreal" are one city. */
export const normCity = (name: string): string =>
  name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const countFrom = (raw: string | undefined): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_COUNT) : DEFAULT_COUNT;
};

/**
 * Cities the planner should fill, as written in the taxonomy (or in FOCUS_CITIES). Empty means no
 * focus. doneKeys are "district:scenario" keys of guides already written or waiting for review.
 */
export function focusCities(env: Env, taxonomy: Pick<Taxonomy, 'districts'>, doneKeys: ReadonlySet<string>): string[] {
  const raw = env.FOCUS_CITIES?.trim();
  if (raw?.toLowerCase() === 'off') return [];
  if (raw) return [...new Set(raw.split(',').map((c) => c.trim()).filter(Boolean))].slice(0, MAX_COUNT);
  const cityOf = new Map(taxonomy.districts.map((d) => [d.slug, d.city] as const));
  const counts = new Map<string, number>();
  for (const key of doneKeys) {
    const city = cityOf.get(key.split(':')[0]);
    if (city) counts.set(city, (counts.get(city) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, countFrom(env.FOCUS_CITY_COUNT))
    .map(([city]) => city);
}

/** True when there is no focus, or the city is one of the focus cities. */
export const inFocus = (focus: readonly string[], city: string): boolean => {
  const c = normCity(city);
  return !focus.length || focus.some((f) => {
    const n = normCity(f);
    return n === c || n === `${c} city` || c === `${n} city`; // "new york" ~ "new york city"
  });
};
