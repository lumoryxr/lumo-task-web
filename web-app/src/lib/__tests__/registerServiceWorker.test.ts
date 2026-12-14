import { describe, it, expect, vi } from "vitest";
import { registerServiceWorker } from "../registerServiceWorker";

function fakeWindow(protocol: string, withSw = true) {
  const register = vi.fn().mockResolvedValue(undefined);
  const listeners: Record<string, () => void> = {};
  const win = {
    navigator: withSw ? { serviceWorker: { register } } : {},
    location: { protocol },
    addEventListener: (name: string, fn: () => void) => {
      listeners[name] = fn;
    },
  } as unknown as Window;
  return { win, register, listeners };
}

describe("registerServiceWorker", () => {
  it("registers /sw.js on load on the web", () => {
    const { win, register, listeners } = fakeWindow("https:");
    registerServiceWorker(win);
    expect(register).not.toHaveBeenCalled();
    listeners.load();
    expect(register).toHaveBeenCalledWith("/sw.js");
  });

  it("does nothing in the desktop app (file://)", () => {
    const { win, listeners } = fakeWindow("file:");
    registerServiceWorker(win);
    expect(listeners.load).toBeUndefined();
  });

  it("does nothing without service worker support", () => {
    const { win, listeners } = fakeWindow("https:", false);
    registerServiceWorker(win);
    expect(listeners.load).toBeUndefined();
  });
});
