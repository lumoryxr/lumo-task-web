import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CountdownCard } from "../CountdownCard";
import type { CountdownEvent } from "@/types/task";

// i18n stub
vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

afterEach(() => vi.useRealTimers());

const BASE: CountdownEvent = {
  id: "cd1",
  title: "My Birthday",
  date: "2026-08-14",
  emoji: "🎂",
  color: "amber",
  repeat: "yearly",
  calendar: "solar",
  createdAt: "2026-01-01T00:00:00Z",
};

function setup(overrides: Partial<CountdownEvent> = {}, variant?: "card" | "featured" | "row") {
  const ev = { ...BASE, ...overrides };
  const onEdit = vi.fn();
  const onDelete = vi.fn();
  render(<CountdownCard event={ev} locale="en" onEdit={onEdit} onDelete={onDelete} variant={variant} />);
  return { onEdit, onDelete };
}

function at(day: string) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(`${day}T09:00:00`));
}

describe("CountdownCard", () => {
  it("renders the event title", () => {
    setup();
    expect(screen.getByText("My Birthday")).toBeTruthy();
  });

  it("renders the emoji", () => {
    setup();
    expect(screen.getByText("🎂")).toBeTruthy();
  });

  it("renders fallback emoji when none provided", () => {
    setup({ emoji: undefined });
    expect(screen.getByText("📅")).toBeTruthy();
  });

  it("renders note when present", () => {
    setup({ note: "A personal milestone" });
    expect(screen.getByText("A personal milestone")).toBeTruthy();
  });

  it("calls onEdit when Edit menu item is clicked", () => {
    const { onEdit } = setup();
    // Open menu
    const menuBtn = screen.getByRole("button", { name: "countdown.menu.open" });
    fireEvent.click(menuBtn);
    // Click edit
    const editBtn = screen.getByText("countdown.menu.edit");
    fireEvent.click(editBtn);
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "cd1" }));
  });

  it("calls onDelete when Delete menu item is clicked", () => {
    const { onDelete } = setup();
    const menuBtn = screen.getByRole("button", { name: "countdown.menu.open" });
    fireEvent.click(menuBtn);
    const deleteBtn = screen.getByText("countdown.menu.delete");
    fireEvent.click(deleteBtn);
    expect(onDelete).toHaveBeenCalledWith("cd1");
  });

  it("closes menu when clicking outside", () => {
    setup();
    const menuBtn = screen.getByRole("button", { name: "countdown.menu.open" });
    fireEvent.click(menuBtn);
    expect(screen.getByText("countdown.menu.edit")).toBeTruthy();
    // Mousedown outside
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText("countdown.menu.edit")).toBeNull();
  });

  it("shows today label when days === 0", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-14T00:00:00"));
    setup({ repeat: "none", date: "2026-08-14" });
    expect(screen.getAllByText("countdown.today").length).toBeGreaterThan(0);
  });

  it("does not render the repeat badge on the card (keeps the bg motif clear)", () => {
    // The 'Every year' badge was removed from the card face so it no longer
    // sits over the themed background illustration; recurrence is still
    // editable in the form.
    setup({ repeat: "yearly" });
    expect(screen.queryByText("countdown.repeat.yearly")).toBeNull();
  });

  it("does not show repeat badge for one-time events", () => {
    setup({ repeat: "none" });
    expect(screen.queryByText("countdown.repeat.yearly")).toBeNull();
  });

  it("shows the 农历 badge for a lunar event", () => {
    setup({ calendar: "lunar", date: "2026-06-15" });
    expect(screen.getByText("countdown.badge.lunar")).toBeTruthy();
  });

  it("does not show the 农历 badge for a solar event", () => {
    setup({ calendar: "solar" });
    expect(screen.queryByText("countdown.badge.lunar")).toBeNull();
  });

  it("offers Edit and Delete as a real menu", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "countdown.menu.open" }));
    const menu = screen.getByRole("menu");
    expect(menu).toBeTruthy();
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["countdown.menu.edit", "countdown.menu.delete"]);
  });

  it("card: a big day count with its unit, and the date under the title", () => {
    at("2026-11-30");
    setup({ repeat: "none", date: "2026-12-05" });
    expect(screen.getByTestId("cd-days").textContent).toBe("5");
    expect(screen.getByText("countdown.days.left")).toBeTruthy();
    expect(screen.getByText("Dec 5, 2026")).toBeTruthy();
  });

  it("card: a day count past a thousand is grouped", () => {
    at("2026-11-30");
    setup({ repeat: "none", date: "2030-06-01" });
    expect(screen.getByTestId("cd-days").textContent).toBe("1,279");
  });

  it("row: a long-ago day count is grouped too", () => {
    at("2026-11-30");
    setup({ repeat: "none", date: "2020-01-01" }, "row");
    expect(screen.getByTestId("cd-days").textContent).toBe("2,525");
  });

  it("card: tomorrow reads as 1 · Tomorrow", () => {
    at("2026-11-30");
    setup({ repeat: "none", date: "2026-12-01" });
    expect(screen.getByTestId("cd-days").textContent).toBe("1");
    expect(screen.getByText("countdown.tomorrow")).toBeTruthy();
  });

  it("featured: labelled Next up, shows the weekday of the day it lands on", () => {
    at("2026-11-30");
    setup({ repeat: "none", date: "2026-12-05" }, "featured");
    const region = screen.getByRole("region", { name: "countdown.next" });
    expect(region).toBeTruthy();
    expect(region.textContent).toContain("Saturday");
    expect(screen.getByTestId("cd-days").textContent).toBe("5");
  });

  it("row: a compact past entry with how long ago it was", () => {
    at("2026-11-30");
    setup({ repeat: "none", date: "2026-11-10", title: "Final exam" }, "row");
    const row = screen.getByRole("listitem");
    expect(row.textContent).toContain("Final exam");
    expect(row.textContent).toContain("20");
    expect(row.textContent).toContain("countdown.days.ago");
  });
});
