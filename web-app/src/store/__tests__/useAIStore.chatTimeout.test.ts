import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api, RequestTimeoutError } from "@/api/client";
import { useAIStore } from "@/store/useAIStore";

vi.mock("@/i18n/useT", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/i18n/useT")>()),
  t: (key: string) => key,
}));

vi.mock("@/store/useToastStore", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/store/useToastStore")>();
  return { ...orig, toast: { ...orig.toast, error: vi.fn() } };
});

beforeEach(() => {
  useAIStore.setState({ messages: [], loading: false });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useAIStore.sendMessage — slow AI", () => {
  it("a timeout shows a plain-language message, not the raw request URL", async () => {
    vi.spyOn(api, "petChat").mockRejectedValue(
      new RequestTimeoutError("https://lumo-task-backend.example/v1/ai/chat", 90_000),
    );

    await useAIStore.getState().sendMessage("What's my priority?", { locale: "en" });

    const { messages, loading } = useAIStore.getState();
    expect(loading).toBe(false);
    const last = messages[messages.length - 1];
    expect(last.role).toBe("assistant");
    expect(last.content).toBe("⚠ ai.chat.timeout");
    expect(last.content).not.toMatch(/https?:\/\//);
  });

  it("other errors still show their own message", async () => {
    vi.spyOn(api, "petChat").mockRejectedValue(new Error("AI service unavailable. Please try again."));

    await useAIStore.getState().sendMessage("hi", { locale: "en" });

    const last = useAIStore.getState().messages.at(-1)!;
    expect(last.content).toBe("⚠ AI service unavailable. Please try again.");
  });
});
