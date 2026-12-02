// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ thread: vi.fn(), warm: vi.fn(), cloud: true }));
vi.mock("../threadRoutes", () => ({ loadThreadRouteView: mocks.thread }));
vi.mock("./api", () => ({
  get isAldoCloud() {
    return mocks.cloud;
  },
}));
vi.mock("./deferred", () => ({ warmDeferred: () => [mocks.warm] }));
import { installAldoChunkPrefetch, loadAldoOptionalCode } from "./chunkPrefetch";
import type { AppRouter } from "../router";

let resolved: () => void;
let stop: () => void;
let callbacks: Array<IdleRequestCallback>;
let loads: ReturnType<typeof vi.fn>;
let visible = "visible";
let router: AppRouter;
const idle = async () => {
  callbacks.shift()?.({ didTimeout: true, timeRemaining: () => 0 });
  await Promise.resolve();
  await Promise.resolve();
};
const intend = () => {
  document.body.innerHTML = '<a href="/aldo-one/thread-one">Thread</a>';
  document.querySelector("a")!.dispatchEvent(new Event("pointerover", { bubbles: true }));
};

beforeEach(() => {
  vi.useFakeTimers();
  callbacks = [];
  mocks.cloud = true;
  visible = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visible });
  Object.defineProperty(navigator, "connection", { configurable: true, value: {} });
  vi.stubGlobal(
    "requestIdleCallback",
    vi.fn((callback) => (callbacks.push(callback), callbacks.length)),
  );
  vi.stubGlobal("cancelIdleCallback", vi.fn());
  mocks.thread.mockReset().mockResolvedValue(undefined);
  mocks.warm.mockReset().mockResolvedValue(undefined);
  loads = vi.fn().mockResolvedValue(undefined);
  const routes = Object.fromEntries(
    [
      "/_chat",
      "/_chat/$environmentId/$threadId",
      "/_chat/draft/$draftId",
      "/_chat/settings",
      "/_chat/settings/agents",
    ].map((id) => [id, { id }]),
  );
  router = {
    state: { isLoading: false },
    routesById: routes,
    loadRouteChunk: loads,
    subscribe: (_event: string, callback: () => void) => {
      resolved = callback;
      return () => {};
    },
  } as unknown as AppRouter;
  stop = installAldoChunkPrefetch(router);
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("keeps thread code off an idle Home and loads it on a thread link's intent", async () => {
  resolved();
  await vi.advanceTimersByTimeAsync(2_000);
  await idle();
  expect(mocks.warm).not.toHaveBeenCalled();
  expect(loads).not.toHaveBeenCalled();
  expect(mocks.thread).not.toHaveBeenCalled();
  intend();
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(loads).toHaveBeenCalledWith({ id: "/_chat" });
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(mocks.thread).toHaveBeenCalledOnce();
});

it.each(["keydown", "input", "wheel", "touchmove"])(
  "rechecks recent %s even when an idle callback times out",
  async (event) => {
    intend();
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event(event));
    await idle();
    expect(loads).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    await idle();
    expect(loads).toHaveBeenCalledWith({ id: "/_chat" });
  },
);

it("checks visibility before each optional import and resumes when shown", async () => {
  intend();
  await vi.advanceTimersByTimeAsync(0);
  visible = "hidden";
  await idle();
  expect(loads).not.toHaveBeenCalled();
  visible = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(loads).toHaveBeenCalledWith({ id: "/_chat" });
  visible = "hidden";
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(mocks.thread).not.toHaveBeenCalled();
});

it("rechecks input after the previous optional import finishes", async () => {
  intend();
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(loads).toHaveBeenCalledOnce();
  window.dispatchEvent(new Event("input"));
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(mocks.thread).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_500);
  await idle();
  expect(mocks.thread).toHaveBeenCalledOnce();
});

it("preserves automatic thread warmup outside cloud mode", async () => {
  stop();
  mocks.cloud = false;
  stop = installAldoChunkPrefetch(router);
  resolved();
  await vi.advanceTimersByTimeAsync(2_000);
  await idle();
  expect(loads).toHaveBeenCalledWith({ id: "/_chat" });
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(mocks.thread).toHaveBeenCalledOnce();
});

it("ignores external links and repeats of the same thread intent", async () => {
  document.body.innerHTML =
    '<a href="https://other.invalid/aldo-one/thread-one">External</a><a href="/aldo-one/thread-one">Thread</a>';
  for (const anchor of document.querySelectorAll("a"))
    anchor.dispatchEvent(new Event("focusin", { bubbles: true }));
  document.querySelectorAll("a")[1]!.dispatchEvent(new Event("pointerover", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(mocks.thread).toHaveBeenCalledOnce();
});

it("leaves optional imports alone with data saver", async () => {
  stop();
  Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
  stop = installAldoChunkPrefetch({ subscribe: vi.fn() } as unknown as AppRouter);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(mocks.warm).not.toHaveBeenCalled();
  expect(mocks.thread).not.toHaveBeenCalled();
});

it.each(["pointerover", "focusin", "pointerdown"])(
  "recognizes a real sidebar row on %s",
  async (type) => {
    document.body.innerHTML =
      '<div data-sidebar-row="environment:thread" tabindex="0"><span>Thread</span></div>';
    document.querySelector("span")!.dispatchEvent(new Event(type, { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    await idle();
    await vi.advanceTimersByTimeAsync(0);
    await idle();
    expect(mocks.thread).toHaveBeenCalledOnce();
  },
);

it("recognizes Home's open-thread button", async () => {
  document.body.innerHTML = "<button data-aldo-open-thread>Open the thread</button>";
  document.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  await vi.advanceTimersByTimeAsync(0);
  await idle();
  expect(mocks.thread).toHaveBeenCalledOnce();
});

it("lets optional wording fail without reloading the current page", async () => {
  sessionStorage.removeItem("aldo:reloaded-for-code");
  let fail!: (error: Error) => void;
  const pending = loadAldoOptionalCode(
    () =>
      new Promise<never>((_resolve, reject) => {
        fail = reject;
      }),
  );
  const failure = expect(pending).rejects.toThrow("Missing optional words");
  const event = new Event("vite:preloadError", { cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  expect(sessionStorage.getItem("aldo:reloaded-for-code")).toBeNull();
  fail(new Error("Missing optional words"));
  await failure;
});
