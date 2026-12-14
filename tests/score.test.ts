import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bayesianRating, scorePlace, rankPlaces, keywordHits, failsRequired } from '../pipeline/score.js';
import type { PlaceDetails, ScoreSignals } from '../pipeline/types.js';

const signals: ScoreSignals = { attributes: { allowsDogs: 3 }, keywords: ['dog', 'water bowl'], negativeKeywords: ['no dogs'] };
const place = (o: Partial<PlaceDetails>): PlaceDetails => ({ id: 'p', businessStatus: 'OPERATIONAL', rating: 4.6, userRatingCount: 500, reviews: [], ...o });
const review = (t: string) => ({ text: { text: t } });

test('bayesian rating keeps few-review places from topping the list', () => {
  assert.ok(bayesianRating(4.9, 12) < bayesianRating(4.7, 900));
});

test('keyword hits are case-insensitive and read review text', () => {
  assert.deepEqual(keywordHits(place({ reviews: [review('Our DOG loved the Water Bowl')] }), signals.keywords), ['dog', 'water bowl']);
});

test('matching attributes and reviews raise the score', () => {
  const plain = scorePlace(place({}), signals).score;
  const dogFriendly = scorePlace(place({ allowsDogs: true, reviews: [review('dog got a water bowl')] }), signals).score;
  assert.ok(dogFriendly > plain);
});

test('negative keywords are penalised', () => {
  const good = scorePlace(place({ allowsDogs: true, reviews: [review('dog welcome')] }), signals).score;
  const bad = scorePlace(place({ allowsDogs: true, reviews: [review('dog welcome'), review('sign said no dogs')] }), signals).score;
  assert.ok(bad < good);
});

test('closed places score zero and are dropped', () => {
  assert.equal(scorePlace(place({ businessStatus: 'CLOSED_PERMANENTLY' }), signals).score, 0);
  assert.equal(rankPlaces([{ place: place({ businessStatus: 'CLOSED_PERMANENTLY' }) }], signals).length, 0);
});

test('rankPlaces applies thresholds, sorts and limits', () => {
  const list = [place({ id: 'a', userRatingCount: 20 }), place({ id: 'b', allowsDogs: true }), place({ id: 'c' }), place({ id: 'd', rating: 4.0 })].map((p) => ({ place: p }));
  const ranked = rankPlaces(list, signals, { minRating: 4.3, minReviews: 100, limit: 5 });
  assert.deepEqual(ranked.map((r) => r.place.id), ['b', 'c']);
});

test('required attributes are a hard filter', () => {
  const strict = { ...signals, requiredAttributes: { allowsDogs: true } };
  assert.deepEqual(failsRequired(place({}), strict.requiredAttributes), ['allowsDogs']);
  assert.equal(scorePlace(place({ reviews: [review('dog heaven')] }), strict).score, 0);
  assert.ok(scorePlace(place({ allowsDogs: true }), strict).score > 0);
});

test('MCP research notes and query consensus add situation signal', () => {
  const s: ScoreSignals = { attributes: {}, keywords: ['cozy', 'stay for hours'], negativeKeywords: [], mcpQueries: ['q1', 'q2'] };
  const bare = scorePlace(place({}), s).score;
  const withNotes = scorePlace(place({}), s, { notes: ['Visitors call it cozy and stay for hours.'], foundBy: ['q1', 'q2'] }).score;
  assert.ok(withNotes > bare + 20, `${withNotes} vs ${bare}`);
});

test('negative phrases in notes are penalised', () => {
  const s: ScoreSignals = { attributes: {}, keywords: ['outlets'], negativeKeywords: ['few outlets'], mcpQueries: ['q'] };
  const good = scorePlace(place({}), s, { notes: ['Outlets everywhere.'], foundBy: ['q'] }).score;
  const bad = scorePlace(place({}), s, { notes: ['Lovely but few outlets.'], foundBy: ['q'] }).score;
  assert.ok(bad < good);
});
