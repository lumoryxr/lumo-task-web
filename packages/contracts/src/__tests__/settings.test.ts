import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { SettingsPatchBodySchema, SettingsWireSchema, AiProviderConfigWireSchema } from "../settings.js";

describe("settings contract", () => {
  test("density and reduced motion are no longer settings (removed: they had no effect worth keeping)", () => {
    const parsed = SettingsPatchBodySchema.parse({ locale: "en", density: "compact", reduced_motion: true });
    assert.equal("density" in parsed, false);
    assert.equal("reduced_motion" in parsed, false);
    assert.equal("density" in SettingsWireSchema.shape, false);
    assert.equal("reduced_motion" in SettingsWireSchema.shape, false);
  });

  test("an AI key is never part of the settings response", () => {
    assert.equal("key" in AiProviderConfigWireSchema.shape, false);
  });
});
