// Reader cities from the Google Analytics 4 export in BigQuery, so the topic planner writes for where
// visitors actually are. (GA's own Data API would need the service account added as a GA user; the
// export only needs BigQuery access, granted in Google Cloud.)
//
//   GA_PROPERTY_ID            GA4 property id (digits, or "properties/<digits>"); the export dataset is analytics_<id>
//   GA_SERVICE_ACCOUNT_JSON   service account key (raw JSON or base64) with BigQuery Job User on the project and
//                             BigQuery Data Viewer on the export dataset
//   GA_BQ_PROJECT             optional, project holding the export (defaults to the key's project_id)
//   GA_DAYS                   optional, look-back window in days (default 28)
//   GA_TOP_CITIES             optional, most cities passed to the planner (default 8)
//   GA_MIN_USERS              optional, fewest readers for a city to count (default 3)
//
// Signs in with a self-signed JWT (no Google SDK) and runs one query:
// https://cloud.google.com/bigquery/docs/reference/rest/v2/jobs/query
import { createSign } from 'node:crypto';
import { isRecord, type Env, type FetchLike } from './types.js';

export interface AudienceCity {
  city: string;
  country: string;
  users: number;
}

export interface AudienceSource {
  /** Cities with the most readers over the window, most first. */
  topCities(): Promise<AudienceCity[]>;
}

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  token_uri: string;
  project_id?: string;
}

const SCOPE = 'https://www.googleapis.com/auth/bigquery';
const DEFAULT_TOKEN_URI = 'https://oauth2.googleapis.com/token';
const BIGQUERY_API = 'https://bigquery.googleapis.com/bigquery/v2';
const PROPERTY = /^(?:properties\/)?(\d{1,20})$/;
// Both end up inside a SQL identifier, so they are checked strictly (query parameters can't name tables).
const PROJECT_ID = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const PROPERTY_ID = /^\d{1,20}$/;
const UNKNOWN = new Set(['', '(not set)', '(other)']);
const QUERY_TIMEOUT_MS = 30_000;

const intEnv = (value: string | undefined, fallback: number, max: number): number => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

// City names go into a model prompt: strip control characters and markup, cap the length.
const clean = (v: unknown): string =>
  typeof v === 'string' ? v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';

/** Readers per city over the last @days whole days (yesterday back), most first. */
export function citiesQuery(project: string, property: string): string {
  if (!PROJECT_ID.test(project)) throw new Error(`Invalid BigQuery project: ${JSON.stringify(project)}`);
  if (!PROPERTY_ID.test(property)) throw new Error(`Invalid GA property: ${JSON.stringify(property)}`);
  return `SELECT geo.city AS city, geo.country AS country, COUNT(DISTINCT user_pseudo_id) AS users
FROM \`${project}.analytics_${property}.events_*\`
WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL @days DAY))
  AND FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL 1 DAY))
GROUP BY city, country
ORDER BY users DESC
LIMIT 50`;
}

export interface ReportLimits {
  minUsers: number;
  limit: number;
}

const cell = (fields: unknown, i: number): unknown => (Array.isArray(fields) && isRecord(fields[i]) ? fields[i].v : undefined);

export function parseQueryRows(value: unknown, { minUsers, limit }: ReportLimits): AudienceCity[] {
  const rows = isRecord(value) && Array.isArray(value.rows) ? value.rows : [];
  const cities = rows.flatMap((raw): AudienceCity[] => {
    if (!isRecord(raw)) return [];
    const city = clean(cell(raw.f, 0));
    const country = clean(cell(raw.f, 1));
    const users = Number(cell(raw.f, 2));
    const ok = !UNKNOWN.has(city) && !UNKNOWN.has(country) && Number.isFinite(users) && users >= minUsers;
    return ok ? [{ city, country, users }] : [];
  });
  return [...cities].sort((a, b) => b.users - a.users).slice(0, limit);
}

