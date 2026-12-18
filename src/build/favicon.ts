// Brand mark + favicon set, drawn from one geometry so the SVG and the raster icons always match.
// Mark (64-unit grid): kraft rounded tile, cream "L" stroke (Local), red dot (the place).
// Raster icons are rendered here with 4x4 supersampling and encoded as PNG, so no image tooling is needed.
import { deflateSync } from 'node:zlib';

type Rgb = readonly [number, number, number];

const UNITS = 64;
const TILE = { radius: 16, color: [0xb5, 0x85, 0x4b] as Rgb };
const L_STROKE = { points: [[18, 14], [18, 46], [38, 46]] as const, width: 8, color: [0xfa, 0xfa, 0xf5] as Rgb };
const DOT = { cx: 46, cy: 20, r: 7, color: [0xd9, 0x4f, 0x4f] as Rgb };
const SAMPLES = 4;

const hex = ([r, g, b]: Rgb): string => `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const lPath = L_STROKE.points.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');

export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${UNITS} ${UNITS}">`
  + `<rect width="${UNITS}" height="${UNITS}" rx="${TILE.radius}" fill="${hex(TILE.color)}"/>`
  + `<path d="${lPath}" fill="none" stroke="${hex(L_STROKE.color)}" stroke-width="${L_STROKE.width}" stroke-linecap="round" stroke-linejoin="round"/>`
  + `<circle cx="${DOT.cx}" cy="${DOT.cy}" r="${DOT.r}" fill="${hex(DOT.color)}"/></svg>`;

export const WEB_MANIFEST = (name: string): string => JSON.stringify({
  name,
  short_name: name,
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
  theme_color: hex(TILE.color),
  background_color: '#F5F0E8',
  display: 'browser',
}, null, 2);

// --- geometry (all in 64-unit space) ---
function inRoundedTile(x: number, y: number): boolean {
  const r = TILE.radius;
  const cx = Math.min(Math.max(x, r), UNITS - r);
  const cy = Math.min(Math.max(y, r), UNITS - r);
  return x >= 0 && y >= 0 && x <= UNITS && y <= UNITS && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function distToSegment(x: number, y: number, [ax, ay]: readonly number[], [bx, by]: readonly number[]): number {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function inStroke(x: number, y: number): boolean {
  const [p0, p1, p2] = L_STROKE.points;
  return Math.min(distToSegment(x, y, p0, p1), distToSegment(x, y, p1, p2)) <= L_STROKE.width / 2;
}

const inDot = (x: number, y: number): boolean => (x - DOT.cx) ** 2 + (y - DOT.cy) ** 2 <= DOT.r ** 2;

// Colour of one sample point, or null when it is outside the tile (transparent).
function sample(x: number, y: number, fullBleed: boolean): Rgb | null {
  if (!fullBleed && !inRoundedTile(x, y)) return null;
  if (inDot(x, y)) return DOT.color;
  if (inStroke(x, y)) return L_STROKE.color;
  return TILE.color;
}

function renderRgba(size: number, fullBleed: boolean): Buffer {
  const scale = UNITS / size;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, hits = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const c = sample((px + (sx + 0.5) / SAMPLES) * scale, (py + (sy + 0.5) / SAMPLES) * scale, fullBleed);
          if (c) { r += c[0]; g += c[1]; b += c[2]; hits++; }
        }
      }
      const i = (py * size + px) * 4;
      if (hits) { out[i] = Math.round(r / hits); out[i + 1] = Math.round(g / hits); out[i + 2] = Math.round(b / hits); }
      out[i + 3] = Math.round((hits / (SAMPLES * SAMPLES)) * 255);
    }
  }
  return out;
}

// --- PNG encoding ---
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size: number, rgba: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit, RGBA, deflate, no filter method, no interlace
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export interface IconOptions {
  /** Fill the whole square (apple-touch-icon: iOS rounds the corners itself). */
  fullBleed?: boolean;
}

export function renderIconPng(size: number, { fullBleed = false }: IconOptions = {}): Buffer {
  if (!Number.isInteger(size) || size < 1 || size > 1024) throw new RangeError(`icon size must be 1-1024, got ${size}`);
  return encodePng(size, renderRgba(size, fullBleed));
}

// ICO with PNG-compressed images (supported by every current browser).
export function renderFaviconIco(sizes: readonly number[] = [16, 32, 48]): Buffer {
  const images = sizes.map((s) => renderIconPng(s));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    header.writeUInt8(s >= 256 ? 0 : s, e);
    header.writeUInt8(s >= 256 ? 0 : s, e + 1);
    header.writeUInt16LE(1, e + 4); // colour planes
    header.writeUInt16LE(32, e + 6); // bits per pixel
    header.writeUInt32LE(images[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += images[i].length;
  });
  return Buffer.concat([header, ...images]);
}

/** "Featured on Local Eatery" badge that featured places can put on their own sites (see pipeline/outreach.ts). */
export const FEATURED_BADGE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 60" width="180" height="60" role="img" aria-label="Featured on Local Eatery">`
  + `<rect x="1" y="1" width="178" height="58" rx="10" fill="#F5F0E8" stroke="${hex(TILE.color)}" stroke-width="2"/>`
  + `<rect x="10" y="12" width="36" height="36" rx="9" fill="${hex(TILE.color)}"/>`
  + `<path d="M21 20v18h12" fill="none" stroke="${hex(L_STROKE.color)}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`
  + `<circle cx="38" cy="22" r="4" fill="${hex(DOT.color)}"/>`
  + `<text x="56" y="26" font-family="Georgia, 'Times New Roman', serif" font-size="11" fill="#6B5B45" letter-spacing=".08em">FEATURED ON</text>`
  + `<text x="56" y="44" font-family="Georgia, 'Times New Roman', serif" font-size="17" font-weight="700" fill="#2B2118">Local Eatery</text></svg>`;
