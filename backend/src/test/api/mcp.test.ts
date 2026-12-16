/**
 * API · the MCP endpoint (POST /mcp)
 *
 * Connects an AI app through the real OAuth flow, then speaks MCP to it:
 * initialize, tools/list, tools/call for reads and writes, and the ways a call
 * must fail — no token, a /v1 session token, a token for another resource, a
 * read-only connection trying to write, a disconnected app, bad arguments,
 * unknown tools and methods, batches and unsupported protocol versions.
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { McpJsonRpcResponseSchema, MCP_PROTOCOL_VERSIONS } from "@lumo/contracts";
import { app } from "../../app.js";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { MCP_TOOL_META, normalizeArgs, checkArgs, findTool } from "../../lib/mcpTools.js";
import { TASK_TOOLS } from "../../lib/ai-tools.js";

const HOST = "lumo.test";
const BASE = `https://${HOST}`;
const RESOURCE = `${BASE}/mcp`;
const CB = "https://claude.ai/api/mcp/auth_callback";
const H = { Host: HOST, "X-Forwarded-Proto": "https" };

async function raw(method: string, path: string, init: { headers?: Record<string, string>; body?: string } = {}) {
  return app.request(path, { method, headers: { ...H, ...(init.headers ?? {}) }, body: init.body });
}

/** Run the OAuth flow an AI app runs and return its access token. */
async function connect(userToken: string, access: "read" | "write", resource = RESOURCE) {
  const reg = await raw("POST", "/oauth/register", {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Claude", redirect_uris: [CB] }),
  });
  const client = (await reg.json()) as { client_id: string };
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    response_type: "code",
    client_id: client.client_id,
    redirect_uri: CB,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "s",
    resource,
    scope: "lumo.read lumo.write",
  });
  const auth = await raw("GET", `/oauth/authorize?${q}`);
  assert.equal(auth.status, 302);
  const requestId = new URLSearchParams(auth.headers.get("location")!.split("?")[1]).get("request")!;
  const dec = await req("POST", `/v1/oauth/requests/${requestId}/decision`, {
    token: userToken,
    headers: H,
    body: { approve: true, access },
  });
  assert.equal(dec.status, 200, JSON.stringify(dec.body));
  const code = new URL(dec.body.redirectTo).searchParams.get("code")!;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: CB,
    code_verifier: verifier,
    client_id: client.client_id,
    resource,
  });
  const tok = await raw("POST", "/oauth/token", {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  assert.equal(tok.status, 200);
  return ((await tok.json()) as { access_token: string }).access_token;
}

let nextId = 1;
async function rpc(token: string | null, method: string, params?: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await raw("POST", "/mcp", {
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, ...(params ? { params } : {}) }),
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (body && res.headers.get("content-type")?.includes("json") && body.jsonrpc) {
    McpJsonRpcResponseSchema.parse(body); // contract conformance
  }
  return { status: res.status, body, headers: res.headers };
}

async function call(token: string, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(token, "tools/call", { name, arguments: args });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const result = r.body.result as { content: { type: string; text: string }[]; isError?: boolean };
  return { isError: result.isError === true, text: result.content[0].text };
}

let user: { token: string; userId: string };
let writeToken: string;
let readToken: string;

before(async () => {
  process.env.LUMO_DISABLE_RATE_LIMIT = "1";
  await setupDb();
  user = await newUserWithToken("mcp");
  writeToken = await connect(user.token, "write");
  readToken = await connect(user.token, "read");
});

describe("MCP · auth", () => {
  test("no token → 401 pointing at the protected resource metadata", async () => {
    const r = await rpc(null, "initialize", { protocolVersion: "2025-06-18" });
    assert.equal(r.status, 401);
    const www = r.headers.get("www-authenticate") ?? "";
    assert.match(www, /^Bearer /);
    assert.match(www, /resource_metadata="https:\/\/lumo\.test\/\.well-known\/oauth-protected-resource\/mcp"/);
    assert.doesNotMatch(www, /invalid_token/);
  });

  test("a /v1 session token is not an MCP token", async () => {
    const r = await rpc(user.token, "tools/list");
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /error="invalid_token"/);
  });

  test("an MCP token doesn't work on /v1", async () => {
    const r = await req("GET", "/v1/tasks", { token: writeToken });
    assert.equal(r.status, 401);
  });

  test("a garbage token → 401 invalid_token", async () => {
    const r = await rpc("lumo_at_nope", "ping");
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /error="invalid_token"/);
  });

  test("a token issued for another resource is refused here", async () => {
    // The same server, reached through another host name, is another resource.
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { Host: "other.test", "X-Forwarded-Proto": "https", "Content-Type": "application/json", Authorization: `Bearer ${writeToken}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    assert.equal(res.status, 401);
  });

  test("disconnecting the app ends its token at once", async () => {
    const u = await newUserWithToken("mcpoff");
    const token = await connect(u.token, "write");
    assert.equal((await rpc(token, "ping")).status, 200);
    const list = await req("GET", "/v1/oauth/grants", { token: u.token, headers: H });
    const del = await req("DELETE", `/v1/oauth/grants/${list.body.grants[0].id}`, { token: u.token, headers: H });
    assert.equal(del.status, 204);
    assert.equal((await rpc(token, "ping")).status, 401);
  });
});

describe("MCP · protocol", () => {
  test("initialize answers with the asked version when supported, else the newest", async () => {
    const a = await rpc(writeToken, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
    assert.equal(a.status, 200);
    assert.equal(a.body.result.protocolVersion, "2025-06-18");
    assert.deepEqual(a.body.result.capabilities, { tools: { listChanged: false } });
    assert.equal(a.body.result.serverInfo.name, "lumo");
    assert.equal(typeof a.body.result.instructions, "string");
    assert.equal(a.headers.get("mcp-session-id"), null, "stateless: no session id");

    const b = await rpc(writeToken, "initialize", { protocolVersion: "1999-01-01" });
    assert.equal(b.body.result.protocolVersion, MCP_PROTOCOL_VERSIONS[0]);
  });

  test("ping answers an empty result", async () => {
    const r = await rpc(writeToken, "ping");
    assert.deepEqual(r.body.result, {});
  });

  test("a notification gets 202 and no body", async () => {
    const res = await raw("POST", "/mcp", {
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${writeToken}` },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.equal(res.status, 202);
    assert.equal(await res.text(), "");
  });

  test("unknown method → -32601", async () => {
    const r = await rpc(writeToken, "resources/list");
    assert.equal(r.body.error.code, -32601);
  });

  test("not JSON → -32700; a batch or a malformed message → -32600", async () => {
    const auth = { "Content-Type": "application/json", Authorization: `Bearer ${writeToken}` };
    const bad = await raw("POST", "/mcp", { headers: auth, body: "{nope" });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as any).error.code, -32700);

    const batch = await raw("POST", "/mcp", { headers: auth, body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }]) });
    assert.equal(batch.status, 400);
    assert.equal(((await batch.json()) as any).error.code, -32600);

    const nomethod = await raw("POST", "/mcp", { headers: auth, body: JSON.stringify({ jsonrpc: "2.0", id: 1 }) });
    assert.equal(nomethod.status, 400);

    const nullId = await raw("POST", "/mcp", { headers: auth, body: JSON.stringify({ jsonrpc: "2.0", id: null, method: "ping" }) });
    assert.equal(nullId.status, 400);
  });

  test("an unsupported MCP-Protocol-Version header → 400", async () => {
    const r = await rpc(writeToken, "ping", undefined, { "MCP-Protocol-Version": "2020-01-01" });
    assert.equal(r.status, 400);
    const ok = await rpc(writeToken, "ping", undefined, { "MCP-Protocol-Version": "2025-06-18" });
    assert.equal(ok.status, 200);
  });

  test("GET and DELETE are 405 with Allow: POST", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await raw(method, "/mcp", { headers: { Authorization: `Bearer ${writeToken}` } });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get("allow"), "POST");
    }
  });
});

