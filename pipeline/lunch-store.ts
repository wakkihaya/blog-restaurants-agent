// "Lunch in my city" posts on Vercel Blob, stored with the other guides:
//   articles/published/lunch-in-my-city-<slug>.json   { kind: 'lunch-in-my-city', ... }
// Readers of articles/published/ tell them apart from Maps guides by `kind` (see isLunchPost).
// Posts first went to lunch-in-my-city/<slug>.json; that legacy location is still read (the new copy
// wins) and each legacy copy is deleted when its post is saved again, so moving them causes no downtime.
// Same store and credentials as the guides (BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID, BLOB_ACCESS).
import * as blobSdk from '@vercel/blob';
import type { LunchCity } from '../src/lib/lunch.js';
import { PREFIX, assertSlug, blobAuth, hasBlobCredentials, listJsonPaths, readText, writeJson, type BlobSdk } from './store.js';
import type { Env } from './types.js';

export const LUNCH_KIND = 'lunch-in-my-city';
export const LUNCH_PREFIX = `${PREFIX.published}${LUNCH_KIND}-`;
export const LEGACY_LUNCH_PREFIX = 'lunch-in-my-city/';

export const lunchBlobPath = (slug: string): string => `${LUNCH_PREFIX}${assertSlug(slug)}.json`;
export const legacyLunchBlobPath = (slug: string): string => `${LEGACY_LUNCH_PREFIX}${assertSlug(slug)}.json`;

/** True for a lunch post found among the guides in articles/published/. */
export const isLunchPost = (item: unknown): boolean =>
  typeof item === 'object' && item !== null && (item as { kind?: unknown }).kind === LUNCH_KIND;

const authFrom = (env: Env) => blobAuth({ token: env.BLOB_READ_WRITE_TOKEN, storeId: env.BLOB_STORE_ID, access: env.BLOB_ACCESS || 'private' });

async function readAll(sdk: BlobSdk, prefix: string, access: ReturnType<typeof authFrom>): Promise<unknown[]> {
  const paths = await listJsonPaths(sdk, prefix, access);
  const texts = await Promise.all(paths.map((p) => readText(sdk, p, access)));
  return texts.filter((t): t is string => t !== null).map((t) => JSON.parse(t) as unknown);
}

/** Every post in Blob, unvalidated, one per slug (articles/ wins over the legacy copy). Empty without Blob credentials. */
export async function loadLunchBlobs(env: Env = process.env, sdk: BlobSdk = blobSdk as BlobSdk): Promise<unknown[]> {
  if (!hasBlobCredentials(env)) return [];
  const access = authFrom(env);
  const [current, legacy] = await Promise.all([readAll(sdk, LUNCH_PREFIX, access), readAll(sdk, LEGACY_LUNCH_PREFIX, access)]);
  const bySlug = new Map<string, unknown>();
  for (const item of [...legacy, ...current]) bySlug.set(String((item as { slug?: unknown })?.slug), item);
  return [...bySlug.values()];
}

/** Removes one post, and its legacy copy, from Blob. */
export async function deleteLunchBlob(slug: string, env: Env = process.env, sdk: BlobSdk = blobSdk as BlobSdk): Promise<void> {
  const { auth } = authFrom(env);
  await sdk.del(lunchBlobPath(slug), auth);
  await sdk.del(legacyLunchBlobPath(slug), auth);
}

/** Writes (or overwrites) one post under articles/published/, then removes its legacy copy. */
export async function saveLunchBlob(city: LunchCity, env: Env = process.env, sdk: BlobSdk = blobSdk as BlobSdk): Promise<unknown> {
  const access = authFrom(env);
  const result = await writeJson(sdk, lunchBlobPath(city.slug), { ...city, kind: LUNCH_KIND }, access);
  await sdk.del(legacyLunchBlobPath(city.slug), access.auth);
  return result;
}