export function readServiceAccount(value: string | undefined): ServiceAccount | null {
  if (!value?.trim()) return null;
  const text = value.trim().startsWith('{') ? value : Buffer.from(value.trim(), 'base64').toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.client_email !== 'string' || typeof parsed.private_key !== 'string') return null;
  const tokenUri = typeof parsed.token_uri === 'string' && parsed.token_uri.startsWith('https://') ? parsed.token_uri : DEFAULT_TOKEN_URI;
  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id : undefined;
  return { client_email: parsed.client_email, private_key: parsed.private_key, token_uri: tokenUri, project_id: projectId };
}

const b64url = (data: string | Buffer): string => Buffer.from(data).toString('base64url');

function signedAssertion(account: ServiceAccount, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud: account.token_uri, iat, exp: iat + 3600 }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${signer.sign(account.private_key, 'base64url')}`;
}

// Google's error text without anything token- or key-shaped, first line, capped.
async function errorText(res: Response): Promise<string> {
  const body: unknown = await res.json().catch(() => null);
  const raw = isRecord(body)
    ? (isRecord(body.error) ? body.error.message : (body.error_description ?? body.error))
    : undefined;
  return String(raw ?? res.statusText).split('\n')[0].replace(/ya29\.[\w.-]+|-----[^-]+-----/g, '[redacted]').slice(0, 200);
}

async function accessToken(account: ServiceAccount, fetchImpl: FetchLike, nowMs: number): Promise<string> {
  const res = await fetchImpl(account.token_uri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedAssertion(account, nowMs) }).toString(),
  });
  if (!res.ok) throw new Error(`GA sign-in ${res.status}: ${await errorText(res)}`);
  const body: unknown = await res.json();
  if (!isRecord(body) || typeof body.access_token !== 'string') throw new Error('GA sign-in returned no access token');
  return body.access_token;
}

async function queryError(res: Response): Promise<Error> {
  const text = await errorText(res);
  // Until GA's first daily export lands, the dataset or its tables do not exist.
  if (res.status === 404 && /not found/i.test(text)) {
    return new Error('GA export has no tables yet: the first daily export lands within about a day of linking GA to BigQuery');
  }
  return new Error(`GA export ${res.status}: ${text}`);
}

export interface AudienceOptions {
  fetchImpl?: FetchLike;
  now?: () => number;
}

/** Reader-city source from the GA4 BigQuery export, or null when it is not configured. */
export function audienceFromEnv(env: Env, { fetchImpl = fetch, now = Date.now }: AudienceOptions = {}): AudienceSource | null {
  const property = PROPERTY.exec(env.GA_PROPERTY_ID?.trim() ?? '')?.[1];
  const account = readServiceAccount(env.GA_SERVICE_ACCOUNT_JSON);
  const project = env.GA_BQ_PROJECT?.trim() || account?.project_id;
  if (!property || !account || !project || !PROJECT_ID.test(project)) return null;
  const days = intEnv(env.GA_DAYS, 28, 365);
  const limits = { limit: intEnv(env.GA_TOP_CITIES, 8, 25), minUsers: intEnv(env.GA_MIN_USERS, 3, 100_000) };
  const query = citiesQuery(project, property);
  return {
    async topCities() {
      const token = await accessToken(account, fetchImpl, now());
      const res = await fetchImpl(`${BIGQUERY_API}/projects/${project}/queries`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          query,
          useLegacySql: false,
          parameterMode: 'NAMED',
          queryParameters: [{ name: 'days', parameterType: { type: 'INT64' }, parameterValue: { value: String(days) } }],
          timeoutMs: QUERY_TIMEOUT_MS,
          maxResults: 50,
        }),
      });
      if (!res.ok) throw await queryError(res);
      const body: unknown = await res.json();
      if (!isRecord(body) || body.jobComplete !== true) throw new Error(`GA export query did not finish within ${QUERY_TIMEOUT_MS / 1000} s`);
      return parseQueryRows(body, limits);
    },
  };
}
