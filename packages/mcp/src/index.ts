/**
 * `crawlvet-mcp` public API: JSON-RPC handler, stdio server and read-only tools.
 */
export {
  type CompactBot,
  type CompactCheck,
  type CompactCheckReport,
  compactAdsAnalysis,
  compactCheckReport,
  compactJsonString,
  compactPlaybook,
  compactReportDiff,
  compactRobotsAnalysis,
  compactText,
  MAX_RESPONSE_CHARS,
  MAX_TOOL_TEXT_CHARS,
} from './compact.ts';
export {
  createServerSession,
  handleLine,
  handleRequest,
  JSONRPC_VERSION,
  type JsonRpcError,
  type JsonRpcResponse,
  type McpServerSession,
  type ServeStdioOptions,
  serveStdio,
} from './server.ts';
export {
  callTool,
  createSnapshotStore,
  defaultToolDeps,
  MAX_SESSION_SNAPSHOTS,
  type ScreenedTarget,
  type SnapshotStore,
  screenTargetUrl,
  TOOL_DEFINITIONS,
  type ToolAnnotations,
  type ToolCallOutcome,
  type ToolCallResult,
  type ToolDefinition,
  type ToolDeps,
} from './tools.ts';
export {
  DEFAULT_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  PROJECT_URL,
} from './version.ts';
