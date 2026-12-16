/**
 * Projects store (#211) — backed by the real project REST API.
 *
 * Mirrors useCountdownStore's shape (load/create/update/remove) but without the
 * one-time localStorage→server migration: projects are a new entity with no
 * legacy client-only data to import.
 */
import { create } from "zustand";
import { api, projectApi, type ProjectCreateInput, type ProjectUpdateInput } from "@/api/client";
import { isConnectionError } from "@/lib/connection";
import type { CompletedEntry, Project } from "@/types/task";
import { toast } from "@/store/useToastStore";
import { t } from "@/i18n/useT";
import { clientId } from "@/lib/id";
import { useTasksStore } from "@/store/useTasksStore";

interface ProjectsState {
  projects: Project[];
  loaded: boolean;
  /** Completed-task count per project_id (#223), for the real done/total ring. */
  doneCounts: Record<string, number>;
  /** Completed focus minutes per project_id (#211 V2 ⭐5). */
  focusMinutes: Record<string, number>;
  /** Each project's completion history (newest first), for its weekly brief. */
  completedByProject: Record<string, CompletedEntry[]>;
  byId: (id: string | null | undefined) => Project | undefined;
  load: () => Promise<void>;
  /** Fetch all completed entries once and aggregate per-project done + focus. */
  loadProgress: () => Promise<void>;
  clear: () => void;
  create: (input: ProjectCreateInput) => Promise<Project>;
  update: (id: string, patch: ProjectUpdateInput) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export const useProjectsStore = create<ProjectsState>((set, get) => ({
  projects: [],
  loaded: false,
  doneCounts: {},
  focusMinutes: {},
  completedByProject: {},

  byId: (id) => (id ? get().projects.find((p) => p.id === id) : undefined),

  async load() {
    try {
      const projects = await projectApi.list();
      set({ projects, loaded: true });
    } catch (e) {
      // Mark loaded even on failure so the page falls back to the empty state
      // (alongside the error toast) rather than trapping the user in a
      // never-ending loading skeleton.
      set({ loaded: true });
      if (!isConnectionError(e)) toast.error(t("project.error.load"), e instanceof Error ? e.message : String(e));
    }
  },

  async loadProgress() {
    try {
      const entries = await api.listAllCompleted();
      const counts: Record<string, number> = {};
      const minutes: Record<string, number> = {};
      const byProject: Record<string, CompletedEntry[]> = {};
      for (const e of entries) {
        if (e.projectId) {
          counts[e.projectId] = (counts[e.projectId] ?? 0) + 1;
          minutes[e.projectId] = (minutes[e.projectId] ?? 0) + (e.duration ?? 0);
          (byProject[e.projectId] ??= []).push(e);
        }
      }
      set({ doneCounts: counts, focusMinutes: minutes, completedByProject: byProject });
    } catch {
      // Progress ring is best-effort; on failure cards fall back to 0 done.
    }
  },

  clear() {
    set({ projects: [], loaded: false, doneCounts: {}, focusMinutes: {}, completedByProject: {} });
  },

  async create(input) {
    const id = clientId("prj");
    try {
      const project = await projectApi.create(input, id);
      set((s) => ({ projects: [...s.projects, project] }));
      return project;
    } catch (e) {
      toast.error(t("project.error.create"), e instanceof Error ? e.message : String(e));
      throw e;
    }
  },

  async update(id, patch) {
    // Optimistic: reflect the edit locally right away so color swatches, rename,
    // archive, pin etc. feel instant — the write awaits a network round-trip and
    // the free-tier backend can be cold (multi-second), which otherwise makes the
    // header controls feel laggy / "unclickable". patch keys are a subset of
    // Project fields, so the spread is exact; the server response reconciles it.
    const prev = get().projects.find((p) => p.id === id);
    set((s) => ({ projects: s.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
    try {
      const updated = await projectApi.update(id, patch);
      set((s) => ({ projects: s.projects.map((p) => (p.id === id ? updated : p)) }));
    } catch (e) {
      // Roll back to the pre-edit snapshot so a failed write doesn't leave a lie.
      if (prev) set((s) => ({ projects: s.projects.map((p) => (p.id === id ? prev : p)) }));
      toast.error(t("project.error.update"), e instanceof Error ? e.message : String(e));
    }
  },

  async remove(id) {
    try {
      await projectApi.delete(id);
      set((s) => ({ projects: s.projects.filter((p) => p.id !== id) }));
      // The server cascades the delete to this project's tasks. Drop them from
      // the local task cache right away (optimistic — mirrors the server) so
      // they vanish from Matrix/Today immediately, without a full refetch or a
      // second (task-load) toast racing the success toast.
      useTasksStore.setState((s) => ({
        tasks: s.tasks.filter((tk) => tk.project_id !== id),
      }));
      toast.success(t("project.deleted"));
    } catch (e) {
      toast.error(t("project.error.delete"), e instanceof Error ? e.message : String(e));
    }
  },
}));
