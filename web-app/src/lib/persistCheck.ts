/**
 * "Saved but not kept" guard.
 *
 * After a save, the server answers with the record as it now stores it. A
 * field that was sent but comes back different was not kept — e.g. an older
 * server that silently drops fields it doesn't know yet. Comparing the answer
 * with what was sent turns that silent loss into a visible error instead of a
 * "saved" that quietly lost data.
 *
 * Only fields the server stores exactly as sent are checked; fields it
 * normalises (titles, tags, dates) would raise false alarms.
 */

/** Task fields the server stores exactly as sent. */
export const TASK_KEPT_FIELDS = [
  "quadrant",
  "duration",
  "recurrence",
  "progress",
  "success_rate",
  "risk_level",
  "value_amount",
  "value_currency",
  "project_id",
] as const;

/** The i18n label of each checked task field, for telling the user what was lost. */
export const TASK_FIELD_LABEL: Record<(typeof TASK_KEPT_FIELDS)[number], string> = {
  quadrant: "qc.quadrant",
  duration: "qc.duration",
  recurrence: "task.recurrence",
  progress: "progress.label",
  success_rate: "task.successRate",
  risk_level: "task.riskLevel",
  value_amount: "task.value",
  value_currency: "task.value.currency",
  project_id: "project.select.label",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The checked fields that were sent but don't read back the same from the saved copy. */
export function unpersistedFields<K extends string>(
  sent: Partial<Record<string, unknown>>,
  saved: Partial<Record<string, unknown>>,
  fields: readonly K[],
): K[] {
  return fields.filter((k) => sent[k] !== undefined && !same(sent[k], saved[k]));
}
