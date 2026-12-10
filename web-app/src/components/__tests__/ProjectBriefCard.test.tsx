import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { Project } from "@/types/task";
import type { ProjectBrief } from "@/utils/projectBrief";

const captureAndShare = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();

vi.mock("@/utils/share", () => ({
  captureAndShare: (...a: unknown[]) => captureAndShare(...a),
  isShareCancellation: (e: unknown) => e instanceof DOMException && e.name === "AbortError",
}));
vi.mock("@/store/useToastStore", () => ({
  toast: { error: (...a: unknown[]) => toastError(...a), success: (...a: unknown[]) => toastSuccess(...a) },
}));

import { useAppStore } from "@/store/useAppStore";
import { usePeopleStore } from "@/store/usePeopleStore";
import { ProjectBriefCard } from "../ProjectBriefCard";

const PROJECT = {
  id: "p1", name: "Atlas launch", color: "green", emoji: "🚀", goals: [], status: "active", pinned: false, sections: [], stages: [],
} as unknown as Project;

const title = (en: string) => ({ en, zh: en });

function brief(over: Partial<ProjectBrief> = {}): ProjectBrief {
  return {
    weekStart: "2026-12-07",
    weekEnd: "2026-12-13",
    health: "on_track",
    progressPct: 62,
    doneTotal: 8,
    openCount: 5,
    total: 13,
    doneThisWeek: [],
    attention: [],
    openValue: [],
    stages: [],
    unstaged: 0,
    goals: [],
    daily: ["07", "08", "09", "10", "11", "12", "13"].map((d) => ({ date: `2026-12-${d}`, count: 0 })),
    groups: [],
    people: [],
    nextCount: 0,
    ...over,
  };
}

const closed = (id: string, name: string, date: string, extra: Partial<ProjectBrief["doneThisWeek"][number]> = {}) => ({
  id, taskId: id, title: title(name), date, assigneeId: null, subtasks: [], ...extra,
});
const row = (over: Partial<ProjectBrief["groups"][number]["tasks"][number]> = {}) => ({
  taskId: "t1", title: title("Checkout flow"), assigneeIds: [], stage: null, stageIndex: null, due: null, overdueDays: 0, progress: 0,
  riskLevel: null, successRate: null, value: null, subtasksDone: 0, subtasksTotal: 0, latestNote: null, ...over,
});

function renderCard(b: ProjectBrief, onClose = vi.fn()) {
  render(<ProjectBriefCard project={PROJECT} brief={b} userName="Alex" onClose={onClose} />);
  return { onClose, poster: screen.getByTestId("project-brief-poster") };
}
const region = (poster: HTMLElement, name: string) => within(within(poster).getByRole("region", { name }));

