import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { currentStreak, isCompletedToday, completionRate, longestStreak, toDateStr, habitWeek, habitsWeekSummary } from "../habits";
import type { Habit, HabitLog } from "@/types/task";

const DAILY_HABIT: Habit = {
  id: "h1",
  title: "Morning run",
  color: "green",
  frequency: "daily",
  createdAt: "2024-01-01T00:00:00.000Z",
};

const WEEKDAY_HABIT: Habit = {
  id: "h2",
  title: "Read",
  color: "amber",
  frequency: "weekdays",
  createdAt: "2024-01-01T00:00:00.000Z",
};

function log(habitId: string, date: string): HabitLog {
  return { habitId, date, completedAt: `${date}T08:00:00.000Z` };
}

// Fix "today" to a known Tuesday (2026-05-19)
const FIXED_NOW = new Date("2026-05-19T10:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("toDateStr", () => {
  it("formats date correctly", () => {
    expect(toDateStr(new Date("2026-05-19T00:00:00"))).toBe("2026-05-19");
  });
});

describe("currentStreak", () => {
  it("returns 0 when no logs", () => {
    expect(currentStreak(DAILY_HABIT, [])).toBe(0);
  });

  it("returns 1 when only today is logged", () => {
    const logs = [log("h1", "2026-05-19")];
    expect(currentStreak(DAILY_HABIT, logs)).toBe(1);
  });

  it("counts consecutive days including today", () => {
    const logs = [
      log("h1", "2026-05-17"),
      log("h1", "2026-05-18"),
      log("h1", "2026-05-19"),
    ];
    expect(currentStreak(DAILY_HABIT, logs)).toBe(3);
  });

  it("breaks streak on gap (daily habit)", () => {
    const logs = [
      log("h1", "2026-05-16"),
      // gap on 17th
      log("h1", "2026-05-18"),
      log("h1", "2026-05-19"),
    ];
    expect(currentStreak(DAILY_HABIT, logs)).toBe(2);
  });

  it("counts weekday streak correctly, skipping weekend", () => {
    // Fixed date is Tuesday May 19. Weekend was Sat/Sun May 16/17.
    // Mon May 18 + Tue May 19 = streak of 2 (weekend is not scheduled)
    const logs = [
      log("h2", "2026-05-18"),
      log("h2", "2026-05-19"),
    ];
    expect(currentStreak(WEEKDAY_HABIT, logs)).toBe(2);
  });

  it("does not break streak when today is not yet completed (streak from yesterday)", () => {
    const logs = [
      log("h1", "2026-05-18"),
      // today not done yet
    ];
    // Streak counts yesterday but today (skipped) does not break it
    expect(currentStreak(DAILY_HABIT, logs)).toBe(1);
  });
});

describe("isCompletedToday", () => {
  it("returns false when no logs", () => {
    expect(isCompletedToday(DAILY_HABIT, [])).toBe(false);
  });

  it("returns true when today logged", () => {
    const logs = [log("h1", "2026-05-19")];
    expect(isCompletedToday(DAILY_HABIT, logs)).toBe(true);
  });

  it("returns false when only yesterday logged", () => {
    const logs = [log("h1", "2026-05-18")];
    expect(isCompletedToday(DAILY_HABIT, logs)).toBe(false);
  });
});

describe("completionRate", () => {
  it("returns 0 for no logs", () => {
    expect(completionRate(DAILY_HABIT, [], 7)).toBe(0);
  });

  it("returns 1.0 when all 7 days completed (daily)", () => {
    const logs = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(FIXED_NOW);
      d.setDate(d.getDate() - i);
      return log("h1", toDateStr(d));
    });
    expect(completionRate(DAILY_HABIT, logs, 7)).toBe(1);
  });

  it("handles partial completion", () => {
    const logs = [log("h1", "2026-05-19"), log("h1", "2026-05-18")];
    const rate = completionRate(DAILY_HABIT, logs, 7);
    expect(rate).toBeCloseTo(2 / 7);
  });
});

describe("longestStreak", () => {
  it("returns 0 for no logs", () => {
    expect(longestStreak(DAILY_HABIT, [])).toBe(0);
  });

  it("returns correct longest streak", () => {
    // 3 consecutive days, gap, 1 day
    const logs = [
      log("h1", "2026-05-12"),
      log("h1", "2026-05-13"),
      log("h1", "2026-05-14"),
      // gap 15
      log("h1", "2026-05-16"),
    ];
    expect(longestStreak(DAILY_HABIT, logs)).toBe(3);
  });
});

// ── Habits page overview (week strip + today summary) ────────────────────────
import { lastNDays, habitsOverview } from "../habits";

