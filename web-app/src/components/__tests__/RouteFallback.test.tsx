import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/i18n/useT", () => ({
  useT: () => (k: string) => (k === "app.loading" ? "Loading…" : k),
}));

import { RouteFallback } from "../RouteFallback";

describe("RouteFallback", () => {
  it("renders the localized loading label", () => {
    render(<RouteFallback />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });

  it("exposes a polite status region for screen readers", () => {
    render(<RouteFallback />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
  });

  // Reduced motion follows the OS preference via CSS — see the
  // reduced-motion standards test for the `.route-fallback__spinner` rule.
  it("hides the decorative spinner from assistive tech", () => {
    const { container } = render(<RouteFallback />);
    expect(container.querySelector(".route-fallback__spinner")).toHaveAttribute(
      "aria-hidden",
      "true"
    );
  });
});
