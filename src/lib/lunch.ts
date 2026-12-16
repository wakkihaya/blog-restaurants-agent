// "Lunch in my city" posts: one city each, built from TikTok videos tagged with the trend.
// The posts live in Vercel Blob with the other guides (articles/published/lunch-in-my-city-<slug>.json, see pipeline/lunch-store.ts);
// videos are shown with TikTok's own embed.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface LunchVideo {
  id: string;
  url: string;
  author: string;
  authorName: string;
  postedAt: string;
  views: number;
  likes: number;
  spot: string | null;
  neighbourhood: string | null;
  note: string;
}

export interface LunchCity {
  slug: string;
  city: string;
  country: string;
  countryCode: string;
  query: string;
  fetchedAt: string;
  description: string;
  intro: string[];
  videos: LunchVideo[];
}

export const MIN_VIDEOS = 3;

export const lunchTitle = (c: Pick<LunchCity, 'city'>): string => `Lunch in my city | ${c.city}`;
/** A lunch post is a guide like any other, filed under its city. */
export const lunchPath = (c: Pick<LunchCity, 'slug'>): string => `/guides/lunch-in-my-city-${c.slug}/`;
/** TikTok's embed player for one video (no autoplay, no related videos). */
export const embedUrl = (v: Pick<LunchVideo, 'id'>): string => `https://www.tiktok.com/player/v1/${v.id}?rel=0&description=1&music_info=0`;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VIDEO_ID = /^\d{8,25}$/;
const DATE = /^\d{4}-\d{2}-\d{2}/;
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isOptionalText = (v: unknown): boolean => v === null || isText(v);

function videoErrors(v: unknown, i: number): string[] {
  if (!v || typeof v !== 'object') return [`videos[${i}] is not an object`];
  const x = v as Record<string, unknown>;
  const errors: string[] = [];
  if (!isText(x.id) || !VIDEO_ID.test(x.id)) errors.push(`videos[${i}].id must be a numeric TikTok id`);
  if (!isText(x.url) || !isText(x.id) || !x.url.startsWith('https://www.tiktok.com/@') || !x.url.endsWith(`/video/${x.id}`)) errors.push(`videos[${i}].url must be the TikTok URL of that id`);
  for (const k of ['author', 'authorName', 'note'] as const) if (!isText(x[k])) errors.push(`videos[${i}].${k} is missing`);
  if (!isText(x.postedAt) || !DATE.test(x.postedAt)) errors.push(`videos[${i}].postedAt must be a date`);
  if (!isCount(x.views) || !isCount(x.likes)) errors.push(`videos[${i}] views and likes must be counts`);
  if (!isOptionalText(x.spot) || !isOptionalText(x.neighbourhood)) errors.push(`videos[${i}] spot and neighbourhood must be text or null`);
  return errors;
}

/** Problems with one post; empty when it can be published. */
export function validateLunchCity(input: unknown): string[] {
  if (!input || typeof input !== 'object') return ['not an object'];
  const c = input as Record<string, unknown>;
  const errors: string[] = [];
  if (!isText(c.slug) || !SLUG.test(c.slug)) errors.push('slug must be lower-case words joined by hyphens');
  for (const k of ['city', 'country', 'countryCode', 'query', 'description'] as const) if (!isText(c[k])) errors.push(`${k} is missing`);
  if (!isText(c.fetchedAt) || !DATE.test(c.fetchedAt)) errors.push('fetchedAt must be a date');
  if (!Array.isArray(c.intro) || !c.intro.length || !c.intro.every(isText)) errors.push('intro needs at least one paragraph');
  if (!Array.isArray(c.videos)) return [...errors, 'videos must be a list'];
  if (c.videos.length < MIN_VIDEOS) errors.push(`needs at least ${MIN_VIDEOS} videos, has ${c.videos.length}`);
  const ids = c.videos.map((v) => (v as { id?: unknown })?.id);
  if (new Set(ids).size !== ids.length) errors.push('videos repeat an id');
  return [...errors, ...c.videos.flatMap(videoErrors)];
}

/** The valid posts, sorted by city name; an invalid one is logged and skipped so it can't break the build. */
export function validLunchCities(items: readonly unknown[], log: (m: string) => void = console.warn): LunchCity[] {
  const valid = items.filter((item): item is LunchCity => {
    const errors = validateLunchCity(item);
    if (errors.length) log(`[build] skipping lunch post ${(item as { slug?: string })?.slug ?? '?'}: ${errors.join('; ')}`);
    return errors.length === 0;
  });
  return [...valid].sort((a, b) => a.city.localeCompare(b.city));
}

/** Every .json file in a local folder, parsed; files that are not JSON are reported, not thrown. */
export async function readLunchDir(dir: string): Promise<{ items: unknown[]; errors: string[] }> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const items: unknown[] = [];
  const errors: string[] = [];
  for (const file of files) {
    try {
      items.push(JSON.parse(await readFile(join(dir, file), 'utf8')));
    } catch (err) {
      errors.push(`${file}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { items, errors };
}

export const totalViews = (c: Pick<LunchCity, 'videos'>): number => c.videos.reduce((n, v) => n + v.views, 0);

/** The named spots, in video order, without repeats. */
export const spotsIn = (c: Pick<LunchCity, 'videos'>): string[] =>
  [...new Set(c.videos.flatMap((v) => (v.spot ? v.spot.split(/\s*,\s*/) : [])).filter(Boolean))];
