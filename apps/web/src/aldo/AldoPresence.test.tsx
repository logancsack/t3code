// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { type AldoHome } from "./homeApi";

const NOW = Date.parse("2026-10-26T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const continueThread = vi.hoisted(() => vi.fn(async () => "queued"));
const holdMerge = vi.hoisted(() => vi.fn(async () => true));
const underTheHood = vi.hoisted(() => vi.fn());
const dismiss = vi.hoisted(() => vi.fn(async () => undefined));
const restore = vi.hoisted(() => vi.fn(async () => undefined));
const remove = vi.hoisted(() => vi.fn(async (_ids: ReadonlyArray<string>) => undefined));

vi.mock("./assistantSession", () => ({
  useAldoAssistant: (select: (s: { phase: string; replying: boolean }) => unknown) =>
    select({ phase: "idle", replying: false }),
}));
vi.mock("./receipts", () => ({
  useAldoReceipts: (select: (s: { receipts: never[] }) => unknown) => select({ receipts: [] }),
}));
vi.mock("./simpleMode", () => ({ setAldoUnderTheHood: underTheHood }));
vi.mock("./mergeHold", () => ({ setAldoMergeHold: holdMerge }));
vi.mock("./AldoFrame", () => ({ AldoFrame: () => null }));
vi.mock("./AldoHomeInbox", () => ({
  ThreadLink: ({ children }: { children: ReactNode }) => <a href="#thread">{children}</a>,
}));
vi.mock("./homeApi", async (original) => ({
  ...(await original<typeof import("./homeApi")>()),
  removeAldoDecisions: remove,
  continueAldoThread: continueThread,
}));
vi.mock("./homeFeed", async (original) => ({
  ...(await original<typeof import("./homeFeed")>()),
  refreshAldoHome: async () => undefined,
  sendAldoAnswer: async (_conversation: unknown, send: () => Promise<unknown>) => send(),
}));
vi.mock("./clearNeedsYou", () => ({ dismissNeedsYou: dismiss, restoreNeedsYou: restore }));
// No machine is connected here: no live step (and none of T3's thread state to load).
vi.mock("./liveWork", () => ({ useAldoLiveWork: () => null, useAldoLiveNow: () => NOW }));
vi.mock("./DismissChatDecision", () => ({
  AldoHiddenFromChat: () => null,
  DismissChatDecision: () => <button type="button">Show again</button>,
}));

let AldoPresence: typeof import("./AldoPresence").AldoPresence;
let useAldoHomeReadAt: typeof import("./homeFeed").useAldoHomeReadAt;
let root: Root;
let host: HTMLElement;

const ASKED = {
  kind: "question" as const,
  requestId: "ask:turn",
  questions: [
    {
      id: "q",
      header: "",
      question: "Which account should I use?",
      options: [
        { label: "Personal", description: "" },
        { label: "Work", description: "" },
      ],
      multiSelect: false,
    },
  ],
};
const conversation = (ref: string, over: Record<string, unknown>) => ({
  ref,
  thread: { environmentId: `aldo-${ref}`, threadId: ref },
  title: `Thread ${ref}`,
  repos: [],
  branch: "",
  machine: "running",
  at: ago(5),
  ...(over.state === "waiting" && !("pending" in over) && !("plan" in over)
    ? { pending: ASKED }
    : {}),
  ...over,
});
const home = (conversations: unknown[]) =>
  ({
    at: ago(0),
    conversations,
    pullRequests: [],
    upcoming: [],
    approvals: [],
  }) as unknown as AldoHome;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.localStorage.clear();
  ({ AldoPresence } = await import("./AldoPresence"));
  ({ useAldoHomeReadAt } = await import("./homeFeed"));
  useAldoHomeReadAt.setState({ at: NOW - 10_000 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  holdMerge.mockClear();
  dismiss.mockClear();
  restore.mockClear();
  remove.mockReset();
  remove.mockResolvedValue(undefined);
  vi.useRealTimers();
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = "";
});

const show = (read: AldoHome | null) =>
  act(() => root.render(<AldoPresence home={read} now={NOW} />));
const text = () => document.body.textContent ?? "";
const press = (label: string) =>
  act(() => {
    [...document.querySelectorAll<HTMLElement>("button, a")]
      .find((el) => el.textContent?.includes(label) || el.getAttribute("aria-label") === label)!
      .click();
  });

it("says all caught up after a recent read, and checking before one", () => {
  show(home([]));
  expect(text()).toContain("All caught up");
  useAldoHomeReadAt.setState({ at: 0 });
  show(home([]));
  expect(text()).toContain("Checking…");
});

it("leaves a thread hidden from chat out of the header, shows only non-empty rows, and drops Moved since you looked", () => {
  show(
    home([
      conversation("a", { state: "waiting" }),
      conversation("b", { state: "waiting", chatDecision: { id: "b", dismissed: true } }),
      conversation("c", { state: "working", stateAt: ago(3) }),
    ]),
  );
  expect(text()).toContain("1 needs you · 1 working");
  press("Aldo:");
  expect(text()).toContain("Needs you");
  expect(text()).toContain("1 hidden from chat");
  expect(text()).not.toContain("Moved since you looked");
  expect(text()).toContain("Working");
  expect(text()).not.toContain("Coming up");
  expect(text()).not.toContain("Updated just now");
  expect(text()).toContain("Under the hood");
});

it("opens a list, goes back to the index, and keeps Under the hood reachable", () => {
  show(home([conversation("a", { state: "waiting" })]));
  press("Aldo:");
  press("Needs you");
  expect(text()).toContain("Thread a");
  expect(document.querySelector('a[href="#thread"]')).not.toBeNull();
  press("Back");
  expect(text()).toContain("Needs you");
  press("Under the hood");
  expect(underTheHood).toHaveBeenCalledWith(true);
});

it("shows All caught up for finished threads without Moved since you looked", () => {
  show(home([conversation("done", { state: "done", stateAt: ago(20) })]));
  expect(text()).toContain("All caught up");
  press("Aldo:");
  expect(text()).not.toContain("Moved since you looked");
  expect(text()).not.toContain("Reported complete");
  press("Under the hood");
  act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(text()).toContain("All caught up");
});

const cleared = (id: string) => ({ id, dismissed: true, cleared: true });
const asks = (id: string) => ({ id, dismissed: false });

it("dismisses an item with its ✕, without opening its thread, and Clear all takes every one", () => {
  show(
    home([
      conversation("a", { state: "waiting", chatDecision: asks("da") }),
      conversation("b", { state: "failed", chatDecision: asks("db") }),
    ]),
  );
  press("Aldo:");
  press("Needs you");
  press("Dismiss Thread a");
  expect(dismiss).toHaveBeenLastCalledWith(["da"]);
  expect(text()).toContain("Dismissed “Thread a”");
  press("Undo");
  expect(restore).toHaveBeenLastCalledWith(["da"]);
  press("Clear all");
  expect(dismiss).toHaveBeenLastCalledWith(["da", "db"]);
  expect(text()).toContain("Dismissed 2 things");
});

it("offers no way to dismiss on an Aldo that can't", () => {
  show(home([conversation("a", { state: "waiting" })]));
  press("Aldo:");
  press("Needs you");
  expect(text()).toContain("Thread a");
  expect(document.querySelector('[aria-label^="Dismiss"]')).toBeNull();
  expect(text()).not.toContain("Clear all");
});

it("counts nothing dismissed, lists it under Dismissed, and restores it", () => {
  show(
    home([
      conversation("a", { state: "waiting", chatDecision: asks("da") }),
      conversation("b", { state: "failed", chatDecision: cleared("db") }),
    ]),
  );
  expect(text()).toContain("1 thing needs you");
  press("Aldo:");
  expect(text()).toContain("Needs you");
  press("Needs you");
  expect(text()).not.toContain("Thread b");
  press("Dismissed");
  expect(text()).toContain("Thread b");
  press("Restore Thread b");
  expect(restore).toHaveBeenLastCalledWith(["db"]);
});

it("says nothing waits once everything is dismissed, and keeps the Dismissed list reachable", () => {
  show(home([conversation("b", { state: "failed", chatDecision: cleared("db") })]));
  expect(text()).toContain("All caught up");
  press("Aldo:");
  press("Needs you");
  expect(text()).toContain("Nothing waiting on you");
  expect(text()).toContain("Dismissed");
});

const dismissedTwo = () =>
  show(
    home([
      conversation("a", { state: "failed", chatDecision: cleared("da") }),
      conversation("b", { state: "failed", chatDecision: cleared("db") }),
    ]),
  );
const openDismissed = () => {
  press("Aldo:");
  press("Needs you");
  press("Dismissed");
};

it("clears one dismissed item with its ✕ and Clear all takes the rest, each with an Undo", () => {
  dismissedTwo();
  openDismissed();
  expect(document.querySelector('[aria-label="Restore Thread a"]')).not.toBeNull();
  press("Clear Thread a");
  expect(text()).toContain("Cleared “Thread a”");
  expect(document.querySelector('[aria-label="Restore Thread a"]')).toBeNull();
  expect(document.querySelector('[aria-label="Restore Thread b"]')).not.toBeNull();
  press("Undo");
  expect(document.querySelector('[aria-label="Restore Thread a"]')).not.toBeNull();
  press("Clear all");
  expect(text()).toContain("Cleared 2 things");
  expect(text()).toContain("Threads are archived, not deleted.");
  // Nothing was sent: it can still be undone, and the empty list stays to say so.
  expect(remove).not.toHaveBeenCalled();
  expect(text()).toContain("Nothing dismissed");
  press("Undo");
  expect(document.querySelector('[aria-label="Restore Thread a"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="Restore Thread b"]')).not.toBeNull();
  expect(remove).not.toHaveBeenCalled();
});

it("sends the clear when the time to undo is up, and goes back to Needs you", () => {
  vi.useFakeTimers();
  dismissedTwo();
  openDismissed();
  press("Clear all");
  act(() => vi.advanceTimersByTime(7_999));
  expect(remove).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(remove).toHaveBeenCalledTimes(1);
  expect(remove).toHaveBeenLastCalledWith(["da", "db"]);
  expect(text()).toContain("Nothing waiting on you");
  expect(text()).not.toContain("Dismissed");
});

it("sends the clear when the drop-down closes", () => {
  dismissedTwo();
  openDismissed();
  press("Clear Thread b");
  act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(remove).toHaveBeenLastCalledWith(["db"]);
});

it("says when a clear couldn't be sent, and the item is back", async () => {
  vi.useFakeTimers();
  remove.mockRejectedValueOnce(new Error("offline"));
  dismissedTwo();
  openDismissed();
  press("Clear Thread a");
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8_000);
  });
  expect(text()).toContain("Couldn't clear it");
  expect(document.querySelector('[aria-label="Restore Thread a"]')).not.toBeNull();
});

