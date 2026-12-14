import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArticleStore, triggerDeploy, assertSlug, StoreError, type BlobSdk, type StoredArticle } from '../pipeline/store.js';

// In-memory stand-in for @vercel/blob (list/get/put/del), paging 2 at a time.
export function fakeBlob(): BlobSdk & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async list({ prefix, cursor }) {
      const all = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const blobs = all.slice(start, start + 2).map((pathname) => ({ pathname }));
      return { blobs, hasMore: start + 2 < all.length, cursor: String(start + 2) };
    },
    async get(path, opts) {
      assert.ok(opts.token && opts.access);
      return files.has(path) ? { stream: new Response(files.get(path)).body } : null;
    },
    async put(path, body, opts) {
      assert.equal(opts.allowOverwrite, true);
      assert.equal(opts.addRandomSuffix, false);
      files.set(path, body);
    },
    async del(path) { files.delete(path); },
  };
}

const art = (slug: string, extra: Partial<StoredArticle> = {}): StoredArticle => ({ slug, district: 'mission-district', scenario: 'rainy-day', ...extra });

test('store needs a token and a valid access mode', () => {
  assert.throws(() => createArticleStore({}), /BLOB_READ_WRITE_TOKEN nor BLOB_STORE_ID/);
  assert.throws(() => createArticleStore({ token: 't', access: 'open' }), /private.*public/);
});

test('slugs are restricted to safe path characters', () => {
  assert.equal(assertSlug('a-b-1'), 'a-b-1');
  for (const bad of ['../x', 'A', '', undefined, 'a/b'] as const) assert.throws(() => assertSlug(bad), StoreError);
});

test('save, load across pages, read, publish and discard', async () => {
  const sdk = fakeBlob();
  const store = createArticleStore({ token: 't', sdk });
  for (const s of ['a', 'b', 'c']) await store.save('pending', art(s));
  assert.deepEqual((await store.load('pending')).map((a) => a.slug), ['a', 'b', 'c']);
  assert.equal((await store.read('pending', 'b'))?.slug, 'b');
  assert.equal(await store.read('published', 'b'), null);

  const pub = await store.publish('b', { today: '2026-12-13' });
  assert.equal(pub.status, 'published');
  assert.equal(pub.publishedAt, '2026-12-13');
  assert.deepEqual((await store.load('published')).map((a) => a.slug), ['b']);
  assert.deepEqual((await store.load('pending')).map((a) => a.slug), ['a', 'c']);
  await assert.rejects(store.publish('zzz'), /no pending draft/);

  await store.discard('pending', 'a');
  assert.deepEqual((await store.load('pending')).map((a) => a.slug), ['c']);
});

test('deploy hook: skipped without URL, only api.vercel.com, errors on failure', async () => {
  assert.deepEqual(await triggerDeploy(undefined), { triggered: false, reason: 'VERCEL_DEPLOY_HOOK_URL is not set' });
  await assert.rejects(triggerDeploy('https://evil.example/hook'), /api\.vercel\.com/);
  const calls: (string | undefined)[] = [];
  const ok = await triggerDeploy('https://api.vercel.com/v1/integrations/deploy/x/y', { fetchImpl: async (_, o) => { calls.push(o?.method); return new Response('{}'); } });
  assert.deepEqual([ok.triggered, calls], [true, ['POST']]);
  await assert.rejects(triggerDeploy('https://api.vercel.com/x', { fetchImpl: async () => new Response('', { status: 500 }) }), /HTTP 500/);
});

test('OIDC auth: a store id alone is enough and is passed instead of a token', async () => {
  const seen: unknown[] = [];
  const sdk = { ...fakeBlob(), async list(opts: { storeId?: string; token?: string }) { seen.push(opts); return { blobs: [], hasMore: false }; } };
  const store = createArticleStore({ storeId: 'store_123', sdk: sdk as never });
  await store.load('published');
  assert.deepEqual(seen.map((o) => [(o as { storeId?: string }).storeId, (o as { token?: string }).token]), [['store_123', undefined]]);
});

test('blob setup helpers report credential presence and setting names only', async () => {
  const { hasBlobCredentials, blobEnvSeen } = await import('../pipeline/store.js');
  assert.equal(hasBlobCredentials({}), false);
  assert.equal(hasBlobCredentials({ BLOB_STORE_ID: 's' }), true);
  assert.deepEqual(blobEnvSeen({ BLOB_STORE_ID: 'secret-ish', VERCEL_OIDC_TOKEN: 'x', OTHER: 'y' }), ['BLOB_STORE_ID', 'VERCEL_OIDC_TOKEN']);
});
