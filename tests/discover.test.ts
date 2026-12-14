import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSummaryByCitation, circleFor, inBounds, fillQuery, discoverWithMcp, discover } from '../pipeline/discover.js';
import type { Bounds, LatLng, ToolCaller } from '../pipeline/types.js';

const bounds: Bounds = { low: { latitude: 45.5, longitude: -73.61 }, high: { latitude: 45.53, longitude: -73.59 } };
const at = (lat: number, lng: number): LatLng => ({ latitude: lat, longitude: lng });

test('summary is split into per-place notes by citation, citations and bold stripped', () => {
  const notes = splitSummaryByCitation('**Alpha** [0] is cozy. Beta [1] and Gamma [2] have outlets.\nAlpha [0] stays open late. Ghost [7] is ignored.', 3);
  assert.deepEqual(notes[0], ['Alpha is cozy.', 'Alpha stays open late.']);
  assert.deepEqual(notes[1], ['Beta and Gamma have outlets.']);
  assert.deepEqual(notes[2], ['Beta and Gamma have outlets.']);
});

test('handles escaped citations and empty summaries', () => {
  assert.deepEqual(splitSummaryByCitation('Delta \\[0\\] has wifi.', 1), [['Delta has wifi.']]);
  assert.deepEqual(splitSummaryByCitation(undefined, 2), [[], []]);
});

test('geo helpers', () => {
  const c = circleFor(bounds);
  assert.ok(Math.abs(c.center.latitude - 45.515) < 1e-9);
  assert.ok(c.radius_meters > 1000 && c.radius_meters < 2500);
  assert.ok(inBounds(at(45.52, -73.6), bounds));
  assert.ok(!inBounds(at(45.6, -73.6), bounds));
  assert.equal(fillQuery('cafes in {district}, {city}', { name: 'Mile End', city: 'Montréal' }), 'cafes in Mile End, Montréal');
});

test('discoverWithMcp sends search_places args, merges repeats and drops out-of-bounds places', async () => {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const mcp: ToolCaller = {
    callTool: async (name, args) => {
      calls.push({ name, args });
      return { summary: 'A [0] is cozy. Far [1] is elsewhere.', places: [{ id: 'a', location: at(45.52, -73.6) }, { id: 'far', location: at(46, -73) }] };
    },
  };
  const found = await discoverWithMcp({ mcp, queries: ['q1', 'q2'], bounds, pro: true });
  assert.equal(calls[0].name, 'search_places');
  assert.equal(calls[0].args.text_query, 'q1');
  assert.equal(calls[0].args.page_size, 10);
  assert.equal(calls[0].args.include_extended_details, true);
  assert.ok((calls[0].args.location_bias as { circle: { center: LatLng } }).circle.center);
  assert.deepEqual([...found.keys()], ['a']);
  assert.deepEqual(found.get('a')?.foundBy, ['q1', 'q2']);
  assert.equal(found.get('a')?.notes.length, 2);
});

test('non-Pro requests omit Pro-only options; failed queries are skipped', async () => {
  let n = 0;
  const mcp: ToolCaller = { callTool: async (_, args) => { n += 1; if (n === 1) throw new Error('boom'); assert.equal(args.page_size, 5); assert.ok(!('include_extended_details' in args)); return { places: [] }; } };
  const found = await discoverWithMcp({ mcp, queries: ['x', 'y'], bounds });
  assert.equal(found.size, 0);
});

test('discover falls back to Places Text Search when MCP is missing or thin', async () => {
  const places = { searchText: async () => [{ id: 's1' }, { id: 's2' }] };
  const signals = { mcpQueries: ['m'], queries: ['q'], includedTypes: ['cafe'] };
  const noMcp = await discover({ mcp: null, places, signals, district: { name: 'X', city: 'Y' }, bounds, log: () => {} });
  assert.deepEqual([...noMcp.keys()], ['s1', 's2']);
  assert.equal(noMcp.get('s1')?.source, 'places-text-search');

  const thinMcp = { callTool: async () => ({ summary: 'A [0] fits.', places: [{ id: 's1', location: at(45.52, -73.6) }] }) };
  const merged = await discover({ mcp: thinMcp, places, signals, district: { name: 'X', city: 'Y' }, bounds, minCandidates: 5, log: () => {} });
  assert.equal(merged.size, 2);
  assert.equal(merged.get('s1')?.source, 'maps-agent-tools'); // MCP entry (with notes) wins
});