it("doesn't list what was cleared for good, and hides Needs you once none are left", () => {
  show(
    home([
      conversation("a", { state: "failed", chatDecision: { ...cleared("da"), removed: true } }),
    ]),
  );
  press("Aldo:");
  expect(text()).toContain("All caught up");
  expect(text()).not.toContain("Dismissed");
});

const hidePage = () => {
  Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
};

it("takes the Undo away once the page being hidden has sent the clear", () => {
  dismissedTwo();
  openDismissed();
  press("Clear all");
  expect(text()).toContain("Undo");
  hidePage();
  expect(remove).toHaveBeenCalledTimes(1);
  expect(text()).toContain("Cleared 2 things");
  expect(text()).not.toContain("Undo");
});

it("sends every request of a long Clear all at once, before the page can go", () => {
  show(
    home(
      Array.from({ length: 120 }, (_, i) =>
        conversation(`t${i}`, { state: "failed", chatDecision: cleared(`d${i}`) }),
      ),
    ),
  );
  openDismissed();
  press("Clear all");
  press("Aldo:");
  expect(remove.mock.calls.map(([ids]) => ids.length)).toEqual([50, 50, 20]);
});

it("a stopped item has its reason and a Continue action without opening its thread", async () => {
  const c = conversation("retry", {
    state: "failed",
    activity: { working: false, needsYou: false },
    summary: "The release could not be reached.",
  });
  show(home([c]));
  press("1 job stopped");
  press("Stopped");
  expect(text()).toContain("The release could not be reached.");
  expect(text()).not.toContain("Unfinished");
  expect(text()).not.toContain("agent reports");
  await act(async () => {
    press("Continue");
  });
  expect(continueThread).toHaveBeenCalledWith(c.thread);
  expect(text()).toContain("Asked it to carry on");
});

