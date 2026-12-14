// Provider-agnostic text generation for the writing step.
//
//   LLM_PROVIDER=gemini|anthropic   optional; otherwise picked from whichever key is set (Gemini first)
//   GEMINI_API_KEY    + GEMINI_MODEL     (default below)   https://ai.google.dev/api/generate-content
//   ANTHROPIC_API_KEY + ANTHROPIC_MODEL  (default below)   https://docs.anthropic.com/en/api/messages
//
// Returns null when no key is configured, so callers can fall back to template copy.
import type { Env, FetchLike, GenerateOptions, Llm } from './types.js';

export type Provider = 'gemini' | 'anthropic';

export const DEFAULT_MODELS: Readonly<Record<Provider, string>> = Object.freeze({ gemini: 'gemini-flash-latest', anthropic: 'claude-sonnet-5-5' });

export class LlmError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
  }
}

export function pickProvider(env: Env = {}): Provider | null {
  const wanted = env.LLM_PROVIDER?.toLowerCase();
  if (wanted === 'gemini' || wanted === 'anthropic') return wanted;
  if (env.GEMINI_API_KEY) return 'gemini';
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  return null;
}

const RETRYABLE = new Set([408, 429, 500, 502, 503, 504, 529]);

export interface RetryOptions {
  attempts?: number;
  baseMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Retry rate limits and transient server errors with backoff; other errors fail at once.
export async function withRetry<T>(call: () => Promise<T>, { attempts = 3, baseMs = 2000, sleep = defaultSleep }: RetryOptions = {}): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await call();
    } catch (err) {
      const retryable = err instanceof LlmError && err.status !== undefined && RETRYABLE.has(err.status);
      if (i >= attempts || !retryable) throw err;
      await sleep(baseMs * 2 ** (i - 1));
    }
  }
}

// Provider responses are untrusted JSON; every field is optional and read defensively.
interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
}

interface AnthropicResponse {
  content?: { type?: string; text?: string }[];
  stop_reason?: string;
}

