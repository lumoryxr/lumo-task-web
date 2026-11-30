import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { AssessmentBadges, AssessmentPanel } from "../TaskAssessment";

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

describe("AssessmentPanel", () => {
  it("renders nothing when neither value is set", () => {
    const { container } = render(<AssessmentPanel task={{}} />);
    expect(container.firstChild).toBeNull();
  });

  it("spotlights both values with their verdicts", () => {
    render(<AssessmentPanel task={{ success_rate: 55, risk_level: "medium" }} />);
    const panel = screen.getByRole("region", { name: "task.assessment" });
    expect(panel).toHaveTextContent("55%");
    expect(panel).toHaveTextContent("task.successRate.mid");
    expect(panel).toHaveTextContent("task.riskShort.medium");
    expect(screen.getByRole("meter", { name: "task.successRate" })).toHaveAttribute("aria-valuenow", "55");
  });

  it("shows only the value that is set", () => {
    render(<AssessmentPanel task={{ risk_level: "low" }} />);
    expect(screen.queryByText("task.successRate")).toBeNull();
    expect(screen.getByText("task.riskLevel")).toBeInTheDocument();
  });
});