it("unfinished work owned by Aldo appears in Coming up with its next step", () => {
  show(
    home([
      conversation("followup", {
        state: "unfinished",
        activity: { working: false, needsYou: false },
        progress: {
          execution: "replied",
          verdict: "unfinished",
          next: { owner: "aldo", kind: "delivery" },
          label: "Next step scheduled",
          detail: "The phone layout still needs checking. Aldo has scheduled a follow-up.",
        },
      }),
    ]),
  );
  press("1 scheduled");
  expect(text()).not.toContain("Stopped");
  press("Coming up");
  expect(text()).toContain(
    "The phone layout still needs checking. Aldo has scheduled a follow-up.",
  );
});

it("keeps a Hold button reachable in Coming up for green pull requests scheduled to auto-merge", async () => {
  const pr = {
    environmentId: "aldo-pr1",
    repo: "logancsack/t3code",
    number: 449,
    title: "Home cleanup",
    url: "https://github.com/logancsack/t3code/pull/449",
    status: "watching",
    stage: "green",
    checks: { passed: 5, failed: 0, running: 0 },
    followups: 0,
    greenSince: ago(2),
    mergesAt: new Date(NOW + 8 * 60_000).toISOString(),
    held: false,
    mergedAt: null,
    updatedAt: ago(1),
    thread: { environmentId: "aldo-pr1", threadId: "t-pr1" },
    threadTitle: "Home cleanup",
  };
  show({ ...home([]), pullRequests: [pr] } as unknown as AldoHome);
  press("1 scheduled");
  press("Coming up");
  expect(text()).toContain("Home cleanup");
  expect(text()).toContain("Merges #449 · in 8 min");
  await act(async () => {
    press("Hold merge #449");
  });
  expect(holdMerge).toHaveBeenCalledWith(pr, true);
});
