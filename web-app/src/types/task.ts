/**
 * Core domain types.
 *
 * `Task`, `Quadrant`, `LocalizedString`, `TaskRecurrence` and `Subtask` are the
 * single source of truth from `@lumo/contracts` (the shared API contract) and
 * are re-exported here so existing imports (`@/types/task`) keep working.
 *
 * Contract-First: to change a task field, edit the Zod schema in
 * `@lumo/contracts` first — do not redefine these shapes here.
 *
 * The remaining types below (User, CompletedEntry, AppSettings, Habit, …) are
 * not yet migrated to the contract package and are still defined locally.
 */

import type {
  Task,
  Quadrant,
  LocalizedString,
  TaskRecurrence,
  Subtask,
  TaskCreateInput,
  TaskUpdateInput,
  TaskCompleteResponse,
  BreakdownResponse,
  Person,
  PersonCreateInput,
  PersonUpdateInput,
  ProjectSection,
  ProjectStage,
  TaskProgressNote,
  TaskRiskLevel,
  TaskValueCurrency,
  AiProvider,
  AiQuota,
} from "@lumo/contracts";

export { RISK_LEVELS, TASK_VALUE_CURRENCIES, MAX_TASK_VALUE } from "@lumo/contracts";

export type {
  TaskRiskLevel,
  TaskValueCurrency,
  Task,
  Quadrant,
  LocalizedString,
  TaskRecurrence,
  Subtask,
  TaskCreateInput,
  TaskUpdateInput,
  TaskCompleteResponse,
  BreakdownResponse,
  Person,
  PersonCreateInput,
  PersonUpdateInput,
  ProjectSection,
  ProjectStage,
  TaskProgressNote,
};

export type Locale = "en" | "zh";

export interface CompletedEntry {
  id: string;
  title: LocalizedString;
  /** Actual minutes spent (may differ from estimate). */
  duration: number;
  /** ISO timestamp when the focus session started. */
  startedAt?: string;
  /** ISO timestamp when the task was marked complete. */
  completedAt?: string;
  /** Quadrant of the source task, for the timeline chip. */
  quadrant?: Quadrant;
  /** Original task ID — used to restore the task when reopening. */
  taskId?: string;
  /** Owning project at completion time (#223), for real per-project done counts. */
  projectId?: string | null;
  /** Tags snapshotted at completion time (Tags V2), for the Stats distribution. */
  tags?: string[];
  /** The task's subtasks as they were when it was closed (history view). */
  subtasks?: Subtask[];
}

export interface User {
  id: string;
  name: string;
  /** Unique, case-insensitive login handle chosen at registration. */
  username?: string;
  /**
   * Optional email, bound after registration. `null`/empty when the account is
   * username-only (no email yet). Never blocks usage.
   */
  email: string | null;
  /** Initials for avatar. */
  initials: string;
  /** Whether the account is local-only (no cloud sync). */
  local: boolean;
  /** Whether the account's email address has been confirmed. */
  emailVerified?: boolean;
  /** Whether a GitHub account is bound. */
  githubLinked?: boolean;
  /** False for an account created through GitHub with no password set; absent means true. */
  passwordSet?: boolean;
  /** Subscription tier. */
  plan?: "free" | "pro";
  /** Renewal date for paid plans. */
  renewsAt?: string;
  /** Aggregate counters surfaced on the account page. */
  stats?: {
    tasks: number;
    pomodoros: number;
    syncOK: boolean;
  };
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
}

export interface ProviderConfig {
  hasKey: boolean;
  model: string;
  baseUrl: string;
}