describe("lastNDays", () => {
  const H = { id: "w", title: "Workout", color: "green", frequency: "weekdays", createdAt: "2024-01-01T00:00:00.000Z" } as const;

  it("returns the last 7 days oldest first, marking done, scheduled and today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 10)); // Thu 26 Nov 2026
    try {
      const days = lastNDays(H, [{ habitId: "w", date: "2026-11-25", completedAt: "" }], 7);
      expect(days).toHaveLength(7);
      expect(days[0].date).toBe("2026-11-20"); // Friday
      expect(days[6]).toMatchObject({ date: "2026-11-26", isToday: true, scheduled: true, done: false });
      expect(days[5]).toMatchObject({ date: "2026-11-25", done: true });
      // Sat 21 / Sun 22 are not weekdays.
      expect(days[1]).toMatchObject({ weekday: 6, scheduled: false });
      expect(days[2]).toMatchObject({ weekday: 0, scheduled: false });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("habitsOverview", () => {
  it("sums today's progress, the best running streak, this week's check-ins and the 30-day rate", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 26, 10)); // Thursday
    try {
      const daily = { id: "a", title: "Read", color: "green", frequency: "daily", createdAt: "2026-01-01T00:00:00.000Z" } satisfies Habit;
      const sunday = { id: "b", title: "Call", color: "red", frequency: "days_of_week", frequencyDays: [0], createdAt: "2026-01-01T00:00:00.000Z" } satisfies Habit;
      const logs = [
        { habitId: "a", date: "2026-11-26", completedAt: "" },
        { habitId: "a", date: "2026-11-25", completedAt: "" },
        { habitId: "a", date: "2026-11-24", completedAt: "" },
        { habitId: "b", date: "2026-11-22", completedAt: "" }, // last Sunday, previous week
      ];
      const o = habitsOverview([daily, sunday], logs);
      expect(o.scheduledToday).toBe(1);
      expect(o.doneToday).toBe(1);
      expect(o.bestStreak).toEqual({ habitId: "a", title: "Read", days: 3 });
      expect(o.weekCheckIns).toBe(3); // Mon 23 … Thu 26
      expect(o.rate30).toBeGreaterThan(0);
      expect(o.rate30).toBeLessThanOrEqual(100);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is empty-safe", () => {
    const o = habitsOverview([], []);
    expect(o).toMatchObject({ scheduledToday: 0, doneToday: 0, bestStreak: null, weekCheckIns: 0, rate30: 0 });
  });
});

describe("habitWeek (pace-aware week progress)", () => {
  afterEach(() => vi.useRealTimers());
  // Week Sun 2026-11-29 … Sat 2026-12-05; "today" is Tue 2026-12-01.
  const WEEK_START = new Date("2026-11-29T00:00:00");
  const today = () => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-01T10:00:00")); };
  const h = (o: Partial<Habit>): Habit => ({ id: "h", title: "H", color: "green", frequency: "daily", createdAt: "2026-01-01T00:00:00.000Z", ...o });
  const log = (date: string): HabitLog => ({ habitId: "h", date, completedAt: "" });

  it("lists the 7 days of the week with done / scheduled / future / today", () => {
    today();
    const w = habitWeek(h({}), [log("2026-11-29"), log("2026-12-01")], WEEK_START);
    expect(w.days.map((d) => d.date)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]);
    expect(w.days.map((d) => d.done)).toEqual([true, false, true, false, false, false, false]);
    expect(w.days[2].isToday).toBe(true);
    expect(w.days[3].future).toBe(true);
    expect(w.done).toBe(2);
    expect(w.target).toBe(7);
  });

  it("judges by pace, not by the whole week: early in the week a daily habit 2/3 is on track-ish, 0/3 is behind", () => {
    today();
    expect(habitWeek(h({}), [log("2026-11-29"), log("2026-11-30"), log("2026-12-01")], WEEK_START).status).toBe("ontrack");
    expect(habitWeek(h({}), [], WEEK_START).status).toBe("behind");
    expect(habitWeek(h({}), [], WEEK_START).dueSoFar).toBe(3);
  });

  it("a weekly-quota habit is due in proportion to the week elapsed", () => {
    today();
    const gym = h({ frequency: "times_per_week", frequencyTimes: 3 });
    expect(habitWeek(gym, [], WEEK_START).dueSoFar).toBe(1); // 3 × 3/7 ≈ 1.3 → 1
    expect(habitWeek(gym, [log("2026-11-30")], WEEK_START).status).toBe("ontrack");
  });

  it("nothing due yet is on track; reaching the target is done", () => {
    today();
    const sat = h({ frequency: "days_of_week", frequencyDays: [6] });
    expect(habitWeek(sat, [], WEEK_START)).toMatchObject({ dueSoFar: 0, status: "ontrack", target: 1 });
    expect(habitWeek(sat, [log("2026-12-01")], WEEK_START).status).toBe("done");
    expect(habitWeek(sat, [], WEEK_START).days[6].scheduled).toBe(true);
    expect(habitWeek(sat, [], WEEK_START).days[0].scheduled).toBe(false);
  });
});

describe("habitsWeekSummary", () => {
  afterEach(() => vi.useRealTimers());
  it("totals check-ins and what was due so far across habits", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T10:00:00"));
    const a: Habit = { id: "a", title: "A", color: "green", frequency: "daily", createdAt: "2026-01-01T00:00:00.000Z" };
    const b: Habit = { id: "b", title: "B", color: "red", frequency: "weekdays", createdAt: "2026-01-01T00:00:00.000Z" };
    const s = habitsWeekSummary([a, b], [
      { habitId: "a", date: "2026-11-30", completedAt: "" },
      { habitId: "a", date: "2026-12-01", completedAt: "" },
      { habitId: "b", date: "2026-12-01", completedAt: "" },
      { habitId: "a", date: "2026-11-20", completedAt: "" }, // last week — ignored
    ], new Date("2026-11-29T00:00:00"));
    expect(s).toEqual({ checkIns: 3, dueSoFar: 5, pct: 60 }); // a: 3 due (Sun–Tue), b: 2 due (Mon, Tue)
  });
});
