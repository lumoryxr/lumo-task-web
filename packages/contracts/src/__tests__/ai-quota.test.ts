import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { AiQuotaSchema, ChatResponseSchema, BreakdownResponseSchema } from "../ai.js";
import { SettingsPatchBodySchema, AiProviderSchema } from "../settings.js";

describe("shared AI quota contract", () => {
  const base = {
    source: "system", system_available: true, period: "2026-12", used: 1200,
    limit: 500000, remaining: 498800, resets_at: "2027-01-01T00:00:00.000Z",
    verified: true, own_used: 0, exhausted: null,
  };

  test("a quota with a limit and one with no limit both parse", () => {
    assert.equal(AiQuotaSchema.parse(base).limit, 500000);
    assert.equal(AiQuotaSchema.parse({ ...base, limit: null, remaining: null }).limit, null);
  });

  test("exhausted names which cap stopped the request", () => {
    assert.equal(AiQuotaSchema.parse({ ...base, remaining: 0, exhausted: "user" }).exhausted, "user");
    assert.throws(() => AiQuotaSchema.parse({ ...base, exhausted: "other" }));
  });

  test("AI responses can say the quota stopped them", () => {
    assert.equal(ChatResponseSchema.parse({ reply: "x", mood: "idle", fallback: true, toolsUsed: [], quotaExhausted: "global" }).quotaExhausted, "global");
    assert.equal(BreakdownResponseSchema.parse({ subtasks: [], cloudLimitReached: true, quotaExhausted: "user" }).quotaExhausted, "user");
  });

  test("lumo is an AI source but not a provider that takes a key", () => {
    assert.equal(AiProviderSchema.parse("lumo"), "lumo");
    assert.equal(SettingsPatchBodySchema.parse({ ai_provider: "lumo" }).ai_provider, "lumo");
    assert.equal(SettingsPatchBodySchema.safeParse({ ai_configs_update: { provider: "lumo", key: "k" } }).success, false);
  });
});
