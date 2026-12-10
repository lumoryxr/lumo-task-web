import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { ValueField } from "../ValueField";
import type { TaskValueCurrency } from "@/types/task";

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }) }));

function Harness({
  amount = null,
  currency = null,
  onValidityChange,
}: {
  amount?: number | null;
  currency?: TaskValueCurrency | null;
  onValidityChange?: (invalid: boolean) => void;
}) {
  const [a, setA] = useState<number | null>(amount);
  const [c, setC] = useState<TaskValueCurrency | null>(currency);
  return (
    <>
      <ValueField amount={a} currency={c} onChange={(na, nc) => { setA(na); setC(nc); }} onValidityChange={onValidityChange} />
      <output data-testid="out">{JSON.stringify({ a, c })}</output>
    </>
  );
}
const box = () => screen.getByRole("textbox", { name: "task.value" }) as HTMLInputElement;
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

  it("groups thousands with commas as the amount is typed", () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: "1234567" } });
    expect(box()).toHaveValue("1,234,567");
    expect(out()).toEqual({ a: 1234567, c: "USD" });
    fireEvent.change(box(), { target: { value: "1,234,567.5" } });
    expect(box()).toHaveValue("1,234,567.5");
    expect(out().a).toBe(1234567.5);
  });

  it("reads 万 / k amounts, previews what will be saved, and settles to grouped digits on blur", () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: "10万" } });
    expect(out()).toEqual({ a: 100000, c: "USD" });
    expect(screen.getByTestId("value-preview")).toBeInTheDocument();
    fireEvent.blur(box());
    expect(box()).toHaveValue("100,000");
    expect(screen.queryByTestId("value-preview")).not.toBeInTheDocument();
  });

  it("an unreadable amount is flagged and blocks saving — it never silently becomes 'no value'", () => {
    const onValidityChange = vi.fn();
    render(<Harness amount={500} currency="CNY" onValidityChange={onValidityChange} />);
    fireEvent.change(box(), { target: { value: "five hundred" } });
    expect(box()).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("task.value.unreadable");
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    // The stored value is untouched while the text can't be read.
    expect(out()).toEqual({ a: 500, c: "CNY" });
    fireEvent.change(box(), { target: { value: "600" } });
    expect(box()).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    expect(out()).toEqual({ a: 600, c: "CNY" });
  });

  it("clearing an unreadable amount makes it valid again", () => {
    const onValidityChange = vi.fn();
    render(<Harness amount={500} currency="CNY" onValidityChange={onValidityChange} />);
    fireEvent.change(box(), { target: { value: "??" } });
    fireEvent.click(screen.getByRole("button", { name: "edit.clearField" }));
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    expect(out()).toEqual({ a: null, c: null });
  });

  it("stops blocking the form when it goes away while unreadable", () => {
    const onValidityChange = vi.fn();
    const { unmount } = render(<Harness onValidityChange={onValidityChange} />);
    fireEvent.change(box(), { target: { value: "x" } });
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onValidityChange).toHaveBeenLastCalledWith(false);
  });

  it("shows the stored amount", () => {
    render(<Harness amount={2500.5} currency="EUR" />);
    expect(box()).toHaveValue("2,500.5");
    expect(screen.getByRole("combobox", { name: "task.value.currency" })).toHaveValue("EUR");
  });
});
