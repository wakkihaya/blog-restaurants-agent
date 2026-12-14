import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickProvider, createLlm, extractJson, LlmError, DEFAULT_MODELS } from '../pipeline/llm.js';
import { writeProse } from '../pipeline/draft.js';
import type { Llm } from '../pipeline/types.js';

// createLlm returns null without a key; these tests always configure one.
const mustCreate = (...args: Parameters<typeof createLlm>): Llm => {
  const llm = createLlm(...args);
  assert.ok(llm, 'expected an LLM client');
  return llm;
};


const ok = (obj: unknown): Response => new Response(JSON.stringify(obj));

test('provider selection: explicit, then Gemini key, then Anthropic key, else none', () => {
  assert.equal(pickProvider({ LLM_PROVIDER: 'anthropic', GEMINI_API_KEY: 'g' }), 'anthropic');
  assert.equal(pickProvider({ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' }), 'gemini');
  assert.equal(pickProvider({ ANTHROPIC_API_KEY: 'a' }), 'anthropic');
  assert.equal(pickProvider({}), null);
  assert.equal(createLlm({}), null);
});

test('Gemini: generateContent with key header, JSON mime type and model override', async () => {
  let seen: { url: string; init?: RequestInit } | undefined;
  const llm = mustCreate({ GEMINI_API_KEY: 'g', GEMINI_MODEL: 'gemini-test' }, { fetchImpl: async (url, init) => { seen = { url, init }; return ok({ candidates: [{ content: { parts: [{ text: '{"a":' }, { text: '1}' }] } }] }); } });
  assert.equal(await llm.generate('hi'), '{"a":1}');
  assert.match(seen?.url ?? '', /models\/gemini-test:generateContent$/);
  assert.equal((seen?.init?.headers as Record<string, string>)['x-goog-api-key'], 'g');
  const body = JSON.parse(String(seen?.init?.body));
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.contents[0].parts[0].text, 'hi');
});

test('Anthropic: messages API with default model', async () => {
  let body: { model?: string } = {};
  const llm = mustCreate({ ANTHROPIC_API_KEY: 'a' }, { fetchImpl: async (_, init) => { body = JSON.parse(String(init?.body)); return ok({ content: [{ type: 'text', text: 'x' }] }); } });
  assert.equal(await llm.generate('hi'), 'x');
  assert.equal(body.model, DEFAULT_MODELS.anthropic);
});

test('errors: HTTP failures and empty responses', async () => {
  const bad = mustCreate({ GEMINI_API_KEY: 'g' }, { fetchImpl: async () => new Response('quota', { status: 429 }) });
  await assert.rejects(bad.generate('x'), (e) => e instanceof LlmError && e.status === 429);
  const empty = mustCreate({ GEMINI_API_KEY: 'g' }, { fetchImpl: async () => ok({ candidates: [{ finishReason: 'SAFETY' }] }) });
  await assert.rejects(empty.generate('x'), /SAFETY/);
});

test('extractJson tolerates fences and prose', () => {
  assert.deepEqual(extractJson('Here:\n```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => extractJson('nope'), LlmError);
});

test('writeProse retries once on invalid JSON', async () => {
  const replies = ['not json', '{"title":"T"}'];
  const prompts: string[] = [];
  const llm: Llm = { provider: 'fake', generate: async (p) => { prompts.push(p); return replies.shift() ?? ''; } };
  const ctx = { topic: { workingTitle: 'x' }, district: { name: 'D', city: 'C' }, scenario: { label: 'S' }, places: [] };
  assert.deepEqual(await writeProse(ctx, { llm }), { title: 'T' });
  assert.match(prompts[1], /not valid JSON/);
});

test('withRetry retries 429/5xx and gives up on other errors', async () => {
  const { withRetry, LlmError } = await import('../pipeline/llm.js');
  const sleep = async () => {};
  let n = 0;
  assert.equal(await withRetry(async () => { if (++n < 3) throw new LlmError('busy', 503); return 'ok'; }, { sleep }), 'ok');
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(withRetry(async () => { m++; throw new LlmError('bad', 400); }, { sleep }), /bad/);
  assert.equal(m, 1);
  await assert.rejects(withRetry(async () => { throw new LlmError('busy', 429); }, { sleep, attempts: 2 }), /busy/);
});
