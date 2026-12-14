/**
 * The MCP endpoint: how AI apps (Claude, ChatGPT, Cursor, Claude Code, ...)
 * use a person's Lumo.
 *
 * Model Context Protocol over Streamable HTTP, kept as simple as the protocol
 * allows: stateless (no session id, no server-sent stream), one JSON-RPC
 * message per POST, a plain JSON answer. No SDK is needed for that.
 *
 *   POST /mcp    initialize · ping · tools/list · tools/call; notifications → 202
 *   GET  /mcp    405 (the server never sends messages of its own)
 *   DELETE /mcp  405 (no sessions)
 *
 * Auth is an OAuth access token from Lumo's own authorization server
 * (routes/oauthServer.ts), checked for this resource (`<api base>/mcp`). A
 * session token for /v1 is not accepted here, and an OAuth token is not
 * accepted on /v1. Without a valid token the answer is 401 with
 * `WWW-Authenticate: Bearer resource_metadata=…`, which is how a client finds
 * where to sign in.
 *
 * Tools run through the same executor as the pet chat (lib/ai-tools.ts), which
 * calls Lumo's REST routes in-process as the user with a short-lived session
 * token. That keeps ownership checks, validation and sync bookkeeping in one
 * place. Which tools a connection gets is in lib/mcpTools.ts.
 */
import { Hono, type Context, type Next } from "hono";
import {
  MCP_PROTOCOL_VERSIONS,
  McpJsonRpcMessageSchema,
  McpToolCallParamsSchema,
  type McpJsonRpcResponse,
} from "@lumo/contracts";
import { Counter } from "prom-client";
import type { Variables } from "../env.js";
import { apiBaseUrl } from "../lib/appBaseUrl.js";
import { createRateLimiter } from "../lib/rateLimit.js";
import { verifyAccessToken, type AccessTokenInfo } from "../lib/oauthServer.js";
import { executeTool } from "../lib/ai-tools.js";
import { InternalApiError } from "../lib/internalApi.js";
import { checkArgs, findTool, normalizeArgs, toolsFor } from "../lib/mcpTools.js";
import { signToken } from "../lib/jwt.js";
import { queryOne } from "../db/client.js";
import { audit } from "../lib/audit.js";
import { log } from "../lib/logger.js";
import { register } from "../lib/metrics.js";

type Env = { Variables: Variables & { mcp: AccessTokenInfo } };

const SERVER_VERSION = "1.0.0";
const LATEST_VERSION = MCP_PROTOCOL_VERSIONS[0];

const INSTRUCTIONS =
  "Lumo is the user's task manager (Eisenhower quadrants Q1-Q4, a today plan, recurring tasks, " +
  "completion history). Call list_tasks or search_tasks to find a task's id before changing it; " +
  "never guess ids. Write task titles in the user's language. Only delete when the user clearly " +
  "asks to delete; completing is not deleting.";

/** Calls per connection per minute, any method. */
const CALLS_PER_MINUTE = 60;
/** Tool calls that change data, per connection per minute. */
const WRITES_PER_MINUTE = 20;

const toolCalls = new Counter({
  name: "lumo_mcp_tool_calls_total",
  help: "MCP tool calls from AI apps, by tool and result (ok, error, invalid, denied, limited).",
  labelNames: ["tool", "result"] as const,
  registers: [register],
});

const routes = new Hono<Env>();

// ── Auth ──────────────────────────────────────────────────────────────────────

function resourceUrl(c: Context): string {
  return `${apiBaseUrl(c)}/mcp`;
}

function unauthorized(c: Context, error?: "invalid_token") {
  const metadata = `${apiBaseUrl(c)}/.well-known/oauth-protected-resource/mcp`;
  const params = [`resource_metadata="${metadata}"`];
  if (error) params.push(`error="${error}"`, `error_description="The access token is missing, expired or ended"`);
  c.header("WWW-Authenticate", `Bearer ${params.join(", ")}`);
  c.header("Cache-Control", "no-store");
  return c.json(
    { error: error ?? "unauthorized", error_description: "Connect this app to Lumo to get an access token." },
    401,
  );
}

async function requireMcpToken(c: Context<Env>, next: Next) {
  const header = c.req.header("Authorization") ?? "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return unauthorized(c);
  let info: AccessTokenInfo | null = null;
  try {
    info = await verifyAccessToken(match[1], resourceUrl(c));
  } catch (err) {
    log("error", { msg: "mcp.auth_failed", error: err instanceof Error ? err.message : String(err) });
    return c.json({ error: "server_error" }, 500);
  }
  if (!info) return unauthorized(c, "invalid_token");
  c.set("mcp", info);
  c.set("userId", info.userId);
  return next();
}

const callLimit = createRateLimiter<Env>(CALLS_PER_MINUTE, 60_000, (c) => `grant:${c.get("mcp").grantId}`);

