import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StatsPage } from "../StatsPage";

function daysAgo(n: number, hour = 10) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}
// 1,234 tasks of 50 minutes in the last 30 days: big enough that every total
// needs thousands separators.
const ENTRIES = Array.from({ length: 1234 }, (_, i) => ({
  id: `e${i}`, title: { en: `T${i}` }, duration: 50, completedAt: daysAgo(i % 28), quadrant: "Q2",
}));

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/store/useAuthStore", () => ({
  selectIsSignedIn: () => true,
  useAuthStore: (sel?: (s: unknown) => unknown) => {
    const state = { user: { id: "u-dash", name: "Tester" } };
    return sel ? sel(state) : state;
  },
}));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: unknown) => unknown) => sel({ locale: "en" }) }));
vi.mock("@/store/useHabitsStore", () => ({ useHabitsStore: () => ({ habits: [], logs: [] }) }));
vi.mock("@/store/useProjectsStore", () => ({
  useProjectsStore: (sel: (s: unknown) => unknown) => sel({ projects: [{ id: "p1", name: "Launch", emoji: "🚀" }] }),
}));
vi.mock("@/store/useTasksStore", () => {
  const useTasksStore = (() => ({})) as unknown as { (): unknown; getState: () => unknown };
  useTasksStore.getState = () => ({ fetchAllCompleted: () => Promise.resolve(ENTRIES) });
  return { useTasksStore };
});
vi.mock("@/components/ShareCard", () => ({ ShareCard: () => null }));
vi.mock("@/components/WrappedCard", () => ({ WrappedCard: () => null }));
vi.mock("@/components/RecapsModal", () => ({ RecapsModal: () => null }));
vi.mock("@/components/StreakMilestoneCard", () => ({ StreakMilestoneCard: () => null }));
vi.mock("@/components/HabitWeekSection", () => ({ HabitWeekSection: () => null }));

function renderPage() {
  return render(
    <MemoryRouter>
      <StatsPage />
    </MemoryRouter>,
  );
}

describe("StatsPage · large numbers are grouped", () => {
  it("shows task counts and minutes with thousands separators", async () => {
    renderPage();
    const tasks = await screen.findByRole("group", { name: "stats.kpi.tasks" });
    expect(tasks).toHaveTextContent("1,234");
    // 1,234 × 50 min = 61,700 min ≈ 1,028 h
    const focus = screen.getByRole("group", { name: "stats.kpi.focus" });
    expect(focus).toHaveTextContent("61,700 stats.mins");
    expect(focus).toHaveTextContent("1,028stats.hours");
  });
});
