// Loads the guides the cron published to Vercel Blob. Blob is the only home for guides.
import type { Article, BuiltArticle, District, Taxonomy } from '../types/content.js';
import { validateArticle } from '../lib/validate.js';
import { img } from '../lib/util.js';
import { hasBlobCredentials, planDocFromEnv, storeFromEnv, type JsonDoc } from '../../pipeline/store.js';
import { parsePlan } from '../../pipeline/plan.js';

interface BlobSource { load(state: 'published'): Promise<unknown[]> }

export interface BlobOptions {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  makeStore?: (env: Record<string, string | undefined>) => BlobSource;
  makePlanDoc?: (env: Record<string, string | undefined>) => Pick<JsonDoc, 'read'>;
  log?: (message: string) => void;
}

const withImage = (a: Article): BuiltArticle => ({ ...a, heroImageUrl: img(a.heroImage, 1200, 630) });

/** Articles the cron published to Blob. A bad one is skipped, never fatal, so a pipeline mistake can't take the site down. */
export async function loadBlobArticles(taxonomy: Taxonomy, { env = process.env, makeStore = storeFromEnv, log = console.warn }: BlobOptions = {}): Promise<Article[]> {
  if (!hasBlobCredentials(env)) return [];
  const items = await makeStore(env).load('published');
  return items.filter((item): item is Article => {
    const errors = validateArticle(item, taxonomy);
    if (errors.length) log(`[build] skipping Blob article ${(item as { slug?: string })?.slug ?? '?'}: ${errors.join('; ')}`);
    return errors.length === 0;
  });
}

/** Neighbourhoods the topic scout added to the plan in Blob. Read errors are logged, never fatal. */
export async function loadPlannedDistricts({ env = process.env, makePlanDoc = planDocFromEnv, log = console.warn }: BlobOptions = {}): Promise<District[]> {
  if (!hasBlobCredentials(env)) return [];
  try {
    const plan = parsePlan(await makePlanDoc(env).read());
    return plan.districts.map(({ slug, name, city, region, country, countryCode, blurb }) => ({ slug, name, city, region, country, countryCode, blurb }));
  } catch (err) {
    log(`[build] could not read the plan from Blob: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

/** Repo taxonomy plus planned neighbourhoods; with articles given, only planned ones that have a guide. */
export function withDistricts(taxonomy: Taxonomy, planned: readonly District[], articles?: readonly Pick<Article, 'district'>[]): Taxonomy {
  const known = new Set(taxonomy.districts.map((d) => d.slug));
  const used = articles ? new Set(articles.map((a) => a.district)) : null;
  const extra = planned.filter((d) => !known.has(d.slug) && (!used || used.has(d.slug)));
  return { ...taxonomy, districts: [...taxonomy.districts, ...extra] };
}

/** One entry per slug (the later copy wins), with image URLs, newest first. */
export function prepareArticles(articles: readonly Article[]): BuiltArticle[] {
  const bySlug = new Map(articles.map((a) => [a.slug, a] as const));
  return [...bySlug.values()].map(withImage).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Other guides in the same city: same neighbourhood first, then same situation, then newest. */
export const relatedFor = (article: BuiltArticle, all: readonly BuiltArticle[], taxonomy: Taxonomy, count = 3): BuiltArticle[] => {
  const cityOf = new Map(taxonomy.districts.map((d) => [d.slug, d.city]));
  const city = cityOf.get(article.district);
  const score = (a: BuiltArticle) => Number(a.district === article.district) * 2 + Number(a.scenario === article.scenario);
  return all
    .filter((a) => a.slug !== article.slug && city !== undefined && cityOf.get(a.district) === city)
    .sort((a, b) => score(b) - score(a))
    .slice(0, count);
};
