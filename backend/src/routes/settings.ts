import { Hono } from "hono";
import { validate } from "../lib/validate.js";
import { SettingsPatchBodySchema } from "@lumo/contracts";
import { z } from "zod";
import { queryOne, execute } from "../db/client.js";
import { authMiddleware } from "../middleware/auth.js";
import { httpError } from "../lib/errors.js";
import type { Variables } from "../env.js";
import type { SettingsRow } from "../db/rows.js";
import { encryptSecret } from "../lib/crypto.js";
import { assertSafeOutboundUrl, SsrfError } from "../lib/ssrf.js";
import { allowPrivateOutbound } from "../lib/deployMode.js";
import { getQuotaStatus, systemAiConfig } from "../lib/aiQuota.js";
import { audit } from "../lib/audit.js";
import { safeUrlForLog } from "../lib/secretScrub.js";
import { getClientIp } from "../lib/clientIp.js";

const app = new Hono<{ Variables: Variables }>();
app.use("/*", authMiddleware);

const PROVIDERS = ["openai", "deepseek", "claude", "custom"] as const;
type Provider = typeof PROVIDERS[number];

function parseAiConfigs(raw: string | null): Record<Provider, { key: string; model: string; baseUrl: string }> {
  let parsed: Record<string, any> = {};
  try { parsed = JSON.parse(raw ?? "{}"); } catch {}
  const defaults: Record<Provider, { key: string; model: string; baseUrl: string }> = {
    openai:   { key: "", model: "gpt-4o-mini",               baseUrl: "https://api.openai.com/v1" },
    deepseek: { key: "", model: "deepseek-chat",             baseUrl: "https://api.deepseek.com" },
    claude:   { key: "", model: "claude-3-5-haiku-20241022", baseUrl: "" },
    custom:   { key: "", model: "",                          baseUrl: "" },
  };
  for (const p of PROVIDERS) {
    defaults[p] = { ...defaults[p], ...(parsed[p] ?? {}) };
  }
  return defaults;
}

const DEFAULT_BASE_URLS: Record<Provider, string> = {
  openai: "https://api.openai.com/v1",
  deepseek: "https://api.deepseek.com",
  claude: "",
  custom: "",
};

/** The address a key would actually be sent to: an empty base URL means the provider's default. */
function effectiveBaseUrl(provider: Provider, baseUrl: string | null | undefined): string {
  return ((baseUrl ?? "").trim() || DEFAULT_BASE_URLS[provider]).replace(/\/+$/, "").toLowerCase();
}

async function rowToSettings(row: SettingsRow, userId: string) {
  const configs = parseAiConfigs(row.ai_configs);
  const providerConfigs: Record<string, { hasKey: boolean; model: string; baseUrl: string }> = {};
  for (const p of PROVIDERS) {
    providerConfigs[p] = {
      hasKey: Boolean(configs[p].key),
      model: configs[p].model,
      baseUrl: configs[p].baseUrl,
    };
  }

  const quota = await getQuotaStatus(userId);

  return {
    locale: row.locale,
    accent: row.accent,
    ai_enabled: Boolean(row.ai_enabled),
    pomodoro_duration: row.pomodoro_duration,
    short_break: row.short_break,
    long_break: row.long_break,
    long_break_interval: row.long_break_interval,
    auto_start_breaks: Boolean(row.auto_start_breaks),
    onboarding_complete: Boolean(row.onboarding_complete),
    ai_provider: (row.ai_provider ?? "openai") as string,
    ai_provider_configs: providerConfigs,
    ai_cloud_enabled: systemAiConfig() !== null,
    // Kept for older clients; tokens now, and 0 when the account is unlimited.
    ai_cloud_used: quota.used,
    ai_cloud_limit: quota.limit ?? 0,
    ai_quota: quota,
  };
}

// GET /settings
app.get("/", async (c) => {
  const userId = c.get("userId") as string;
  const row = await queryOne<SettingsRow>("SELECT * FROM settings WHERE user_id = :uid", { uid: userId });
  if (!row) return httpError(c, 404, "NOT_FOUND", "Not found");
  return c.json(await rowToSettings(row, userId));
});

