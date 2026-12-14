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

// Models sometimes wrap JSON in prose or code fences; take the outermost object.
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new LlmError('model response contained no JSON object');
  return JSON.parse(text.slice(start, end + 1));
}
