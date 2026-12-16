import type { ToolDefinition, ToolCall } from "./ai-client.js";
import { selectTodayPlan, planTaskMinutes, effectiveBudgetHours } from "./planner.js";
import { pickPriorityTask } from "./chatIntent.js";
import { createInternalClient } from "./internalApi.js";
import type { TaskCreateInput, TaskUpdateInput } from "@lumo/contracts";

// ── Tool definitions ──────────────────────────────────────────────────────────
//
// RULE: never expose auth, delete-account, or change-password operations.
// All other app APIs are fair game so the pet can fully control the app.

export const TASK_TOOLS: ToolDefinition[] = [
  // ── Tasks ────────────────────────────────────────────────────────────────

  {
    name: "list_tasks",
    description: "List the user's active (incomplete) tasks. ALWAYS call this before update/complete/delete to get the correct task ID. Never guess an ID.",
    parameters: {
      type: "object",
      properties: {
        quadrant: {
          type: "string",
          description: "Filter by Eisenhower quadrant",
          enum: ["Q1", "Q2", "Q3", "Q4", "unclassified"],
        },
        today_only: {
          type: "string",
          description: "'true' to return only tasks in today's plan",
          enum: ["true", "false"],
        },
      },
    },
  },

  {
    name: "create_task",
    description: "Create a new task. When the user asks to add/create/记录 a task, call this immediately. Infer quadrant: Q1=urgent+important, Q2=important not urgent, Q3=urgent not important, Q4=neither. Default to Q2 if unclear.",
    parameters: {
      type: "object",
      properties: {
        title:    { type: "string", description: "Task title in the user's language" },
        quadrant: { type: "string", description: "Eisenhower quadrant", enum: ["Q1", "Q2", "Q3", "Q4", "unclassified"] },
        today:    { type: "string", description: "'true' to add to today's focus plan", enum: ["true", "false"] },
        due:      { type: "string", description: "Due date YYYY-MM-DD (optional)" },
        duration: { type: "string", description: "Estimated minutes as a number string (optional)" },
        recurrence: {
          type: "string",
          description: "Repeat schedule (optional)",
          enum: ["none", "daily", "weekdays", "weekly", "monthly"],
        },
      },
      required: ["title"],
    },
  },

  {
    name: "update_task",
    description: "Update one or more fields of an existing task. Use list_tasks first to find the ID. Can change title, quadrant, today flag, due date, duration, or recurrence.",
    parameters: {
      type: "object",
      properties: {
        id:         { type: "string", description: "Task ID from list_tasks" },
        title:      { type: "string", description: "New title" },
        quadrant:   { type: "string", description: "New Eisenhower quadrant", enum: ["Q1", "Q2", "Q3", "Q4", "unclassified"] },
        today:      { type: "string", description: "'true' = add to today, 'false' = remove", enum: ["true", "false"] },
        due:        { type: "string", description: "New due date YYYY-MM-DD, or empty string to clear" },
        duration:   { type: "string", description: "New estimated minutes as a number string" },
        recurrence: { type: "string", description: "Repeat schedule", enum: ["none", "daily", "weekdays", "weekly", "monthly"] },
      },
      required: ["id"],
    },
  },

  {
    name: "complete_task",
    description: "Mark a task as done. Records it in the completion history and triggers recurrence spawn if set.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task ID from list_tasks" },
      },
      required: ["id"],
    },
  },

  {
    name: "delete_task",
    description: "Permanently delete a task. Only call this when the user explicitly says to delete/remove/删除 a task — not just complete it.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Task ID from list_tasks" },
      },
      required: ["id"],
    },
  },

  {
    name: "list_completed",
    description: "List recently completed tasks with timestamps. Use to review what the user has accomplished.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "string", description: "Max number of entries to return (default 10, max 50)" },
      },
    },
  },

  {
    name: "uncomplete_task",
    description: "Reopen a recently completed task (undo completion). Use list_completed first to get the log ID.",
    parameters: {
      type: "object",
      properties: {
        log_id: { type: "string", description: "Completion log ID (from list_completed)" },
      },
      required: ["log_id"],
    },
  },

  // ── People / Team ─────────────────────────────────────────────────────────

  {
    name: "list_people",
    description: "List team members who can be assigned to tasks.",
    parameters: { type: "object", properties: {} },
  },

  {
    name: "create_person",
    description: "Add a new team member. Call when the user asks to add a colleague, teammate, or contact.",
    parameters: {
      type: "object",
      properties: {
        name:     { type: "string", description: "Full name" },
        initials: { type: "string", description: "2-3 character initials (e.g. 'JD')" },
        color:    { type: "string", description: "Hex color for avatar background (e.g. '#6366f1')" },
        email:    { type: "string", description: "Email address (optional)" },
      },
      required: ["name", "initials"],
    },
  },

  {
    name: "update_person",
    description: "Update a team member's details. Use list_people first to get the ID.",
    parameters: {
      type: "object",
      properties: {
        id:       { type: "string", description: "Person ID from list_people" },
        name:     { type: "string", description: "Full name" },
        initials: { type: "string", description: "2-3 character initials" },
        color:    { type: "string", description: "Hex color for avatar" },
        email:    { type: "string", description: "Email address" },
      },
      required: ["id"],
    },
  },

  {
    name: "delete_person",
    description: "Remove a team member. Only call when the user explicitly requests deletion.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Person ID from list_people" },
      },
      required: ["id"],
    },
  },

  // ── Stats / Productivity ──────────────────────────────────────────────────

  {
    name: "get_focus_stats",
    description: "Get the user's productivity statistics: tasks completed today, this week, focus minutes, and current streak.",
    parameters: { type: "object", properties: {} },
  },

  // ── AI helpers ────────────────────────────────────────────────────────────

  {
    name: "classify_tasks",
    description: "Auto-classify any unclassified tasks into Eisenhower quadrants using AI heuristics.",
    parameters: { type: "object", properties: {} },
  },

  {
    name: "get_recommended_task",
    description: "Get the highest-priority open task to work on right now (Q1 in today's plan first, then other Q1, then due or overdue, then today's plan).",
    parameters: { type: "object", properties: {} },
  },

  // ── Batch / bulk operations ───────────────────────────────────────────────

  {
    name: "batch_create_tasks",
    description: "Create multiple tasks at once. Use when the user lists several tasks to add. Each item becomes its own task.",
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          description: "Array of tasks to create",
          items: {
            type: "object",
            properties: {
              title:    { type: "string", description: "Task title" },
              quadrant: { type: "string", description: "Eisenhower quadrant", enum: ["Q1", "Q2", "Q3", "Q4", "unclassified"] },
              today:    { type: "string", description: "'true' to add to today's plan", enum: ["true", "false"] },
              due:      { type: "string", description: "Due date YYYY-MM-DD (optional)" },
            },
            required: ["title"],
          },
        },
      },
      required: ["tasks"],
    },
  },

  {
    name: "search_tasks",
    description: "Search tasks by keyword. Use when the user asks to find a specific task by name or content.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search keyword" },
        include_completed: { type: "string", description: "'true' to include recently completed tasks", enum: ["true", "false"] },
      },
      required: ["query"],
    },
  },

  {
    name: "generate_today_plan",
    description: "Automatically select the most important tasks and add them to today's plan. Picks up to 5 high-priority tasks the user hasn't planned yet. If the user mentions how much time they have (e.g. 'I only have 2 hours'), pass available_hours so the plan's total estimated time stays within that budget. If the user mentions time already committed today (e.g. meetings), pass it as busy_hours.",
    parameters: {
      type: "object",
      properties: {
        max_tasks: { type: "string", description: "Maximum number of tasks to add to today (default 5, max 10)" },
        available_hours: { type: "string", description: "Optional. Hours available today; the plan's total estimated time (sum of task durations) will not exceed this (minus busy_hours)." },
        busy_hours: { type: "string", description: "Optional. Hours already committed today that the user mentioned (e.g. 'I have 2 hours of meetings'). Subtracted from available_hours." },
      },
    },
  },

  {
    name: "reorganize_matrix",
    description: "Move multiple tasks to new quadrants at once. Use when the user asks to reorganize, reclassify, or bulk-move tasks.",
    parameters: {
      type: "object",
      properties: {
        changes: {
          type: "array",
          description: "Array of quadrant changes",
          items: {
            type: "object",
            properties: {
              id:           { type: "string", description: "Task ID from list_tasks" },
              new_quadrant: { type: "string", description: "New quadrant to move to", enum: ["Q1", "Q2", "Q3", "Q4", "unclassified"] },
            },
            required: ["id", "new_quadrant"],
          },
        },
      },
      required: ["changes"],
    },
  },
];

