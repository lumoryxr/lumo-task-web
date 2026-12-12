import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { PetChat } from "../PetChat";

// ─── Mocks ────────────────────────────────────────────────────────────────

vi.mock("@/i18n/useT", () => ({
  useT: () => (key: string) => key,
  useLocaleString: () => (val: { en: string } | string) =>
    typeof val === "string" ? val : (val?.en ?? ""),
}));

vi.mock("@/store/useAppStore", () => ({
  useAppStore: (sel: (s: { locale: string }) => unknown) => sel({ locale: "en" }),
}));

vi.mock("@/store/useTasksStore", () => ({
  useTasksStore: (sel: (s: unknown) => unknown) => sel({ tasks: [], completed: [] }),
}));

vi.mock("@/store/useAuthStore", () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ user: { name: "Jalen" } }),
}));

let AI_STATE: Record<string, unknown> = {};
vi.mock("@/store/useAIStore", () => ({
  useAIStore: (sel?: (s: unknown) => unknown) => (sel ? sel(AI_STATE) : AI_STATE),
}));

function baseState(loading: boolean) {
  return {
    messages: [{ role: "user", content: "list tasks", ts: 1 }],
    loading,
    chatOpen: true,
    closeChat: vi.fn(),
    sendMessage: vi.fn(),
    clearHistory: vi.fn(),
    activeProvider: "openai",
    providerConfigs: { openai: { hasKey: true } },
  };
}

function renderChat() {
  return render(
    <MemoryRouter>
      <PetChat petPos={{ x: 100, y: 100 }} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom has no scrollIntoView; the chat scrolls to the newest message.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("PetChat — slow reply hint", () => {
  it("shows only the thinking dots at first, then a 'still thinking' hint after 8 s", () => {
    AI_STATE = baseState(true);
    renderChat();
    expect(screen.queryByTestId("pet-chat-slow-hint")).toBeNull();

    act(() => { vi.advanceTimersByTime(7_900); });
    expect(screen.queryByTestId("pet-chat-slow-hint")).toBeNull();

    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByTestId("pet-chat-slow-hint").textContent).toBe("ai.chat.slow");
  });

  it("shows no hint when nothing is loading", () => {
    AI_STATE = baseState(false);
    renderChat();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(screen.queryByTestId("pet-chat-slow-hint")).toBeNull();
  });
});
