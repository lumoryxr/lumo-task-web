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
    updates: [],
    attention: [],
    upcoming: [],
    openValue: [],
    stages: [],
    unstaged: 0,
    goals: [],
    ...over,
  };
}

function renderCard(b: ProjectBrief, onClose = vi.fn()) {
  render(<ProjectBriefCard project={PROJECT} brief={b} userName="Alex" onClose={onClose} />);
  return { onClose, poster: screen.getByTestId("project-brief-poster") };
}

describe("ProjectBriefCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ locale: "en" });
    usePeopleStore.setState({ people: [{ id: "u1", name: "Mia Chen" }] as never });
  });

  it("leads with the project, the week, its health and a one-line summary", () => {
    const { poster } = renderCard(
      brief({
        health: "at_risk",
        doneThisWeek: [{ id: "d1", title: title("Spec"), date: "2026-12-08" }, { id: "d2", title: title("Pricing"), date: "2026-12-09" }],
        attention: [{ taskId: "r", title: title("Vendor"), reasons: ["high_risk"], due: null, overdueDays: 0, successRate: null, assigneeId: null }],
      }),
    );
    expect(within(poster).getByText("Atlas launch")).toBeInTheDocument();
    expect(within(poster).getByText(/Weekly brief · Dec 7 – 13, 2026/)).toBeInTheDocument();
    expect(within(poster).getByText("Needs attention")).toBeInTheDocument();
    expect(within(poster).getByText("2 tasks closed this week, 62% complete overall, 1 item needs attention.")).toBeInTheDocument();
  });

  it("shows the four headline numbers", () => {
    const { poster } = renderCard(brief({ doneThisWeek: [{ id: "d1", title: title("Spec"), date: "2026-12-08" }] }));
    const kpis = within(poster).getByTestId("brief-kpis");
    expect(within(kpis).getByText("62%")).toBeInTheDocument();
    expect(within(kpis).getByText("8 of 13 tasks")).toBeInTheDocument();
    expect(within(kpis).getByText("Done this week").previousSibling).toHaveTextContent("1");
    expect(within(kpis).getByText("Open tasks").previousSibling).toHaveTextContent("5");
    expect(within(kpis).getByText("Need attention").previousSibling).toHaveTextContent("0");
  });

  it("lists the latest progress, capped, with how many more there are", () => {
    const updates = Array.from({ length: 6 }, (_, i) => ({
      noteId: `n${i}`, taskId: `t${i}`, title: title(`Task ${i}`), date: "2026-12-09", text: `Update ${i}`,
    }));
    const { poster } = renderCard(brief({ updates }));
    const section = within(poster).getByRole("region", { name: "Latest progress" });
    expect(within(section).getByText("Update 0")).toBeInTheDocument();
    expect(within(section).getByText("Update 3")).toBeInTheDocument();
    expect(within(section).queryByText("Update 4")).not.toBeInTheDocument();
    expect(within(section).getByText("+2 more")).toBeInTheDocument();
  });

  it("shows why each flagged task needs attention, and who owns it", () => {
    const { poster } = renderCard(
      brief({
        health: "off_track",
        attention: [
          { taskId: "a", title: title("Data migration"), reasons: ["overdue", "high_risk"], due: "2026-12-07", overdueDays: 3, successRate: 40, assigneeId: "u1" },
        ],
      }),
    );
    const section = within(poster).getByRole("region", { name: "Risks & blockers" });
    expect(within(section).getByText("Data migration")).toBeInTheDocument();
    expect(within(section).getByText("3d overdue")).toBeInTheDocument();
    expect(within(section).getByText("High risk")).toBeInTheDocument();
    expect(within(section).getByText("Mia Chen")).toBeInTheDocument();
    expect(within(poster).getByText("Off track")).toBeInTheDocument();
  });

  it("says so plainly when a list is empty, and leaves out optional sections", () => {
    const { poster } = renderCard(brief());
    expect(within(poster).getByText("No progress notes this week.")).toBeInTheDocument();
    expect(within(poster).getByText("No overdue or high-risk tasks.")).toBeInTheDocument();
    expect(within(poster).getByText("Nothing closed this week.")).toBeInTheDocument();
    expect(within(poster).queryByRole("region", { name: "Next 7 days" })).not.toBeInTheDocument();
    expect(within(poster).queryByRole("region", { name: "Goals" })).not.toBeInTheDocument();
    expect(within(poster).queryByRole("region", { name: "Where the work is" })).not.toBeInTheDocument();
    expect(within(poster).queryByText("Open value")).not.toBeInTheDocument();
  });

  it("shows goals, stages, value and what is due next when there are any", () => {
    const { poster } = renderCard(
      brief({
        goals: [{ text: "Reach 1k MAU", pct: 40, done: false, confidence: "at_risk" }],
        stages: [{ id: "s1", name: "Build", count: 3 }],
        unstaged: 1,
        openValue: [{ currency: "USD", amount: 120000, count: 2 }],
        upcoming: [{ taskId: "u", title: title("Beta invite"), due: "2026-12-11", assigneeId: null }],
      }),
    );
    expect(within(within(poster).getByRole("region", { name: "Goals" })).getByText("Reach 1k MAU")).toBeInTheDocument();
    expect(within(within(poster).getByRole("region", { name: "Where the work is" })).getByText(/Build/)).toBeInTheDocument();
    expect(within(within(poster).getByRole("region", { name: "Next 7 days" })).getByText("Beta invite")).toBeInTheDocument();
    expect(within(poster).getByText("Open value")).toBeInTheDocument();
    expect(within(poster).getByText("$120K")).toBeInTheDocument();
  });

  it("speaks Chinese", () => {
    useAppStore.setState({ locale: "zh" });
    const { poster } = renderCard(brief({ doneThisWeek: [{ id: "d1", title: title("Spec"), date: "2026-12-08" }] }));
    expect(within(poster).getByText("本周完成 1 项任务，整体完成 62%，暂无风险项。")).toBeInTheDocument();
    expect(within(poster).getByText(/项目周报 · 2026年12月7日 – 13日/)).toBeInTheDocument();
    expect(within(poster).getByText("进展正常")).toBeInTheDocument();
  });

  it("exports only the poster as a PNG named after the project and week", async () => {
    captureAndShare.mockResolvedValueOnce("downloaded");
    const { poster } = renderCard(brief());
    fireEvent.click(screen.getByRole("button", { name: "Export image" }));
    expect(screen.getByRole("button", { name: "Exporting…" })).toBeDisabled();
    await waitFor(() => expect(captureAndShare).toHaveBeenCalledWith(poster, "atlas-launch-brief-2026-12-07.png", "Weekly project brief"));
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
