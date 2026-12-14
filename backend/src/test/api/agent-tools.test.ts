/**
 * API · agent tools run in-process
 *
 * The built-in chat's tools (lib/ai-tools.ts) act on the user's data through
 * the backend's own REST routes. They used to do that over HTTP on
 * 127.0.0.1:<port>; they now dispatch straight into the app (lib/internalApi)
 * and parse every answer with its contract schema. These tests run with NO
 * listening server, so any tool still going over the network fails here.
 *
 * Also pins two bugs the untyped loopback hid:
 *   - list_completed treated GET /completed's { items, nextCursor } page as an
 *     array and threw ("what did I finish recently?" always errored).
 *   - search_tasks(include_completed) did the same.
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { executeTool } from "../../lib/ai-tools.js";
import { createInternalClient, InternalApiError } from "../../lib/internalApi.js";

let token: string;

async function tool(name: string, args: Record<string, unknown> = {}): Promise<any> {
  return JSON.parse(await executeTool({ id: "t", name, args }, token, "en"));
}

describe("agent tools · in-process dispatch", () => {
  before(async () => {
    await setupDb();
    ({ token } = await newUserWithToken("agenttools"));
  });

  test("create_task then list_tasks round-trips without a listening server", async () => {
    const created = await tool("create_task", { title: "Write the MCP plan", quadrant: "Q1", today: "true" });
    assert.equal(created.created, true);
    assert.ok(created.id);
    const list = await tool("list_tasks", { quadrant: "Q1" });
    const hit = list.find((t: any) => t.id === created.id);
    assert.ok(hit, "the new task is listed");
    assert.equal(hit.title, "Write the MCP plan");
    assert.equal(hit.today, true);
  });

  test("list_completed reads the paginated history (used to throw)", async () => {
    const created = await tool("create_task", { title: "Ship PR one" });
    await tool("complete_task", { id: created.id });
    const done = await tool("list_completed", { limit: "5" });
    assert.ok(Array.isArray(done), "returns a list");
    const hit = done.find((e: any) => e.title === "Ship PR one");
    assert.ok(hit, "the completed task is in the history");
    assert.ok(hit.log_id);
    assert.ok(hit.completed_at);
  });

  test("search_tasks with include_completed finds finished tasks too (used to throw)", async () => {
    const open = await tool("create_task", { title: "Zebra open task" });
    const closed = await tool("create_task", { title: "Zebra closed task" });
    await tool("complete_task", { id: closed.id });
    const res = await tool("search_tasks", { query: "zebra", include_completed: "true" });
    assert.ok(res.results.some((t: any) => t.id === open.id));
    assert.ok(res.recently_completed.some((e: any) => e.title === "Zebra closed task"));
  });

  test("uncomplete_task reopens a completion log entry", async () => {
    const created = await tool("create_task", { title: "Reopen me" });
    await tool("complete_task", { id: created.id });
    const [entry] = (await tool("list_completed", { limit: "50" })).filter((e: any) => e.title === "Reopen me");
    const res = await tool("uncomplete_task", { log_id: entry.log_id });
    assert.equal(res.reopened, true);
    const got = await req("GET", `/v1/tasks/${created.id}`, { token });
    assert.equal(got.status, 200);
    assert.equal(got.body.completed, false);
  });

  test("get_focus_stats counts today's completions", async () => {
    const stats = await tool("get_focus_stats");
    assert.ok(stats.today_completed >= 1);
    assert.ok(stats.week_completed >= stats.today_completed);
    assert.equal(typeof stats.active_tasks, "number");
  });
});

describe("internalApi client", () => {
  before(async () => {
    await setupDb();
    ({ token } = await newUserWithToken("internalapi"));
  });

  test("a route error surfaces as InternalApiError with the route's code", async () => {
    const api = createInternalClient(token);
    await assert.rejects(api.getTask("does-not-exist"), (err: unknown) => {
      assert.ok(err instanceof InternalApiError);
      assert.equal(err.status, 404);
      return true;
    });
  });

  test("a bad token is rejected by the route's own auth", async () => {
    const api = createInternalClient("not-a-token");
    await assert.rejects(api.listAllTasks(), (err: unknown) => {
      assert.ok(err instanceof InternalApiError);
      assert.equal(err.status, 401);
      return true;
    });
  });

  test("another user's task is not reachable", async () => {
    const other = await newUserWithToken("internalapi-other");
    const mine = await createInternalClient(token).createTask({ title: { en: "Private" } });
    await assert.rejects(createInternalClient(other.token).getTask(mine.id), (err: unknown) => {
      assert.ok(err instanceof InternalApiError);
      assert.equal(err.status, 404);
      return true;
    });
  });
});