describe("ProjectBriefCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ locale: "en" });
    usePeopleStore.setState({ people: [{ id: "u1", name: "Mia Chen" }, { id: "u2", name: "Leo Wang" }] as never });
  });

  it("leads with the project, the week, its health and a one-line summary", () => {
    const { poster } = renderCard(
      brief({
        health: "at_risk",
        doneThisWeek: [closed("d1", "Spec", "2026-12-08"), closed("d2", "Pricing", "2026-12-09")],
        attention: [{ taskId: "r", title: title("Vendor"), reasons: ["high_risk"], due: null, overdueDays: 0, successRate: null, assigneeId: null }],
      }),
    );
    expect(within(poster).getByText("Atlas launch")).toBeInTheDocument();
    expect(within(poster).getByText(/Weekly brief · Dec 7 – 13, 2026/)).toBeInTheDocument();
    expect(within(poster).getByText("Needs attention")).toBeInTheDocument();
    expect(within(poster).getByText("2 tasks closed this week, 62% complete overall, 1 item needs attention.")).toBeInTheDocument();
  });

  it("is 1080 px wide (exported at 3× for a sharp image) and flat: no gradients or drop shadows in the image", () => {
    const { poster } = renderCard(brief());
    expect(poster.style.width).toBe("1080px");
    expect(poster.outerHTML).not.toMatch(/gradient|box-shadow/);
  });

  it("a. sums up the week in numbers and charts", () => {
    const daily = brief().daily.map((d, i) => ({ ...d, count: i === 1 ? 3 : i === 2 ? 1 : 0 }));
    const { poster } = renderCard(
      brief({
        daily,
        nextCount: 4,
        openValue: [{ currency: "USD", amount: 120000, count: 2 }],
        doneThisWeek: [closed("d1", "Spec", "2026-12-08")],
        attention: [{ taskId: "r", title: title("Vendor"), reasons: ["overdue"], due: "2026-12-08", overdueDays: 2, successRate: null, assigneeId: "u1" }],
      }),
    );
    const s = region(poster, "Summary");
    const kpis = within(s.getByTestId("brief-kpis"));
    expect(kpis.getByText("62%")).toBeInTheDocument();
    expect(kpis.getByText("Done this week").previousSibling).toHaveTextContent("1");
    expect(kpis.getByText("Open tasks").previousSibling).toHaveTextContent("5");
    expect(kpis.getByText("Need attention").previousSibling).toHaveTextContent("1");
    expect(kpis.getByText("Next 7 days").previousSibling).toHaveTextContent("4");
    expect(kpis.getByText("Open value").previousSibling).toHaveTextContent("$120K");
    // Closed per day, Monday to Sunday.
    const bars = within(s.getByTestId("brief-daily")).getAllByTestId("brief-daily-bar");
    expect(bars.map((b) => b.textContent)).toEqual(["0Mon", "3Tue", "1Wed", "0Thu", "0Fri", "0Sat", "0Sun"]);
    // Status split: done / needs attention / in progress.
    const status = within(s.getByTestId("brief-status"));
    expect(status.getByText("Done").nextSibling).toHaveTextContent("8");
    expect(status.getByText("Flagged").nextSibling).toHaveTextContent("1");
    expect(status.getByText("In progress").nextSibling).toHaveTextContent("4");
    // What needs attention, with why and who.
    expect(s.getByText("Vendor")).toBeInTheDocument();
    expect(s.getByText("2d overdue")).toBeInTheDocument();
    expect(s.getByText("Mia Chen")).toBeInTheDocument();
  });

  it("b. shows team goals with current / target and progress", () => {
    const { poster } = renderCard(
      brief({
        goals: [
          { text: "Revenue", pct: 40, done: false, confidence: "at_risk", kpi: true, current: 480000, target: 1200000, start: undefined, unit: "USD" },
          { text: "Ship beta", pct: 100, done: true, confidence: undefined, kpi: false, current: undefined, target: undefined, start: undefined, unit: undefined },
        ],
      }),
    );
    const g = region(poster, "Team goals");
    expect(g.getByText("Revenue")).toBeInTheDocument();
    expect(g.getByText("480,000 / 1,200,000 USD")).toBeInTheDocument();
    expect(g.getByText("40%")).toBeInTheDocument();
    expect(g.getByText("At risk")).toBeInTheDocument();
    expect(g.getByText("Ship beta")).toBeInTheDocument();
    expect(g.getByText("Achieved")).toBeInTheDocument();
  });

  it("c. counts open tasks per stage", () => {
    const { poster } = renderCard(brief({ stages: [{ id: "s1", name: "Build", count: 3 }, { id: "s2", name: "QA", count: 0 }], unstaged: 1 }));
    const st = region(poster, "Tasks by stage");
    const rows = st.getAllByTestId("brief-stage");
    expect(rows.map((r) => r.textContent)).toEqual(["Build3", "QA0", "No stage1"]);
  });

  it("d. lists open tasks by group with their key facts and latest note", () => {
    const { poster } = renderCard(
      brief({
        stages: [{ id: "s1", name: "Plan", count: 0 }, { id: "s2", name: "Build", count: 1 }, { id: "s3", name: "Test", count: 0 }],
        groups: [
          {
            id: "g1",
            name: "Design",
            tasks: [
              row({
                assigneeIds: ["u1", "u2"], stage: "Build", stageIndex: 1, due: "2026-12-08", overdueDays: 2, progress: 60, riskLevel: "high",
                successRate: 70, value: { amount: 120000, currency: "USD" }, subtasksDone: 2, subtasksTotal: 3,
                latestNote: { text: "Waiting on legal review", date: "2026-12-09" },
              }),
            ],
          },
          { id: null, name: null, tasks: [row({ taskId: "t2", title: title("Docs") })] },
        ],
      }),
    );
    const d = region(poster, "Current tasks");
    expect(d.getByText("Design")).toBeInTheDocument();
    expect(d.getByText("Ungrouped")).toBeInTheDocument();
    const first = within(d.getByText("Checkout flow").closest("li") as HTMLElement);
    expect(first.getByText("Mia Chen, Leo Wang")).toBeInTheDocument();
    // Far right: where it is in the flow (stage, step of the track) and how far along.
    const status = within(first.getByTestId("brief-task-status"));
    expect(status.getByText("Build")).toBeInTheDocument();
    expect(status.getByText("2/3")).toBeInTheDocument();
    expect(status.getByText("60%")).toBeInTheDocument();
    expect(first.getByText("Due Dec 8")).toBeInTheDocument();
    expect(first.getByText("2d overdue")).toBeInTheDocument();
    expect(first.getByText("High risk")).toBeInTheDocument();
    expect(first.getByText("70% success")).toBeInTheDocument();
    expect(first.getByText("$120K")).toBeInTheDocument();
    expect(first.getByText("Subtasks 2/3")).toBeInTheDocument();
    expect(first.getByText("Waiting on legal review")).toBeInTheDocument();
    expect(first.getByText("Dec 9")).toBeInTheDocument();
    const second = within(d.getByText("Docs").closest("li") as HTMLElement);
    expect(second.getByText("Unassigned")).toBeInTheDocument();
    const status2 = within(second.getByTestId("brief-task-status"));
    expect(status2.getByText("No stage")).toBeInTheDocument();
    expect(status2.getByText("0%")).toBeInTheDocument();
    expect(second.getByText("No progress note yet")).toBeInTheDocument();
  });

  it("d. caps a long task list with how many more there are", () => {
    const tasks = Array.from({ length: 45 }, (_, i) => row({ taskId: `t${i}`, title: title(`Task ${i}`) }));
    const { poster } = renderCard(brief({ groups: [{ id: null, name: null, tasks }] }));
    const d = region(poster, "Current tasks");
    expect(d.getByText("Task 39")).toBeInTheDocument();
    expect(d.queryByText("Task 40")).not.toBeInTheDocument();
    expect(d.getByText("+5 more")).toBeInTheDocument();
  });

  it("e. lists what closed this week with each task's subtasks", () => {
    const { poster } = renderCard(
      brief({
        doneThisWeek: [
          closed("d1", "Spec", "2026-12-08", {
            assigneeId: "u1",
            subtasks: [{ id: "a", title: "Draft", completed: true }, { id: "b", title: "Sign-off", completed: false }],
          }),
          closed("d2", "Pricing", "2026-12-09"),
        ],
      }),
    );
    const e = region(poster, "Completed this week");
    const spec = within(e.getByText("Spec").closest("li") as HTMLElement);
    expect(spec.getByText("Mia Chen")).toBeInTheDocument();
    expect(spec.getByText("Dec 8")).toBeInTheDocument();
    expect(spec.getByText("Subtasks 1/2")).toBeInTheDocument();
    expect(spec.getByText("Draft").closest("[data-done]")).toHaveAttribute("data-done", "true");
    expect(spec.getByText("Sign-off").closest("[data-done]")).toHaveAttribute("data-done", "false");
    expect(e.getByText("Pricing")).toBeInTheDocument();
  });

  it("f. reports work per person and what is planned next", () => {
    const { poster } = renderCard(
      brief({
        openCount: 4,
        nextCount: 3,
        doneThisWeek: [
          closed("d1", "Spec", "2026-12-08", { subtasks: [1, 2, 3].map((n) => ({ id: `a${n}`, title: `a${n}`, completed: true })) }),
          closed("d2", "Pricing", "2026-12-09", { subtasks: [1, 2].map((n) => ({ id: `b${n}`, title: `b${n}`, completed: true })).concat({ id: "b3", title: "b3", completed: false }) }),
        ],
        people: [
          { id: "u1", done: 2, subtasksDone: 5, open: 3, next: 2 },
          { id: null, done: 0, subtasksDone: 0, open: 1, next: 1 },
        ],
      }),
    );
    const f = region(poster, "People & workload");
    const rows = f.getAllByTestId("brief-person");
    expect(rows.map((r) => r.textContent)).toEqual(["Mia Chen2532", "Unassigned0011"]);
    expect(f.getByTestId("brief-people-total")).toHaveTextContent("Total2543");
  });

  it("says so plainly when there is nothing to show", () => {
    const { poster } = renderCard(brief());
    expect(within(poster).getByText("Nothing closed this week.")).toBeInTheDocument();
    expect(within(poster).getByText("No open tasks.")).toBeInTheDocument();
    expect(within(poster).getByText("No stages set up for this project.")).toBeInTheDocument();
    expect(within(poster).getByText("No goals set yet.")).toBeInTheDocument();
    expect(within(poster).getByText("No one is assigned to tasks yet.")).toBeInTheDocument();
    expect(within(poster).getByText("No overdue or high-risk tasks.")).toBeInTheDocument();
  });

  it("speaks Chinese", () => {
    useAppStore.setState({ locale: "zh" });
    const { poster } = renderCard(brief({ doneThisWeek: [closed("d1", "Spec", "2026-12-08")] }));
    expect(within(poster).getByText("本周完成 1 项任务，整体完成 62%，暂无风险项。")).toBeInTheDocument();
    expect(within(poster).getByText(/项目周报 · 2026年12月7日 – 13日/)).toBeInTheDocument();
    expect(within(poster).getByText("进展正常")).toBeInTheDocument();
    expect(within(poster).getByRole("region", { name: "人员分工与完成" })).toBeInTheDocument();
    const bars = within(within(poster).getByTestId("brief-daily")).getAllByTestId("brief-daily-bar");
    expect(bars[0].textContent).toBe("0周一");
  });

  it("exports only the poster as a PNG named after the project and week", async () => {
    captureAndShare.mockResolvedValueOnce("downloaded");
    const { poster } = renderCard(brief());
    fireEvent.click(screen.getByRole("button", { name: "Export image" }));
    expect(screen.getByRole("button", { name: "Exporting…" })).toBeDisabled();
    await waitFor(() => expect(captureAndShare).toHaveBeenCalledWith(poster, "atlas-launch-brief-2026-12-07.png", "Weekly project brief", { scale: 3 }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Brief saved as an image"));
    expect(screen.getByRole("button", { name: "Export image" })).toBeEnabled();
  });

  it("tells the user when the export fails, but not when they dismiss the share sheet", async () => {
    captureAndShare.mockRejectedValueOnce(new Error("canvas"));
    renderCard(brief());
    fireEvent.click(screen.getByRole("button", { name: "Export image" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));

    captureAndShare.mockRejectedValueOnce(new DOMException("x", "AbortError"));
    fireEvent.click(await screen.findByRole("button", { name: "Export image" }));
    await waitFor(() => expect(captureAndShare).toHaveBeenCalledTimes(2));
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it("closes from its close button", () => {
    const { onClose } = renderCard(brief());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
