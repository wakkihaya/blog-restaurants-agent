import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { LOGO_SVG, renderIconPng, renderFaviconIco, WEB_MANIFEST } from '../src/build/favicon.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Decode the single IDAT chunk our encoder writes back into RGBA rows.
function decode(png: Buffer): { width: number; height: number; pixel: (x: number, y: number) => number[] } {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const idatLength = png.readUInt32BE(33);
  const raw = inflateSync(png.subarray(41, 41 + idatLength));
  const stride = width * 4 + 1;
  return { width, height, pixel: (x, y) => [...raw.subarray(y * stride + 1 + x * 4, y * stride + 1 + x * 4 + 4)] };
}

test('renderIconPng writes a valid RGBA PNG of the requested size', () => {
  const png = renderIconPng(32);
  assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE);
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR');
  const { width, height } = decode(png);
  assert.equal(width, 32);
  assert.equal(height, 32);
});

test('icon pixels match the brand mark: kraft tile, transparent rounded corners, red dot', () => {
  const { pixel } = decode(renderIconPng(64));
  assert.equal(pixel(0, 0)[3], 0, 'rounded corner is transparent');
  assert.deepEqual(pixel(56, 56), [0xb5, 0x85, 0x4b, 255], 'tile is kraft');
  assert.deepEqual(pixel(46, 20), [0xd9, 0x4f, 0x4f, 255], 'dot is red');
  assert.deepEqual(pixel(18, 30), [0xfa, 0xfa, 0xf5, 255], 'L stroke is cream');
});

test('full-bleed icons (apple-touch) have no transparent corners', () => {
  const { pixel } = decode(renderIconPng(180, { fullBleed: true }));
  assert.equal(pixel(0, 0)[3], 255);
});

test('renderFaviconIco packs 16, 32 and 48 px PNG images', () => {
  const ico = renderFaviconIco();
  assert.equal(ico.readUInt16LE(0), 0, 'reserved');
  assert.equal(ico.readUInt16LE(2), 1, 'type = icon');
  assert.equal(ico.readUInt16LE(4), 3, 'image count');
  const sizes = [0, 1, 2].map((i) => ico.readUInt8(6 + i * 16));
  assert.deepEqual(sizes, [16, 32, 48]);
  const firstOffset = ico.readUInt32LE(6 + 12);
  assert.deepEqual(ico.subarray(firstOffset, firstOffset + 8), PNG_SIGNATURE);
});

test('LOGO_SVG and the manifest describe the same mark', () => {
  assert.match(LOGO_SVG, /^<svg /);
  assert.match(LOGO_SVG, /#B5854B/);
  const manifest = JSON.parse(WEB_MANIFEST('Local Eatery'));
  assert.equal(manifest.name, 'Local Eatery');
  assert.deepEqual(manifest.icons.map((i: { sizes: string }) => i.sizes), ['192x192', '512x512']);
});
