// Provider-agnostic text generation for the writing step.
//
//   LLM_PROVIDER=gemini|anthropic   optional; otherwise picked from whichever key is set (Gemini first)
//   GEMINI_API_KEY    + GEMINI_MODEL     (default below)   https://ai.google.dev/api/generate-content
//   ANTHROPIC_API_KEY + ANTHROPIC_MODEL  (default below)   https://docs.anthropic.com/en/api/messages
//
// Returns null when no key is configured, so callers can fall back to template copy.

export const DEFAULT_MODELS = { gemini: 'gemini-flash-latest', anthropic: 'claude-sonnet-5-5' };

export class LlmError extends Error {
  constructor(message, status) { super(message); this.name = 'LlmError'; this.status = status; }
}

export function pickProvider(env = {}) {
  const wanted = env.LLM_PROVIDER?.toLowerCase();
  if (wanted === 'gemini' || wanted === 'anthropic') return wanted;
  if (env.GEMINI_API_KEY) return 'gemini';
  if (env.ANTHROPIC_API_KEY) return 'anthropic';
  return null;
}

async function readOrThrow(res, provider) {
  if (!res.ok) throw new LlmError(`${provider} API ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
  return res.json();
}

function gemini({ apiKey, model, fetchImpl }) {
  return async (prompt, { json = true, maxTokens = 8000 } = {}) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const data = await readOrThrow(await fetchImpl(url, {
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

function anthropic({ apiKey, model, fetchImpl }) {
  return async (prompt, { maxTokens = 8000 } = {}) => {
    const data = await readOrThrow(await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
    }), 'Anthropic');
    const text = (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    if (!text) throw new LlmError(`Anthropic returned no text (stop_reason: ${data.stop_reason ?? 'unknown'})`);
    return text;
  };
}

export function createLlm(env = {}, { fetchImpl = fetch } = {}) {
  const provider = pickProvider(env);
  if (provider === 'gemini') return { provider, generate: gemini({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || DEFAULT_MODELS.gemini, fetchImpl }) };
  if (provider === 'anthropic') return { provider, generate: anthropic({ apiKey: env.ANTHROPIC_API_KEY, model: env.ANTHROPIC_MODEL || DEFAULT_MODELS.anthropic, fetchImpl }) };
  return null;
}

// Models sometimes wrap JSON in prose or code fences; take the outermost object.
export function extractJson(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new LlmError('model response contained no JSON object');
  return JSON.parse(text.slice(start, end + 1));
}
