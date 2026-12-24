// Search-facing page metadata: titles, descriptions, breadcrumbs and share images.
// One source for breadcrumbs keeps the visible trail and the BreadcrumbList JSON-LD identical.
import type { District, Scenario, SiteConfig } from '../types/content.js';
import { citySlug } from './places.js';

export interface Crumb { name: string; path: string }

/** Google shows roughly 60 characters of a title and 155-160 of a description. */
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 158;

export function pageTitle(site: SiteConfig, path: string, title: string): string {
  if (path === '/') return `${site.name} — ${site.tagline}`;
  const branded = `${title} | ${site.name}`;
  return branded.length <= TITLE_MAX ? branded : title;
}

/**
 * A guide's <title>: the year it was last checked, when that still fits ("… (2026)"). Occasion guides get
 * no year: a Valentine's Day guide written in December would carry the wrong one.
 */
export function guideTitle(title: string, updatedAt: string, occasion?: string): string {
  if (occasion) return title;
  const year = updatedAt.slice(0, 4);
  const dated = `${title} (${year})`;
  return /^\d{4}$/.test(year) && !title.includes(year) && dated.length <= TITLE_MAX ? dated : title;
}

/** Hand-written search titles (content/seo-titles.json), keyed by slug. Anything malformed is ignored. */
export function parseTitleOverrides(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .filter((e): e is [string, string] => !e[0].startsWith('_') && typeof e[1] === 'string' && e[1].trim().length > 0 && e[1].length <= TITLE_MAX));
}

export function metaDescription(text: string, max = DESCRIPTION_MAX): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.–—-]+$/, '')}…`;
}

export const joinList = (items: readonly string[]): string =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** Hub blurb plus what the hub actually covers ("Situations covered: late night and first date."). */
export function hubDescription(blurb: string, covers: readonly string[], prefix: string): string {
  if (!covers.length) return metaDescription(blurb);
  return metaDescription(`${blurb} ${prefix} ${joinList([...new Set(covers)])}.`);
}

const HOME: Crumb = { name: 'Home', path: '/' };

export const cityCrumbs = (city: { slug: string; name: string }): Crumb[] =>
  [HOME, { name: 'Cities', path: '/cities/' }, { name: city.name, path: `/city/${city.slug}/` }];

export const districtCrumbs = (d: District): Crumb[] =>
  [HOME, { name: d.city, path: `/city/${citySlug(d)}/` }, { name: d.name, path: `/district/${d.slug}/` }];

export const scenarioCrumbs = (s: Scenario): Crumb[] => [HOME, { name: s.short, path: `/scenario/${s.slug}/` }];

export const articleCrumbs = (d: District, title: string, path: string): Crumb[] =>
  [...districtCrumbs(d), { name: title, path }];

export interface SocialImage { url: string; large: boolean }

/** Page image for link previews; pages without one fall back to the square brand icon. */
export const socialImage = (site: SiteConfig, image: string | undefined): SocialImage =>
  image ? { url: new URL(image, site.url).href, large: true } : { url: new URL('/icon-512.png', site.url).href, large: false };
