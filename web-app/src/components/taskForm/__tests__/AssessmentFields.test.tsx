import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { SuccessRateField, RiskLevelPicker } from "../AssessmentFields";
import type { TaskRiskLevel } from "@/types/task";

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));

function Rate({ initial = null }: { initial?: number | null }) {
  const [v, setV] = useState<number | null>(initial);
  return <><SuccessRateField value={v} onChange={setV} /><output data-testid="rate">{v === null ? "null" : v}</output></>;
}
function Risk({ initial = null }: { initial?: TaskRiskLevel | null }) {
  const [v, setV] = useState<TaskRiskLevel | null>(initial);
  return <><RiskLevelPicker value={v} onChange={setV} /><output data-testid="risk">{v ?? "null"}</output></>;
}

describe("SuccessRateField", () => {
  it("types a whole percentage, clamped to 0..100", () => {
    render(<Rate />);
    const input = screen.getByRole("spinbutton", { name: "task.successRate" });
    fireEvent.change(input, { target: { value: "65" } });
    expect(screen.getByTestId("rate").textContent).toBe("65");
    fireEvent.change(input, { target: { value: "180" } });
    expect(screen.getByTestId("rate").textContent).toBe("100");
  });

  it("offers one-click presets", () => {
    render(<Rate />);
    fireEvent.click(screen.getByRole("button", { name: "70%" }));
    expect(screen.getByTestId("rate").textContent).toBe("70");
    expect(screen.getByRole("button", { name: "70%" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clears back to not set", () => {
    render(<Rate initial={40} />);
    fireEvent.click(screen.getByRole("button", { name: "edit.clearField" }));
    expect(screen.getByTestId("rate").textContent).toBe("null");
    expect(screen.queryByRole("button", { name: "edit.clearField" })).toBeNull();
  });
});

describe("RiskLevelPicker", () => {
  it("picks one of low / medium / high", () => {
    render(<Risk />);
    const group = screen.getByRole("group", { name: "task.riskLevel" });
    expect(group.querySelectorAll("button")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "task.risk.high" }));
    expect(screen.getByTestId("risk").textContent).toBe("high");
    expect(screen.getByRole("button", { name: "task.risk.high" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clicking the chosen level again clears it", () => {
    render(<Risk initial="medium" />);
    fireEvent.click(screen.getByRole("button", { name: "task.risk.medium" }));
    expect(screen.getByTestId("risk").textContent).toBe("null");
  });
});
