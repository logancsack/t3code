import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const ask = vi.hoisted(() => vi.fn());
vi.mock("./assistantApi", () => ({ aldoAssistantInfo: ask }));

import {
  knownAldoAssistantInfo,
  resetAldoAssistantInfo,
  watchAldoAssistantInfo,
} from "./assistantInfo";

const info = { available: true, images: null, files: null };

beforeEach(() => {
  vi.useFakeTimers();
  ask.mockReset();
  resetAldoAssistantInfo();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("asking whether this Aldo has the assistant", () => {
  it("asks again after a failed request instead of keeping it as a 'no'", async () => {
    // A phone waking offline: the first ask fails, the next is answered.
    ask.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    ask.mockResolvedValueOnce(info);
    const seen: unknown[] = [];
    watchAldoAssistantInfo((next) => seen.push(next));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([]);
    expect(knownAldoAssistantInfo()).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(seen).toEqual([info]);
    expect(knownAldoAssistantInfo()).toEqual(info);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("waits longer each time, up to half a minute", async () => {
    ask.mockRejectedValue(new Error("503"));
    const stop = watchAldoAssistantInfo(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    const counts: number[] = [];
    for (const wait of [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
      await vi.advanceTimersByTimeAsync(wait);
      counts.push(ask.mock.calls.length);
    }
    expect(counts).toEqual([2, 3, 4, 5, 6, 7, 8]);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ask).toHaveBeenCalledTimes(8);
  });

  it("shares one request between screens, and keeps the answer once there is one", async () => {
    ask.mockResolvedValue(info);
    const a = vi.fn();
    const b = vi.fn();
    watchAldoAssistantInfo(a);
    watchAldoAssistantInfo(b);
    await vi.advanceTimersByTimeAsync(0);
    expect(a).toHaveBeenCalledWith(info);
    expect(b).toHaveBeenCalledWith(info);
    watchAldoAssistantInfo(vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("keeps a real 'no' (an Aldo without the assistant)", async () => {
    const none = { available: false, images: null, files: null };
    ask.mockResolvedValue(none);
    const seen = vi.fn();
    watchAldoAssistantInfo(seen);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen).toHaveBeenCalledWith(none);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
