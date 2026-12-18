// Editorial plan kept in Vercel Blob (planner/state.json), written by the scout and the cron.
//
//   districts  neighbourhoods the scout found and verified (with map bounds)
//   queue      topics the scout proposed, in the order they should be written
//   skipped    topics a run gave up on (too few places passed checks), so they never block the queue
//
// The repo's pipeline/topics.json queue still runs first; the plan only adds to it.
import { topicKey, type District, type Taxonomy, type Topic } from '../src/types/content.js';
import { isRecord, type Bounds, type TopicsFile } from './types.js';

export interface PlannedDistrict extends District {
  bounds: Bounds;
  placeId?: string;
  addedAt: string;
}

export interface PlannedTopic extends Topic {
  addedAt: string;
  /** Why the scout picked it (timely signal, coverage gap); kept for review, never published. */
  why?: string;
}

export interface SkippedTopic {
  district: string;
  scenario: string;
  at: string;
  reason: string;
}

export interface PlanState {
  version: 1;
  districts: PlannedDistrict[];
  queue: PlannedTopic[];
  skipped: SkippedTopic[];
  lastScoutedAt?: string;
}

export const emptyPlan = (): PlanState => ({ version: 1, districts: [], queue: [], skipped: [] });

const isLatLng = (v: unknown): boolean =>
  isRecord(v) && Number.isFinite(v.latitude) && Number.isFinite(v.longitude);
const isBounds = (v: unknown): v is Bounds => isRecord(v) && isLatLng(v.low) && isLatLng(v.high);
const isString = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

const DISTRICT_FIELDS = ['slug', 'name', 'city', 'country', 'countryCode', 'blurb', 'addedAt'] as const;
const isPlannedDistrict = (v: unknown): v is PlannedDistrict =>
  isRecord(v) && DISTRICT_FIELDS.every((k) => isString(v[k])) && typeof v.region === 'string' && isBounds(v.bounds);
const isPlannedTopic = (v: unknown): v is PlannedTopic =>
  isRecord(v) && isString(v.district) && isString(v.scenario) && isString(v.workingTitle) && isString(v.addedAt)
  && (v.keyword === undefined || typeof v.keyword === 'string');
const isSkipped = (v: unknown): v is SkippedTopic =>
  isRecord(v) && isString(v.district) && isString(v.scenario) && isString(v.at) && typeof v.reason === 'string';

const listOf = <T>(v: unknown, guard: (x: unknown) => x is T): T[] => (Array.isArray(v) ? v.filter(guard) : []);

/** Blob content is untrusted: keep only well-formed entries, so one bad write can't stop the cron. */
export function parsePlan(value: unknown): PlanState {
  if (!isRecord(value)) return emptyPlan();
  return {
    version: 1,
    districts: listOf(value.districts, isPlannedDistrict),
    queue: listOf(value.queue, isPlannedTopic),
    skipped: listOf(value.skipped, isSkipped),
    ...(isString(value.lastScoutedAt) ? { lastScoutedAt: value.lastScoutedAt } : {}),
  };
}

export interface PlanContext {
  topics: TopicsFile;
  taxonomy: Taxonomy;
}

/** Repo config plus everything the scout added: districts, their bounds, and queued topics after the repo queue. */
export function withPlan<C extends PlanContext>(context: C, plan: PlanState): C {
  const known = new Set(context.taxonomy.districts.map((d) => d.slug));
  const added = plan.districts.filter((d) => !known.has(d.slug));
  const districts = added.map(({ bounds: _b, placeId: _p, addedAt: _a, ...d }) => d);
  return {
    ...context,
    taxonomy: { ...context.taxonomy, districts: [...context.taxonomy.districts, ...districts] },
    topics: {
      ...context.topics,
      districtBounds: { ...context.topics.districtBounds, ...Object.fromEntries(added.map((d) => [d.slug, d.bounds])) },
      queue: [...context.topics.queue, ...plan.queue.map(({ district, scenario, workingTitle, keyword }) => ({ district, scenario, workingTitle, ...(keyword ? { keyword } : {}) }))],
    },
  };
}

export const skippedKeys = (plan: PlanState): Set<string> => new Set(plan.skipped.map(topicKey));

/** Topics still waiting to be written: queued, not done and not skipped. */
export const openTopics = (queue: readonly Topic[], done: ReadonlySet<string>): Topic[] =>
  queue.filter((t) => !done.has(topicKey(t)));

export const markSkipped = (plan: PlanState, topic: Topic, reason: string, at: string): PlanState => ({
  ...plan,
  skipped: [...plan.skipped, { district: topic.district, scenario: topic.scenario, at, reason }],
});

/** Adds scouted districts and topics, ignoring anything already known. */
export function addScouted(plan: PlanState, found: { districts: PlannedDistrict[]; topics: PlannedTopic[] }, at: string): PlanState {
  const slugs = new Set(plan.districts.map((d) => d.slug));
  const keys = new Set([...plan.queue, ...plan.skipped].map(topicKey));
  return {
    ...plan,
    districts: [...plan.districts, ...found.districts.filter((d) => !slugs.has(d.slug))],
    queue: [...plan.queue, ...found.topics.filter((t) => !keys.has(topicKey(t)))],
    lastScoutedAt: at,
  };
}
