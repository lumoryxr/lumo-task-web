import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { CountdownPage } from "../CountdownPage";
import type { CountdownEvent } from "@/types/task";

const state: { events: CountdownEvent[] } = { events: [] };

vi.mock("@/store/useCountdownStore", () => ({
  useCountdownStore: () => ({ events: state.events, loaded: true, create: vi.fn(), update: vi.fn(), remove: vi.fn() }),
}));
vi.mock("@/store/useAuthStore", () => ({
  selectIsSignedIn: () => true,
  useAuthStore: (sel: (s: Record<string, unknown>) => unknown) => sel({ user: { id: "u1", local: false } }),
}));
vi.mock("@/store/useAppStore", () => ({
  useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }),
}));
vi.mock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/i18n/useT", () => ({ useT: () => (k: string) => k }));

const ev = (id: string, title: string, date: string): CountdownEvent => ({
  id, title, date, color: "green", repeat: "none", calendar: "solar", createdAt: "",
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T09:00:00"));
  state.events = [
    ev("a", "New Year", "2027-01-01"),
    ev("b", "Final exam", "2026-11-10"),
    ev("c", "Project launch", "2026-12-01"),
    ev("d", "Trip", "2027-03-20"),
    ev("e", "Marathon", "2026-10-18"),
  ];
});
afterEach(() => vi.useRealTimers());

describe("CountdownPage layout", () => {
  it("has the shared page header with a primary New event button", () => {
    render(<CountdownPage />);
    expect(screen.getByRole("heading", { level: 1, name: "countdown.title" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "countdown.add" }).className).toContain("btn-primary");
  });

  it("spotlights the soonest event as Next up", () => {
    render(<CountdownPage />);
    const next = screen.getByRole("region", { name: "countdown.next" });
    expect(next.textContent).toContain("Project launch");
  });

  it("lists the other upcoming events soonest first, in a responsive grid", () => {
    render(<CountdownPage />);
    const list = screen.getByRole("list", { name: "countdown.upcoming" });
    expect(list.style.gridTemplateColumns).toContain("auto-fill");
    const titles = within(list).getAllByRole("listitem").map((li) => li.textContent);
    expect(titles[0]).toContain("New Year");
    expect(titles[1]).toContain("Trip");
    expect(titles.join()).not.toContain("Project launch");
  });

  it("shows past events as a compact list, most recent first", () => {
    render(<CountdownPage />);
    const rows = within(screen.getByRole("list", { name: "countdown.past" })).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent?.includes("Final exam"))).toEqual([true, false]);
    expect(rows[1].textContent).toContain("Marathon");
  });
});
