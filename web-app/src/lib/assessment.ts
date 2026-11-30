import type { Task, TaskRiskLevel } from "@/types/task";

/**
 * A task's assessment: the owner's success rate (成功率, 0..100) and risk level
 * (风险等级). Both are optional; when set they are shown prominently, coloured
 * by how good or bad they are, so the shared tokens below are the one place
 * that decides "green / amber / red".
 */

export type SuccessTone = "high" | "mid" | "low";

const TONE_COLOR: Record<SuccessTone, string> = {
  high: "var(--status-success)",
  mid: "var(--status-warning)",
  low: "var(--status-urgent)",
};

const RISK_COLOR: Record<TaskRiskLevel, string> = {
  low: "var(--status-success)",
  medium: "var(--status-warning)",
  high: "var(--status-urgent)",
};

/** 70+ is likely, 40–69 could go either way, under 40 is unlikely. */
export function successTone(rate: number): SuccessTone {
  if (rate >= 70) return "high";
  if (rate >= 40) return "mid";
  return "low";
}

export function successColor(rate: number): string {
  return TONE_COLOR[successTone(rate)];
}

export function riskColor(level: TaskRiskLevel): string {
  return RISK_COLOR[level];
}

/** What the success-rate input holds, as the contract's whole 0..100 — or null when blank. */
export function parseSuccessRate(input: string): number | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

/** Whether the task has a success rate or a risk level to show. */
export function hasAssessment(task: Pick<Task, "success_rate" | "risk_level">): boolean {
  return typeof task.success_rate === "number" || !!task.risk_level;
}