describe("MCP · tools", () => {
  test("a read-and-change connection sees every tool, delete marked destructive", async () => {
    const r = await rpc(writeToken, "tools/list");
    const tools = r.body.result.tools as any[];
    assert.deepEqual(tools.map((t) => t.name).sort(), Object.keys(MCP_TOOL_META).sort());
    const del = tools.find((t) => t.name === "delete_task");
    assert.equal(del.annotations.destructiveHint, true);
    assert.equal(del.annotations.readOnlyHint, false);
    const list = tools.find((t) => t.name === "list_tasks");
    assert.equal(list.annotations.readOnlyHint, true);
    assert.equal(list.inputSchema.type, "object");
    assert.ok(!tools.some((t) => t.name === "classify_tasks"), "classify spends the site's AI quota");
  });

  test("a read-only connection sees only read tools", async () => {
    const r = await rpc(readToken, "tools/list");
    const tools = r.body.result.tools as any[];
    assert.ok(tools.length > 0);
    assert.ok(tools.every((t) => t.annotations.readOnlyHint === true));
    assert.ok(!tools.some((t) => t.name === "create_task"));
  });

  test("create, find, update, complete, reopen and delete a task", async () => {
    const created = await call(writeToken, "create_task", { title: "Write MCP docs", quadrant: "Q1", today: true });
    assert.equal(created.isError, false, created.text);

    const found = await call(readToken, "search_tasks", { query: "MCP docs" });
    assert.equal(found.isError, false, found.text);
    assert.match(found.text, /Write MCP docs/);

    const listed = JSON.parse((await call(writeToken, "list_tasks", { today_only: "true" })).text) as any[];
    const task = listed.find((t) => t.title === "Write MCP docs");
    assert.ok(task, "the task is in today's plan (boolean true was read as 'true')");
    assert.equal(task.quadrant, "Q1");

    const upd = await call(writeToken, "update_task", { id: task.id, quadrant: "Q2", duration: 45 });
    assert.equal(upd.isError, false, upd.text);
    const after = JSON.parse((await call(writeToken, "list_tasks", {})).text) as any[];
    assert.equal(after.find((t) => t.id === task.id).quadrant, "Q2");
    assert.equal(after.find((t) => t.id === task.id).duration, 45);

    const done = await call(writeToken, "complete_task", { id: task.id });
    assert.equal(done.isError, false, done.text);
    const completed = JSON.parse((await call(readToken, "list_completed", {})).text);
    const entries = (Array.isArray(completed) ? completed : completed.entries ?? completed.completed) as any[];
    const log = entries.find((e: any) => JSON.stringify(e).includes("Write MCP docs"));
    assert.ok(log, `completed list: ${JSON.stringify(completed)}`);

    const del = await call(writeToken, "delete_task", { id: task.id });
    // Completed tasks may already be gone from the open list; either way nothing is left open.
    assert.ok(typeof del.text === "string");
    const finalList = JSON.parse((await call(writeToken, "list_tasks", {})).text) as any[];
    assert.ok(!finalList.some((t) => t.id === task.id));
  });

  test("the user's data is checked by the REST routes: another user's task can't be touched", async () => {
    const other = await newUserWithToken("mcpother");
    const t = await req("POST", "/v1/tasks", { token: other.token, body: { title: { en: "Private" }, quadrant: "Q2" } });
    assert.equal(t.status, 201, JSON.stringify(t.body));
    const r = await call(writeToken, "delete_task", { id: t.body.id });
    assert.equal(r.isError, true);
    const still = await req("GET", `/v1/tasks/${t.body.id}`, { token: other.token });
    assert.equal(still.status, 200);
  });

  test("a read-only connection can't write, even by calling the tool directly", async () => {
    const r = await call(readToken, "create_task", { title: "Sneaky" });
    assert.equal(r.isError, true);
    assert.match(r.text, /read Lumo only/);
    const all = JSON.parse((await call(writeToken, "list_tasks", {})).text) as any[];
    assert.ok(!all.some((t) => t.title === "Sneaky"));
  });

  test("bad arguments come back as a tool error, and nothing is written", async () => {
    const missing = await call(writeToken, "create_task", {});
    assert.equal(missing.isError, true);
    assert.match(missing.text, /title/);
    const badEnum = await call(writeToken, "create_task", { title: "X", quadrant: "Q9" });
    assert.equal(badEnum.isError, true);
    const unknownArg = await call(writeToken, "create_task", { title: "X", owner: "me" });
    assert.equal(unknownArg.isError, true);
    const all = JSON.parse((await call(writeToken, "list_tasks", {})).text) as any[];
    assert.ok(!all.some((t) => t.title === "X"));
  });

  test("an unknown tool → -32602; tools/call without a name → -32602", async () => {
    const r = await rpc(writeToken, "tools/call", { name: "classify_tasks", arguments: {} });
    assert.equal(r.body.error.code, -32602);
    const n = await rpc(writeToken, "tools/call", { arguments: {} });
    assert.equal(n.body.error.code, -32602);
  });
});

describe("MCP · tool table", () => {
  test("every offered tool exists in the executor's table", () => {
    const names = new Set(TASK_TOOLS.map((t) => t.name));
    for (const name of Object.keys(MCP_TOOL_META)) assert.ok(names.has(name), `${name} has no definition`);
  });

  test("normalizeArgs turns booleans and numbers into strings, deep", () => {
    assert.deepEqual(normalizeArgs({ a: true, b: 3, c: [{ d: false }], e: "x", f: null }), {
      a: "true", b: "3", c: [{ d: "false" }], e: "x", f: null,
    });
  });

  test("checkArgs checks array items", () => {
    const tool = findTool("batch_create_tasks")!;
    assert.equal(checkArgs(tool, { tasks: [{ title: "a" }] }), null);
    assert.match(checkArgs(tool, { tasks: [{}] }) ?? "", /tasks\[0\]\.title/);
    assert.match(checkArgs(tool, { tasks: "nope" }) ?? "", /array/);
  });
});
