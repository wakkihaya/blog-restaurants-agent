// Daily crons. Guides and the editorial plan live in Vercel Blob (no GitHub access needed).
//
//   /api/cron/plan       daily (two slots, so one failure is retried): tops up the plan with search-scouted
//                        topics (Gemini + Google Search), steered toward the cities readers come from
//                        (Google Analytics, when configured). Kept apart from writing: a slow search never
//                        eats into the time a writing run needs.
//   /api/cron/pipeline   several times a day: writes the next topic (repo queue first, then the plan)
//     default:         saved as published, then the Deploy Hook rebuilds the site
//     AUTO_PUBLISH=0:  saved as a pending draft; publish it with api/drafts (see README)
//
// A topic that yields too few places is recorded as skipped, so it never blocks the queue.
import { loadContext, nextTopic, generateDraft, liveClients, topicKey, type Clients, type DraftResult, type PipelineContext } from './run.js';
import { blobEnvSeen, planDocFromEnv, storeFromEnv, triggerDeploy, type ArticleStore, type DeployResult, type JsonDoc, type StoredArticle } from './store.js';
import { addScouted, markSkipped, openTopics, parsePlan, skippedKeys, withoutPast, withPlan, type PlanState } from './plan.js';
import { scout, type ScoutResult } from './scout.js';
import { cityOf, loadKeywordBank, openKeywords, type KeywordBank } from './keywords.js';
import { focusCities, inFocus } from './focus.js';
import { openOccasions } from './occasions.js';
import { createSearchLlm, type SearchLlm } from './llm.js';
import { audienceFromEnv, type AudienceCity, type AudienceSource } from './audience.js';
import { json, isAuthorized, safeError } from './http.js';
import { runLogFromEnv, type RunJob, type RunLog, type RunRecord } from './runs.js';
import type { Env, Log, PlacesClient } from './types.js';

export const autoPublish = (env: Env): boolean => env.AUTO_PUBLISH !== '0';
// Template copy (no LLM key, or the model failed) is never published automatically.
export const hasPlaceholders = (article: unknown): boolean => JSON.stringify(article).includes('[DRAFT]');

export type Handler = (request: Request) => Promise<Response>;

export interface CronHandlerOptions {
  env?: Env;
  makeClients?: (env: Env) => Clients;
  makeStore?: (env: Env) => ArticleStore;
  makePlanDoc?: (env: Env) => JsonDoc;
  makeSearchLlm?: (env: Env) => SearchLlm | null;
  makeAudience?: (env: Env) => AudienceSource | null;
  deploy?: (hookUrl: string | undefined) => Promise<DeployResult>;
  makeRunLog?: (env: Env) => RunLog;
  today?: () => string;
  now?: () => number;
  log?: Log;
}

const errorDetail = (err: unknown): string => (err instanceof Error ? (err.stack ?? err.message) : String(err));
const isoDay = (): string => new Date().toISOString().slice(0, 10);
const intEnv = (value: string | undefined, fallback: number, max: number): number => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

/** Open topics the plan run keeps ready: four guides a day plus a day's buffer if a plan run fails. */
export const planTarget = (env: Env): number => intEnv(env.PLANNER_TARGET, 10, 30);
/** Most topics one search call is asked for, so a top-up stays well inside the time limit. */
const SCOUT_BATCH = 6;
export const plannerEnabled = (env: Env): boolean => env.DISABLE_PLANNER !== '1';
// A second topic is tried only if the first was skipped early enough to fit in the 300 s function limit.
const RETRY_BEFORE_MS = 120_000;
const MAX_ATTEMPTS = 2;

interface RecordOptions {
  env: Env;
  makeRunLog: (env: Env) => RunLog;
  now: () => number;
  log: Log;
}

