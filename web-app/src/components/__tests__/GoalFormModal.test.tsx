import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { GoalFormModal } from "../GoalFormModal";

vi.mock("@/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/store/useAppStore", () => ({
  useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }),
}));

const onSave = vi.fn();
const onClose = vi.fn();

function field(name: string) {
  return screen.getByRole("textbox", { name });
}

describe("GoalFormModal", () => {
  beforeEach(() => {
    onSave.mockReset();
    onSave.mockResolvedValue(undefined);
    onClose.mockReset();
  });

  it("creates a KPI goal with name, target, unit and current value", async () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    expect(screen.getByRole("dialog", { name: "project.goal.new" })).toBeInTheDocument();
    fireEvent.change(field("project.goal.field.name"), { target: { value: "  ARR " } });
    fireEvent.change(field("project.goals.target"), { target: { value: "2000000" } });
    expect(field("project.goals.target")).toHaveValue("2,000,000");
    fireEvent.change(field("project.goals.unit"), { target: { value: "USD" } });
    fireEvent.change(field("project.goal.field.current"), { target: { value: "500000" } });
    expect(screen.getByTestId("goal-preview")).toHaveTextContent("25%");
    fireEvent.click(screen.getByRole("button", { name: "project.goals.add" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({ text: "ARR", done: false, target: 2000000, current: 500000, unit: "USD" });
  });

  it("a blank current starts at the baseline (or 0)", async () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    fireEvent.change(field("project.goal.field.name"), { target: { value: "Users" } });
    fireEvent.change(field("project.goals.target"), { target: { value: "1000" } });
    fireEvent.change(field("project.goal.field.start"), { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "project.goals.add" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({ text: "Users", done: false, target: 1000, start: 200, current: 200 });
  });

  it("a blank target saves a plain checklist goal", async () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    fireEvent.change(field("project.goal.field.name"), { target: { value: "Ship v1" } });
    fireEvent.change(field("project.goals.unit"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "project.goals.add" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({ text: "Ship v1", done: false });
  });

  it("needs a name: saving is blocked until one is typed", () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    const save = screen.getByRole("button", { name: "project.goals.add" });
    expect(save).toBeDisabled();
    fireEvent.change(field("project.goal.field.name"), { target: { value: "   " } });
    expect(save).toBeDisabled();
    fireEvent.change(field("project.goal.field.name"), { target: { value: "Ship" } });
    expect(save).toBeEnabled();
  });

  it("flags unreadable numbers instead of dropping them, and blocks saving", () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    fireEvent.change(field("project.goal.field.name"), { target: { value: "ARR" } });
    fireEvent.change(field("project.goals.target"), { target: { value: "a lot" } });
    fireEvent.change(field("project.goal.field.current"), { target: { value: "half" } });
    expect(field("project.goals.target")).toHaveAttribute("aria-invalid", "true");
    expect(field("project.goal.field.current")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toEqual([
      "project.goal.field.targetInvalid",
      "project.goal.field.numberInvalid",
    ]);
    const save = screen.getByRole("button", { name: "project.goals.add" });
    expect(save).toBeDisabled();
    fireEvent.submit(save.closest("form") as HTMLFormElement);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("a target of 0 is flagged (a KPI needs a target above 0)", () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    fireEvent.change(field("project.goal.field.name"), { target: { value: "ARR" } });
    fireEvent.change(field("project.goals.target"), { target: { value: "0" } });
    expect(screen.getByRole("alert")).toHaveTextContent("project.goal.field.targetInvalid");
  });

  it("edits every field of an existing goal and keeps its done/confidence", async () => {
    render(
      <GoalFormModal
        goal={{ text: "Revenue", done: false, target: 1200000, current: 480000, start: 250000, unit: "USD", confidence: "at_risk" }}
        onSave={onSave}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole("dialog", { name: "project.goal.edit" })).toBeInTheDocument();
    expect(field("project.goal.field.name")).toHaveValue("Revenue");
    expect(field("project.goals.target")).toHaveValue("1,200,000");
    expect(field("project.goals.unit")).toHaveValue("USD");
    expect(field("project.goal.field.current")).toHaveValue("480,000");
    expect(field("project.goal.field.start")).toHaveValue("250,000");

    fireEvent.change(field("project.goal.field.name"), { target: { value: "Revenue 2027" } });
    fireEvent.change(field("project.goals.target"), { target: { value: "1500000" } });
    fireEvent.change(field("project.goals.unit"), { target: { value: "CNY" } });
    fireEvent.change(field("project.goal.field.current"), { target: { value: "600000" } });
    fireEvent.change(field("project.goal.field.start"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "project.save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({
      text: "Revenue 2027", done: false, target: 1500000, current: 600000, unit: "CNY", confidence: "at_risk",
    });
  });

  it("clearing the target of a KPI goal turns it into a plain goal", async () => {
    render(<GoalFormModal goal={{ text: "Revenue", done: true, target: 100, current: 40 }} onSave={onSave} onClose={onClose} />);
    fireEvent.change(field("project.goals.target"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "project.save" }));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({ text: "Revenue", done: true });
  });

  it("closes from the X and from cancel without saving", () => {
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "qc.close" }));
    fireEvent.click(screen.getByRole("button", { name: "project.cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSave).not.toHaveBeenCalled();
  });

  it("shows a spinner and disables save while saving", async () => {
    let finish!: () => void;
    onSave.mockReturnValue(new Promise<void>((r) => { finish = r; }));
    render(<GoalFormModal onSave={onSave} onClose={onClose} />);
    fireEvent.change(field("project.goal.field.name"), { target: { value: "Ship" } });
    const save = screen.getByRole("button", { name: "project.goals.add" });
    fireEvent.click(save);
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute("aria-busy", "true");
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
