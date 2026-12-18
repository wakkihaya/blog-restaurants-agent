import { test } from 'node:test';
import assert from 'node:assert/strict';
import { focusCities, inFocus, normCity } from '../pipeline/focus.js';
import { scoutPrompt } from '../pipeline/scout.js';
import { readFile } from 'node:fs/promises';
import type { Taxonomy } from '../src/types/content.js';

const taxonomy = JSON.parse(await readFile(new URL('../content/taxonomy.json', import.meta.url), 'utf8')) as Taxonomy;
const districts = [
  { slug: 'mission', city: 'San Francisco' }, { slug: 'hayes', city: 'San Francisco' },
  { slug: 'mile-end', city: 'Montréal' }, { slug: 'shimo', city: 'Tokyo' }, { slug: 'kits', city: 'Vancouver' },
] as Taxonomy['districts'];
const done = new Set(['mission:late-night', 'hayes:first-date', 'mission:with-dogs', 'mile-end:rainy-day', 'mile-end:solo-dining', 'shimo:late-night', 'kits:with-dogs']);

test('unset FOCUS_CITIES picks the cities with the most guides', () => {
  assert.deepEqual(focusCities({}, { districts }, done), ['San Francisco', 'Montréal', 'Tokyo']);
  assert.deepEqual(focusCities({ FOCUS_CITY_COUNT: '1' }, { districts }, done), ['San Francisco']);
  assert.deepEqual(focusCities({ FOCUS_CITY_COUNT: 'x' }, { districts }, new Set()), [], 'no guides yet: no focus');
});

test('FOCUS_CITIES names the cities, or turns focus off', () => {
  assert.deepEqual(focusCities({ FOCUS_CITIES: ' Tokyo, Paris ,Tokyo' }, { districts }, done), ['Tokyo', 'Paris']);
  assert.deepEqual(focusCities({ FOCUS_CITIES: 'OFF' }, { districts }, done), []);
});

test('city names match across accents, case and "city" suffixes', () => {
  assert.equal(normCity('Montréal'), 'montreal');
  assert.equal(inFocus(['Montréal'], 'montreal'), true);
  assert.equal(inFocus(['New York City'], 'new york'), true);
  assert.equal(inFocus(['New York'], 'newark'), false);
  assert.equal(inFocus(['Paris'], 'Paris Texas'), false);
  assert.equal(inFocus([], 'anywhere'), true);
});

test('the scout prompt with focus names only the focus cities and plans 2-6 weeks ahead', () => {
  const prompt = scoutPrompt({ taxonomy, doneKeys: new Set(), today: '2026-12-18', count: 4, focus: ['Tokyo'], audience: [{ city: 'Paris', country: 'France', users: 9 }] });
  assert.match(prompt, /FOCUS CITIES: Tokyo/);
  assert.match(prompt, /weather Tokyo December 2026/);
  assert.match(prompt, /2-6 weeks/);
  assert.doesNotMatch(prompt, /READERS/, 'reader cities are not mixed in while focused');
  assert.doesNotMatch(prompt, /Paris/, 'nor searched');
  assert.doesNotMatch(prompt, /food festivals and events/, 'no region rotation');
});
