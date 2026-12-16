import { describe, it, expect, vi, beforeEach } from "vitest";

const { signOutNow } = vi.hoisted(() => ({ signOutNow: vi.fn() }));
vi.mock("@/api/client", () => ({ api: { signOutNow } }));

import { useAuthStore } from "@/store/useAuthStore";
import {
  IDLE_SIGN_OUT_MS,
  lastActivity,
  recordActivity,
  resetIdleSessionForTests,
  signOutIfIdle,
  wasSignedOutForIdle,
} from "../idleSession";

const SIGNED_IN = {
  id: "u_1", name: "Jo", username: "jo", email: null, initials: "JO", local: false,
  emailVerified: true, plan: "free", stats: { tasks: 0, pomodoros: 0, syncOK: true },
} as never;

const signedIn = () => !useAuthStore.getState().user.local;

beforeEach(() => {
  vi.clearAllMocks();
  resetIdleSessionForTests();
  useAuthStore.setState({ user: SIGNED_IN });
});

describe("idle sign-out", () => {
  it("a session with no recorded use starts counting now (nobody is signed out by the update)", () => {
    expect(signOutIfIdle(1_000_000)).toBe(false);
    expect(lastActivity()).toBe(1_000_000);
    expect(signedIn()).toBe(true);
  });

  it("stays signed in within the day", () => {
    recordActivity(0, true);
    expect(signOutIfIdle(IDLE_SIGN_OUT_MS)).toBe(false);
    expect(signedIn()).toBe(true);
    expect(signOutNow).not.toHaveBeenCalled();
  });

  it("after more than a day: forgets the tokens, signs out and leaves a note for the login page", () => {
    recordActivity(0, true);
    expect(signOutIfIdle(IDLE_SIGN_OUT_MS + 1)).toBe(true);
    expect(signOutNow).toHaveBeenCalledTimes(1);
    expect(signedIn()).toBe(false);
    expect(wasSignedOutForIdle()).toBe(true);
  });

  it("does nothing when nobody is signed in", () => {
    useAuthStore.getState().forceSignOut();
    recordActivity(0, true);
    expect(signOutIfIdle(IDLE_SIGN_OUT_MS * 3)).toBe(false);
    expect(signOutNow).not.toHaveBeenCalled();
  });

  it("use in another tab counts: the shared timestamp only moves forward", () => {
    recordActivity(5_000, true);
    recordActivity(1_000, true); // an older tab writing late
    expect(lastActivity()).toBe(5_000);
  });

  it("writes at most every 15 s unless forced", () => {
    recordActivity(100_000, true);
    recordActivity(105_000);
    expect(lastActivity()).toBe(100_000);
    recordActivity(116_000);
    expect(lastActivity()).toBe(116_000);
  });
});
