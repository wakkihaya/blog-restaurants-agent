// Review endpoint for pending drafts (api/drafts). Auth: Bearer ADMIN_SECRET, or CRON_SECRET if unset.
//   GET                 list pending drafts
//   GET    ?slug=<s>    one draft in full
//   POST   ?slug=<s>    publish it and trigger the Deploy Hook
//   DELETE ?slug=<s>    discard it
import { storeFromEnv, triggerDeploy, StoreError, type ArticleStore, type DeployResult, type StoredArticle } from './store.js';
import { json, isAuthorized, safeError } from './http.js';
import type { Handler } from './cron.js';
import type { Env, Log } from './types.js';

export interface DraftsHandlerOptions {
  env?: Env;
  makeStore?: (env: Env) => ArticleStore;
  deploy?: (hookUrl: string | undefined) => Promise<DeployResult>;
  log?: Log;
}

const summary = (a: StoredArticle) => ({
  slug: a.slug, title: a.title, district: a.district, scenario: a.scenario, places: a.places?.map((p) => p.name), updatedAt: a.updatedAt,
});

const errorDetail = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));

export function createDraftsHandler({ env = process.env, makeStore = storeFromEnv, deploy = triggerDeploy, log = (...a) => console.log('[drafts]', ...a) }: DraftsHandlerOptions = {}): Handler {
  async function route(method: string, slug: string | null, store: ArticleStore): Promise<Response> {
    if (method === 'GET' && !slug) return json(200, { ok: true, drafts: (await store.load('pending')).map(summary) });
    if (!slug) return json(400, { ok: false, error: 'slug query parameter is required' });
    if (method === 'GET') {
      const draft = await store.read('pending', slug);
      return draft ? json(200, { ok: true, draft }) : json(404, { ok: false, error: 'not found' });
    }
    if (method === 'POST') {
      const article = await store.publish(slug);
      const deployResult = await deploy(env.VERCEL_DEPLOY_HOOK_URL);
      log(`published ${slug}`);
      return json(200, { ok: true, status: 'published', slug: article.slug, deploy: deployResult });
    }
    if (method === 'DELETE') {
      await store.discard('pending', slug);
      return json(200, { ok: true, status: 'discarded', slug });
    }
    return json(405, { ok: false, error: 'method not allowed' });
  }

  return async function handler(request) {
    if (!isAuthorized(request, env.ADMIN_SECRET || env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    try {
      return await route(request.method, new URL(request.url).searchParams.get('slug'), makeStore(env));
    } catch (err) {
      if (err instanceof StoreError) return json(400, { ok: false, error: err.message });
      log(`failed: ${errorDetail(err)}`);
      return json(500, { ok: false, error: safeError(err) });
    }
  };
}
