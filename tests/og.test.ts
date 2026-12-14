import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardSigner, createOgHandler, type Renderer } from '../pipeline/og.js';
import { shareCard, titleSize } from '../src/og/card.js';
import type { CardContent } from '../src/og/card.js';

const signer = cardSigner('secret')!;
const req = (path: string) => new Request(`https://localeatery.food${path}`);
const spec = { title: 'Late-Night Food in North Beach, San Francisco', eyebrow: 'North Beach · San Francisco', chip: 'After 10pm', place: 'ChIJ0123456789abcdef', photoName: 'places/ChIJ0123456789abcdef/photos/PHOTOabcdefghij' };

function fakeRender() {
  const seen: CardContent[] = [];
  const render: Renderer = async (card) => { seen.push(card); return new Response('png', { headers: { 'content-type': 'image/png' } }); };
  return { seen, render };
}

test('card URLs are signed over every field; no secret means no cards', () => {
  const src = signer.src(spec);
  assert.match(src, /^\/api\/og\?t=Late-Night.+&s=[a-f0-9]{16}$/);
  assert.equal(cardSigner(undefined), null);
  assert.equal(signer.src({ ...spec, title: 'x'.repeat(300) }).length < 400, true, 'title is clipped');
});

test('the card route renders the guide with its place photo, cached a day', async () => {
  const { seen, render } = fakeRender();
  const handler = createOgHandler({
    env: { CRON_SECRET: 'secret', GOOGLE_MAPS_API_KEY: 'k' }, render,
    fetchImpl: async () => Response.json({ photoUri: 'https://lh3.googleusercontent.com/p' }),
  });
  const res = await handler(req(signer.src(spec)));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'image/png');
  assert.match(res.headers.get('cache-control')!, /s-maxage=86400/);
  assert.deepEqual(seen[0], { title: spec.title, eyebrow: spec.eyebrow, chip: 'After 10pm', photo: 'https://lh3.googleusercontent.com/p', domain: 'localeatery.food' });
});

test('a missing photo still renders, cached briefly so the photo can appear later', async () => {
  const { seen, render } = fakeRender();
  const handler = createOgHandler({ env: { CRON_SECRET: 'secret', GOOGLE_MAPS_API_KEY: 'k' }, render, fetchImpl: async () => new Response('x', { status: 500 }) });
  const res = await handler(req(signer.src(spec)));
  assert.equal(seen[0].photo, null);
  assert.match(res.headers.get('cache-control')!, /s-maxage=600/);
});

test('tampered text or missing signature is refused without rendering', async () => {
  const { seen, render } = fakeRender();
  const handler = createOgHandler({ env: { CRON_SECRET: 'secret' }, render });
  assert.equal((await handler(req(signer.src(spec).replace('North', 'Evil')))).status, 403);
  assert.equal((await handler(req('/api/og?t=hi&e=x'))).status, 403);
  assert.equal((await handler(req('/api/og'))).status, 400);
  assert.equal((await createOgHandler({ env: {}, render })(req(signer.src(spec)))).status, 503);
  assert.equal(seen.length, 0);
});

test('card layout: long titles shrink, text-only cards use the full width', () => {
  assert.ok(titleSize('Short', false) > titleSize('A much longer guide title that runs onto a third line', false));
  const withPhoto = JSON.stringify(shareCard({ title: 't', eyebrow: 'e', photo: 'https://p', domain: 'd' }));
  const plain = JSON.stringify(shareCard({ title: 't', eyebrow: 'e', domain: 'd' }));
  assert.ok(withPhoto.includes('"src":"https://p"') && withPhoto.includes('"width":640'));
  assert.ok(!plain.includes('"type":"img"') && plain.includes('"width":1080'));
});

test('with a secret, every page shares a designed card on the site domain', async () => {
  const { readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { build } = await import('../src/build.js');
  const { sampleBlob } = await import('./fixtures/articles.js');
  const blob = await sampleBlob();
  const out = join(tmpdir(), `le-og-${process.pid}`);
  try {
    await build({ outDir: out, blob: { ...blob, env: { ...blob.env, CRON_SECRET: 'secret' } } });
    const og = async (page: string) => (await readFile(join(out, page), 'utf8')).match(/<meta property="og:image" content="([^"]+)"/)?.[1] ?? '';
    const guide = await og('guides/mile-end-rainy-day-cafes/index.html');
    assert.match(guide, /^https:\/\/localeatery\.food\/api\/og\?t=/);
    assert.equal(new URL(guide.replaceAll('&amp;', '&')).searchParams.get('e'), 'Mile End · Montréal', 'eyebrow names the neighbourhood and city');
    assert.match(await og('index.html'), /\/api\/og\?/);
    assert.match(await og('city/montreal/index.html'), /\/api\/og\?/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('if drawing the card fails, the route falls back to the plain photo', async () => {
  const handler = createOgHandler({
    env: { CRON_SECRET: 'secret', GOOGLE_MAPS_API_KEY: 'k' },
    fetchImpl: async () => Response.json({ photoUri: 'https://lh3.googleusercontent.com/p' }),
    render: async () => { throw new Error('wasm missing'); },
  });
  const res = await handler(req(signer.src(spec)));
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), 'https://lh3.googleusercontent.com/p');
});
