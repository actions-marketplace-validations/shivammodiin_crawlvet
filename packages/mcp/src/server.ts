/**
 * Zero-dependency MCP stdio server over newline-delimited JSON-RPC 2.0.
 *
 * stdout carries protocol messages only. Diagnostics always go to stderr.
 */
import {
  callTool,
  createSnapshotStore,
  defaultToolDeps,
  type SnapshotStore,
  TOOL_DEFINITIONS,
  type ToolDeps,
} from './tools.ts';
import { DEFAULT_PROTOCOL_VERSION, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './version.ts';

export const JSONRPC_VERSION = '2.0' as const;
export const MAX_LINE_BYTES = 4 * 1024 * 1024;

export interface JsonRpcError {
  code: number;
  message: string;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorResponse(id: string | number | null, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: JSONRPC_VERSION, id, error: { code, message } };
}

function resultResponse(id: string | number | null, result: unknown): JsonRpcResponse {
  return { jsonrpc: JSONRPC_VERSION, id, result };
}

function mergeDeps(override?: Partial<ToolDeps>): ToolDeps {
  return override === undefined ? defaultToolDeps : { ...defaultToolDeps, ...override };
}

export async function handleRequest(
  message: unknown,
  depsOverride?: Partial<ToolDeps>,
): Promise<JsonRpcResponse | null> {
  if (Array.isArray(message)) {
    return errorResponse(null, -32600, 'Invalid Request: batch requests are not supported');
  }
  if (!isRecord(message)) {
    return errorResponse(null, -32600, 'Invalid Request');
  }

  const hasId = Object.hasOwn(message, 'id');
  if (!hasId) {
    // JSON-RPC notifications (notifications/initialized, notifications/cancelled, ...)
    // never receive a response.
    return null;
  }
  const rawId = message['id'];
  if (rawId !== null && typeof rawId !== 'string' && typeof rawId !== 'number') {
    return errorResponse(null, -32600, 'Invalid Request: id must be a string, number or null');
  }
  const id = rawId as string | number | null;

  if (message['jsonrpc'] !== JSONRPC_VERSION) {
    return errorResponse(id, -32600, 'Invalid Request: jsonrpc must be "2.0"');
  }
  const method = message['method'];
  if (typeof method !== 'string' || method === '') {
    return errorResponse(id, -32600, 'Invalid Request: method must be a string');
  }
  const params = message['params'];

  switch (method) {
    case 'initialize': {
      const paramsRecord = isRecord(params) ? params : undefined;
      const requested =
        paramsRecord !== undefined &&
        typeof paramsRecord['protocolVersion'] === 'string' &&
        paramsRecord['protocolVersion'] !== ''
          ? paramsRecord['protocolVersion']
          : DEFAULT_PROTOCOL_VERSION;
      return resultResponse(id, {
        protocolVersion: requested,
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
      });
    }
    case 'notifications/initialized':
      return resultResponse(id, {});
    case 'ping':
      return resultResponse(id, {});
    case 'tools/list':
      return resultResponse(id, { tools: TOOL_DEFINITIONS });
    case 'tools/call': {
      if (!isRecord(params)) {
        return errorResponse(
          id,
          -32602,
          'Invalid params: expected an object with name and arguments',
        );
      }
      const toolName = params['name'];
      if (typeof toolName !== 'string' || toolName === '') {
        return errorResponse(id, -32602, 'Invalid params: tool name must be a non-empty string');
      }
      const known = TOOL_DEFINITIONS.some((tool) => tool.name === toolName);
      if (!known) {
        return errorResponse(id, -32602, `Invalid params: unknown tool '${toolName}'`);
      }
      const outcome = await callTool(toolName, params['arguments'], mergeDeps(depsOverride));
      if (outcome.kind === 'error') {
        return errorResponse(id, outcome.code, outcome.message);
      }
      return resultResponse(id, outcome.result);
    }
    default:
      return errorResponse(id, -32601, `Method not found: ${method}`);
  }
}

/** Parse one JSON-RPC line and return the serialized response, or null for notifications. */
export async function handleLine(
  line: string,
  depsOverride?: Partial<ToolDeps>,
): Promise<string | null> {
  const trimmed = line.trim();
  if (trimmed === '') {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed) as unknown;
  } catch {
    return JSON.stringify(errorResponse(null, -32700, 'Parse error'));
  }
  const response = await handleRequest(parsed, depsOverride);
  if (response === null) {
    return null;
  }
  return JSON.stringify(response);
}

