import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ConnectionBanner, BANNER_DELAY_MS, RECOVERED_MS } from "../ConnectionBanner";
import { ConnectingScreen } from "../ConnectingScreen";
import { markConnecting, markOnline, resetConnectionState, useConnectionStore } from "@/lib/connection";
import { useAppStore } from "@/store/useAppStore";

beforeEach(() => {
  vi.useFakeTimers();
  resetConnectionState();
  useAppStore.setState({ locale: "zh" } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ConnectionBanner", () => {
  it("never shows for a blip shorter than the delay", () => {
    render(<ConnectionBanner />);
    act(() => markConnecting());
    act(() => vi.advanceTimersByTime(BANNER_DELAY_MS - 100));
    act(() => markOnline());
    act(() => vi.advanceTimersByTime(5_000));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("stays up while unreachable, then says reconnected and goes away", () => {
    render(<ConnectionBanner />);
    act(() => markConnecting());
    act(() => vi.advanceTimersByTime(BANNER_DELAY_MS));
    expect(screen.getByText("连不上服务器，正在重新连接…")).toBeTruthy();
    act(() => vi.advanceTimersByTime(10 * 60_000));
    expect(screen.getByText("连不上服务器，正在重新连接…")).toBeTruthy();

    act(() => markOnline());
    expect(screen.getByText("已重新连接")).toBeTruthy();
    act(() => vi.advanceTimersByTime(RECOVERED_MS));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Retry asks for a check", () => {
    render(<ConnectionBanner />);
    act(() => markConnecting());
    act(() => vi.advanceTimersByTime(BANNER_DELAY_MS));
    act(() => screen.getByText("重试").click());
    expect(useConnectionStore.getState().checkRequests).toBe(1);
  });
});

describe("ConnectingScreen", () => {
  it("explains the wait and counts the seconds", () => {
    act(() => markConnecting(Date.now()));
    render(<ConnectingScreen />);
    expect(screen.getByText("正在连接 Lumo 服务…")).toBeTruthy();
    act(() => vi.advanceTimersByTime(12_000));
    expect(screen.getByText("已等待 12 秒")).toBeTruthy();
    act(() => screen.getByText("立即重试").click());
    expect(useConnectionStore.getState().checkRequests).toBe(1);
  });
});