async function readOrThrow<T>(res: Response, provider: string): Promise<T> {
  if (!res.ok) throw new LlmError(`${provider} API ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
  return (await res.json()) as T;
}

type Generate = (prompt: string, options?: GenerateOptions) => Promise<string>;

interface ProviderConfig {
  apiKey: string;
  model: string;
  fetchImpl: FetchLike;
}

function gemini({ apiKey, model, fetchImpl }: ProviderConfig): Generate {
  return async (prompt, { json = true, maxTokens = 8000 } = {}) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const data = await readOrThrow<GeminiResponse>(await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }),
    }), 'Gemini');
    const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    if (!text) throw new LlmError(`Gemini returned no text (finishReason: ${data.candidates?.[0]?.finishReason ?? 'unknown'})`);
    return text;
  };
}

function anthropic({ apiKey, model, fetchImpl }: ProviderConfig): Generate {
  return async (prompt, { maxTokens = 8000 } = {}) => {
    const data = await readOrThrow<AnthropicResponse>(await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
    }), 'Anthropic');
    const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
    if (!text) throw new LlmError(`Anthropic returned no text (stop_reason: ${data.stop_reason ?? 'unknown'})`);
    return text;
  };
}

export interface CreateLlmOptions {
  fetchImpl?: FetchLike;
  retry?: RetryOptions;
}

function makeGenerator(provider: Provider | null, env: Env, fetchImpl: FetchLike): Generate | null {
  if (provider === 'gemini') return gemini({ apiKey: env.GEMINI_API_KEY ?? '', model: env.GEMINI_MODEL || DEFAULT_MODELS.gemini, fetchImpl });
  if (provider === 'anthropic') return anthropic({ apiKey: env.ANTHROPIC_API_KEY ?? '', model: env.ANTHROPIC_MODEL || DEFAULT_MODELS.anthropic, fetchImpl });
  return null;
}

export function createLlm(env: Env = {}, { fetchImpl = fetch, retry = {} }: CreateLlmOptions = {}): Llm | null {
  const provider = pickProvider(env);
  const make = makeGenerator(provider, env, fetchImpl);
  if (!provider || !make) return null;
  return { provider, generate: (prompt, opts) => withRetry(() => make(prompt, opts), retry) };
}

export interface SearchSource { title: string; uri: string }
export interface SearchAnswer { text: string; sources: SearchSource[]; queries: string[]; model: string }

/** A model that answers with live Google Search results (Gemini grounding). */
export interface SearchLlm {
  provider: 'gemini';
  ask(prompt: string): Promise<SearchAnswer>;
}

interface GroundedResponse extends GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string; groundingMetadata?: { webSearchQueries?: unknown[]; groundingChunks?: { web?: { uri?: string; title?: string } }[] } }[];
}

/** Lighter model tried when the search model is overloaded or too slow; it rarely searches, but answers fast. */
export const FALLBACK_SEARCH_MODEL = 'gemini-flash-lite-latest';

export interface SearchLlmOptions {
  fetchImpl?: FetchLike;
  /** Longest single call. */
  timeoutMs?: number;
  /** Budget for one ask() across retries and models, inside the 300 s function limit. */
  deadlineMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const isTimeout = (err: unknown): boolean => err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
const MIN_CALL_MS = 5_000;
const ATTEMPTS_PER_MODEL = 2;

/**
 * Gemini with the google_search tool, for the topic scout. Grounding cannot be combined with JSON mode,
 * so callers ask for JSON in the prompt and parse with extractJson. Null without GEMINI_API_KEY.
 * A model that times out is not retried (it would only time out again); a 429/5xx is retried once,
 * then the fallback model is tried.
 */
export function createSearchLlm(env: Env = {}, { fetchImpl = fetch, timeoutMs = 110_000, deadlineMs = 240_000, sleep = defaultSleep, now = Date.now }: SearchLlmOptions = {}): SearchLlm | null {
  if (!env.GEMINI_API_KEY) return null;
  const apiKey = env.GEMINI_API_KEY;
  const primary = env.PLANNER_MODEL || env.GEMINI_MODEL || DEFAULT_MODELS.gemini;
  const models = [...new Set([primary, env.PLANNER_FALLBACK_MODEL || FALLBACK_SEARCH_MODEL])];

  async function call(model: string, prompt: string, limitMs: number): Promise<SearchAnswer> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 8000, temperature: 1 } }),
        signal: AbortSignal.timeout(limitMs),
      });
    } catch (err) {
      if (isTimeout(err)) throw new LlmError(`Gemini search (${model}) timed out after ${Math.round(limitMs / 1000)} s`, 408);
      throw err;
    }
    const data = await readOrThrow<GroundedResponse>(res, 'Gemini');
    const candidate = data.candidates?.[0];
    const text = (candidate?.content?.parts ?? []).map((p) => p.text ?? '').join('');
    if (!text) throw new LlmError(`Gemini returned no text (finishReason: ${candidate?.finishReason ?? 'unknown'})`);
    const sources = (candidate?.groundingMetadata?.groundingChunks ?? [])
      .flatMap((c) => (c.web?.uri ? [{ title: c.web.title ?? '', uri: c.web.uri }] : []));
    const queries = (candidate?.groundingMetadata?.webSearchQueries ?? []).filter((q): q is string => typeof q === 'string');
    return { text, sources, queries, model };
  }

  async function ask(prompt: string): Promise<SearchAnswer> {
    const started = now();
    let last: unknown = new LlmError('Gemini search had no time left to run');
    for (const model of models) {
      for (let attempt = 1; attempt <= ATTEMPTS_PER_MODEL; attempt++) {
        const left = deadlineMs - (now() - started);
        if (left < MIN_CALL_MS) throw last;
        try {
          return await call(model, prompt, Math.min(timeoutMs, left));
        } catch (err) {
          const retryable = err instanceof LlmError && err.status !== undefined && RETRYABLE.has(err.status);
          if (!retryable) throw err;
          last = err;
          if (err.status === 408) break; // slow model: move on to the fallback
          if (attempt < ATTEMPTS_PER_MODEL) await sleep(2000);
        }
      }
    }
    throw last;
  }

  return { provider: 'gemini', ask };
}

// Models sometimes wrap JSON in prose or code fences; take the outermost object.
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new LlmError('model response contained no JSON object');
  return JSON.parse(text.slice(start, end + 1));
}
