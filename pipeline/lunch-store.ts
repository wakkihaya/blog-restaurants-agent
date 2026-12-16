// "Lunch in my city" posts on Vercel Blob: lunch-in-my-city/<slug>.json, read by the site build.
// Same store and credentials as the guides (BLOB_READ_WRITE_TOKEN or BLOB_STORE_ID, BLOB_ACCESS).
import * as blobSdk from '@vercel/blob';
import type { LunchCity } from '../src/lib/lunch.js';
import { assertSlug, blobAuth, hasBlobCredentials, listJsonPaths, readText, writeJson, type BlobSdk } from './store.js';
import type { Env } from './types.js';

export const LUNCH_PREFIX = 'lunch-in-my-city/';
export const lunchBlobPath = (slug: string): string => `${LUNCH_PREFIX}${assertSlug(slug)}.json`;

const authFrom = (env: Env) => blobAuth({ token: env.BLOB_READ_WRITE_TOKEN, storeId: env.BLOB_STORE_ID, access: env.BLOB_ACCESS || 'private' });

/** Every post in Blob, unvalidated. Empty when the build has no Blob credentials. */
export async function loadLunchBlobs(env: Env = process.env, sdk: BlobSdk = blobSdk as BlobSdk): Promise<unknown[]> {
  if (!hasBlobCredentials(env)) return [];
  const access = authFrom(env);
  const paths = await listJsonPaths(sdk, LUNCH_PREFIX, access);
  const texts = await Promise.all(paths.map((p) => readText(sdk, p, access)));
  return texts.filter((t): t is string => t !== null).map((t) => JSON.parse(t) as unknown);
}

/** Writes (or overwrites) one post. */
export function saveLunchBlob(city: LunchCity, env: Env = process.env, sdk: BlobSdk = blobSdk as BlobSdk): Promise<unknown> {
  return writeJson(sdk, lunchBlobPath(city.slug), city, authFrom(env));
}