/** Saves a run record before and after the run; a record that cannot be saved is logged, never fatal. */
function recorded(job: RunJob, { env, makeRunLog, now, log }: RecordOptions, run: Handler): Handler {
  return async function handler(request) {
    if (!isAuthorized(request, env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    const started = now();
    const base: RunRecord = { job, state: 'running', startedAt: new Date(started).toISOString() };
    let runLog: RunLog | null = null;
    const save = async (record: RunRecord): Promise<void> => {
      try {
        runLog ??= makeRunLog(env);
        await runLog.write(record);
      } catch (err) {
        log(`run record not saved: ${safeError(err)}`);
      }
    };
    await save(base);
    const response = await run(request);
    const result: unknown = await response.clone().json().catch(() => null);
    const finished = now();
    await save({ ...base, state: 'finished', finishedAt: new Date(finished).toISOString(), durationMs: finished - started, httpStatus: response.status, result });
    return response;
  };
}

interface Loaded {
  context: PipelineContext;
  plan: PlanState;
  done: Set<string>;
}

async function loadAll(store: ArticleStore, planDoc: JsonDoc, today: string): Promise<Loaded> {
  const [base, pending, published, rawPlan] = await Promise.all([loadContext(), store.load('pending'), store.load('published'), planDoc.read()]);
  const plan = withoutPast(parsePlan(rawPlan), today);
  const done = new Set([...pending, ...published].map((a: StoredArticle) => topicKey(a)));
  return { context: withPlan(base, plan), plan, done: new Set([...done, ...skippedKeys(plan)]) };
}

interface TopUpInput extends Loaded {
  env: Env;
  llm: SearchLlm;
  places: PlacesClient;
  audience: AudienceSource | null;
  today: string;
  log: Log;
  bank?: KeywordBank;
}

const KEYWORDS_PER_SCOUT = 25;

interface Audience {
  cities: AudienceCity[];
  error?: string;
}

/** Reader cities, or none: analytics only steers the plan, so a failure is logged and the run goes on. */
async function readAudience(source: AudienceSource | null, log: Log): Promise<Audience> {
  if (!source) return { cities: [] };
  try {
    const cities = await source.topCities();
    log(`audience: ${cities.map((c) => `${c.city} (${c.users})`).join(', ') || 'no cities above the threshold'}`);
    return { cities };
  } catch (err) {
    const error = safeError(err);
    log(`audience not read: ${error}`);
    return { cities: [], error };
  }
}

interface TopUp {
  plan: PlanState;
  result: ScoutResult | null;
  audience: Audience;
  focus?: string[];
}

/** Scouts enough topics to reach the target; returns the updated plan and what the scout reported. */
async function topUp({ env, llm, places, audience: source, context, plan, done, today, log, bank }: TopUpInput): Promise<TopUp> {
  const open = openTopics(context.topics.queue, done).length;
  const count = Math.min(planTarget(env) - open, SCOUT_BATCH);
  if (count <= 0) return { plan, result: null, audience: { cities: [] } };
  const audience = await readAudience(source, log);
  const queued = new Set(plan.queue.map(topicKey));
  const used = new Set(plan.queue.flatMap((t) => (t.keyword ? [t.keyword] : [])));
  const focus = focusCities(env, context.taxonomy, done);
  const fullBank = bank ?? (await loadKeywordBank());
  const focusBank = { ...fullBank, keywords: fullBank.keywords.filter((k) => inFocus(focus, cityOf(k.keyword) ?? '')) };
  const keywords = openKeywords(focusBank, used, KEYWORDS_PER_SCOUT);
  const occasions = openOccasions(today, plan.queue);
  const result = await scout({ llm, places, taxonomy: context.taxonomy, doneKeys: new Set([...done, ...queued]), count, today, keywords, audience: audience.cities, focus, occasions, log });
  return { plan: addScouted(plan, result, today), result, audience, focus };
}

const audienceSummary = ({ cities, error }: Audience) => ({
  audience: cities.map((c) => `${c.city}, ${c.country} (${c.users})`),
  ...(error ? { audienceError: error } : {}),
});

const scoutSummary = (r: ScoutResult) => ({
  added: r.topics.map((t) => ({ topic: topicKey(t), workingTitle: t.workingTitle, why: t.why, ...(t.keyword ? { keyword: t.keyword } : {}), ...(t.occasion ? { occasion: t.occasion } : {}) })),
  newDistricts: r.districts.map((d) => `${d.name}, ${d.city}`),
  rejected: r.rejected,
  model: r.model,
  searches: r.queries,
  sources: r.sources.length,
});

export function createPlanHandler({
  env = process.env, makeClients = liveClients, makeStore = storeFromEnv, makePlanDoc = planDocFromEnv,
  makeSearchLlm = createSearchLlm, makeAudience = (e) => audienceFromEnv(e), makeRunLog = runLogFromEnv, today = isoDay,
  now = Date.now, log = (...a) => console.log('[plan]', ...a),
}: CronHandlerOptions = {}): Handler {
  return recorded('plan', { env, makeRunLog, now, log }, async function handler(request) {
    if (!isAuthorized(request, env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    if (!plannerEnabled(env)) return json(200, { ok: true, status: 'disabled', reason: 'DISABLE_PLANNER=1' });
    const llm = makeSearchLlm(env);
    if (!llm) return json(200, { ok: true, status: 'disabled', reason: 'GEMINI_API_KEY is not set' });
    let stage = 'setup';
    try {
      const store = makeStore(env);
      const planDoc = makePlanDoc(env);
      stage = 'loading';
      const day = today();
      const loaded = await loadAll(store, planDoc, day);
      stage = 'scouting';
      const { plan, result, audience, focus } = await topUp({ ...loaded, env, llm, places: makeClients(env).places, audience: makeAudience(env), today: day, log });
      if (!result) return json(200, { ok: true, status: 'idle', reason: 'enough topics are already queued' });
      stage = 'saving';
      await planDoc.write(plan);
      log(`plan: +${result.topics.length} topics, +${result.districts.length} neighbourhoods`);
      return json(200, { ok: true, status: 'planned', focus, ...scoutSummary(result), ...audienceSummary(audience) });
    } catch (err) {
      log(`failed while ${stage}: ${errorDetail(err)}`);
      return json(500, { ok: false, stage, error: safeError(err) });
    }
  });
}

export function createCronHandler({
  env = process.env, makeClients = liveClients, makeStore = storeFromEnv, makePlanDoc = planDocFromEnv,
  deploy = triggerDeploy, makeRunLog = runLogFromEnv, today = isoDay, now = Date.now,
  log = (...a) => console.log('[cron]', ...a),
}: CronHandlerOptions = {}): Handler {
  return recorded('pipeline', { env, makeRunLog, now, log }, async function handler(request) {
    if (!isAuthorized(request, env.CRON_SECRET)) return json(401, { ok: false, error: 'unauthorized' });
    const started = now();
    let stage = 'setup'; // reported on failure so the caller knows which step broke
    try {
      const store = makeStore(env);
      const planDoc = makePlanDoc(env);
      const clients = makeClients(env);
      const day = today();
      stage = 'loading articles';
      const loaded = await loadAll(store, planDoc, day);
      let { plan } = loaded;

      const skipped: { topic: string; reason: string }[] = [];
      let result: DraftResult | null = null;
      for (let attempt = 0; attempt < MAX_ATTEMPTS && !result; attempt++) {
        if (attempt > 0 && now() - started > RETRY_BEFORE_MS) break;
        const done = new Set([...loaded.done, ...skipped.map((s) => s.topic)]);
        const topic = nextTopic(loaded.context.topics.queue, done);
        if (!topic) break;
        stage = 'generating';
        result = await generateDraft({ clients, env, topic, context: loaded.context, today: day, log });
        if (!result) {
          const reason = 'too few places passed checks';
          skipped.push({ topic: topicKey(topic), reason });
          plan = markSkipped(plan, topic, reason, day);
          stage = 'saving plan';
          await planDoc.write(plan);
        }
      }
      if (!result) {
        return skipped.length
          ? json(200, { ok: true, status: 'skipped', skipped })
          : json(200, { ok: true, status: 'idle', reason: 'every queued topic is published, awaiting review or skipped' });
      }
      const { topic, article } = result;
      const { slug } = article;

      stage = 'saving';
      if (!autoPublish(env) || hasPlaceholders(article)) {
        await store.save('pending', article);
        log(`draft saved: ${slug}`);
        return json(200, { ok: true, status: 'pending-review', topic, slug, skipped });
      }
      await store.save('published', { ...article, status: 'published' });
      stage = 'deploying';
      const deployResult = await deploy(env.VERCEL_DEPLOY_HOOK_URL);
      log(`published ${slug}; deploy ${deployResult.triggered ? 'triggered' : 'skipped'}`);
      return json(200, { ok: true, status: 'published', topic, slug, skipped, deploy: deployResult });
    } catch (err) {
      log(`failed while ${stage}: ${errorDetail(err)}`);
      // On setup failures, list which Blob-related setting NAMES are visible (never values).
      const extra = stage === 'setup' ? { blobSettingsSeen: blobEnvSeen(env) } : {};
      return json(500, { ok: false, stage, error: safeError(err), ...extra });
    }
  });
}