/** Sliding one-minute count of writes per connection (in memory, like createRateLimiter). */
const writeWindows = new Map<string, { count: number; resetAt: number }>();
function takeWrite(grantId: string, now = Date.now()): boolean {
  if (process.env.LUMO_DISABLE_RATE_LIMIT === "1") return true;
  if (writeWindows.size > 10_000) {
    for (const [k, v] of writeWindows) if (now > v.resetAt) writeWindows.delete(k);
  }
  const w = writeWindows.get(grantId);
  if (!w || now > w.resetAt) {
    writeWindows.set(grantId, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (w.count >= WRITES_PER_MINUTE) return false;
  w.count++;
  return true;
}

// ── JSON-RPC helpers ──────────────────────────────────────────────────────────

type Id = string | number;

function rpcResult(id: Id, result: Record<string, unknown>): McpJsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(id: Id | null, code: number, message: string): McpJsonRpcResponse {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toolText(text: string, isError = false): Record<string, unknown> {
  return { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) };
}

// ── Methods ───────────────────────────────────────────────────────────────────

function initialize(params: Record<string, unknown> | undefined): Record<string, unknown> {
  const asked = typeof params?.protocolVersion === "string" ? params.protocolVersion : "";
  const protocolVersion = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : LATEST_VERSION;
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: "lumo", title: "Lumo", version: SERVER_VERSION },
    instructions: INSTRUCTIONS,
  };
}

function listTools(info: AccessTokenInfo): Record<string, unknown> {
  return {
    tools: toolsFor(info.access).map((t) => ({
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
    })),
  };
}

async function userLocale(userId: string): Promise<string> {
  const row = await queryOne<{ locale: string | null }>("SELECT locale FROM settings WHERE user_id = :uid", { uid: userId });
  return row?.locale === "zh" ? "zh" : "en";
}

async function callTool(
  id: Id,
  params: Record<string, unknown> | undefined,
  info: AccessTokenInfo,
): Promise<McpJsonRpcResponse> {
  const parsed = McpToolCallParamsSchema.safeParse(params ?? {});
  if (!parsed.success) return rpcError(id, -32602, "tools/call needs a tool name and an arguments object");
  const tool = findTool(parsed.data.name);
  if (!tool) {
    toolCalls.inc({ tool: "unknown", result: "invalid" });
    return rpcError(id, -32602, `Unknown tool: ${parsed.data.name}`);
  }

  const done = (result: string, body: Record<string, unknown>) => {
    toolCalls.inc({ tool: tool.name, result });
    if (tool.access === "write") {
      audit("mcp.tool.write", { userId: info.userId, grantId: info.grantId, clientId: info.clientId, tool: tool.name, result });
    }
    return rpcResult(id, body);
  };

  if (tool.access === "write" && info.access !== "write") {
    return done(
      "denied",
      toolText("This app was allowed to read Lumo only. To let it make changes, disconnect it in Lumo (Account → Connected AI apps) and connect again with read and change.", true),
    );
  }
  if (tool.access === "write" && !takeWrite(info.grantId)) {
    return done("limited", toolText(`Too many changes in a minute (limit ${WRITES_PER_MINUTE}). Wait a minute and try again.`, true));
  }

  const args = normalizeArgs(parsed.data.arguments ?? {}) as Record<string, unknown>;
  const problem = checkArgs(tool, args);
  if (problem) return done("invalid", toolText(problem, true));

  try {
    const [jwt, locale] = await Promise.all([signToken(info.userId, info.sessionVersion), userLocale(info.userId)]);
    const text = await executeTool({ id: `mcp-${id}`, name: tool.name, args }, jwt, locale);
    let failed = false;
    try {
      const out = JSON.parse(text) as unknown;
      failed = Boolean(out && typeof out === "object" && !Array.isArray(out) && "error" in out);
    } catch {
      /* plain text answer */
    }
    return done(failed ? "error" : "ok", toolText(text, failed));
  } catch (err) {
    if (err instanceof InternalApiError) {
      return done("error", toolText(`${err.code}: ${err.message}`, true));
    }
    log("error", { msg: "mcp.tool_failed", tool: tool.name, error: err instanceof Error ? err.message : String(err) });
    return done("error", toolText("Lumo couldn't run this tool just now. Try again in a moment.", true));
  }
}

// ── Routes ────────────────────────────────────────────────────────────────────

function methodNotAllowed(c: Context) {
  c.header("Allow", "POST");
  return c.body(null, 405);
}

routes.get("/mcp", methodNotAllowed);
routes.delete("/mcp", methodNotAllowed);

routes.post("/mcp", requireMcpToken, callLimit, async (c) => {
  const info = c.get("mcp");

  const version = c.req.header("MCP-Protocol-Version");
  if (version && !(MCP_PROTOCOL_VERSIONS as readonly string[]).includes(version)) {
    return c.json(rpcError(null, -32600, `Unsupported MCP-Protocol-Version: ${version}`), 400);
  }

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json(rpcError(null, -32700, "Parse error: the body is not JSON"), 400);
  }
  if (Array.isArray(body)) {
    return c.json(rpcError(null, -32600, "Batches are not supported; send one message per request"), 400);
  }
  const parsed = McpJsonRpcMessageSchema.safeParse(body);
  if (!parsed.success) {
    // A client's response to a server request would land here too; this server never sends any.
    return c.json(rpcError(null, -32600, "Invalid JSON-RPC request"), 400);
  }
  const msg = parsed.data;

  // Notifications (no id) need no answer.
  if (msg.id === undefined) return c.body(null, 202);
  if (msg.id === null) return c.json(rpcError(null, -32600, "Request id must not be null"), 400);
  const id = msg.id;

  switch (msg.method) {
    case "initialize":
      return c.json(rpcResult(id, initialize(msg.params)));
    case "ping":
      return c.json(rpcResult(id, {}));
    case "tools/list":
      return c.json(rpcResult(id, listTools(info)));
    case "tools/call":
      return c.json(await callTool(id, msg.params, info));
    default:
      return c.json(rpcError(id, -32601, `Method not found: ${msg.method}`));
  }
});

export default routes;
