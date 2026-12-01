import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  TaskCreateBodySchema,
  TaskUpdateBodySchema,
  HabitCreateBodySchema,
  HabitUpdateBodySchema,
  CountdownCreateBodySchema,
  CountdownUpdateBodySchema,
  ProjectCreateBodySchema,
  ProjectUpdateBodySchema,
  PersonCreateBodySchema,
  PersonUpdateBodySchema,
  TaskProgressNoteCreateBodySchema,
  TaskProgressNoteUpdateBodySchema,
} from "@lumo/contracts";
import type { z } from "zod";

/**
 * Data-loss guard: every field the contract accepts in a request body must
 * actually reach the server. A client builder that silently drops a field
 * makes the UI look saved while the server never stores it — the next reload,
 * or the next response that replaces the object, wipes it (this is how task
 * progress notes vanished after an edit).
 *
 * Each case calls the real API method with an input that sets EVERY contract
 * field, captures the JSON sent over `fetch`, and checks that every contract
 * key is present and that the body passes the contract schema.
 */

let sent: { method: string; url: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  sent = [];
  vi.resetModules();
  localStorage.clear();
  localStorage.setItem("lumo.token", "jwt");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ method: String(init.method), url: String(url), body: init.body ? JSON.parse(String(init.body)) : {} });
      return { ok: true, status: 200, statusText: "OK", json: async () => ({ id: "x", progress_log: [] }) } as Response;
    }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const keysOf = (schema: z.ZodObject) => Object.keys(schema.shape).filter((k) => k !== "id");
const lastBody = () => sent[sent.length - 1].body;

function expectCarriesEveryField(schema: z.ZodObject, input: object, body: Record<string, unknown>) {
  const required = keysOf(schema);
  // The fixture itself must set every contract field, so a new contract field
  // fails here until the fixture (and then the client) is updated.
  expect(Object.keys(input).filter((k) => k !== "id").sort()).toEqual(expect.arrayContaining(required));
  expect(Object.keys(body)).toEqual(expect.arrayContaining(required));
  expect(schema.safeParse(body).success).toBe(true);
}

const NOTE = { id: "n1", date: "2026-11-21", text: "x" };

const TASK_INPUT = {
  title: { en: "T" },
  desc: { en: "D" },
  quadrant: "Q1" as const,
  today: true,
  week_focus: true,
  due: "2026-12-01",
  duration: 30,
  pomos_total: 2,
  assignee_ids: ["p1"],
  conviction: 3,
  next_step: { en: "N" },
  recurrence: "weekly" as const,
  reason: { en: "R" },
  ai_suggest: "Q2" as const,
  not_now: [],
  subtasks: [{ id: "s1", title: "S", completed: false }],
  progress: 40,
  success_rate: 65,
  risk_level: "high" as const,
  value_amount: 1200.5,
  value_currency: "USD" as const,
  tags: ["a"],
  project_id: "pr1",
  section_id: "se1",
  stage_id: "st1",
  scheduled_start: "2026-12-01T09:00",
};

describe("request bodies carry every contract field", () => {
  it("task create", async () => {
    const { api } = await import("../client");
    await api.createTask(TASK_INPUT);
    expectCarriesEveryField(TaskCreateBodySchema, TASK_INPUT, lastBody());
  });

  it("task update", async () => {
    const { api } = await import("../client");
    await api.updateTask("t1", TASK_INPUT);
    expectCarriesEveryField(TaskUpdateBodySchema, TASK_INPUT, lastBody());
  });

  it("progress note add / edit / delete go to their own endpoints", async () => {
    const { api } = await import("../client");
    await api.addProgressNote("t1", NOTE);
    expect(sent[0]).toMatchObject({ method: "POST", url: expect.stringMatching(/\/tasks\/t1\/progress-notes$/) });
    expect(TaskProgressNoteCreateBodySchema.parse(sent[0].body)).toEqual(NOTE);
    await api.editProgressNote("t1", "n1", { date: "2026-11-22", text: "y" });
    expect(sent[1]).toMatchObject({ method: "PATCH", url: expect.stringMatching(/\/tasks\/t1\/progress-notes\/n1$/) });
    expect(TaskProgressNoteUpdateBodySchema.parse(sent[1].body)).toEqual({ date: "2026-11-22", text: "y" });
    await api.deleteProgressNote("t1", "n1");
    expect(sent[2]).toMatchObject({ method: "DELETE", url: expect.stringMatching(/\/tasks\/t1\/progress-notes\/n1$/) });
  });

  const HABIT = {
    title: "H", emoji: "🏃", color: "green" as const, frequency: "times_per_week" as const,
    frequencyDays: [1], frequencyTimes: 3, frequencyInterval: 2, note: "n",
  };
  it("habit create / update", async () => {
    const { habitApi } = await import("../client");
    await habitApi.createHabit("u", HABIT);
    expectCarriesEveryField(HabitCreateBodySchema, HABIT, lastBody());
    await habitApi.updateHabit("u", "h1", HABIT);
    expectCarriesEveryField(HabitUpdateBodySchema, HABIT, lastBody());
  });

  const COUNTDOWN = {
    title: "C", date: "2026-12-24", emoji: "🎄", color: "red" as const, repeat: "yearly" as const, note: "n", calendar: "solar" as const,
  };
  it("countdown create / update", async () => {
    const { countdownApi } = await import("../client");
    await countdownApi.create("u", COUNTDOWN);
    expectCarriesEveryField(CountdownCreateBodySchema, COUNTDOWN, lastBody());
    await countdownApi.update("u", "c1", COUNTDOWN);
    expectCarriesEveryField(CountdownUpdateBodySchema, COUNTDOWN, lastBody());
  });

  const PROJECT = {
    name: "P", category: "c", color: "cyan" as const, emoji: "🚀", goals: [], content: "body",
    status: "active" as const, pinned: true, sections: [{ id: "se1", name: "G" }], stages: [{ id: "st1", name: "S" }],
  };
  it("project create / update", async () => {
    const { projectApi } = await import("../client");
    await projectApi.create(PROJECT);
    expectCarriesEveryField(ProjectCreateBodySchema, PROJECT, lastBody());
    await projectApi.update("pr1", PROJECT);
    expectCarriesEveryField(ProjectUpdateBodySchema, PROJECT, lastBody());
  });

  const PERSON = { name: "Alice", initials: "AL", color: "#5bc8d4", email: "a@example.com" };
  it("person create / update", async () => {
    const { api } = await import("../client");
    await api.createPerson(PERSON);
    expectCarriesEveryField(PersonCreateBodySchema, PERSON, lastBody());
    await api.updatePerson("p1", PERSON);
    expectCarriesEveryField(PersonUpdateBodySchema, PERSON, lastBody());
  });
});
