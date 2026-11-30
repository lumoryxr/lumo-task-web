import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/i18n/useT", () => ({
  useT: () => (k: string) => (k === "app.loading" ? "Loading…" : k),
}));

import { Skeleton, SkeletonScreen } from "../Skeleton";

describe("Skeleton", () => {
  it("renders a decorative shimmer block hidden from assistive tech", () => {
    const { container } = render(<Skeleton />);
    const bar = container.querySelector(".skeleton");
    expect(bar).not.toBeNull();
    expect(bar).toHaveAttribute("aria-hidden", "true");
  });

  it("renders the shimmer bar", () => {
    const { container } = render(<Skeleton />);
    expect(container.querySelector(".skeleton")).not.toBeNull();
  });

  it("forwards className and style for sizing", () => {
    const { container } = render(
      <Skeleton className="h-4 w-20" style={{ borderRadius: 99 }} />
    );
    const bar = container.querySelector(".skeleton") as HTMLElement;
    expect(bar).toHaveClass("h-4", "w-20");
    expect(bar.style.borderRadius).toBe("99px");
  });
});

describe("SkeletonScreen", () => {
  it("exposes a polite, busy status region for screen readers", () => {
    render(
      <SkeletonScreen>
        <Skeleton />
      </SkeletonScreen>
    );
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveAttribute("aria-busy", "true");
  });

  it("announces the default localized loading label", () => {
    render(
      <SkeletonScreen>
        <Skeleton />
      </SkeletonScreen>
    );
    expect(screen.getByText("Loading…")).toHaveClass("sr-only");
  });

  it("accepts a custom label override", () => {
    render(
      <SkeletonScreen label="Loading stats">
        <Skeleton />
      </SkeletonScreen>
    );
    expect(screen.getByText("Loading stats")).toBeInTheDocument();
  });

  it("renders its skeleton children", () => {
    const { container } = render(
      <SkeletonScreen>
        <Skeleton />
        <Skeleton />
      </SkeletonScreen>
    );
    expect(container.querySelectorAll(".skeleton")).toHaveLength(2);
  });
});
