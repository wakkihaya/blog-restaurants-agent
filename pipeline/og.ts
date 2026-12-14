// /api/og: a designed share card per page. Pages link to a signed URL (so nobody can put
// their own words on our domain); the route fetches the place photo and renders a PNG.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { photoResolver, sameSig, signFields } from './photo.js';
import { shareCard, type CardContent } from '../src/og/card.js';

export interface CardSpec { title: string; eyebrow: string; chip?: string; place?: string; photoName?: string }
export interface CardSigner { src(spec: CardSpec): string }
type Env = Record<string, string | undefined>;

const LIMITS = { title: 110, eyebrow: 60, chip: 30 };
const clip = (s: string | undefined, n: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const fieldsOf = (s: CardSpec) => [clip(s.title, LIMITS.title), clip(s.eyebrow, LIMITS.eyebrow), clip(s.chip, LIMITS.chip), s.place ?? '', s.photoName ?? ''];

/** Signed /api/og URLs, built at build time. Null without a secret (pages then use the plain photo or icon). */
export function cardSigner(secret: string | undefined): CardSigner | null {
  if (!secret) return null;
  return {
    src(spec) {
      const [t, e, c, p, n] = fieldsOf(spec);
      const q = new URLSearchParams({ t, e, ...(c ? { c } : {}), ...(p ? { p } : {}), ...(n ? { n } : {}), s: signFields(secret, 'og', [t, e, c, p, n]) });
      return `/api/og?${q}`;
    },
  };
}

export type Renderer = (card: CardContent) => Promise<Response>;

const FONT_FILES: [name: string, weight: 400 | 500 | 600 | 700, file: string][] = [
  ['Baskerville', 700, 'libre-baskerville/files/libre-baskerville-latin-700-normal.woff'],
  ['BaskervilleExt', 700, 'libre-baskerville/files/libre-baskerville-latin-ext-700-normal.woff'],
  ['Mono', 500, 'jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff'],
  ['MonoExt', 500, 'jetbrains-mono/files/jetbrains-mono-latin-ext-500-normal.woff'],
  ['Hand', 600, 'caveat/files/caveat-latin-600-normal.woff'],
];

let fonts: Promise<{ name: string; data: Buffer; weight: 400 | 500 | 600 | 700; style: 'normal' }[]> | undefined;
const loadFonts = () => (fonts ??= Promise.all(FONT_FILES.map(async ([name, weight, file]) =>
  ({ name, weight, style: 'normal' as const, data: await readFile(join(process.cwd(), 'node_modules/@fontsource', file)) }))));

/** satori lays the card out as SVG, resvg turns it into a PNG. Imported lazily so tests and the build skip them. */
export const pngRenderer: Renderer = async (card) => {
  const [{ default: satori }, { Resvg }] = await Promise.all([import('satori'), import('@resvg/resvg-js')]);
  const svg = await satori(shareCard(card) as never, { width: 1200, height: 630, fonts: await loadFonts() });
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
  return new Response(new Uint8Array(png), { headers: { 'content-type': 'image/png' } });
};

export interface OgHandlerOptions { env?: Env; fetchImpl?: typeof fetch; render?: Renderer }

export function createOgHandler({ env = process.env, fetchImpl = fetch, render = pngRenderer }: OgHandlerOptions = {}): (req: Request) => Promise<Response> {
  return async (req) => {
    const secret = env.CRON_SECRET;
    if (!secret) return new Response('cards unavailable', { status: 503 });
    const q = new URL(req.url).searchParams;
    const spec: CardSpec = { title: q.get('t') ?? '', eyebrow: q.get('e') ?? '', chip: q.get('c') ?? undefined, place: q.get('p') ?? undefined, photoName: q.get('n') ?? undefined };
    const fields = fieldsOf(spec);
    if (!fields[0] || fields[0] !== (q.get('t') ?? '')) return new Response('bad request', { status: 400 });
    if (!sameSig(q.get('s') ?? '', signFields(secret, 'og', fields))) return new Response('forbidden', { status: 403 });

    let photo: string | null = null;
    if (spec.place && env.GOOGLE_MAPS_API_KEY) {
      try { photo = await photoResolver(env.GOOGLE_MAPS_API_KEY, fetchImpl)(spec.place, spec.photoName ?? '', 1200); }
      catch (err) { console.warn(`[og] photo for ${spec.place}: ${err instanceof Error ? err.message : String(err)}`); }
    }
    const host = new URL(env.SITE_URL ?? 'https://localeatery.food').host;
    let res: Response;
    try {
      res = await render({ title: fields[0], eyebrow: fields[1], chip: fields[2] || undefined, photo, domain: host });
    } catch (err) {
      // Never a broken preview: fall back to the plain photo, or the site icon.
      console.error(`[og] render failed: ${err instanceof Error ? err.message : String(err)}`);
      return new Response(null, { status: 302, headers: { location: photo ?? '/icon-512.png', 'cache-control': 'public, max-age=60, s-maxage=300' } });
    }
    const headers = new Headers(res.headers);
    // A card without its photo is cached briefly so the photo appears once Google answers again.
    headers.set('cache-control', photo || !spec.place ? 'public, max-age=3600, s-maxage=86400' : 'public, max-age=300, s-maxage=600');
    return new Response(res.body, { status: res.status, headers });
  };
}