// ── Tool executor ─────────────────────────────────────────────────────────────
//
// Every tool acts through the backend's own REST routes, dispatched in-process
// with the caller's bearer token (lib/internalApi) — never the database — so
// ownership checks, validation and sync bookkeeping stay in the routes. Answers
// come back parsed by their @lumo/contracts schemas.

type LocalizedTitle = { en: string; zh?: string | null } | string | null | undefined;

export async function executeTool(
  tool: ToolCall,
  jwt: string,
  locale: string,
): Promise<string> {
  const api = createInternalClient(jwt);

  function titleOf(title: LocalizedTitle): string {
    if (typeof title === "string") return title;
    if (!title) return "?";
    return (locale === "zh" ? title.zh : undefined) || title.en || title.zh || "?";
  }
  function localized(text: unknown): { en: string; zh?: string } {
    const s = String(text);
    return { en: s, ...(locale === "zh" ? { zh: s } : {}) };
  }

  // The model sends every argument as a string (see TASK_TOOLS); read them
  // through these helpers so a stray type never reaches a route.
  const a = tool.args as Record<string, any>;

  switch (tool.name) {

    // ── Tasks ──────────────────────────────────────────────────────────────

    case "list_tasks": {
      const tasks = await api.listAllTasks();
      let filtered = tasks;
      if (a.quadrant) filtered = filtered.filter((t) => t.quadrant === a.quadrant);
      if (a.today_only === "true") filtered = filtered.filter((t) => t.today);
      return JSON.stringify(filtered.map((t) => ({
        id: t.id,
        title: titleOf(t.title),
        quadrant: t.quadrant,
        today: t.today,
        due: t.due ?? null,
        duration: t.duration ?? null,
        recurrence: t.recurrence ?? "none",
      })));
    }

    case "create_task": {
      const body: TaskCreateInput = {
        title: localized(a.title),
        quadrant: (a.quadrant as TaskCreateInput["quadrant"]) || "Q2",
        today: a.today === "true",
      };
      if (a.due) body.due = String(a.due);
      if (a.duration) body.duration = Math.max(0, parseInt(String(a.duration), 10) || 0);
      if (a.recurrence) body.recurrence = a.recurrence;
      const result = await api.createTask(body);
      return JSON.stringify({ created: true, id: result.id, title: titleOf(result.title) });
    }

    case "update_task": {
      const patch: TaskUpdateInput = {};
      if (a.title !== undefined)      patch.title    = localized(a.title);
      if (a.quadrant !== undefined)   patch.quadrant = a.quadrant;
      if (a.today !== undefined)      patch.today    = a.today === "true";
      if (a.due !== undefined)        patch.due      = a.due || null;
      if (a.duration !== undefined)   patch.duration = Math.max(0, parseInt(String(a.duration), 10) || 0);
      if (a.recurrence !== undefined) patch.recurrence = a.recurrence;
      const result = await api.updateTask(String(a.id), patch);
      return JSON.stringify({ updated: true, id: result.id, title: titleOf(result.title) });
    }

    case "complete_task": {
      await api.completeTask(String(a.id));
      return JSON.stringify({ completed: true, id: a.id });
    }

    case "delete_task": {
      await api.deleteTask(String(a.id));
      return JSON.stringify({ deleted: true, id: a.id });
    }

    case "list_completed": {
      const limit = Math.min(50, parseInt(String(a.limit ?? "10"), 10) || 10);
      const page = await api.listCompletedPage({ limit });
      return JSON.stringify(
        page.items.map((e) => ({
          log_id: e.id,
          title: titleOf(e.title),
          completed_at: e.completedAt,
          duration: e.duration,
          quadrant: e.quadrant,
        }))
      );
    }

    case "uncomplete_task": {
      await api.reopenCompleted(String(a.log_id));
      return JSON.stringify({ reopened: true, log_id: a.log_id });
    }

    // ── People ─────────────────────────────────────────────────────────────

    case "list_people": {
      const people = await api.listAllPeople();
      return JSON.stringify(people.map((p) => ({
        id: p.id, name: p.name, initials: p.initials, color: p.color, email: p.email,
      })));
    }

    case "create_person": {
      const result = await api.createPerson({
        name: String(a.name),
        initials: String(a.initials).slice(0, 3).toUpperCase(),
        color: a.color ? String(a.color) : "#6366f1",
        email: a.email ? String(a.email) : null,
      });
      return JSON.stringify({ created: true, id: result.id, name: result.name });
    }

    case "update_person": {
      const patch: Record<string, unknown> = {};
      if (a.name !== undefined)     patch.name     = a.name;
      if (a.initials !== undefined) patch.initials = String(a.initials).slice(0, 3).toUpperCase();
      if (a.color !== undefined)    patch.color    = a.color;
      if (a.email !== undefined)    patch.email    = a.email;
      const result = await api.updatePerson(String(a.id), patch);
      return JSON.stringify({ updated: true, id: result.id, name: result.name });
    }

    case "delete_person": {
      await api.deletePerson(String(a.id));
      return JSON.stringify({ deleted: true, id: a.id });
    }

    // ── Stats ──────────────────────────────────────────────────────────────

    case "get_focus_stats": {
      const today = new Date().toISOString().slice(0, 10);
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      weekStart.setHours(0, 0, 0, 0);
      const [weekEntries, allTasks] = await Promise.all([
        api.listCompletedSince(weekStart),
        api.listAllTasks(),
      ]);
      const todayEntries = weekEntries.filter((e) => e.completedAt.startsWith(today));
      const focusMinWeek = weekEntries.reduce((s, e) => s + (e.duration ?? 0), 0);
      return JSON.stringify({
        today_completed: todayEntries.length,
        week_completed: weekEntries.length,
        week_focus_minutes: focusMinWeek,
        active_tasks: allTasks.length,
        q1_active: allTasks.filter((t) => t.quadrant === "Q1").length,
      });
    }

    // ── AI helpers ─────────────────────────────────────────────────────────

    case "classify_tasks": {
      const result = await api.classify();
      return JSON.stringify({ classified: result.suggestions.length, suggestions: result.suggestions });
    }

    case "get_recommended_task": {
      // Picked locally from the matrix instead of POST /ai/recommend: that
      // endpoint makes its own LLM call, which nested a third sequential model
      // round inside a chat turn and pushed "what's my priority?" past the
      // client timeout. The chat model still explains the pick to the user.
      const tasks = await api.listAllTasks();
      const today = new Date().toISOString().slice(0, 10);
      const pick = pickPriorityTask(tasks, today);
      if (!pick) return JSON.stringify({ task: null, message: "No open tasks" });
      return JSON.stringify({
        task: { id: pick.id, title: titleOf(pick.title), quadrant: pick.quadrant, today: !!pick.today, due: pick.due ?? null },
      });
    }

    // ── Batch / bulk operations ────────────────────────────────────────────

    case "batch_create_tasks": {
      const items = Array.isArray(a.tasks) ? a.tasks : [];
      const created: { id: string; title: string }[] = [];
      for (const item of items.slice(0, 20)) {
        if (!item?.title) continue;
        const body: TaskCreateInput = {
          title: localized(item.title),
          quadrant: (item.quadrant as TaskCreateInput["quadrant"]) || "Q2",
          today: item.today === "true",
        };
        if (item.due) body.due = String(item.due);
        const result = await api.createTask(body);
        created.push({ id: result.id, title: titleOf(result.title) });
      }
      return JSON.stringify({ created: created.length, tasks: created });
    }

    case "search_tasks": {
      const query = String(a.query ?? "").toLowerCase().trim();
      if (!query) return JSON.stringify({ results: [] });
      const allTasks = await api.listAllTasks();
      const results = allTasks.filter((t) => titleOf(t.title).toLowerCase().includes(query))
        .slice(0, 10).map((t) => ({
          id: t.id,
          title: titleOf(t.title),
          quadrant: t.quadrant,
          today: t.today,
          due: t.due ?? null,
        }));
      if (a.include_completed === "true") {
        const recent = await api.listCompletedPage({ limit: 200 });
        const compResults = recent.items
          .filter((e) => titleOf(e.title).toLowerCase().includes(query))
          .slice(0, 5)
          .map((e) => ({ log_id: e.id, title: titleOf(e.title), completed_at: e.completedAt }));
        return JSON.stringify({ results, recently_completed: compResults });
      }
      return JSON.stringify({ results });
    }

    case "generate_today_plan": {
      const maxTasks = Math.min(10, parseInt(String(a.max_tasks ?? "5"), 10) || 5);
      const rawHours = a.available_hours != null ? parseFloat(String(a.available_hours)) : NaN;
      const availableHours = Number.isFinite(rawHours) && rawHours > 0 ? rawHours : null;

      // Subtract hours the user said are already committed today. `effective`
      // is null (no budget → top-N), 0 (fully booked → plan nothing), or the
      // positive hours left for tasks.
      const rawBusy = a.busy_hours != null ? parseFloat(String(a.busy_hours)) : NaN;
      const busyHours = Number.isFinite(rawBusy) && rawBusy > 0 ? rawBusy : 0;
      const effective = effectiveBudgetHours(availableHours, busyHours);

      const allTasks = await api.listAllTasks();
      const notToday = allTasks.filter((t) => !t.today && !t.completed);
      // effective === 0 means the day is fully booked → plan nothing (passing 0 to
      // selectTodayPlan would read as "no budget" and wrongly pick top-N).
      const toAdd = effective === 0
        ? []
        : selectTodayPlan(notToday, { maxTasks, availableHours: effective });
      const added: { id: string; title: string; quadrant: string }[] = [];
      let plannedMinutes = 0;
      for (const task of toAdd) {
        await api.updateTask(task.id, { today: true });
        plannedMinutes += planTaskMinutes(task);
        added.push({ id: task.id, title: titleOf(task.title), quadrant: task.quadrant });
      }
      return JSON.stringify({
        added: added.length,
        tasks: added,
        ...(availableHours != null
          ? {
              planned_minutes: plannedMinutes,
              budget_minutes: Math.round((effective ?? 0) * 60),
              stated_available_minutes: Math.round(availableHours * 60),
              ...(busyHours > 0 ? { busy_minutes: Math.round(busyHours * 60) } : {}),
            }
          : {}),
      });
    }

    case "reorganize_matrix": {
      const changes = Array.isArray(a.changes) ? a.changes : [];
      const updated: { id: string; new_quadrant: string }[] = [];
      for (const change of changes.slice(0, 50)) {
        if (!change?.id || !change?.new_quadrant) continue;
        await api.updateTask(String(change.id), { quadrant: change.new_quadrant });
        updated.push({ id: change.id, new_quadrant: change.new_quadrant });
      }
      return JSON.stringify({ updated: updated.length, changes: updated });
    }

    default:
      return JSON.stringify({ error: `Unknown tool: ${tool.name}` });
  }
}
