// Copy for neighbourhood pages, built only from the guides published there.
import type { BuiltArticle, District, Place, Taxonomy } from '../types/content.js';
import { joinList, metaDescription } from './seo.js';
import { plural } from './util.js';

const NAMED_PLACES = 3;

export const districtTitle = (d: Pick<District, 'name' | 'city'>): string => `Where to Eat in ${d.name}, ${d.city}`;

/** Every place in these guides, once each, in guide order. */
export function uniquePlaces(articles: readonly Pick<BuiltArticle, 'places'>[]): Place[] {
  const byKey = new Map<string, Place>();
  for (const p of articles.flatMap((a) => a.places)) {
    const key = p.googlePlaceId ?? p.name;
    if (!byKey.has(key)) byKey.set(key, p);
  }
  return [...byKey.values()];
}

/** The situation as people search it ("laptop-friendly cafes"), or its label. */
export const searchPhrase = (taxonomy: Taxonomy, slug: string): string => {
  const s = taxonomy.scenarios.find((x) => x.slug === slug);
  return s?.search ?? s?.label.toLowerCase() ?? slug;
};

/** The page's opening paragraph; empty when the neighbourhood has no guides. */
export function districtSummary(d: District, articles: readonly BuiltArticle[], taxonomy: Taxonomy): string {
  const places = uniquePlaces(articles);
  if (!places.length) return '';
  const situations = [...new Set(articles.map((a) => searchPhrase(taxonomy, a.scenario)))];
  const best = Math.max(...places.map((p) => p.rating));
  const top = places.filter((p) => p.rating === best);
  return `Our ${d.name} guides cover ${plural(places.length, 'place')} for ${joinList(situations)}. `
    + `Among them are ${joinList(places.slice(0, NAMED_PLACES).map((p) => p.name))}. `
    + (top.length === 1 ? `${top[0].name} has the highest Google rating of the group, at ${best.toFixed(1)}.` : `The highest Google rating in the group is ${best.toFixed(1)}, shared by ${top.length} places.`);
}

/** Search snippet: the places by name, or the neighbourhood's blurb when there are none. */
export function districtDescription(d: District, articles: readonly BuiltArticle[]): string {
  const places = uniquePlaces(articles);
  if (!places.length) return metaDescription(d.blurb);
  return metaDescription(`Where to eat in ${d.name}, ${d.city}: ${joinList(places.slice(0, NAMED_PLACES).map((p) => p.name))}, with Google ratings and what each is best for.`);
}
