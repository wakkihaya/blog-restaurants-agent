// Weekly cron: generate the next guide and store it in Vercel Blob (no GitHub access needed).
//   default:         saved as published, then the Deploy Hook rebuilds the site
//   AUTO_PUBLISH=0:  saved as a pending draft; publish it with api/drafts (see README)
import { loadContext, nextTopic, generateDraft, liveClients, topicKey, type Clients, type PipelineContext } from './run.js';
import { blobEnvSeen, storeFromEnv, triggerDeploy, type ArticleStore, type DeployResult, type StoredArticle } from './store.js';
import { json, isAuthorized, safeError } from './http.js';
import type { Env, Log } from './types.js';

export const autoPublish = (env: Env): boolean => env.AUTO_PUBLISH !== '0';
// Template copy (no LLM key, or the model failed) is never published automatically.
export const hasPlaceholders = (article: unknown): boolean => JSON.stringify(article).includes('[DRAFT]');

export type Handler = (request: Request) => Promise<Response>;

export interface CronHandlerOptions {
  env?: Env;
  makeClients?: (env: Env) => Clients;
  makeStore?: (env: Env) => ArticleStore;
  deploy?: (hookUrl: string | undefined) => Promise<DeployResult>;
  log?: Log;
}

const errorDetail = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));

// Topics already live (in the repo or Blob) or waiting for review.
const doneTopics = (context: PipelineContext, pending: readonly StoredArticle[], published: readonly StoredArticle[]): Set<string> =>
  new Set([...context.published, ...pending.map(topicKey), ...published.map(topicKey)]);

export function createCronHandler({
  env = process.env, makeClients = liveClients, makeStore = storeFromEnv, deploy = triggerDeploy,
  log = (...a) => console.log('[cron]', ...a),
}: CronHandlerOptions = {}): Handler {
  return async function handler(request) {
    if (!isAuthorized(request, env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    let stage = 'setup'; // reported on failure so the caller knows which step broke
    try {
      const store = makeStore(env);
      stage = 'loading articles';
      const [context, pending, published] = await Promise.all([loadContext(), store.load('pending'), store.load('published')]);
      const topic = nextTopic(context.topics.queue, doneTopics(context, pending, published));
      if (!topic) return json(200, { ok: true, status: 'idle', reason: 'every queued topic is published or awaiting review' });

      stage = 'generating';
      const result = await generateDraft({ clients: makeClients(env), env, topic, context, log });
      if (!result) return json(200, { ok: true, status: 'skipped', topic, reason: 'too few places passed checks' });
      const { slug } = result.article;

      stage = 'saving';
      if (!autoPublish(env) || hasPlaceholders(result.article)) {
        await store.save('pending', result.article);
        log(`draft saved: ${slug}`);
        return json(200, { ok: true, status: 'pending-review', topic, slug });
      }
      await store.save('published', { ...result.article, status: 'published' });
      stage = 'deploying';
      const deployResult = await deploy(env.VERCEL_DEPLOY_HOOK_URL);
      log(`published ${slug}; deploy ${deployResult.triggered ? 'triggered' : 'skipped'}`);
      return json(200, { ok: true, status: 'published', topic, slug, deploy: deployResult });
    } catch (err) {
      log(`failed while ${stage}: ${errorDetail(err)}`);
      // On setup failures, list which Blob-related setting NAMES are visible (never values).
      const extra = stage === 'setup' ? { blobSettingsSeen: blobEnvSeen(env) } : {};
      return json(500, { ok: false, stage, error: safeError(err), ...extra });
    }
  };
}
