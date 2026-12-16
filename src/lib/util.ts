// Small, dependency-free helpers shared by templates and the build.
import type { Place } from '../types/content.js';

export const formatDate = (iso: string): string =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

export const img = (seed: string, w: number, h: number): string =>
  `https://picsum.photos/seed/${encodeURIComponent(seed)}/${w}/${h}`;

export const mapsSearchUrl = (place: Pick<Place, 'name' | 'address' | 'mapsUri'>): string =>
  place.mapsUri || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name} ${place.address}`)}`;

const trim = (n: number): string => n.toFixed(1).replace(/\.0$/, '');
export const compactNumber = (n: number): string =>
  n >= 999_950 ? `${trim(n / 1_000_000)}M` : n >= 1000 ? `${trim(n / 1000)}k` : String(n);

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Deterministic tilt per string so the collage looks hand-placed but stays stable between builds. */
export const tilt = (key: string, max = 2.2): number => {
  const hash = [...key].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return (((hash % 1000) / 1000) * 2 - 1) * max;
};

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** HTML-escape for the few places that build markup outside JSX (XML feeds, head tags). */
export const esc = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
