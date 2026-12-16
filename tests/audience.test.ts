import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { audienceFromEnv, citiesQuery, parseQueryRows, readServiceAccount } from '../pipeline/audience.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const account = { client_email: 'ga-reader@demo-proj.iam.gserviceaccount.com', private_key: pem, token_uri: 'https://oauth2.googleapis.com/token', project_id: 'demo-proj' };
const key = JSON.stringify(account);

const row = (city: string, country: string, users: number | string) => ({ f: [{ v: city }, { v: country }, { v: String(users) }] });

test('query rows drop unknown cities and thin traffic, and rank by readers', () => {
  const result = { jobComplete: true, rows: [
    row('Tokyo', 'Japan', 40),
    row('(not set)', 'Japan', 90),
    row('Osaka', 'Japan', 2),
    row('London', 'United Kingdom', 75),
    row('<b>Paris</b>\n', 'France', 12),
    row('Lyon', '', 50),
    row('Nice', 'France', 'many'),
    { junk: true },
  ] };
  const out = parseQueryRows(result, { minUsers: 3, limit: 3 });
  assert.deepEqual(out.map((c) => c.city), ['London', 'Tokyo', 'Paris']);
  assert.deepEqual(out[2], { city: 'Paris', country: 'France', users: 12 });
  assert.deepEqual(parseQueryRows({}, { minUsers: 1, limit: 5 }), []);
});

test('the query reads only the export dataset, over whole days, with the window as a parameter', () => {
  const sql = citiesQuery('demo-proj', '123456');
  assert.match(sql, /FROM `demo-proj\.analytics_123456\.events_\*`/);
  assert.match(sql, /INTERVAL @days DAY/);
  assert.match(sql, /COUNT\(DISTINCT user_pseudo_id\)/);
  assert.throws(() => citiesQuery('demo-proj`; DROP', '123456'), /project/);
  assert.throws(() => citiesQuery('demo-proj', '12a'), /property/);
});

test('the service account can be given as raw JSON or base64, and is checked', () => {
  assert.equal(readServiceAccount(key)?.project_id, 'demo-proj');
  assert.equal(readServiceAccount(Buffer.from(key).toString('base64'))?.client_email, account.client_email);
  assert.equal(readServiceAccount('{"client_email":"x"}'), null);
  assert.equal(readServiceAccount('not json'), null);
  assert.equal(readServiceAccount(undefined), null);
});

test('analytics is off unless the property, the credentials and a project are set', () => {
  assert.equal(audienceFromEnv({}), null);
  assert.equal(audienceFromEnv({ GA_PROPERTY_ID: '123456' }), null);
  assert.equal(audienceFromEnv({ GA_SERVICE_ACCOUNT_JSON: key }), null);
  assert.equal(audienceFromEnv({ GA_PROPERTY_ID: 'properties/abc', GA_SERVICE_ACCOUNT_JSON: key }), null, 'property id must be numeric');
  const noProject = JSON.stringify({ ...account, project_id: undefined });
  assert.equal(audienceFromEnv({ GA_PROPERTY_ID: '123456', GA_SERVICE_ACCOUNT_JSON: noProject }), null);
  assert.ok(audienceFromEnv({ GA_PROPERTY_ID: '123456', GA_SERVICE_ACCOUNT_JSON: noProject, GA_BQ_PROJECT: 'other-proj' }));
  assert.ok(audienceFromEnv({ GA_PROPERTY_ID: 'properties/123456', GA_SERVICE_ACCOUNT_JSON: key }));
});

test('signs in with a signed JWT, then queries the GA4 export in BigQuery', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    if (url === account.token_uri) return Response.json({ access_token: 'ya29.test', expires_in: 3600 });
    return Response.json({ jobComplete: true, rows: [row('Tokyo', 'Japan', 40), row('Seoul', 'South Korea', 9)] });
  };
  const source = audienceFromEnv(
    { GA_PROPERTY_ID: '123456', GA_SERVICE_ACCOUNT_JSON: key, GA_DAYS: '14', GA_TOP_CITIES: '5', GA_BQ_PROJECT: 'export-proj' },
    { fetchImpl, now: () => Date.parse('2026-12-16T09:00:00Z') },
  )!;
  const cities = await source.topCities();
  assert.deepEqual(cities.map((c) => `${c.city}:${c.users}`), ['Tokyo:40', 'Seoul:9']);

  const [token, query] = calls;
  const assertion = new URLSearchParams(String(token.init?.body)).get('assertion')!;
  const [header, claims, signature] = assertion.split('.');
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${header}.${claims}`);
  assert.ok(verifier.verify(publicKey, Buffer.from(signature, 'base64url')), 'JWT is signed with the account key');
  const body = JSON.parse(Buffer.from(claims, 'base64url').toString());
  assert.equal(body.iss, account.client_email);
  assert.equal(body.scope, 'https://www.googleapis.com/auth/bigquery');
  assert.equal(body.iat, Date.parse('2026-12-16T09:00:00Z') / 1000);

  assert.equal(query.url, 'https://bigquery.googleapis.com/bigquery/v2/projects/export-proj/queries');
  assert.equal(new Headers(query.init?.headers).get('authorization'), 'Bearer ya29.test');
  const request = JSON.parse(String(query.init?.body));
  assert.equal(request.useLegacySql, false);
  assert.match(request.query, /`export-proj\.analytics_123456\.events_\*`/);
  assert.deepEqual(request.queryParameters, [{ name: 'days', parameterType: { type: 'INT64' }, parameterValue: { value: '14' } }]);
});

test('failures throw a short error without the token or key, and say when the export has no tables yet', async () => {
  const failing = (status: number, message: string) => async (url: string): Promise<Response> =>
    url === account.token_uri
      ? Response.json({ access_token: 'ya29.secret' })
      : new Response(JSON.stringify({ error: { message } }), { status });
  const env = { GA_PROPERTY_ID: '1', GA_SERVICE_ACCOUNT_JSON: key };
  await assert.rejects(audienceFromEnv(env, { fetchImpl: failing(403, 'Access Denied: Table demo-proj:analytics_1.events_20261215') })!.topCities(), (err: Error) => {
    assert.match(err.message, /GA export 403: Access Denied/);
    assert.doesNotMatch(err.message, /ya29|PRIVATE KEY/);
    return true;
  });
  await assert.rejects(
    audienceFromEnv(env, { fetchImpl: failing(404, 'Not found: Table demo-proj:analytics_1.events_* was not found in location US') })!.topCities(),
    /GA export has no tables yet/,
  );
  await assert.rejects(
    audienceFromEnv(env, { fetchImpl: async (url) => (url === account.token_uri ? Response.json({ access_token: 't' }) : Response.json({ jobComplete: false })) })!.topCities(),
    /did not finish/,
  );
  const refused = audienceFromEnv(env, { fetchImpl: async () => new Response('{"error":"invalid_grant"}', { status: 400 }) })!;
  await assert.rejects(refused.topCities(), /GA sign-in 400: invalid_grant/);
});
