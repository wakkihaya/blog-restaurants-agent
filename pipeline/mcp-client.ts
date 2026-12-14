// Minimal MCP client (Streamable HTTP, JSON-RPC 2.0) for Google Maps Platform
// "Maps Experience agent tools": https://developers.google.com/maps/ai/grounding-lite
// Endpoint: https://mapstools.googleapis.com/mcp — API key in X-Goog-Api-Key.
// Responses may arrive as plain JSON or as an SSE stream; both are handled.
import { isRecord, type FetchLike, type ToolCaller } from './types.js';

export const MAPS_TOOLS_MCP_URL = 'https://mapstools.googleapis.com/mcp';
const PROTOCOL_VERSION = '2025-06-18';

export class McpError extends Error {
  readonly code: number;
  readonly body?: unknown;
  constructor(message: string, code: number, body?: unknown) {
    super(message);
    this.name = 'McpError';
    this.code = code;
    this.body = body;
  }
}

export interface RpcMessage {
  jsonrpc?: string;
  id?: number;
  method?: string;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpTool {
  name: string;
  [field: string]: unknown;
}

export interface McpClient extends ToolCaller {
  listTools(): Promise<McpTool[]>;
}

export interface McpClientOptions {
  apiKey?: string;
  url?: string;
  fetchImpl?: FetchLike;
  clientName?: string;
}

const parseMessage = (data: string): RpcMessage | null => {
  try {
    const parsed: unknown = JSON.parse(data);
    return isRecord(parsed) ? (parsed as RpcMessage) : null;
  } catch {
    return null;
  }
};

// Pull the JSON-RPC message with the given id out of an SSE body.
export function parseSse(text: string, id?: number): RpcMessage | undefined {
  const messages = text.split(/\r?\n\r?\n/)
    .map((evt) => evt.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n'))
    .filter(Boolean)
    .map(parseMessage)
    .filter((m): m is RpcMessage => m !== null);
  return messages.find((m) => m.id === id) ?? messages.at(-1);
}

// tools/call result -> plain object. Prefer structuredContent, then JSON in a text block.
export function parseToolResult(result: unknown): unknown {
  const r = isRecord(result) ? result : {};
  if (r.structuredContent) return r.structuredContent;
  const blocks = Array.isArray(r.content) ? r.content : [];
  const text = blocks
    .filter((c): c is { type: 'text'; text: string } => isRecord(c) && c.type === 'text')
    .map((c) => c.text)
    .join('\n');
  try { return JSON.parse(text); } catch { return { summary: text, places: [] }; }
}

const summaryOf = (value: unknown): string =>
  isRecord(value) && typeof value.summary === 'string' ? value.summary : '';

export function createMcpClient({ apiKey, url = MAPS_TOOLS_MCP_URL, fetchImpl = fetch, clientName = 'local-eatery-pipeline' }: McpClientOptions = {}): McpClient {
  if (!apiKey) throw new McpError('Maps tools API key is not set', 0);
  const key = apiKey;
  // Connection state for this client instance: session id, request counter, handshake.
  let sessionId: string | undefined;
  let nextId = 1;
  let initialized = false;
  let initPromise: Promise<void> | undefined;

  function headersFor(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'X-Goog-Api-Key': key,
      ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
      ...(initialized ? { 'MCP-Protocol-Version': PROTOCOL_VERSION } : {}),
    };
  }

  async function send(method: string, params?: Record<string, unknown>, { notify = false } = {}): Promise<unknown> {
    const id = notify ? undefined : nextId++;
    const payload = { jsonrpc: '2.0', method, ...(params ? { params } : {}), ...(notify ? {} : { id }) };
    const res = await fetchImpl(url, { method: 'POST', headers: headersFor(), body: JSON.stringify(payload) });
    sessionId = res.headers?.get?.('mcp-session-id') ?? sessionId;
    const text = await res.text();
    if (!res.ok) throw new McpError(`MCP ${method} failed with HTTP ${res.status}`, res.status, text.slice(0, 500));
    if (notify || !text) return null;

    const isSse = (res.headers?.get?.('content-type') ?? '').includes('text/event-stream');
    const parsed: unknown = isSse ? parseSse(text, id) : JSON.parse(text);
    const msg = isRecord(parsed) ? (parsed as RpcMessage) : null;
    if (!msg) throw new McpError(`MCP ${method}: empty response`, 0);
    if (msg.error) throw new McpError(`MCP ${method}: ${msg.error.message}`, msg.error.code, msg.error.data);
    return msg.result;
  }

  async function init(): Promise<void> {
    await send('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: clientName, version: '0.1.0' } });
    initialized = true;
    await send('notifications/initialized', undefined, { notify: true });
  }

  const ensureInit = (): Promise<void> => (initPromise ??= init());

  return {
    async listTools() {
      await ensureInit();
      const result = await send('tools/list', {});
      return isRecord(result) && Array.isArray(result.tools) ? (result.tools as McpTool[]) : [];
    },
    async callTool(name, args) {
      await ensureInit();
      const result = await send('tools/call', { name, arguments: args });
      if (isRecord(result) && result.isError) {
        throw new McpError(`Tool ${name} returned an error: ${summaryOf(parseToolResult(result))}`.trim(), 0);
      }
      return parseToolResult(result);
    },
  };
}
