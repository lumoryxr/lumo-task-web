import type { AiQuota } from "@lumo/contracts";
import type { ProviderConfig } from "@/types/task";

/**
 * Whether AI requests reach a model: the public Lumo AI on this server, or the
 * user's own key. Before the quota has loaded, only a saved key counts.
 */
export function selectHasAI(s: {
  quota: AiQuota | null;
  activeProvider: string;
  providerConfigs: Record<string, ProviderConfig>;
}): boolean {
  if (s.quota) return s.quota.source !== "none";
  return s.activeProvider !== "lumo" && (s.providerConfigs[s.activeProvider]?.hasKey ?? false);
}
