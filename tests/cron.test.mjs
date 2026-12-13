import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCronHandler, isAuthorized, repoFromEnv } from '../pipeline/cron.mjs';
import { fixtureClients } from '../pipeline/run.mjs';
import { createGitHub, branchFor, topicKeyFromBranch, GitHubError } from '../pipeline/github.mjs';

const req = (auth) => new Request('https://x/api/cron/pipeline', { headers: auth ? { authorization: auth } : {} });
const quiet = () => {};

test('auth requires a configured secret and an exact bearer match', () => {
  assert.equal(isAuthorized(req('Bearer s3cret-value-123'), undefined), false);
  assert.equal(isAuthorized(req('Bearer wrong'), 's3cret-value-123'), false);
  assert.equal(isAuthorized(req('Bearer s3cret-value-123'), 's3cret-value-123'), true);
});

test('repo comes from GITHUB_REPO or Vercel git env', () => {
  assert.equal(repoFromEnv({ GITHUB_REPO: 'a/b' }), 'a/b');
  assert.equal(repoFromEnv({ VERCEL_GIT_REPO_OWNER: 'o', VERCEL_GIT_REPO_SLUG: 'r' }), 'o/r');
  assert.equal(repoFromEnv({}), undefined);
});

test('branch names round-trip to topic keys', () => {
  assert.equal(topicKeyFromBranch(branchFor({ district: 'mile-end', scenario: 'late-night' })), 'mile-end:late-night');
  assert.equal(topicKeyFromBranch('feature/x'), null);
});

test('unauthorized requests never touch GitHub or Maps', async () => {
  let touched = false;
  const handler = createCronHandler({ env: { CRON_SECRET: 'abc' }, makeGitHub: () => { touched = true; }, log: quiet });
  const res = await handler(req('Bearer nope'));
  assert.equal(res.status, 401);
  assert.equal(touched, false);
});

test('drafts the next topic not published and not already in an open PR, then opens a PR', async () => {
  const opened = [];
  const github = {
    openDraftTopicKeys: async () => new Set(['mission-district:laptop-friendly']), // pretend this one awaits review
    openDraftPr: async ({ topic, article }) => { opened.push({ topic, article }); return { url: 'https://github.com/o/r/pull/1' }; },
  };
  const env = { CRON_SECRET: 'abc', GITHUB_TOKEN: 't', GITHUB_REPO: 'o/r' };
  const handler = createCronHandler({ env, makeClients: () => ({ ...fixtureClientsSync, llm: null }), makeGitHub: () => github, log: quiet });
  const res = await handler(req('Bearer abc'));
  const body = await res.json();
  // Next unpublished topic after skipping the open PR is inner-sunset:rainy-day.
  // (Fixture Text Search ignores bounds, so fixture places stand in for the district.)
  assert.equal(res.status, 200);
  assert.equal(body.status, 'drafted');
  assert.equal(body.topic.scenario, 'rainy-day');
  assert.equal(body.pr, 'https://github.com/o/r/pull/1');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].article.dataSource, 'google-places');
});

let fixtureClientsSync;
test.before(async () => { fixtureClientsSync = await fixtureClients(); });

test('errors return 500 without leaking details', async () => {
  const handler = createCronHandler({ env: { CRON_SECRET: 'abc' }, makeGitHub: () => { throw new GitHubError('GITHUB_TOKEN is not set', 0); }, log: quiet });
  const res = await handler(req('Bearer abc'));
  assert.equal(res.status, 500);
  assert.doesNotMatch(await res.text(), /GITHUB_TOKEN/);
});

test('GitHub client creates branch, commits the draft and opens a PR', async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body && JSON.parse(init.body), auth: init.headers.Authorization });
    if (url.includes('/git/ref/heads/main')) return new Response(JSON.stringify({ object: { sha: 'abc123' } }));
    if (url.endsWith('/pulls') && init.method === 'POST') return new Response(JSON.stringify({ html_url: 'https://github.com/o/r/pull/7', number: 7 }));
    if (url.includes('/pulls?')) return new Response(JSON.stringify([{ head: { ref: 'pipeline/kitsilano--rainy-day' } }, { head: { ref: 'dependabot/x' } }]));
    return new Response('{}');
  };
  const gh = createGitHub({ token: 't', repo: 'o/r', fetchImpl });
  assert.deepEqual([...await gh.openDraftTopicKeys()], ['kitsilano:rainy-day']);
  const pr = await gh.openDraftPr({ topic: { district: 'mile-end', scenario: 'late-night' }, article: { slug: 's', title: 'T', places: [] } });
  assert.equal(pr.number, 7);
  const ref = calls.find((c) => c.url.endsWith('/git/refs'));
  assert.deepEqual(ref.body, { ref: 'refs/heads/pipeline/mile-end--late-night', sha: 'abc123' });
  const put = calls.find((c) => c.method === 'PUT');
  assert.match(put.url, /contents\/content\/drafts\/s\.json$/);
  assert.equal(JSON.parse(Buffer.from(put.body.content, 'base64').toString()).slug, 's');
  assert.equal(calls[0].auth, 'Bearer t');
});

test('GitHub client validates config and surfaces API errors', async () => {
  assert.throws(() => createGitHub({ repo: 'o/r' }), GitHubError);
  assert.throws(() => createGitHub({ token: 't', repo: 'bad repo' }), GitHubError);
  const gh = createGitHub({ token: 't', repo: 'o/r', fetchImpl: async () => new Response('nope', { status: 404 }) });
  await assert.rejects(gh.openDraftTopicKeys(), (e) => e.status === 404);
});
