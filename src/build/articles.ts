// Loads articles from the repo (content/articles) and from Vercel Blob (published by the cron).
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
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

export async function loadLocalArticles(root: string, taxonomy: Taxonomy): Promise<Article[]> {
  const dir = join(root, 'content/articles');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
  return Promise.all(files.map(async (f) => {
    const data: unknown = JSON.parse(await readFile(join(dir, f), 'utf8'));
    const errors = validateArticle(data, taxonomy);
    if (errors.length) throw new Error(`Invalid article ${f}:\n  - ${errors.join('\n  - ')}`);
    return data as Article;
  }));
}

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

/** Blob copy wins on the same slug; newest first. */
export function mergeArticles(local: Article[], remote: Article[]): BuiltArticle[] {
  const bySlug = new Map([...local, ...remote].map((a) => [a.slug, a] as const));
  return [...bySlug.values()].map(withImage).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export const relatedFor = (article: BuiltArticle, all: BuiltArticle[], count = 3): BuiltArticle[] => {
  const score = (a: BuiltArticle) => Number(a.district === article.district) * 2 + Number(a.scenario === article.scenario);
  return all.filter((a) => a.slug !== article.slug).sort((a, b) => score(b) - score(a)).slice(0, count);
};
