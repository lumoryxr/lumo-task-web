import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { GroupedNumberInput } from "../GroupedNumberInput";

function Harness({ initial = "" }: { initial?: string }) {
  const [v, setV] = useState(initial);
  return <GroupedNumberInput aria-label="n" value={v} onValueChange={setV} />;
}
const box = () => screen.getByRole("textbox", { name: "n" }) as HTMLInputElement;

describe("GroupedNumberInput", () => {
  it("groups thousands while typing", () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: "1234567" } });
    expect(box()).toHaveValue("1,234,567");
  });

  it("regroups when a digit is deleted", () => {
    render(<Harness initial="1,234" />);
    fireEvent.change(box(), { target: { value: "1,23" } });
    expect(box()).toHaveValue("123");
  });

  it("keeps the caret after the digit that was typed", () => {
    render(<Harness initial="123" />);
    const el = box();
    el.focus();
    // Type a "9" between "12" and "3": "12|3" → "1293" → "1,29|3".
    // Set the value the way the browser does, so React sees a real change.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "1293");
    el.setSelectionRange(3, 3);
    fireEvent.input(el);
    expect(el).toHaveValue("1,293");
    expect(el.selectionStart).toBe(4);
  });

  it("passes non-numeric text through for the caller to read", () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: "10万" } });
    expect(box()).toHaveValue("10万");
  });

  it("asks for a decimal keypad on phones", () => {
    render(<Harness />);
    expect(box()).toHaveAttribute("inputmode", "decimal");
  });
});
