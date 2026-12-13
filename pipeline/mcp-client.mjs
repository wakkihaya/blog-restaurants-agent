// Minimal MCP client (Streamable HTTP, JSON-RPC 2.0) for Google Maps Platform
// "Maps Experience agent tools": https://developers.google.com/maps/ai/grounding-lite
// Endpoint: https://mapstools.googleapis.com/mcp — API key in X-Goog-Api-Key.
// Responses may arrive as plain JSON or as an SSE stream; both are handled.

export const MAPS_TOOLS_MCP_URL = 'https://mapstools.googleapis.com/mcp';
const PROTOCOL_VERSION = '2025-06-18';

export class McpError extends Error {
  constructor(message, code, body) { super(message); this.name = 'McpError'; this.code = code; this.body = body; }
}

// Pull the JSON-RPC message with the given id out of an SSE body.
export function parseSse(text, id) {
  const messages = text.split(/\r?\n\r?\n/)
    .map((evt) => evt.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n'))
    .filter(Boolean)
    .map((data) => { try { return JSON.parse(data); } catch { return null; } })
    .filter(Boolean);
  return messages.find((m) => m.id === id) ?? messages.at(-1);
}

// tools/call result -> plain object. Prefer structuredContent, then JSON in a text block.
export function parseToolResult(result) {
  if (result?.structuredContent) return result.structuredContent;
  const text = (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  try { return JSON.parse(text); } catch { return { summary: text, places: [] }; }
}

export function createMcpClient({ apiKey, url = MAPS_TOOLS_MCP_URL, fetchImpl = fetch, clientName = 'corner-table-pipeline' } = {}) {
  if (!apiKey) throw new McpError('Maps tools API key is not set', 0);
  let sessionId;
  let nextId = 1;
  let initialized = false;
  let initPromise;

  async function send(method, params, { notify = false } = {}) {
    const id = notify ? undefined : nextId++;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'X-Goog-Api-Key': apiKey };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    if (initialized) headers['MCP-Protocol-Version'] = PROTOCOL_VERSION;

    const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}), ...(notify ? {} : { id }) }) });
    sessionId = res.headers?.get?.('mcp-session-id') ?? sessionId;
    const text = await res.text();
    if (!res.ok) throw new McpError(`MCP ${method} failed with HTTP ${res.status}`, res.status, text.slice(0, 500));
    if (notify || !text) return null;

    const isSse = (res.headers?.get?.('content-type') ?? '').includes('text/event-stream');
    const msg = isSse ? parseSse(text, id) : JSON.parse(text);
    if (!msg) throw new McpError(`MCP ${method}: empty response`, 0);
    if (msg.error) throw new McpError(`MCP ${method}: ${msg.error.message}`, msg.error.code, msg.error.data);
    return msg.result;
  }

  async function init() {
    await send('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: clientName, version: '0.1.0' } });
    initialized = true;
    await send('notifications/initialized', undefined, { notify: true });
  }

  const ensureInit = () => (initPromise ??= init());

  return {
    async listTools() {
      await ensureInit();
      return (await send('tools/list', {})).tools ?? [];
    },
    async callTool(name, args) {
      await ensureInit();
      const result = await send('tools/call', { name, arguments: args });
      if (result?.isError) throw new McpError(`Tool ${name} returned an error: ${parseToolResult(result).summary ?? ''}`.trim(), 0);
      return parseToolResult(result);
    },
  };
}
