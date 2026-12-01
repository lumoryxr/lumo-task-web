import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AssessmentBadges, AssessmentMetaRows } from "../TaskAssessment";

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));

describe("AssessmentBadges", () => {
  it("renders nothing when neither value is set", () => {
    const { container } = render(<AssessmentBadges task={{ success_rate: null, risk_level: null }} />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the success rate as a coloured pill, 0% included", () => {
    render(<AssessmentBadges task={{ success_rate: 0 }} />);
    const pill = screen.getByTestId("badge-success-rate");
    expect(pill).toHaveAttribute("title", "task.successRate 0%");
    expect(pill).toHaveAttribute("data-tone", "low");
    expect(screen.queryByTestId("badge-risk")).toBeNull();
  });

  it("shows the risk level as a coloured pill", () => {
    render(<AssessmentBadges task={{ risk_level: "high" }} />);
    const pill = screen.getByTestId("badge-risk");
    expect(pill).toHaveTextContent("task.risk.high");
    expect(pill).toHaveAttribute("data-level", "high");
  });

  it("shows both together, risk first", () => {
    render(<AssessmentBadges task={{ success_rate: 85, risk_level: "low" }} />);
    const pills = screen.getAllByTestId(/^badge-/);
    expect(pills.map((p) => p.dataset.testid)).toEqual(["badge-risk", "badge-success-rate"]);
    expect(pills[1]).toHaveAttribute("data-tone", "high");
  });
});

describe("AssessmentMetaRows (task view: compact property rows)", () => {
  it("renders nothing when neither value is set", () => {
    const { container } = render(<AssessmentMetaRows task={{}} />);
    expect(container.firstChild).toBeNull();
  });

  it("shows each set value as an ordinary label/value row, keeping its colour", () => {
    render(<AssessmentMetaRows task={{ success_rate: 55, risk_level: "medium" }} />);
    const rate = screen.getByTestId("meta-success-rate");
    expect(rate).toHaveTextContent("task.successRate");
    expect(rate).toHaveTextContent("55%");
    expect(rate).toHaveTextContent("task.successRate.mid");
    expect(rate.querySelector("[data-tone]")).toHaveAttribute("data-tone", "mid");
    const risk = screen.getByTestId("meta-risk");
    expect(risk).toHaveTextContent("task.riskLevel");
    expect(risk).toHaveTextContent("task.risk.medium");
    expect(risk.querySelector("[data-level]")).toHaveAttribute("data-level", "medium");
  });

  it("is compact: no big number, meter or tile", () => {
    render(<AssessmentMetaRows task={{ success_rate: 90, risk_level: "high" }} />);
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("shows only the value that is set", () => {
    render(<AssessmentMetaRows task={{ risk_level: "low" }} />);
    expect(screen.queryByTestId("meta-success-rate")).toBeNull();
    expect(screen.getByTestId("meta-risk")).toBeInTheDocument();
  });
});

describe("task value (价值 / 空间) display", () => {
  it("rows and cards get a compact value pill next to the others", () => {
    render(<AssessmentBadges task={{ value_amount: 120000, value_currency: "USD" }} />);
    expect(screen.getByTestId("badge-value")).toHaveTextContent("$120K");
  });

  it("the task view shows the full amount as a property row", () => {
    render(<AssessmentMetaRows task={{ value_amount: 120000.5, value_currency: "USD" }} />);
    const row = screen.getByTestId("meta-value");
    expect(row).toHaveTextContent("task.value");
    expect(row).toHaveTextContent("$120,000.50");
  });

  it("nothing is shown without a value", () => {
    const { container } = render(<AssessmentBadges task={{ value_amount: null }} />);
    expect(container.firstChild).toBeNull();
  });
});

