import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPhotoHandler, photoSigner, PHOTO_WIDTHS } from '../pipeline/photo.js';

const PLACE = 'ChIJ0123456789abcdef';
const NAME = `places/${PLACE}/photos/AXCi2Q7abcdefghijklmnop`;
const signer = photoSigner('secret')!;
const url = (path: string) => new Request(`https://localeatery.food${path}`);

test('photo URLs are signed and only accept known widths', () => {
  const src = signer.src({ googlePlaceId: PLACE, photoName: NAME }, 800)!;
  assert.match(src, /^\/api\/photo\?p=ChIJ0123456789abcdef&n=places%2F.+&w=800&s=[a-f0-9]{16}$/);
  assert.equal(signer.src({ googlePlaceId: PLACE, photoName: NAME }, 801), null);
  assert.equal(signer.src({ photoName: NAME }, 800), null, 'no place id, no photo');
  assert.equal(photoSigner(undefined), null, 'no secret: callers fall back to placeholders');
  assert.deepEqual([...PHOTO_WIDTHS], [400, 800, 1200]);
});

test('the photo route redirects to the Google photo, cached a day', async () => {
  const calls: string[] = [];
  const handler = createPhotoHandler({
    env: { CRON_SECRET: 'secret', GOOGLE_MAPS_API_KEY: 'k' },
    fetchImpl: async (u, init) => {
      calls.push(String(u));
      assert.equal((init?.headers as Record<string, string>)['X-Goog-Api-Key'], 'k');
      return Response.json({ photoUri: 'https://lh3.googleusercontent.com/abc' });
    },
  });
  const res = await handler(url(signer.src({ googlePlaceId: PLACE, photoName: NAME }, 800)!));
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://lh3.googleusercontent.com/abc');
  assert.match(res.headers.get('cache-control')!, /s-maxage=86400/);
  assert.deepEqual(calls, [`https://places.googleapis.com/v1/${NAME}/media?maxWidthPx=800&skipHttpRedirect=true`]);
});

test('an expired photo name is refreshed from the place', async () => {
  const fresh = `places/${PLACE}/photos/FRESHabcdefghijklmnop`;
  const calls: string[] = [];
  const handler = createPhotoHandler({
    env: { CRON_SECRET: 'secret', GOOGLE_MAPS_API_KEY: 'k' },
    fetchImpl: async (u) => {
      const s = String(u); calls.push(s);
      if (s.includes('/AXCi2Q7')) return new Response('gone', { status: 404 });
      if (s.endsWith(`/places/${PLACE}`)) return Response.json({ photos: [{ name: fresh }] });
      return Response.json({ photoUri: 'https://lh3.googleusercontent.com/fresh' });
    },
  });
  const res = await handler(url(signer.src({ googlePlaceId: PLACE, photoName: NAME }, 400)!));
  assert.equal(res.headers.get('location'), 'https://lh3.googleusercontent.com/fresh');
  assert.equal(calls.length, 3);
});

test('bad signatures, tampered names and failures never call Google with someone else\'s input', async () => {
  let calls = 0;
  const fail = createPhotoHandler({ env: { CRON_SECRET: 'secret', GOOGLE_MAPS_API_KEY: 'k' }, fetchImpl: async () => { calls++; return new Response('x', { status: 500 }); } });
  const good = signer.src({ googlePlaceId: PLACE, photoName: NAME }, 800)!;
  assert.equal((await fail(url(good.replace(/s=[a-f0-9]+/, 's=0000000000000000')))).status, 403);
  assert.equal((await fail(url(good.replace('w=800', 'w=1200')))).status, 403);
  assert.equal((await fail(url('/api/photo'))).status, 400);
  assert.equal(calls, 0);
  const res = await fail(url(good));
  assert.equal(res.status, 302, 'a Google failure falls back to a placeholder, briefly cached');
  assert.equal(res.headers.get('location'), '/assets/photo-fallback.svg');
  assert.match(res.headers.get('cache-control')!, /s-maxage=300/);
  const unset = createPhotoHandler({ env: {}, fetchImpl: async () => { throw new Error('no'); } });
  assert.equal((await unset(url(good))).status, 503);
});
