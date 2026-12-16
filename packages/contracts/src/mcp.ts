import { z } from "zod";

/**
 * The MCP endpoint (`POST /mcp`): Model Context Protocol over "Streamable
 * HTTP", stateless, answering with plain JSON. Each request body is one
 * JSON-RPC 2.0 message; the method-specific `params` and `result` shapes are
 * MCP's own (https://modelcontextprotocol.io/specification), so they are kept
 * open here and checked by the server per method.
 */

/** Protocol versions the server speaks, newest first. */
export const MCP_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export type McpProtocolVersion = (typeof MCP_PROTOCOL_VERSIONS)[number];

const JsonRpcIdSchema = z.union([z.string(), z.number()]);

/** A request (with `id`) or a notification (without). Batches are not accepted. */
export const McpJsonRpcMessageSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: JsonRpcIdSchema.nullable().optional(),
  method: z.string().min(1),
  params: z.record(z.string(), z.unknown()).optional(),
});
export type McpJsonRpcMessage = z.infer<typeof McpJsonRpcMessageSchema>;

export const McpJsonRpcErrorSchema = z.object({
  code: z.number().int(),
  message: z.string(),
  data: z.unknown().optional(),
});

/** The answer to a request: exactly one of `result` or `error`. */
export const McpJsonRpcResponseSchema = z.union([
  z.object({ jsonrpc: z.literal("2.0"), id: JsonRpcIdSchema, result: z.record(z.string(), z.unknown()) }),
  z.object({ jsonrpc: z.literal("2.0"), id: JsonRpcIdSchema.nullable(), error: McpJsonRpcErrorSchema }),
]);
export type McpJsonRpcResponse = z.infer<typeof McpJsonRpcResponseSchema>;

/** `tools/call` params. */
export const McpToolCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

/** Body of a 401/403 from /mcp (the `WWW-Authenticate` header says where to sign in). */
export const McpAuthErrorSchema = z.object({
  error: z.string(),
  error_description: z.string().optional(),
});
