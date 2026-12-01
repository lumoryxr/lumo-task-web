import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { TaskAllDetails } from "../TaskAllDetails";
import type { Task } from "@/types/task";

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => (key === "detail.all.updatesCount" ? "{n} · latest {date}" : key),
  useLocaleString: () => (s: { en?: string } | string | undefined) => (typeof s === "string" ? s : s?.en ?? ""),
}));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }) }));
const PEOPLE = [
  { id: "p1", name: "Ann Lee", initials: "AL", color: "var(--accent-primary)" },
  { id: "p2", name: "Bo Wu", initials: "BW", color: "var(--accent-primary)" },
];
vi.mock("@/store/usePeopleStore", () => ({
  usePeopleStore: (sel: (s: unknown) => unknown) => sel({ byId: (id: string) => PEOPLE.find((p) => p.id === id) }),
}));
vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: (s: unknown) => unknown) =>
    sel({ projects: [{ id: "pr1", name: "Launch", sections: [{ id: "s1", name: "This week" }], stages: [{ id: "st1", name: "Build" }] }] }),
}));

const FULL: Task = {
  id: "t1", title: { en: "Ship v2" }, quadrant: "Q1", today: true, week_focus: false, due: "2026-12-05", duration: 90,
  pomos_done: 1, pomos_total: 4, completed: false, recurrence: "weekly", scheduled_start: "2026-12-04T09:30",
  progress: 40, stage_id: "st1", project_id: "pr1", section_id: "s1", assignee_ids: ["p1", "p2"], tags: ["launch", "q4"],
  subtasks: [{ id: "a", title: "A", completed: true }, { id: "b", title: "B", completed: false }],
  progress_log: [
    { id: "n1", date: "2026-11-28", text: "x", created_at: "2026-11-28T10:00:00Z" },
    { id: "n2", date: "2026-11-30", text: "y", created_at: "2026-11-30T10:00:00Z" },
  ],
  success_rate: 70, risk_level: "high", value_amount: 120000, value_currency: "USD",
  next_step: { en: "Book the review" }, ai_suggest: "Q2", reason: { en: "It unblocks the launch" },
  created_at: "2026-11-01T08:00:00.000Z", updated_at: "2026-11-30T10:00:00.000001Z",
};

function open(task: Task = FULL) {
  render(<TaskAllDetails task={task} quadrantLabel="Urgent · Important" />);
  fireEvent.click(screen.getByRole("button", { name: /detail\.all\.title/ }));
  return screen.getByRole("region", { name: "detail.all.title" });
}
const row = (region: HTMLElement, label: string) => within(region).getByText(label).closest("[data-row]") as HTMLElement;

describe("TaskAllDetails", () => {
  it("starts folded, so the task view stays short", () => {
    render(<TaskAllDetails task={FULL} quadrantLabel="Urgent · Important" />);
    expect(screen.getByRole("button", { name: /detail\.all\.title/ })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region", { name: "detail.all.title" })).toBeNull();
  });

  it("unfolds into every field, grouped", () => {
    const region = open();
    for (const g of ["detail.all.basics", "detail.all.time", "detail.all.progress", "detail.all.assessment", "detail.all.organize", "detail.all.ai"]) {
      expect(within(region).getByRole("heading", { name: g })).toBeInTheDocument();
    }
    expect(row(region, "detail.all.quadrant")).toHaveTextContent("Q1 · Urgent · Important");
    expect(row(region, "detail.all.status")).toHaveTextContent("detail.all.status.open");
    expect(row(region, "detail.all.today")).toHaveTextContent("detail.all.yes");
    expect(row(region, "detail.all.weekFocus")).toHaveTextContent("detail.all.no");
    expect(row(region, "task.recurrence")).toHaveTextContent("task.recurrence.weekly");
    expect(row(region, "detail.due")).toHaveTextContent("2026-12-05");
    expect(row(region, "detail.estimate")).toHaveTextContent("1h 30m");
    expect(row(region, "detail.all.pomodoros")).toHaveTextContent("1/4");
    expect(row(region, "detail.all.created")).toHaveTextContent("2026");
    expect(row(region, "detail.all.updated")).toHaveTextContent("2026");
    expect(row(region, "progress.completion")).toHaveTextContent("40%");
    expect(row(region, "stage.label")).toHaveTextContent("Build");
    expect(row(region, "detail.all.subtasks")).toHaveTextContent("1/2");
    expect(row(region, "detail.all.updates")).toHaveTextContent("2 · latest 2026-11-30");
    expect(row(region, "task.successRate")).toHaveTextContent("70%");
    expect(row(region, "task.riskLevel")).toHaveTextContent("task.risk.high");
    expect(row(region, "task.value")).toHaveTextContent("$120,000");
    expect(row(region, "project.select.label")).toHaveTextContent("Launch");
    expect(row(region, "edit.section")).toHaveTextContent("This week");
    expect(row(region, "detail.all.owner")).toHaveTextContent("Ann Lee");
    expect(row(region, "detail.all.collaborators")).toHaveTextContent("Bo Wu");
    expect(row(region, "edit.tags")).toHaveTextContent("#launch");
    expect(row(region, "detail.nextstep")).toHaveTextContent("Book the review");
    expect(row(region, "detail.all.aiSuggest")).toHaveTextContent("Q2");
    expect(row(region, "detail.all.reason")).toHaveTextContent("It unblocks the launch");
  });

  it("shows a dash for anything not set, so nothing is silently missing", () => {
    const bare: Task = { id: "t2", title: { en: "Bare" }, quadrant: "unclassified", today: false, week_focus: false, due: null, duration: 0, pomos_done: 0, pomos_total: 0 };
    const region = open(bare);
    for (const label of ["detail.due", "task.successRate", "task.riskLevel", "task.value", "project.select.label", "detail.all.owner", "edit.tags", "detail.nextstep"]) {
      expect(row(region, label)).toHaveTextContent("—");
    }
  });

  it("folds back up", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /detail\.all\.title/ }));
    expect(screen.queryByRole("region", { name: "detail.all.title" })).toBeNull();
  });
});
