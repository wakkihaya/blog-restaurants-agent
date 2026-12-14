// Real place photos without storing them: pages link to /api/photo with a signed
// reference, and the route asks Google for a short-lived photo URL and redirects to it.
// Signing stops anyone else from spending our Places quota through the route.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const PHOTO_WIDTHS = [400, 800, 1200] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];
export const PHOTO_FALLBACK = '/assets/photo-fallback.svg';

const BASE = 'https://places.googleapis.com/v1';
const PLACE_ID = /^[A-Za-z0-9_-]{10,200}$/;
const PHOTO_NAME = /^places\/[A-Za-z0-9_-]{10,200}\/photos\/[A-Za-z0-9_-]{10,1200}$/;
const DAY = 'public, max-age=3600, s-maxage=86400';
const BRIEF = 'public, max-age=60, s-maxage=300';

export interface PhotoRef { googlePlaceId?: string; photoName?: string }
export interface PhotoSigner { src(ref: PhotoRef, width: number): string | null }
type Env = Record<string, string | undefined>;

const sign = (secret: string, place: string, name: string, width: number): string =>
  createHmac('sha256', `photo:${secret}`).update(`${place}\n${name}\n${width}`).digest('hex').slice(0, 16);

const isWidth = (w: number): w is PhotoWidth => (PHOTO_WIDTHS as readonly number[]).includes(w);

/** Builds signed /api/photo URLs at build time. Null without a secret, so pages use placeholders. */
export function photoSigner(secret: string | undefined): PhotoSigner | null {
  if (!secret) return null;
  return {
    src({ googlePlaceId: place, photoName: name = '' }, width) {
      if (!place || !PLACE_ID.test(place) || !isWidth(width)) return null;
      if (name && !(PHOTO_NAME.test(name) && name.startsWith(`places/${place}/`))) return null;
      const q = new URLSearchParams({ p: place, n: name, w: String(width), s: sign(secret, place, name, width) });
      return `/api/photo?${q}`;
    },
  };
}

/** Asks Google for a short-lived photo URL. Stored photo names expire; on a miss, the place is looked up again. */
export function photoResolver(key: string, fetchImpl: typeof fetch = fetch) {
  const headers = { 'X-Goog-Api-Key': key };
  const media = async (photoName: string, width: number): Promise<string | null> => {
    const res = await fetchImpl(`${BASE}/${photoName}/media?maxWidthPx=${width}&skipHttpRedirect=true`, { headers });
    if (!res.ok) return null;
    const uri = ((await res.json()) as { photoUri?: unknown }).photoUri;
    return typeof uri === 'string' && uri.startsWith('https://') ? uri : null;
  };
  const freshName = async (place: string): Promise<string | null> => {
    const res = await fetchImpl(`${BASE}/places/${place}`, { headers: { ...headers, 'X-Goog-FieldMask': 'photos' } });
    if (!res.ok) return null;
    const first = ((await res.json()) as { photos?: { name?: unknown }[] }).photos?.[0]?.name;
    return typeof first === 'string' && PHOTO_NAME.test(first) ? first : null;
  };
  return async (place: string, name: string, width: number): Promise<string | null> => {
    if (!PLACE_ID.test(place) || (name && !PHOTO_NAME.test(name))) return null;
    const uri = name ? await media(name, width) : null;
    if (uri) return uri;
    const fresh = await freshName(place);
    return fresh ? media(fresh, width) : null;
  };
}

/** HMAC over a label and fields; 16 hex chars. Shared by the photo and share-card routes. */
export const signFields = (secret: string, label: string, fields: readonly string[]): string =>
  createHmac('sha256', `${label}:${secret}`).update(fields.join('\n')).digest('hex').slice(0, 16);

export const sameSig = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export interface PhotoHandlerOptions { env?: Env; fetchImpl?: typeof fetch }

const redirect = (location: string, cache: string): Response =>
  new Response(null, { status: 302, headers: { location, 'cache-control': cache } });

export function createPhotoHandler({ env = process.env, fetchImpl = fetch }: PhotoHandlerOptions = {}): (req: Request) => Promise<Response> {
  return async (req) => {
    const secret = env.CRON_SECRET;
    const key = env.GOOGLE_MAPS_API_KEY;
    if (!secret || !key) return new Response('photos unavailable', { status: 503 });
    const q = new URL(req.url).searchParams;
    const place = q.get('p') ?? '';
    const name = q.get('n') ?? '';
    const width = Number(q.get('w'));
    const sig = q.get('s') ?? '';
    if (!PLACE_ID.test(place) || !isWidth(width) || (name && !PHOTO_NAME.test(name)) || !/^[a-f0-9]{16}$/.test(sig)) {
      return new Response('bad request', { status: 400 });
    }
    if (!timingSafeEqual(Buffer.from(sig), Buffer.from(sign(secret, place, name, width)))) return new Response('forbidden', { status: 403 });

    const resolve = photoResolver(key, fetchImpl);
    try {
      const uri = await resolve(place, name, width);
      return uri ? redirect(uri, DAY) : redirect(PHOTO_FALLBACK, BRIEF);
    } catch (err) {
      console.warn(`[photo] ${place}: ${err instanceof Error ? err.message : String(err)}`);
      return redirect(PHOTO_FALLBACK, BRIEF);
    }
  };
}
