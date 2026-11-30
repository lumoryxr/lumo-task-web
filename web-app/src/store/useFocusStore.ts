import { create } from "zustand";

/**
 * The running focus session, if any. Focus is a full-screen overlay opened
 * from a task's Focus action (not a page): while `taskId` is set the overlay
 * covers the app and nothing behind it can be used until the user exits.
 */
interface FocusState {
  taskId: string | null;
  start: (taskId: string) => void;
  exit: () => void;
}

export const useFocusStore = create<FocusState>((set) => ({
  taskId: null,
  start: (taskId) => set({ taskId }),
  exit: () => set({ taskId: null }),
}));
