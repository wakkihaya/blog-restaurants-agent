// Weekly cron handler logic, kept framework-free so it can be tested without Vercel.
import { timingSafeEqual } from 'node:crypto';
import { loadContext, nextTopic, generateDraft, liveClients } from './run.mjs';
import { createGitHub } from './github.mjs';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function isAuthorized(request, secret) {
  if (!secret) return false; // refuse to run unauthenticated
  const got = Buffer.from(request.headers.get('authorization') ?? '');
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export const repoFromEnv = (env) =>
  env.GITHUB_REPO || (env.VERCEL_GIT_REPO_OWNER && env.VERCEL_GIT_REPO_SLUG ? `${env.VERCEL_GIT_REPO_OWNER}/${env.VERCEL_GIT_REPO_SLUG}` : undefined);

export function createCronHandler({ env = process.env, makeClients = liveClients, makeGitHub = createGitHub, log = (...a) => console.log('[cron]', ...a) } = {}) {
  return async function handler(request) {
    if (!isAuthorized(request, env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    try {
      const github = makeGitHub({ token: env.GITHUB_TOKEN, repo: repoFromEnv(env) });
      const context = await loadContext();
      const pending = await github.openDraftTopicKeys();
      const topic = nextTopic(context.topics.queue, new Set([...context.published, ...pending]));
      if (!topic) return json(200, { ok: true, status: 'idle', reason: 'queue empty or all topics awaiting review' });

      const result = await generateDraft({ clients: makeClients(env), env, topic, context, log });
      if (!result) return json(200, { ok: true, status: 'skipped', topic, reason: 'too few places passed checks' });

      const pr = await github.openDraftPr({ topic, article: result.article });
      log(`opened ${pr.url}`);
      return json(200, { ok: true, status: 'drafted', topic, slug: result.article.slug, pr: pr.url });
    } catch (err) {
      log(`failed: ${err.stack ?? err.message}`); // detail stays in Vercel logs
      return json(500, { ok: false, error: 'pipeline failed; see function logs' });
    }
  };
}
