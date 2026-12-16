/**
 * The tools Lumo offers AI apps over MCP (routes/mcp.ts).
 *
 * They are the same tools the built-in pet chat uses (lib/ai-tools.ts): same
 * definitions, same executor, which acts through Lumo's own REST routes with
 * the user's identity, never the database. This file only decides which of
 * them an AI app sees and how each is labelled:
 *
 *   • `access` — "read" tools are offered to every connection; "write" tools
 *     only to one the user allowed to read and change.
 *   • `annotations` — MCP hints clients use to decide when to ask the user
 *     before a call (delete is marked destructive).
 *
 * A tool missing from MCP_TOOL_META is not offered. That is deliberate: a tool
 * added to the pet chat does not reach outside apps until someone decides it
 * should. `classify_tasks` stays out because it runs on the site's own model
 * and would spend the user's Lumo AI quota.
 */
import type { OAuthAccess } from "@lumo/contracts";
import type { ToolDefinition, ToolProperty } from "./ai-client.js";
import { TASK_TOOLS } from "./ai-tools.js";

export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: false;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: ToolDefinition["parameters"];
  access: OAuthAccess;
  annotations: McpToolAnnotations;
}

interface Meta {
  title: string;
  access: OAuthAccess;
  destructive?: boolean;
  idempotent?: boolean;
}

export const MCP_TOOL_META: Readonly<Record<string, Meta>> = {
  // Read
  list_tasks:           { title: "List open tasks", access: "read" },
  search_tasks:         { title: "Search tasks", access: "read" },
  list_completed:       { title: "List completed tasks", access: "read" },
  get_recommended_task: { title: "What to work on now", access: "read" },
  get_focus_stats:      { title: "Productivity stats", access: "read" },
  list_people:          { title: "List team members", access: "read" },
  // Write
  create_task:          { title: "Create a task", access: "write" },
  batch_create_tasks:   { title: "Create several tasks", access: "write" },
  update_task:          { title: "Update a task", access: "write", idempotent: true },
  complete_task:        { title: "Complete a task", access: "write" },
  uncomplete_task:      { title: "Reopen a completed task", access: "write" },
  delete_task:          { title: "Delete a task", access: "write", destructive: true, idempotent: true },
  generate_today_plan:  { title: "Plan today", access: "write" },
  reorganize_matrix:    { title: "Move tasks between quadrants", access: "write", idempotent: true },
  create_person:        { title: "Add a team member", access: "write" },
  update_person:        { title: "Update a team member", access: "write", idempotent: true },
  delete_person:        { title: "Remove a team member", access: "write", destructive: true, idempotent: true },
};

const MCP_TOOLS: McpTool[] = TASK_TOOLS.filter((t) => t.name in MCP_TOOL_META).map((t) => {
  const meta = MCP_TOOL_META[t.name];
  return {
    name: t.name,
    title: meta.title,
    description: t.description,
    inputSchema: t.parameters,
    access: meta.access,
    annotations: {
      title: meta.title,
      readOnlyHint: meta.access === "read",
      ...(meta.access === "write" ? { destructiveHint: meta.destructive === true } : {}),
      ...(meta.idempotent ? { idempotentHint: true } : {}),
      openWorldHint: false,
    },
  };
});

/** The tools a connection with this access may see and call. */
export function toolsFor(access: OAuthAccess): McpTool[] {
  return access === "write" ? MCP_TOOLS : MCP_TOOLS.filter((t) => t.access === "read");
}

export function findTool(name: string): McpTool | undefined {
  return MCP_TOOLS.find((t) => t.name === name);
}

/**
 * The executor reads every argument as a string (the pet chat's model sends
 * them that way). MCP clients may send `true` or `30`; turn those into the
 * strings the executor expects, inside arrays and objects too.
 */
export function normalizeArgs(value: unknown): unknown {
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(normalizeArgs);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, normalizeArgs(v)]));
  }
  return value;
}

/**
 * Check arguments against the tool's schema: required ones present, strings
 * where strings are expected and within their enum, arrays where arrays are
 * expected. Returns a reason to show the AI app, or null when they're fine.
 */
export function checkArgs(tool: McpTool, args: Record<string, unknown>): string | null {
  return checkObject(tool.inputSchema.properties, tool.inputSchema.required ?? [], args, "");
}

function checkObject(
  props: Record<string, ToolProperty>,
  required: string[],
  args: Record<string, unknown>,
  at: string,
): string | null {
  for (const key of required) {
    const v = args[key];
    if (v === undefined || v === null || v === "") return `Missing required argument "${at}${key}"`;
  }
  for (const [key, v] of Object.entries(args)) {
    const prop = props[key];
    if (!prop) return `Unknown argument "${at}${key}"`;
    if (v === undefined || v === null) continue;
    const bad = checkValue(prop, v, `${at}${key}`);
    if (bad) return bad;
  }
  return null;
}

function checkValue(prop: ToolProperty, v: unknown, path: string): string | null {
  if (prop.type === "string") {
    if (typeof v !== "string") return `Argument "${path}" must be a string`;
    if (prop.enum && !prop.enum.includes(v)) return `Argument "${path}" must be one of: ${prop.enum.join(", ")}`;
    return null;
  }
  if (prop.type === "array") {
    if (!Array.isArray(v)) return `Argument "${path}" must be an array`;
    const items = prop.items as { type?: string; properties?: Record<string, ToolProperty>; required?: string[] } | undefined;
    for (let i = 0; i < v.length; i++) {
      const item = v[i];
      if (items?.type === "object") {
        if (!item || typeof item !== "object" || Array.isArray(item)) return `Argument "${path}[${i}]" must be an object`;
        const bad = checkObject(items.properties ?? {}, items.required ?? [], item as Record<string, unknown>, `${path}[${i}].`);
        if (bad) return bad;
      }
    }
    return null;
  }
  return null;
}
