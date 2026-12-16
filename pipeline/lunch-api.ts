// Upload endpoint for "Lunch in my city" posts (api/lunch). Auth: Bearer ADMIN_SECRET, or CRON_SECRET if unset.
//   GET                  list the posts in Blob (slug, city, video count)
//   POST [?deploy=1]     body: one post or a list; all are validated, then saved to Blob
//                        under articles/published/ (nothing is saved if any is invalid); deploy=1 then calls the Deploy Hook
// The Blob store authenticates with the deployment's own credentials, so uploads go through here.
import { validateLunchCity, type LunchCity } from '../src/lib/lunch.js';
import { loadLunchBlobs, saveLunchBlob } from './lunch-store.js';
import { triggerDeploy, type DeployResult } from './store.js';
import { isAuthorized, json, safeError } from './http.js';
import type { Handler } from './cron.js';
import type { Env, Log } from './types.js';

export const MAX_POSTS_PER_REQUEST = 50;

export interface LunchHandlerOptions {
  env?: Env;
  save?: (city: LunchCity, env: Env) => Promise<unknown>;
  load?: (env: Env) => Promise<unknown[]>;
  deploy?: (hookUrl: string | undefined) => Promise<DeployResult>;
  log?: Log;
}

const slugOf = (item: unknown): string => String((item as { slug?: unknown })?.slug ?? '?');

/** Problems per post; empty when every post can be saved. */
export function lunchBatchErrors(items: readonly unknown[]): string[] {
  if (!items.length) return ['no posts in the request body'];
  if (items.length > MAX_POSTS_PER_REQUEST) return [`at most ${MAX_POSTS_PER_REQUEST} posts per request, got ${items.length}`];
  const slugs = items.map(slugOf);
  const repeated = slugs.filter((s, i) => slugs.indexOf(s) !== i);
  return [
    ...(repeated.length ? [`repeated slugs: ${[...new Set(repeated)].join(', ')}`] : []),
    ...items.flatMap((item) => validateLunchCity(item).map((e) => `${slugOf(item)}: ${e}`)),
  ];
}

export function createLunchHandler({ env = process.env, save = saveLunchBlob, load = loadLunchBlobs, deploy = triggerDeploy, log = (...a) => console.log('[lunch]', ...a) }: LunchHandlerOptions = {}): Handler {
  async function post(request: Request): Promise<Response> {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json(400, { ok: false, error: 'body must be JSON: one post or a list of posts' });
    }
    const items = Array.isArray(body) ? body : [body];
    const errors = lunchBatchErrors(items);
    if (errors.length) return json(400, { ok: false, error: 'nothing saved', details: errors });
    for (const city of items as LunchCity[]) await save(city, env);
    log(`saved ${items.length} lunch posts`);
    const wantDeploy = new URL(request.url).searchParams.get('deploy') === '1';
    return json(200, { ok: true, saved: (items as LunchCity[]).map((c) => c.slug), ...(wantDeploy ? { deploy: await deploy(env.VERCEL_DEPLOY_HOOK_URL) } : {}) });
  }

  async function list(): Promise<Response> {
    const posts = (await load(env)).map((p) => ({ slug: slugOf(p), city: (p as LunchCity).city, videos: (p as LunchCity).videos?.length ?? 0, valid: validateLunchCity(p).length === 0 }));
    return json(200, { ok: true, count: posts.length, posts });
  }

  return async function handler(request) {
    if (!isAuthorized(request, env.ADMIN_SECRET || env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    try {
      if (request.method === 'GET') return await list();
      if (request.method === 'POST') return await post(request);
      return json(405, { ok: false, error: 'method not allowed' });
    } catch (err) {
      log(`failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
      return json(500, { ok: false, error: safeError(err) });
    }
  };
}
