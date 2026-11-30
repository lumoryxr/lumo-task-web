import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { HabitWeekSection } from "../HabitWeekSection";
import type { Habit, HabitLog } from "@/types/task";

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));

// Week Sun 2026-06-14 … Sat 2026-06-20; "now" is Wed 2026-06-17.
const WEEK_START = new Date("2026-06-14T00:00:00");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-17T10:00:00"));
});
afterEach(() => vi.useRealTimers());

const habit = (o: Partial<Habit> = {}): Habit => ({
  id: "h1", title: "Morning Run", emoji: "🏃", color: "green", frequency: "daily", createdAt: "2026-01-01T00:00:00.000Z", ...o,
});
const log = (habitId: string, date: string): HabitLog => ({ habitId, date, completedAt: `${date}T08:00:00.000Z` });

function setup(habits: Habit[], logs: HabitLog[] = []) {
  return render(<HabitWeekSection habits={habits} logs={logs} weekStart={WEEK_START} />);
}

describe("HabitWeekSection", () => {
  it("renders nothing without habits", () => {
    const { container } = setup([]);
    expect(container.firstChild).toBeNull();
  });

  it("is a Stats card listing each habit with its emoji and name", () => {
    setup([habit(), habit({ id: "h2", title: "Read", emoji: "📚" })]);
    const card = screen.getByRole("region", { name: "stats.habits.section" });
    const rows = within(card).getAllByRole("listitem").filter((li) => li.hasAttribute("data-status"));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent("🏃");
    expect(rows[0]).toHaveTextContent("Morning Run");
    expect(rows[1]).toHaveTextContent("Read");
  });

  it("shows the week as 7 days, marking done days and today", () => {
    setup([habit()], [log("h1", "2026-06-14"), log("h1", "2026-06-16")]);
    const days = within(screen.getByRole("list", { name: "Morning Run" })).getAllByRole("listitem");
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.getAttribute("data-state"))).toEqual(["done", "missed", "done", "today", "future", "future", "future"]);
  });

  it("counts this week's check-ins against the week's target (other weeks ignored)", () => {
    setup([habit()], [log("h1", "2026-06-14"), log("h1", "2026-06-15"), log("h1", "2026-06-07")]);
    expect(screen.getByTestId("habit-count-h1").textContent).toBe("2/7");
  });

  it("judges by pace: mid-week, keeping up is On track, falling behind is Behind, a met goal is Goal met", () => {
    setup(
      [
        habit({ id: "a", title: "A" }),
        habit({ id: "b", title: "B" }),
        habit({ id: "c", title: "C", frequency: "times_per_week", frequencyTimes: 2 }),
      ],
      [
        log("a", "2026-06-14"), log("a", "2026-06-15"), log("a", "2026-06-16"), log("a", "2026-06-17"),
        log("c", "2026-06-14"), log("c", "2026-06-15"),
      ],
    );
    const rows = screen.getAllByRole("listitem").filter((li) => li.hasAttribute("data-status"));
    expect(rows.map((r) => r.getAttribute("data-status"))).toEqual(["ontrack", "behind", "done"]);
    expect(rows[0]).toHaveTextContent("stats.habits.ontrack");
    expect(rows[1]).toHaveTextContent("stats.habits.behind");
    expect(rows[2]).toHaveTextContent("stats.habits.done");
  });

  it("summarises all check-ins so far with a progress ring", () => {
    setup([habit()], [log("h1", "2026-06-14"), log("h1", "2026-06-15")]);
    expect(screen.getByTestId("habit-week-summary").textContent).toContain("2/4"); // Sun–Wed due
  });

  it("shows the running streak when there is one", () => {
    setup([habit()], [log("h1", "2026-06-16"), log("h1", "2026-06-17")]);
    expect(screen.getByRole("listitem", { name: /Morning Run/ })).toHaveTextContent("🔥 2");
  });
});