// PATCH /settings
app.patch("/", validate("json", SettingsPatchBodySchema), async (c) => {
  const userId = c.get("userId") as string;
  const body = c.req.valid("json");

  const existing = await queryOne<SettingsRow>(
    "SELECT * FROM settings WHERE user_id = :uid", { uid: userId }
  );
  if (!existing) return httpError(c, 404, "NOT_FOUND", "Not found");

  const { ai_configs_update, ...rest } = body;

  const ALLOWED_COLUMNS = new Set([
    "locale", "accent", "ai_enabled",
    "pomodoro_duration", "short_break", "long_break", "long_break_interval",
    "auto_start_breaks", "onboarding_complete", "ai_provider",
  ]);

  const updates: string[] = [];
  const params: Record<string, string | number | null> = { uid: userId };
  // What changed about the AI setup, for the audit log (no key material).
  const aiEvents: Array<[string, Record<string, unknown>]> = [];
  if (rest.ai_provider !== undefined && rest.ai_provider !== existing.ai_provider) {
    aiEvents.push(["settings.ai_provider.changed", { from: existing.ai_provider ?? null, to: rest.ai_provider }]);
  }

  for (const [key, val] of Object.entries(rest)) {
    if (val === undefined || !ALLOWED_COLUMNS.has(key)) continue;
    const dbVal = typeof val === "boolean" ? (val ? 1 : 0) : (val as string | number | null);
    updates.push(`${key} = :${key}`);
    params[key] = dbVal;
  }

  if (ai_configs_update) {
    const { provider, key, model, baseUrl } = ai_configs_update;
    const configs = parseAiConfigs(existing.ai_configs);
    // Block SSRF: in hosted mode the server will later fetch this base URL, so
    // reject internal / loopback / metadata targets. Desktop mode allows
    // localhost (self-hosted LLMs like Ollama).
    if (baseUrl) {
      try {
        await assertSafeOutboundUrl(baseUrl.trim(), allowPrivateOutbound());
      } catch (e) {
        if (e instanceof SsrfError) return httpError(c, 400, "INVALID_BASE_URL", e.message);
        throw e;
      }
    }
    const hadKey = !!configs[provider].key;
    const oldBaseUrl = effectiveBaseUrl(provider, configs[provider].baseUrl);
    const newKey = typeof key === "string" ? key.trim() : "";
    if (newKey) {
      configs[provider].key = encryptSecret(newKey);
    } else if (key !== undefined) {
      // An empty or null key deletes the stored one.
      configs[provider].key = "";
    } else if (
      baseUrl !== undefined &&
      effectiveBaseUrl(provider, baseUrl) !== effectiveBaseUrl(provider, configs[provider].baseUrl)
    ) {
      // A stored key is never sent to an address it wasn't entered for: moving
      // the base URL without re-entering the key removes the key.
      configs[provider].key = "";
    }
    if (model !== undefined) configs[provider].model = model?.trim() ?? "";
    if (baseUrl !== undefined) configs[provider].baseUrl = baseUrl?.trim() ?? "";
    const hasKey = !!configs[provider].key;
    if (newKey) aiEvents.push(["settings.ai_key.set", { provider, replaced: hadKey }]);
    else if (hadKey && !hasKey) {
      aiEvents.push(["settings.ai_key.removed", { provider, reason: key !== undefined ? "deleted" : "base_url_changed" }]);
    }
    if (baseUrl !== undefined && effectiveBaseUrl(provider, baseUrl) !== oldBaseUrl) {
      aiEvents.push(["settings.ai_base_url.changed", { provider, to: baseUrl?.trim() ? safeUrlForLog(baseUrl.trim()) : "default" }]);
    }
    updates.push("ai_configs = :ai_configs");
    params["ai_configs"] = JSON.stringify(configs);
  }

  if (updates.length > 0) {
    await execute(`UPDATE settings SET ${updates.join(", ")} WHERE user_id = :uid`, params);
    const ip = getClientIp(c);
    for (const [event, fields] of aiEvents) audit(event, { userId, ...fields, ip });
  }

  const row = await queryOne<SettingsRow>("SELECT * FROM settings WHERE user_id = :uid", { uid: userId });
  return c.json(await rowToSettings(row!, userId));
});

export default app;
