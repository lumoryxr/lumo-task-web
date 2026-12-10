/**
 * API · Tasks — save round-trip ("saved but not persisted" guard)
 *
 * Every field the PATCH contract accepts must come back from a fresh read
 * exactly as it was written. A field that is accepted (200) but dropped
 * somewhere — missing from the UPDATE statement, the row mapping, or the
 * migration — fails here instead of surfacing as "I saved it and it's gone".
 *
 * The sample table is keyed by the contract itself: adding a field to
 * `TaskUpdateBodySchema` without a sample here fails the suite, so a new field
 * cannot ship without its round-trip being checked.
 */
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import { TaskUpdateBodySchema, TaskWireSchema } from "@lumo/contracts";
import { req, setupDb, newUserWithToken } from "../helpers/index.js";

let token = "";
let projectA = "";
let projectB = "";

before(async () => {
  await setupDb();
  ({ token } = await newUserWithToken("roundtrip"));
  const mk = async (name: string, suffix: string) => {
    const r = await req("POST", "/v1/projects", {
      token,
      body: {
        name,
        sections: [{ id: `sec_${suffix}`, name: "Group" }],
        stages: [{ id: `stg_${suffix}`, name: "Stage" }],
      },
    });
    assert.equal(r.status, 201);
    return r.body.id as string;
  };
  projectA = await mk("A", "a");
  projectB = await mk("B", "b");
});

type Samples = Record<string, unknown>;

/** Two different values per field, so an UPDATE (not only the first write) is checked. */
function samples(): [Samples, Samples] {
  const a: Samples = {
    title: { en: "Round trip A", zh: "往返 A" },
    desc: { en: "Desc A", zh: "描述 A" },
    quadrant: "Q1",
    today: true,
    week_focus: true,
    due: "2026-12-24",
    duration: 45,
    pomos_total: 2,
    assignee_ids: [],
    conviction: 3,
    next_step: { en: "Next A" },
    recurrence: "weekly",
    reason: { en: "Reason A" },
    ai_suggest: "Q2",
    not_now: [{ id: "nn_a", reason: { en: "Later" } }],
    subtasks: [{ id: "st_a", title: "Step A", completed: false }],
    progress: 40,
    success_rate: 70,
    risk_level: "high",
    value_amount: 120000,
    value_currency: "CNY",
    tags: ["alpha"],
    project_id: projectA,
    section_id: "sec_a",
    stage_id: "stg_a",
    scheduled_start: "2026-12-20T09:30",
  };
  const b: Samples = {
    title: { en: "Round trip B", zh: "往返 B" },
    desc: { en: "Desc B" },
    quadrant: "Q3",
    today: false,
    week_focus: false,
    due: "2027-01-05",
    duration: 90,
    pomos_total: 4,
    assignee_ids: [],
    conviction: 5,
    next_step: { en: "Next B" },
    recurrence: "daily",
    reason: { en: "Reason B" },
    ai_suggest: "Q4",
    not_now: [],
    subtasks: [{ id: "st_b", title: "Step B", completed: true }],
    progress: 85,
    success_rate: 25,
    risk_level: "low",
    value_amount: 7500.5,
    value_currency: "USD",
    tags: ["beta", "gamma"],
    project_id: projectB,
    section_id: "sec_b",
    stage_id: "stg_b",
    scheduled_start: "2027-01-02T14:00",
  };
  return [a, b];
}

/** Clearable fields and their "cleared" wire value. */
const CLEARED: Samples = {
  desc: null,
  due: null,
  conviction: null,
  next_step: null,
  reason: null,
  ai_suggest: null,
  success_rate: null,
  risk_level: null,
  value_amount: null,
  value_currency: null,
  project_id: null,
  section_id: null,
  stage_id: null,
  scheduled_start: null,
};

async function readBack(id: string) {
  const r = await req("GET", `/v1/tasks/${id}`, { token });
  assert.equal(r.status, 200);
  return TaskWireSchema.parse(r.body) as Record<string, unknown>;
}

function assertKept(saved: Record<string, unknown>, sent: Samples, step: string) {
  for (const [key, value] of Object.entries(sent)) {
    assert.deepEqual(saved[key], value, `${step}: "${key}" was accepted but not persisted`);
  }
}

describe("PATCH /v1/tasks/:id — every contract field round-trips", () => {
  test("the sample table covers every PATCH field (add a sample when the contract grows)", () => {
    const [a, b] = samples();
    // `id` is the task's identity (a client-chosen id on create), not a stored field.
    const fields = Object.keys(TaskUpdateBodySchema.shape).filter((k) => k !== "id").sort();
    assert.deepEqual(Object.keys(a).sort(), fields);
    assert.deepEqual(Object.keys(b).sort(), fields);
    for (const key of Object.keys(CLEARED)) assert.ok(fields.includes(key), `${key} is not a PATCH field`);
  });

  test("written, changed and cleared values all read back exactly", async () => {
    const [a, b] = samples();
    const created = await req("POST", "/v1/tasks", { token, body: { title: { en: "Round trip" } } });
    assert.equal(created.status, 201);
    const id = created.body.id as string;

    for (const [step, body] of [["first write", a], ["change", b], ["clear", CLEARED]] as const) {
      const r = await req("PATCH", `/v1/tasks/${id}`, { token, body });
      assert.equal(r.status, 200, `${step}: ${JSON.stringify(r.body)}`);
      // The response must already show the write…
      assertKept(r.body, body, `${step} (response)`);
      // …and so must a fresh read.
      assertKept(await readBack(id), body, `${step} (read back)`);
    }
  });

  test("a create keeps every field it is given (POST, then a fresh read)", async () => {
    for (const sample of samples()) {
      const r = await req("POST", "/v1/tasks", { token, body: sample });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assertKept(r.body, sample, "create (response)");
      assertKept(await readBack(r.body.id as string), sample, "create (read back)");
    }
  });

  test("each field alone round-trips (a PATCH carrying only that field)", async () => {
    const [a] = samples();
    const created = await req("POST", "/v1/tasks", {
      token,
      body: { title: { en: "Single" }, project_id: projectA },
    });
    const id = created.body.id as string;
    for (const [key, value] of Object.entries(a)) {
      const r = await req("PATCH", `/v1/tasks/${id}`, { token, body: { [key]: value } });
      assert.equal(r.status, 200, `${key}: ${JSON.stringify(r.body)}`);
      assertKept(await readBack(id), { [key]: value }, `only ${key}`);
    }
  });
});
