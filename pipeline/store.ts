// Article storage on Vercel Blob, so publishing needs no GitHub access.
//
//   articles/published/<slug>.json  read by the site build
//   articles/pending/<slug>.json    drafts waiting for review (only when AUTO_PUBLISH=0)
//
// Env: BLOB_READ_WRITE_TOKEN  added automatically when a Blob store is connected to the Vercel project
//      BLOB_ACCESS            'private' (default) or 'public'; must match the store's access setting
import * as blobSdk from '@vercel/blob';
import { isRecord, type Env, type FetchLike } from './types.js';

export type ArticleState = 'pending' | 'published';
export type BlobAccess = 'private' | 'public';

export const PREFIX: Readonly<Record<ArticleState, string>> = Object.freeze({ pending: 'articles/pending/', published: 'articles/published/' });
const SLUG = /^[a-z0-9-]{1,120}$/;

/** The fields the store and its callers rely on; the rest of the article passes through untouched. */
export interface StoredArticle {
  slug: string;
  district: string;
  scenario: string;
  occasion?: string;
  title?: string;
  status?: string;
  publishedAt?: string;
  updatedAt?: string;
  places?: ReadonlyArray<{ name?: string }>;
}

/** The subset of @vercel/blob the store uses, so tests can pass an in-memory stand-in. */
export interface BlobSdk {
  list(options: { token?: string; storeId?: string; prefix: string; cursor?: string; limit: number }): Promise<{ blobs: { pathname: string }[]; hasMore: boolean; cursor?: string }>;
  get(pathname: string, options: { token?: string; storeId?: string; access: BlobAccess; useCache: boolean }): Promise<{ stream?: ReadableStream<Uint8Array> | null } | null>;
  put(pathname: string, body: string, options: { token?: string; storeId?: string; access: BlobAccess; contentType: string; addRandomSuffix: boolean; allowOverwrite: boolean }): Promise<unknown>;
  del(pathname: string, options: { token?: string; storeId?: string }): Promise<void>;
}

export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StoreError';
  }
}

export function assertSlug(slug: string | undefined | null): string {
  if (!slug || !SLUG.test(slug)) throw new StoreError(`invalid slug "${slug}"`);
  return slug;
}

const pathFor = (state: string, slug: string | undefined | null): string => {
  if (!Object.hasOwn(PREFIX, state)) throw new StoreError(`unknown state "${state}"`);
  return `${PREFIX[state as ArticleState]}${assertSlug(slug)}.json`;
};

// Blob content is JSON this store wrote; a non-object means the blob is corrupt.
function asArticle<T extends StoredArticle>(value: unknown, pathname: string): T {
  if (!isRecord(value)) throw new StoreError(`${pathname} does not contain a JSON object`);
  return value as unknown as T;
}

export interface ArticleStore<T extends StoredArticle = StoredArticle> {
  load(state: ArticleState): Promise<T[]>;
  read(state: ArticleState, slug: string): Promise<T | null>;
  save(state: ArticleState, article: T): Promise<unknown>;
  publish(slug: string, options?: { today?: string }): Promise<T>;
  discard(state: ArticleState, slug: string): Promise<void>;
}

export interface ArticleStoreOptions {
  /** Read-write token (BLOB_READ_WRITE_TOKEN). */
  token?: string;
  /** Store id for Vercel OIDC auth (BLOB_STORE_ID); the SDK reads VERCEL_OIDC_TOKEN itself. */
  storeId?: string;
  access?: string;
  sdk?: BlobSdk;
}

export interface BlobAuth { auth: { token?: string; storeId?: string }; mode: BlobAccess }

export function blobAuth({ token, storeId, access = 'private' }: ArticleStoreOptions): BlobAuth {
  if (!token && !storeId) throw new StoreError(BLOB_MISSING);
  if (access !== 'private' && access !== 'public') throw new StoreError(`BLOB_ACCESS must be "private" or "public", got "${access}"`);
  // Newer Vercel projects connect stores with OIDC (BLOB_STORE_ID); older ones with a token.
  return { auth: token ? { token } : { storeId }, mode: access };
}

export async function readText(sdk: BlobSdk, pathname: string, { auth, mode }: BlobAuth): Promise<string | null> {
  const res = await sdk.get(pathname, { ...auth, access: mode, useCache: false });
  return res?.stream ? new Response(res.stream).text() : null;
}

export const writeJson = (sdk: BlobSdk, pathname: string, value: unknown, { auth, mode }: BlobAuth): Promise<unknown> =>
  sdk.put(pathname, `${JSON.stringify(value, null, 2)}\n`, { ...auth, access: mode, contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true });

