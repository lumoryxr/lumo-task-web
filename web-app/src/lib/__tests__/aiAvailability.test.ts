import { describe, it, expect } from "vitest";
import { selectHasAI } from "@/lib/aiAvailability";
import type { AiQuota } from "@lumo/contracts";

const quota = (source: AiQuota["source"]): AiQuota => ({
  source, system_available: source !== "none", period: "2026-12", used: 0, limit: 500_000,
  remaining: 500_000, resets_at: "2027-01-01T00:00:00.000Z", verified: true, own_used: 0, exhausted: null,
});

describe("selectHasAI", () => {
  it("public Lumo AI counts as AI, with no key saved", () => {
    expect(selectHasAI({ quota: quota("system"), activeProvider: "lumo", providerConfigs: {} })).toBe(true);
  });
  it("no model anywhere means no AI", () => {
    expect(selectHasAI({ quota: quota("none"), activeProvider: "lumo", providerConfigs: {} })).toBe(false);
  });
  it("before the quota loads, only a saved key counts", () => {
    const cfg = { openai: { hasKey: true, model: "", baseUrl: "" } };
    expect(selectHasAI({ quota: null, activeProvider: "openai", providerConfigs: cfg })).toBe(true);
    expect(selectHasAI({ quota: null, activeProvider: "lumo", providerConfigs: cfg })).toBe(false);
  });
});