export interface McpServerSession {
  readonly snapshots: SnapshotStore;
  handleRequest(message: unknown): Promise<JsonRpcResponse | null>;
  handleLine(line: string): Promise<string | null>;
}

/**
 * Create an isolated MCP server session with its own ephemeral in-memory snapshot ring buffer.
 */
export function createServerSession(depsOverride?: Partial<ToolDeps>): McpServerSession {
  const snapshots = depsOverride?.snapshots ?? createSnapshotStore();
  const sessionDeps: Partial<ToolDeps> = { ...depsOverride, snapshots };
  return {
    snapshots,
    handleRequest: (message: unknown) => handleRequest(message, sessionDeps),
    handleLine: (line: string) => handleLine(line, sessionDeps),
  };
}

export interface ServeStdioOptions {
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  errorOutput?: NodeJS.WritableStream;
  deps?: Partial<ToolDeps>;
  maxLineBytes?: number;
}

export async function serveStdio(options: ServeStdioOptions = {}): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const errorOutput = options.errorOutput ?? process.stderr;
  const session = createServerSession(options.deps);
  const maxLineBytes = options.maxLineBytes ?? MAX_LINE_BYTES;

  let chunks: Buffer[] = [];
  let lineBytes = 0;
  let droppingOversized = false;
  let queue: Promise<void> = Promise.resolve();

  const enqueueLine = (line: string): void => {
    queue = queue.then(async () => {
      try {
        const response = await session.handleLine(line);
        if (response !== null) {
          output.write(`${response}\n`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errorOutput.write(`crawlvet-mcp: request failed: ${message}\n`);
      }
    });
  };

  const enqueueOversizedError = (): void => {
    const payload = JSON.stringify(
      errorResponse(
        null,
        -32600,
        `Invalid Request: line exceeds maximum size of ${maxLineBytes} bytes`,
      ),
    );
    queue = queue.then(() => {
      output.write(`${payload}\n`);
    });
  };

  const flushCurrentLine = (): void => {
    if (droppingOversized) {
      droppingOversized = false;
      chunks = [];
      lineBytes = 0;
      return;
    }
    if (lineBytes === 0) {
      return;
    }
    const buf = chunks.length === 1 ? (chunks[0] as Buffer) : Buffer.concat(chunks, lineBytes);
    chunks = [];
    lineBytes = 0;
    const trimmed =
      buf.length > 0 && buf[buf.length - 1] === 0x0d ? buf.subarray(0, buf.length - 1) : buf;
    enqueueLine(trimmed.toString('utf8'));
  };

  const consumeSegment = (segment: Buffer): void => {
    if (droppingOversized || segment.length === 0) {
      return;
    }
    if (lineBytes + segment.length > maxLineBytes) {
      chunks = [];
      lineBytes = 0;
      droppingOversized = true;
      enqueueOversizedError();
      return;
    }
    chunks.push(segment);
    lineBytes += segment.length;
  };

  await new Promise<void>((resolve) => {
    const onData = (raw: Buffer | string): void => {
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
      let start = 0;
      while (start < buf.length) {
        const nl = buf.indexOf(0x0a, start);
        if (nl === -1) {
          consumeSegment(Buffer.from(buf.subarray(start)));
          break;
        }
        consumeSegment(Buffer.from(buf.subarray(start, nl)));
        flushCurrentLine();
        start = nl + 1;
      }
    };
    const onEnd = (): void => {
      flushCurrentLine();
      resolve();
    };
    input.on('data', onData);
    input.once('end', onEnd);
    input.once('error', (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      errorOutput.write(`crawlvet-mcp: input stream error: ${message}\n`);
      resolve();
    });
  });
  await queue;
}