export interface AppSettings {
  locale: "en" | "zh";
  accent: "green" | "cyan" | "amber" | "graphite";
  ai_enabled: boolean;
  pomodoro_duration: number;
  short_break: number;
  long_break: number;
  long_break_interval: number;
  auto_start_breaks: boolean;
  onboarding_complete: boolean;
  /** "lumo" = the site's public AI; otherwise the provider whose own key is used. */
  ai_provider: AiProvider;
  ai_provider_configs: Record<string, ProviderConfig>;
  /** Whether the server has the public Lumo AI model configured. */
  ai_cloud_enabled: boolean;
  /** @deprecated use ai_quota.used */
  ai_cloud_used: number;
  /** @deprecated use ai_quota.limit */
  ai_cloud_limit: number;
  /** Which AI source requests use, and this month's public-AI quota. */
  ai_quota?: AiQuota;
}

export interface PetChatMessage {
  role: "user" | "assistant";
  content: string;
  ts: number;
  toolsUsed?: string[];
}

export type CountdownColor = "green" | "cyan" | "amber" | "red";
export type CountdownRepeat = "none" | "yearly";
/** Which calendar the user authored the event in. `date` is ALWAYS a solar
 * (Gregorian) ISO anchor; 'lunar' only changes display + yearly-recurrence math. */
export type CountdownCalendar = "solar" | "lunar";

export interface CountdownEvent {
  id: string;
  title: string;
  date: string; // YYYY-MM-DD — always the solar (Gregorian) anchor date
  emoji?: string;
  color: CountdownColor;
  repeat: CountdownRepeat;
  note?: string;
  calendar: CountdownCalendar;
  createdAt: string;
}

// ── Projects (#211) ─────────────────────────────────────────────────────────
export type ProjectColor = "green" | "cyan" | "amber" | "red";
export type ProjectStatus = "active" | "archived";

/** OKR-style check-in health for a key result. */
export type GoalConfidence = "on_track" | "at_risk" | "off_track";

/** A single key objective inside a project. */
export interface ProjectGoal {
  text: string;
  done: boolean;
  /** Optional numeric KPI: when `target` is set, the goal renders as a metric
   * (e.g. sales 42/100) with a progress bar. `unit` is a short label like 万/%. */
  target?: number;
  current?: number;
  /** KR baseline: progress is measured start→target (defaults to 0). */
  start?: number;
  unit?: string;
  /** OKR check-in status (on track / at risk / off track). Optional. */
  confidence?: GoalConfidence;
}

export interface Project {
  id: string;
  name: string;
  category?: string;
  color: ProjectColor;
  emoji?: string;
  /** Key objectives shown pinned at the top of the project. */
  goals: ProjectGoal[];
  /** Rich-text body (TipTap JSON / markdown string). Plain text until #215. */
  content?: string;
  status: ProjectStatus;
  /** Pinned projects sort to the top of the gallery (#211 V2 ⭐6b). */
  pinned: boolean;
  /** Custom task groups, in display order. Tasks reference one by `section_id`. */
  sections: ProjectSection[];
  /** Custom workflow stages, in track order. Tasks reference one by `stage_id`. */
  stages: ProjectStage[];
  createdAt: string;
  updatedAt: string;
}

export type HabitFrequency =
  | "daily"          // every day
  | "weekdays"       // Mon–Fri
  | "weekend"        // Sat–Sun
  | "days_of_week"   // specific weekdays chosen by user
  | "times_per_week" // N completions per calendar week, any day
  | "interval";      // every N days

export type HabitColor = "green" | "cyan" | "amber" | "red" | "purple";

export interface Habit {
  id: string;
  title: string;
  emoji?: string;
  color: HabitColor;
  frequency: HabitFrequency;
  /** [0-6] Sun=0 … Sat=6, used when frequency === "days_of_week" */
  frequencyDays?: number[];
  /** 1–7, used when frequency === "times_per_week" (default 3) */
  frequencyTimes?: number;
  /** 2–30, used when frequency === "interval" (default 2) */
  frequencyInterval?: number;
  note?: string;
  createdAt: string;
}

export interface HabitLog {
  habitId: string;
  date: string; // YYYY-MM-DD
  completedAt: string;
}
