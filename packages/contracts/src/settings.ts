import { z } from "zod";
import { AiQuotaSchema } from "./ai.js";

/**
 * Settings contract — single source of truth for the `/v1/settings` protocol.
 *
 * SECURITY (CLAUDE.md, non-negotiable): an AI **API key is never returned** by
 * any endpoint. The wire shape below encodes that rule structurally — each
 * provider config exposes `hasKey: boolean` and never a `key` field — so a
 * response that leaked a key would fail the contract-conformance test rather
 * than silently shipping. Keys travel one-way: in via `ai_configs_update.key`.
 */

/** Providers a user can store their own key for. */
export const AiKeyProviderSchema = z.enum(["openai", "deepseek", "claude", "custom"]);
/**
 * The user's active AI source: one of their own-key providers, or `lumo` — the
 * deployment's shared model, metered against the shared quota.
 */
export const AiProviderSchema = z.enum(["lumo", "openai", "deepseek", "claude", "custom"]);
export const LocaleSchema = z.enum(["en", "zh"]);
export const AccentSchema = z.enum(["green", "cyan", "amber", "graphite"]);

// ── Request body ──────────────────────────────────────────────────────────────

/**
 * PATCH /v1/settings — every field optional; only the keys present are written.
 *
 * `ai_configs_update` is the write-only lane for provider credentials: it
 * updates one provider's key/model/baseUrl at a time. An empty-string or null
 * `key` clears the stored credential. Changing `baseUrl` without sending a new
 * `key` also clears it, so a stored key is never sent to an address it wasn't
 * entered for.
 */
export const SettingsPatchBodySchema = z.object({
  locale: LocaleSchema.optional(),
  accent: AccentSchema.optional(),
  ai_enabled: z.boolean().optional(),
  pomodoro_duration: z.number().int().min(1).optional(),
  short_break: z.number().int().min(1).optional(),
  long_break: z.number().int().min(1).optional(),
  long_break_interval: z.number().int().min(1).optional(),
  auto_start_breaks: z.boolean().optional(),
  onboarding_complete: z.boolean().optional(),
  ai_provider: AiProviderSchema.optional(),
  ai_configs_update: z
    .object({
      provider: AiKeyProviderSchema,
      key: z.string().max(500).nullable().optional(),
      model: z.string().max(100).nullable().optional(),
      baseUrl: z.union([z.string().url().max(500), z.literal(""), z.null()]).optional(),
    })
    .optional(),
});

// ── Wire response ─────────────────────────────────────────────────────────────

/**
 * One provider's stored configuration as the client is allowed to see it.
 * `hasKey` replaces the key itself — see the security note at the top of file.
 */
export const AiProviderConfigWireSchema = z.object({
  hasKey: z.boolean(),
  model: z.string(),
  baseUrl: z.string(),
});

export const SettingsWireSchema = z.object({
  locale: z.string(),
  accent: z.string(),
  ai_enabled: z.boolean(),
  pomodoro_duration: z.number(),
  short_break: z.number(),
  long_break: z.number(),
  long_break_interval: z.number(),
  auto_start_breaks: z.boolean(),
  onboarding_complete: z.boolean(),
  ai_provider: z.string(),
  /** Keyed by provider id — see {@link AiProviderSchema}. */
  ai_provider_configs: z.record(z.string(), AiProviderConfigWireSchema),
  /** Whether the deployment ships a shared cloud AI key (LUMO_AI_KEY). */
  ai_cloud_enabled: z.boolean(),
  /** @deprecated use `ai_quota.used` — shared-model tokens used this month. */
  ai_cloud_used: z.number(),
  /** @deprecated use `ai_quota.limit` — monthly shared-model token limit (0 when unlimited). */
  ai_cloud_limit: z.number(),
  /** The caller's shared AI quota and which source their requests run on. */
  ai_quota: AiQuotaSchema,
});

// ── Inferred types ────────────────────────────────────────────────────────────

export type AiProvider = z.infer<typeof AiProviderSchema>;
export type AiKeyProvider = z.infer<typeof AiKeyProviderSchema>;
export type SettingsPatchInput = z.input<typeof SettingsPatchBodySchema>;
export type AiProviderConfigWire = z.infer<typeof AiProviderConfigWireSchema>;
export type SettingsWire = z.infer<typeof SettingsWireSchema>;
