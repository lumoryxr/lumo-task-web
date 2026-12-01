import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { ValueField } from "../ValueField";
import type { TaskValueCurrency } from "@/types/task";

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }) }));

function Harness({ amount = null, currency = null }: { amount?: number | null; currency?: TaskValueCurrency | null }) {
  const [a, setA] = useState<number | null>(amount);
  const [c, setC] = useState<TaskValueCurrency | null>(currency);
  return (
    <>
      <ValueField amount={a} currency={c} onChange={(na, nc) => { setA(na); setC(nc); }} />
      <output data-testid="out">{JSON.stringify({ a, c })}</output>
    </>
  );
}
const out = () => JSON.parse(screen.getByTestId("out").textContent!);

describe("ValueField (价值 / 空间)", () => {
  it("explains it can be money earned or the size of the opportunity", () => {
    render(<Harness />);
    expect(screen.getByText("task.value")).toBeInTheDocument();
    expect(screen.getByText("task.value.hint")).toBeInTheDocument();
  });

  it("typing an amount sets it, in the default currency when none was chosen", () => {
    render(<Harness />);
    fireEvent.change(screen.getByRole("textbox", { name: "task.value" }), { target: { value: "120,000" } });
    expect(out()).toEqual({ a: 120000, c: "USD" });
  });

  it("the currency can be changed", () => {
    render(<Harness amount={500} currency="USD" />);
    fireEvent.change(screen.getByRole("combobox", { name: "task.value.currency" }), { target: { value: "CNY" } });
    expect(out()).toEqual({ a: 500, c: "CNY" });
  });

  it("clearing the amount clears the value", () => {
    render(<Harness amount={500} currency="EUR" />);
    fireEvent.click(screen.getByRole("button", { name: "edit.clearField" }));
    expect(out()).toEqual({ a: null, c: null });
  });

  it("shows the stored amount", () => {
    render(<Harness amount={2500.5} currency="EUR" />);
    expect(screen.getByRole("textbox", { name: "task.value" })).toHaveValue("2500.5");
    expect(screen.getByRole("combobox", { name: "task.value.currency" })).toHaveValue("EUR");
  });
});
