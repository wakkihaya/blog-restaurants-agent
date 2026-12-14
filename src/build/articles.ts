// Loads the guides the cron published to Vercel Blob. Blob is the only home for guides.
import type { Article, BuiltArticle, Taxonomy } from '../types/content.js';
import { validateArticle } from '../lib/validate.js';
import { img } from '../lib/util.js';
import { hasBlobCredentials, storeFromEnv } from '../../pipeline/store.js';

interface BlobSource { load(state: 'published'): Promise<unknown[]> }

export interface BlobOptions {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  makeStore?: (env: Record<string, string | undefined>) => BlobSource;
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

/** One entry per slug (the later copy wins), with image URLs, newest first. */
export function prepareArticles(articles: readonly Article[]): BuiltArticle[] {
  const bySlug = new Map(articles.map((a) => [a.slug, a] as const));
  return [...bySlug.values()].map(withImage).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const relatedFor = (article: BuiltArticle, all: BuiltArticle[], count = 3): BuiltArticle[] => {
  const score = (a: BuiltArticle) => Number(a.district === article.district) * 2 + Number(a.scenario === article.scenario);
  return all.filter((a) => a.slug !== article.slug).sort((a, b) => score(b) - score(a)).slice(0, count);
};
