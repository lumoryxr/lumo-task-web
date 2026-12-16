import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";

const { signOutNow } = vi.hoisted(() => ({ signOutNow: vi.fn() }));
vi.mock("@/api/client", () => ({ api: { signOutNow } }));

import { useIdleSignOut, IDLE_CHECK_EVERY_MS } from "../useIdleSignOut";
import { IDLE_SIGN_OUT_MS, lastActivity, recordActivity, resetIdleSessionForTests, wasSignedOutForIdle } from "@/lib/idleSession";
import { useAuthStore } from "@/store/useAuthStore";
import { useFocusStore } from "@/store/useFocusStore";

const SIGNED_IN = {
  id: "u_1", name: "Jo", username: "jo", email: null, initials: "JO", local: false,
  emailVerified: true, plan: "free", stats: { tasks: 0, pomodoros: 0, syncOK: true },
} as never;
const signedIn = () => !useAuthStore.getState().user.local;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T10:00:00Z"));
  vi.clearAllMocks();
  resetIdleSessionForTests();
  useAuthStore.setState({ user: SIGNED_IN });
  useFocusStore.setState({ taskId: null } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useIdleSignOut", () => {
  it("signs out on the minute check once a day has passed without use", () => {
    recordActivity(Date.now(), true);
    renderHook(() => useIdleSignOut());
    vi.advanceTimersByTime(IDLE_SIGN_OUT_MS);
    expect(signedIn()).toBe(true);
    vi.advanceTimersByTime(IDLE_CHECK_EVERY_MS * 2);
    expect(signedIn()).toBe(false);
    expect(wasSignedOutForIdle()).toBe(true);
  });

  it("a click keeps the session alive", () => {
    recordActivity(Date.now(), true);
    renderHook(() => useIdleSignOut());
    vi.advanceTimersByTime(IDLE_SIGN_OUT_MS - 60 * 60_000);
    window.dispatchEvent(new Event("pointerdown"));
    vi.advanceTimersByTime(2 * 60 * 60_000);
    expect(signedIn()).toBe(true);
  });

  it("the first touch after a day away signs out instead of counting as use", () => {
    recordActivity(Date.now(), true);
    renderHook(() => useIdleSignOut());
    // The computer slept: time jumps without timers firing.
    vi.setSystemTime(Date.now() + IDLE_SIGN_OUT_MS + 5 * 60_000);
    window.dispatchEvent(new Event("keydown"));
    expect(signedIn()).toBe(false);
  });

  it("a running focus session counts as use", () => {
    recordActivity(Date.now(), true);
    useFocusStore.setState({ taskId: "t_1" } as never);
    renderHook(() => useIdleSignOut());
    vi.advanceTimersByTime(IDLE_SIGN_OUT_MS + 10 * 60_000);
    expect(signedIn()).toBe(true);
  });

  it("signing in starts a fresh day and clears the note", () => {
    useAuthStore.getState().forceSignOut();
    localStorage.setItem("lumo.idleSignedOut", "1");
    renderHook(() => useIdleSignOut());
    useAuthStore.setState({ user: SIGNED_IN });
    expect(lastActivity()).toBe(Date.now());
    expect(wasSignedOutForIdle()).toBe(false);
  });
});