/** Every .json pathname under a prefix, following list pages. */
export async function listJsonPaths(sdk: BlobSdk, prefix: string, { auth }: BlobAuth): Promise<string[]> {
  const paths: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await sdk.list({ ...auth, prefix, cursor, limit: 1000 });
    paths.push(...page.blobs.map((b) => b.pathname).filter((p) => p.endsWith('.json')));
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return paths;
}

export function createArticleStore<T extends StoredArticle = StoredArticle>({ sdk = blobSdk as BlobSdk, ...options }: ArticleStoreOptions = {}): ArticleStore<T> {
  const access = blobAuth(options);
  const { auth } = access;

  const listPaths = (prefix: string): Promise<string[]> => listJsonPaths(sdk, prefix, access);

  async function read(pathname: string): Promise<T | null> {
    const text = await readText(sdk, pathname, access);
    return text === null ? null : asArticle<T>(JSON.parse(text), pathname);
  }

  const write = (pathname: string, article: T): Promise<unknown> => writeJson(sdk, pathname, article, access);

  return {
    async load(state) {
      const paths = await listPaths(PREFIX[state]);
      return (await Promise.all(paths.map(read))).filter((a): a is Awaited<T> => a !== null);
    },
    read: (state, slug) => read(pathFor(state, slug)),
    save: (state, article) => write(pathFor(state, article.slug), article),

    // Moves a reviewed draft to published: writes the new copy first, then removes the pending one.
    async publish(slug, { today = new Date().toISOString().slice(0, 10) } = {}) {
      const draft = await read(pathFor('pending', slug));
      if (!draft) throw new StoreError(`no pending draft "${slug}"`);
      const article: T = { ...draft, status: 'published', publishedAt: today, updatedAt: today };
      await write(pathFor('published', slug), article);
      await sdk.del(pathFor('pending', slug), auth);
      return article;
    },
    discard: (state, slug) => sdk.del(pathFor(state, slug), auth),
  };
}

/** One JSON document in Blob (the editorial plan). read() is null when the document does not exist yet. */
export interface JsonDoc {
  read(): Promise<unknown>;
  write(value: unknown): Promise<unknown>;
}

export function createJsonDoc(pathname: string, { sdk = blobSdk as BlobSdk, ...options }: ArticleStoreOptions = {}): JsonDoc {
  const access = blobAuth(options);
  return {
    async read() {
      const text = await readText(sdk, pathname, access);
      return text === null ? null : JSON.parse(text);
    },
    write: (value) => writeJson(sdk, pathname, value, access),
  };
}

export const PLAN_PATH = 'planner/state.json';

export const planDocFromEnv = (env: Env = process.env): JsonDoc =>
  createJsonDoc(PLAN_PATH, { token: env.BLOB_READ_WRITE_TOKEN, storeId: env.BLOB_STORE_ID, access: env.BLOB_ACCESS || 'private' });

export const BLOB_MISSING = 'No Blob store credentials: neither BLOB_READ_WRITE_TOKEN nor BLOB_STORE_ID is set. Connect the Blob store to this project for Production, then redeploy';

export const hasBlobCredentials = (env: Env): boolean => Boolean(env.BLOB_READ_WRITE_TOKEN || env.BLOB_STORE_ID);

/** Names (never values) of Blob-related settings the runtime can see, for diagnosing setup. */
export const blobEnvSeen = (env: Env): string[] =>
  Object.keys(env).filter((k) => /BLOB|OIDC/.test(k)).sort();

export const storeFromEnv = (env: Env = process.env): ArticleStore =>
  createArticleStore({ token: env.BLOB_READ_WRITE_TOKEN, storeId: env.BLOB_STORE_ID, access: env.BLOB_ACCESS || 'private' });

export type DeployResult = { triggered: true } | { triggered: false; reason: string };

// Vercel Deploy Hook: rebuilds production so the build picks up newly published articles.
export async function triggerDeploy(hookUrl: string | undefined, { fetchImpl = fetch }: { fetchImpl?: FetchLike } = {}): Promise<DeployResult> {
  if (!hookUrl) return { triggered: false, reason: 'VERCEL_DEPLOY_HOOK_URL is not set' };
  if (!hookUrl.startsWith('https://api.vercel.com/')) throw new StoreError('VERCEL_DEPLOY_HOOK_URL must start with https://api.vercel.com/');
  const res = await fetchImpl(hookUrl, { method: 'POST' });
  if (!res.ok) throw new StoreError(`deploy hook failed with HTTP ${res.status}`);
  return { triggered: true };
}
