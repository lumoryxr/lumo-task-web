import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ShareBrandFooter } from "../ShareBrandFooter";

describe("ShareBrandFooter", () => {
  it("shows the wordmark and the caption", () => {
    render(<ShareBrandFooter surface="share-brief" caption="Generated Dec 10 · Alex" />);
    expect(screen.getByText("Lumo Task")).toBeInTheDocument();
    expect(screen.getByText("Generated Dec 10 · Alex")).toBeInTheDocument();
  });

  it("uses small type on compact cards by default", () => {
    render(<ShareBrandFooter surface="share-brief" caption="cap" />);
    expect(screen.getByText("Lumo Task").style.fontSize).toBe("12px");
    expect(screen.getByText("cap").style.fontSize).toBe("10px");
  });

  it("scales its type up on wide posters", () => {
    render(<ShareBrandFooter surface="share-brief" caption="cap" large />);
    expect(screen.getByText("Lumo Task").style.fontSize).toBe("16px");
    expect(screen.getByText("cap").style.fontSize).toBe("13px");
  });
});
