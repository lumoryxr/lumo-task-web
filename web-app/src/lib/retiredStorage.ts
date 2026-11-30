/**
 * localStorage keys written by features that have since been removed. They are
 * cleared once at startup so data the user can no longer see or delete (e.g.
 * events from an imported calendar) doesn't linger in the browser.
 */
export const RETIRED_STORAGE_KEYS = [
  // Settings → Integrations: the .ics calendar import (removed).
  "lumo-imported-calendar",
] as const;

export function purgeRetiredStorage(storage: Storage = window.localStorage): void {
  for (const key of RETIRED_STORAGE_KEYS) {
    try {
      storage.removeItem(key);
    } catch {
      // Storage disabled or blocked — nothing to clean, and never worth failing startup over.
    }
  }
}
