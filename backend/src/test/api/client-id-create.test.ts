/**
 * API · client-chosen ids on create (offline-first, ADR-0003 Phase 4)
 *
 * The create endpoints accept an optional client id so an offline client can
 * replay a create. Guards:
 *   • replaying the same id from the same account returns the existing record
 *     (201), never a second row and never a 500;
 *   • an id another account already uses is refused with 409 ID_TAKEN and the
 *     other account's record is untouched (no 500, no leak of its contents).
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";

let alice = "";
let bob = "";

before(async () => {
  await setupDb();
  ({ token: alice } = await newUserWithToken("cida"));
  ({ token: bob } = await newUserWithToken("cidb"));
});

const cases: Array<{ name: string; path: string; body: (id: string) => Record<string, unknown>; field: string }> = [
  { name: "task", path: "/v1/tasks", body: (id) => ({ id, title: { en: "Alice task" } }), field: "title" },
  { name: "project", path: "/v1/projects", body: (id) => ({ id, name: "Alice project" }), field: "name" },
  { name: "person", path: "/v1/people", body: (id) => ({ id, name: "Alice friend", initials: "AF", color: "#336699" }), field: "name" },
  { name: "habit", path: "/v1/habits", body: (id) => ({ id, title: "Alice habit" }), field: "title" },
  { name: "countdown", path: "/v1/countdowns", body: (id) => ({ id, title: "Alice day", date: "2027-01-01" }), field: "title" },
];

for (const c of cases) {
  describe(`POST ${c.path} with a client id (${c.name})`, () => {
    test("a replay from the same account returns the existing record", async () => {
      const id = `cid_${c.name}_replay`;
      const first = await req("POST", c.path, { token: alice, body: c.body(id) });
      assert.equal(first.status, 201, JSON.stringify(first.body));
      const again = await req("POST", c.path, { token: alice, body: c.body(id) });
      assert.equal(again.status, 201, JSON.stringify(again.body));
      assert.equal(again.body.id, id);
      assert.deepEqual(again.body, first.body);
    });

    test("an id another account uses → 409 ID_TAKEN, and theirs is untouched", async () => {
      const id = `cid_${c.name}_taken`;
      const mine = await req("POST", c.path, { token: alice, body: c.body(id) });
      assert.equal(mine.status, 201);
      const theirs = await req("POST", c.path, { token: bob, body: { ...c.body(id), [c.field]: c.field === "title" && c.name === "task" ? { en: "Bob" } : "Bob" } });
      assert.equal(theirs.status, 409, JSON.stringify(theirs.body));
      assert.equal(theirs.body.error.code, "ID_TAKEN");
      assert.ok(!JSON.stringify(theirs.body).includes("Alice"), "must not echo the other account's record");
      const still = await req("POST", c.path, { token: alice, body: c.body(id) });
      assert.deepEqual(still.body, mine.body);
    });
  });
}
