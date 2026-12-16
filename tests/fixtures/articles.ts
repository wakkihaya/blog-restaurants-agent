// Sample guides (fictional venues) used only by tests. The site reads guides from Vercel Blob.
import { readFile, readdir } from 'node:fs/promises';
import type { Article } from '../../src/types/content.js';
import type { BlobOptions } from '../../src/build/articles.js';

const dir = new URL('./articles/', import.meta.url);

export const sampleArticles = async (): Promise<Article[]> =>
  Promise.all((await readdir(dir)).filter((f) => f.endsWith('.json')).map(async (f) => JSON.parse(await readFile(new URL(f, dir), 'utf8')) as Article));

/** Build option that serves the sample guides as if they were published to Blob. */
export const sampleBlob = async (plan: unknown = null): Promise<BlobOptions> => {
  const articles = await sampleArticles();
  return { env: { BLOB_READ_WRITE_TOKEN: 'test' }, makeStore: () => ({ load: async () => articles }), makePlanDoc: () => ({ read: async () => plan }), loadLunch: async () => [] };
};
