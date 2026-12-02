// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { preloadAldoHistory, takePreloadedAldoHistory } from "./historyPreload";
import { aldoAssistant } from "./assistantApi";

const who = "a".repeat(32);
const body = {
  messages: [{ role: "assistant", text: "Kept message", at: "2026-12-01" }],
  calls: true,
};
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  history.replaceState({}, "", "/");
  document.cookie = `aldo-who=${who}; Path=/`;
  fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body)));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  delete window.__aldoHistoryPreload;
  document.cookie = "aldo-who=; Max-Age=0; Path=/";
  vi.unstubAllGlobals();
});

it("starts one read and lets the normal loader consume it once", async () => {
  preloadAldoHistory();
  preloadAldoHistory();
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/assistant/history?limit=50&calls=preview");
  await expect(takePreloadedAldoHistory()).resolves.toEqual(body);
  expect(takePreloadedAldoHistory()).toBeNull();
});
it.each(["/pair", "/guest", "/aldo-one/thread", "/?aldoDemo=1", "/?aldoReplay=1"])(
  "skips %s",
  (path) => {
    history.replaceState({}, "", path);
    preloadAldoHistory();
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
it("skips a signed-out page", () => {
  document.cookie = "aldo-who=; Max-Age=0; Path=/";
  preloadAldoHistory();
  expect(fetchMock).not.toHaveBeenCalled();
});
it("discards an early response after the account changes", async () => {
  let finish!: (response: Response) => void;
  fetchMock.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      finish = resolve;
    }),
  );
  preloadAldoHistory();
  const read = takePreloadedAldoHistory();
  document.cookie = `aldo-who=${"b".repeat(32)}; Path=/`;
  finish(new Response(JSON.stringify(body)));
  await expect(read).resolves.toBeNull();
  expect(window.__aldoHistoryPreload).toBeUndefined();
});
it.each([401, 503])("discards a %s so the normal loader can retry", async (status) => {
  fetchMock.mockResolvedValueOnce(new Response("{}", { status }));
  preloadAldoHistory();
  await expect(takePreloadedAldoHistory()).resolves.toBeNull();
  preloadAldoHistory();
  await expect(takePreloadedAldoHistory()).resolves.toEqual(body);
});
it("clears a failed read and never rejects before Home mounts", async () => {
  fetchMock.mockRejectedValueOnce(new Error("Offline"));
  preloadAldoHistory();
  await expect(window.__aldoHistoryPreload!.result).resolves.toBeNull();
  expect(window.__aldoHistoryPreload).toBeUndefined();
});

it("reuses the early response through the normal history API", async () => {
  preloadAldoHistory();
  const history = await aldoAssistant.history();
  expect(history[0]).toMatchObject(body.messages[0]!);
  expect(history.calls).toBe(true);
  expect(fetchMock).toHaveBeenCalledOnce();
});
it("the normal history API retries a failed early read", async () => {
  fetchMock.mockRejectedValueOnce(new Error("Offline"));
  preloadAldoHistory();
  const history = await aldoAssistant.history();
  expect(history[0]).toMatchObject(body.messages[0]!);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("discards an older server's plain response and requests call cards only at mount", async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ messages: body.messages })));
  preloadAldoHistory();
  const history = await aldoAssistant.history();
  expect(history.calls).toBe(true);
  expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
    "/api/assistant/history?limit=50&calls=preview",
    "/api/assistant/history?limit=50&calls=1",
  ]);
});
