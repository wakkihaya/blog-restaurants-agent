import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickProvider, createLlm, extractJson, LlmError, DEFAULT_MODELS } from '../pipeline/llm.mjs';
import { writeProse } from '../pipeline/draft.mjs';

const ok = (obj) => new Response(JSON.stringify(obj));

test('provider selection: explicit, then Gemini key, then Anthropic key, else none', () => {
  assert.equal(pickProvider({ LLM_PROVIDER: 'anthropic', GEMINI_API_KEY: 'g' }), 'anthropic');
  assert.equal(pickProvider({ GEMINI_API_KEY: 'g', ANTHROPIC_API_KEY: 'a' }), 'gemini');
  assert.equal(pickProvider({ ANTHROPIC_API_KEY: 'a' }), 'anthropic');
  assert.equal(pickProvider({}), null);
  assert.equal(createLlm({}), null);
});

test('Gemini: generateContent with key header, JSON mime type and model override', async () => {
  let seen;
  const llm = createLlm({ GEMINI_API_KEY: 'g', GEMINI_MODEL: 'gemini-test' }, { fetchImpl: async (url, init) => { seen = { url, init }; return ok({ candidates: [{ content: { parts: [{ text: '{"a":' }, { text: '1}' }] } }] }); } });
  assert.equal(await llm.generate('hi'), '{"a":1}');
  assert.match(seen.url, /models\/gemini-test:generateContent$/);
  assert.equal(seen.init.headers['x-goog-api-key'], 'g');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.generationConfig.responseMimeType, 'application/json');
  assert.equal(body.contents[0].parts[0].text, 'hi');
});

test('Anthropic: messages API with default model', async () => {
  let body;
  const llm = createLlm({ ANTHROPIC_API_KEY: 'a' }, { fetchImpl: async (_, init) => { body = JSON.parse(init.body); return ok({ content: [{ type: 'text', text: 'x' }] }); } });
  assert.equal(await llm.generate('hi'), 'x');
  assert.equal(body.model, DEFAULT_MODELS.anthropic);
});

test('errors: HTTP failures and empty responses', async () => {
  const bad = createLlm({ GEMINI_API_KEY: 'g' }, { fetchImpl: async () => new Response('quota', { status: 429 }) });
  await assert.rejects(bad.generate('x'), (e) => e instanceof LlmError && e.status === 429);
  const empty = createLlm({ GEMINI_API_KEY: 'g' }, { fetchImpl: async () => ok({ candidates: [{ finishReason: 'SAFETY' }] }) });
  await assert.rejects(empty.generate('x'), /SAFETY/);
});

test('extractJson tolerates fences and prose', () => {
  assert.deepEqual(extractJson('Here:\n```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => extractJson('nope'), LlmError);
});

test('writeProse retries once on invalid JSON', async () => {
  const replies = ['not json', '{"title":"T"}'];
  const prompts = [];
  const llm = { provider: 'fake', generate: async (p) => { prompts.push(p); return replies.shift(); } };
  const ctx = { topic: { workingTitle: 'x' }, district: { name: 'D', city: 'C' }, scenario: { label: 'S' }, places: [] };
  assert.deepEqual(await writeProse(ctx, { llm }), { title: 'T' });
  assert.match(prompts[1], /not valid JSON/);
});
