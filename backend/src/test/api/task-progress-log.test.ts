/**
 * API · Task progress log (进展记录)
 *   Progress notes have their own endpoints and are written one at a time:
 *   add / edit / delete a single note. A task PATCH can never replace or clear
 *   them — editing a task (any field, or a body that still carries a stale
 *   list) leaves every note in place. Completing / re-opening keeps them; a
 *   recurring task's next occurrence starts empty.
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { TaskWireSchema, MAX_PROGRESS_NOTES } from "@lumo/contracts";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";
import { execute } from "../../db/client.js";

let token = "";
let otherToken = "";

before(async () => {
  await setupDb();
  ({ token } = await newUserWithToken("progress-log"));
  ({ token: otherToken } = await newUserWithToken("progress-log-other"));
});

async function newTask(title: string, extra: Record<string, unknown> = {}) {
  const r = await req("POST", "/v1/tasks", { token, body: { title: { en: title }, ...extra } });
  assert.equal(r.status, 201);
  return r.body.id as string;
}

async function getTask(id: string) {
  const r = await req("GET", `/v1/tasks/${id}`, { token });
  assert.equal(r.status, 200);
  return r.body;
}

async function addNote(taskId: string, body: Record<string, unknown>, tk = token) {
  return req("POST", `/v1/tasks/${taskId}/progress-notes`, { token: tk, body });
}

describe("task progress notes", () => {
  test("201 → a new task has an empty log, contract-conformant", async () => {
    const r = await req("POST", "/v1/tasks", { token, body: { title: { en: "Ship" } } });
    assert.deepEqual(r.body.progress_log, []);
    TaskWireSchema.parse(r.body);
  });

  test("201 → adding a note stores it with a server timestamp and it reads back", async () => {
    const id = await newTask("Report");
    const r = await addNote(id, { date: "2026-11-20", text: "  Collected data  " });
    assert.equal(r.status, 201);
    TaskWireSchema.parse(r.body);
    assert.equal(r.body.progress_log.length, 1);
    const [n] = r.body.progress_log;
    assert.equal(n.text, "Collected data");
    assert.equal(n.date, "2026-11-20");
    assert.match(n.id, /^[A-Za-z0-9_-]+$/);
    assert.ok(n.created_at);
    assert.deepEqual((await getTask(id)).progress_log, r.body.progress_log);
  });

  test("a retry with the same client id does not duplicate the note", async () => {
    const id = await newTask("Retry");
    await addNote(id, { id: "pn_once", date: "2026-11-21", text: "Once" });
    const again = await addNote(id, { id: "pn_once", date: "2026-11-21", text: "Once" });
    assert.equal(again.status, 201);
    assert.equal(again.body.progress_log.length, 1);
  });

  test("editing the task — every edit-form field, even with a stale list in the body — keeps every note", async () => {
    const id = await newTask("Keep");
    await addNote(id, { id: "pn_k1", date: "2026-11-20", text: "Started" });
    await addNote(id, { id: "pn_k2", date: "2026-11-21", text: "Halfway" });
    const r = await req("PATCH", `/v1/tasks/${id}`, {
      token,
      body: {
        title: { en: "Keep (renamed)" },
        desc: { en: "New description" },
        quadrant: "Q2",
        duration: 50,
        pomos_total: 2,
        due: "2026-12-01",
        scheduled_start: null,
        recurrence: "none",
        assignee_ids: [],
        tags: ["x"],
        project_id: null,
        progress: 60,
        // A client must not be able to wipe notes through a task edit.
        progress_log: [],
      },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.title.en, "Keep (renamed)");
    assert.deepEqual(r.body.progress_log.map((n: { id: string }) => n.id), ["pn_k1", "pn_k2"]);
    assert.deepEqual((await getTask(id)).progress_log.map((n: { id: string }) => n.id), ["pn_k1", "pn_k2"]);
  });

  test("200 → editing one note changes only that note and marks it edited", async () => {
    const id = await newTask("Edit");
    await addNote(id, { id: "pn_e1", date: "2026-11-20", text: "First" });
    await addNote(id, { id: "pn_e2", date: "2026-11-21", text: "Second" });
    const r = await req("PATCH", `/v1/tasks/${id}/progress-notes/pn_e1`, { token, body: { text: "First (fixed)" } });
    assert.equal(r.status, 200);
    TaskWireSchema.parse(r.body);
    const [a, b] = r.body.progress_log;
    assert.equal(a.text, "First (fixed)");
    assert.equal(a.date, "2026-11-20");
    assert.ok(a.edited_at);
    assert.equal(b.text, "Second");
    assert.equal(b.edited_at, undefined);
  });

  test("200 → deleting one note removes only that note", async () => {
    const id = await newTask("Delete");
    await addNote(id, { id: "pn_d1", date: "2026-11-20", text: "Keep me" });
    await addNote(id, { id: "pn_d2", date: "2026-11-21", text: "Remove me" });
    const r = await req("DELETE", `/v1/tasks/${id}/progress-notes/pn_d2`, { token });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.progress_log.map((n: { id: string }) => n.id), ["pn_d1"]);
  });

  test("404 → an unknown note, or another user's task", async () => {
    const id = await newTask("Mine");
    assert.equal((await req("PATCH", `/v1/tasks/${id}/progress-notes/nope`, { token, body: { text: "x" } })).status, 404);
    assert.equal((await req("DELETE", `/v1/tasks/${id}/progress-notes/nope`, { token })).status, 404);
    const theirs = await addNote(id, { date: "2026-11-21", text: "sneaky" }, otherToken);
    assert.equal(theirs.status, 404);
    assert.equal(theirs.body.error.code, "NOT_FOUND");
    assert.deepEqual((await getTask(id)).progress_log, []);
  });

  test("400 → a blank note, a malformed date, or an empty edit is rejected", async () => {
    const id = await newTask("Bad");
    for (const bad of [{ date: "2026-11-21", text: "   " }, { date: "yesterday", text: "ok" }]) {
      const r = await addNote(id, bad);
      assert.equal(r.status, 400);
      assert.equal(r.body.error.code, "VALIDATION_ERROR");
    }
    await addNote(id, { id: "pn_b1", date: "2026-11-21", text: "ok" });
    const empty = await req("PATCH", `/v1/tasks/${id}/progress-notes/pn_b1`, { token, body: {} });
    assert.equal(empty.status, 400);
  });

  test(`400 → a task holding ${MAX_PROGRESS_NOTES} notes takes no more`, async () => {
    const id = await newTask("Full");
    const full = Array.from({ length: MAX_PROGRESS_NOTES }, (_, i) => ({
      id: `pn_${i}`, date: "2026-11-21", text: `n${i}`, created_at: "2026-11-21T09:00:00.000Z",
    }));
    await execute("UPDATE tasks SET progress_log_json = :j WHERE id = :id", { j: JSON.stringify(full), id });
    const r = await addNote(id, { date: "2026-11-22", text: "one more" });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "PROGRESS_LOG_FULL");
  });

  test("completing and re-opening a task keeps its notes", async () => {
    const id = await newTask("Finish");
    await addNote(id, { id: "pn_f", date: "2026-11-21", text: "Almost there" });
    assert.equal((await req("POST", `/v1/tasks/${id}/complete`, { token, body: {} })).status, 200);
    const reopened = await req("POST", `/v1/tasks/${id}/uncomplete`, { token, body: {} });
    assert.equal(reopened.status, 200);
    assert.deepEqual(reopened.body.progress_log.map((n: { id: string }) => n.id), ["pn_f"]);
  });

  test("the next occurrence of a recurring task starts with an empty log", async () => {
    const id = await newTask("Weekly sync", { recurrence: "weekly", due: "2026-11-21" });
    await addNote(id, { date: "2026-11-21", text: "Done this week" });
    const done = await req("POST", `/v1/tasks/${id}/complete`, { token, body: {} });
    assert.equal(done.status, 200);
    const list = await req("GET", "/v1/tasks", { token });
    const next = (list.body.items ?? list.body).find(
      (x: { id: string; title: { en: string } }) => x.title.en === "Weekly sync" && x.id !== id,
    );
    assert.ok(next, "next occurrence should exist");
    assert.deepEqual(next.progress_log, []);
  });
});
