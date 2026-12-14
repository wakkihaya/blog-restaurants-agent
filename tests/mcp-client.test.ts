import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMcpClient, parseSse, parseToolResult, McpError } from '../pipeline/mcp-client.js';

interface RpcBody { method: string; id?: number; params: { name: string } }

const json = (obj: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json', ...headers } });

test('requires an API key', () => assert.throws(() => createMcpClient({}), McpError));

test('parseSse picks the message with the matching id', () => {
  const body = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\nevent: message\ndata: {"jsonrpc":"2.0","id":3,"result":{"ok":true}}\n\n';
  assert.deepEqual(parseSse(body, 3)?.result, { ok: true });
});

test('parseToolResult prefers structuredContent, then JSON text, then raw text', () => {
  assert.deepEqual(parseToolResult({ structuredContent: { places: [1] } }), { places: [1] });
  assert.deepEqual(parseToolResult({ content: [{ type: 'text', text: '{"summary":"s","places":[]}' }] }), { summary: 's', places: [] });
  assert.deepEqual(parseToolResult({ content: [{ type: 'text', text: 'plain' }] }), { summary: 'plain', places: [] });
});

test('initializes once, keeps session id, sends key, and handles SSE tool results', async () => {
  const sent: { url: string; headers: Record<string, string>; body: RpcBody }[] = [];
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as RpcBody;
    const headers = init?.headers as Record<string, string>;
    sent.push({ url, headers, body });
    if (body.method === 'initialize') return json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-06-18' } }, { 'mcp-session-id': 'sess-1' });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    const payload = { jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: JSON.stringify({ summary: 'A [0]', places: [{ id: 'a' }] }) }] } };
    return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  };
  const mcp = createMcpClient({ apiKey: 'k', fetchImpl });
  const r1 = await mcp.callTool('search_places', { text_query: 'x' });
  await mcp.callTool('search_places', { text_query: 'y' });
  assert.equal((r1 as { places: { id: string }[] }).places[0].id, 'a');
  assert.deepEqual(sent.map((s) => s.body.method), ['initialize', 'notifications/initialized', 'tools/call', 'tools/call']);
  assert.equal(sent[0].url, 'https://mapstools.googleapis.com/mcp');
  assert.equal(sent[2].headers['X-Goog-Api-Key'], 'k');
  assert.equal(sent[2].headers['Mcp-Session-Id'], 'sess-1');
  assert.equal(sent[2].body.params.name, 'search_places');
});

test('surfaces HTTP, JSON-RPC and tool errors', async () => {
  const http = createMcpClient({ apiKey: 'k', fetchImpl: async () => new Response('denied', { status: 403 }) });
  await assert.rejects(http.callTool('search_places', {}), (e) => e instanceof McpError && e.code === 403);

  const rpcErr = createMcpClient({ apiKey: 'k', fetchImpl: async (_: unknown, init?: RequestInit) => {
    const b = JSON.parse(String(init?.body));
    if (b.method === 'initialize') return json({ jsonrpc: '2.0', id: b.id, result: {} });
    if (!b.id) return new Response(null, { status: 202 });
    return json({ jsonrpc: '2.0', id: b.id, error: { code: -32602, message: 'bad args' } });
  } });
  await assert.rejects(rpcErr.callTool('search_places', {}), /bad args/);

  const toolErr = createMcpClient({ apiKey: 'k', fetchImpl: async (_: unknown, init?: RequestInit) => {
    const b = JSON.parse(String(init?.body));
    if (!b.id) return new Response(null, { status: 202 });
    return json({ jsonrpc: '2.0', id: b.id, result: b.method === 'initialize' ? {} : { isError: true, content: [{ type: 'text', text: 'quota exceeded' }] } });
  } });
  await assert.rejects(toolErr.callTool('search_places', {}), /quota exceeded/);
});
