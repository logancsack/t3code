import { expect, it } from "vite-plus/test";

import type { AldoHome, AldoHomeConversation, AldoHomeDelivery } from "./homeApi";
import { boardFor, needsYouKind, isPausedMidTurn, isStuck } from "./home.logic";
import { clockAt, stalledOf, threadCardOf } from "./threadCard.logic";

const now = Date.parse("2026-10-24T20:30:00Z");
const ago = (ms: number) => new Date(now - ms).toISOString();
const HOUR = 3_600_000;
const conversation = (patch: Partial<AldoHomeConversation> = {}): AldoHomeConversation => ({
  ref: "t",
  thread: { environmentId: "aldo-t", threadId: "c" },
  title: "Inline artifacts in the prime agent chat",
  repos: ["logancsack/aldo"],
  branch: "aldo/t",
  state: "working",
  machine: "running",
  at: ago(5 * 60_000),
  ...patch,
});
const usage = (alert = "none") =>
  ({
    configured: true,
    metered: true,
    plan: { id: "p", name: "Pro", includedCredits: 100 },
    period: { status: "active", start: "", end: "" },
    credits: { used: 1, included: 100, authorized: 100, remaining: 99, projected: null },
    bill: null,
    alert,
    agents: { running: 3, limit: 3 },
  }) as AldoHome["usage"];
const homeWith = (
  upcoming: AldoHomeDelivery[] = [],
  alert = "none",
): Pick<AldoHome, "upcoming" | "usage" | "health"> => ({
  upcoming,
  usage: usage(alert),
  health: { providers: [], connected: [], environments: [] },
});
const held = (patch: Partial<AldoHomeDelivery> = {}): AldoHomeDelivery => ({
  id: "r",
  kind: "message",
  thread: { environmentId: "aldo-t", threadId: "c" },
  threadTitle: "t",
  message: "Include html pages. Build and ship this",
  dueAt: ago(2 * HOUR),
  createdAt: ago(2 * HOUR),
  held: true,
  ...patch,
});

it("names a paused thread, when it stopped, and that only a tap is asked", () => {
  const c = conversation({
    state: "paused",
    machine: "asleep",
    at: ago(2 * HOUR),
    stateAt: ago(2 * HOUR),
  });
  const view = threadCardOf(homeWith(), c, now);
  expect(view).toMatchObject({
    tone: "attention",
    status: "Paused mid-turn · 2 h",
    action: "continue",
  });
  expect(view.body).toContain(`went to sleep at ${clockAt(ago(2 * HOUR), now)}`);
  expect(view.body).toContain("Nothing is needed from you except whether to carry on");
  // An older Aldo's read has it working on a computer asleep: the same thing.
  expect(threadCardOf(homeWith(), conversation({ machine: "asleep" }), now).status).toMatch(
    /^Paused/,
  );
});

it("calls work with no word for an hour stuck, and a held message of the user's a reply that didn't start", () => {
  const stuck = conversation({ at: ago(80 * 60_000) });
  expect(threadCardOf(homeWith(), stuck, now)).toMatchObject({
    status: "No progress for 1 h 20 min",
    action: "continue",
  });
  const unsent = threadCardOf(homeWith([held()]), conversation(), now);
  expect(unsent).toMatchObject({
    status: "Your reply didn't start · 2 h",
    quote: "Include html pages. Build and ship this",
    action: "continue",
  });
  // Aldo's own retries are still going: not stuck yet. Another thread's message isn't this one's.
  expect(stalledOf(homeWith([held({ dueAt: ago(60_000) })]), conversation(), now)).toBeNull();
  expect(
    stalledOf(
      homeWith([held({ thread: { environmentId: "aldo-x", threadId: "c" } })]),
      conversation(),
      now,
    ),
  ).toBeNull();
  expect(stalledOf(homeWith([held({ kind: "reminder" })]), conversation(), now)).toBeNull();
});

it("sends a plan that can't run agents to its fix instead of Continue", () => {
  const c = conversation({ state: "paused", machine: "asleep" });
  const view = threadCardOf(homeWith([], "included_exhausted"), c, now);
  expect(view.action).toBe("fix");
  expect(view.body).toContain("credits are used up");
  expect(stalledOf(homeWith([], "included_exhausted"), c, now)?.blocked).toMatchObject({
    label: "Raise the limit",
    href: "/settings/account",
  });
  expect(stalledOf(homeWith(), c, now)?.blocked).toBeUndefined();
});

it("says what each other state is, and asks the user only for what waits on them", () => {
  const card = (patch: Partial<AldoHomeConversation>) =>
    threadCardOf(homeWith(), conversation(patch), now);
  expect(card({ at: ago(30_000) })).toMatchObject({
    status: "Working",
    tone: "quiet",
    action: null,
  });
  expect(card({})).toMatchObject({ status: "Working · 5 min", action: null });
  expect(card({ browsing: { site: "square.com", at: ago(1000) } }).status).toBe(
    "Working in the browser · 5 min",
  );
  expect(card({ state: "starting" }).status).toBe("Starting its computer");
  expect(card({ state: "queued" }).body).toContain("runs 3 agents at once and 3 are busy");
  expect(card({ state: "retrying" }).status).toBe("Taking longer than usual. Retrying.");
  expect(card({ state: "done", at: ago(3 * HOUR) })).toMatchObject({
    status: "Reply received 3 h ago",
    dot: "quiet",
    action: null,
  });
  expect(card({ state: "new" }).status).toBe("Not started");
  expect(card({ state: "unavailable" }).action).toBeNull();
  expect(card({ state: "working", routine: "r1" }).status).toMatch(/^Routine run · Working/);
  expect(card({ state: "failed", at: ago(25 * 60_000) })).toMatchObject({
    status: "Stopped with an error · 25 min",
    tone: "problem",
    action: "ask",
  });
  expect(
    card({ state: "waiting", plan: { id: "p", text: "Do it" }, at: ago(3 * HOUR) }),
  ).toMatchObject({ status: "Plan to approve · 3 h", tone: "attention", action: "show" });
  expect(
    card({
      state: "waiting",
      pending: { kind: "question", requestId: "q", questions: [] },
      at: ago(12 * 60_000),
    }).status,
  ).toBe("Question · 12 min");
});

it("a sleeping Windows waiter is quiet, shows its position, and needs no Continue or approval", () => {
  for (const state of ["queued", "working", "failed", "paused", "done"]) {
    const c = conversation({
      state,
      machine: "asleep",
      at: ago(2 * HOUR),
      computers: [{ computer: "windows", status: "queued", position: 2, creditsPerHour: 90 }],
    });
    const view = threadCardOf(homeWith(), c, now);
    expect(view).toMatchObject({
      tone: "quiet",
      dot: "quiet",
      status: "Waiting for Windows · position 2",
      action: null,
    });
    expect(stalledOf(homeWith(), c, now)).toBeNull();
    expect(needsYouKind(c)).toBeNull();
    expect(isPausedMidTurn(c)).toBe(false);
    expect(isStuck(c, now)).toBe(false);
    expect(boardFor([c], now)).toMatchObject({ needsYou: [], done: [], working: [] });
  }
});

it("queue position follows the server and an actual approval still needs the user", () => {
  const queued = conversation({
    state: "queued",
    computers: [{ computer: "gpu", status: "queued", position: 1, creditsPerHour: 310 }],
  });
  expect(threadCardOf(homeWith(), queued, now).status).toBe("Waiting for GPU · position 1");
  const asking = conversation({
    state: "waiting",
    computers: [{ computer: "windows", status: "asked", creditsPerHour: 90 }],
  });
  expect(needsYouKind(asking)).toBe("waiting");
});

it("shows a user stop without offering Continue, even with a stale held message", () => {
  expect(
    threadCardOf(
      homeWith([held()]),
      conversation({ state: "stopped", summary: "Stopped by you" }),
      now,
    ),
  ).toMatchObject({ status: "Stopped by you", action: null });
});

it("unfinished work has its own section and never implies running or asks for user input", () => {
  const c = conversation({ state: "unfinished" });
  const board = boardFor([c], now);
  expect(board).toMatchObject({ unfinished: [c], working: [], done: [], needsYou: [] });
  expect(
    threadCardOf(
      {
        upcoming: [],
        usage: { agents: { running: 0, limit: 2 } },
        health: {},
      } as unknown as AldoHome,
      c,
      now,
    ),
  ).toMatchObject({ status: "Stopped before finishing", action: "continue", dot: "quiet" });
});

it("a queued computer takes precedence over an unfinished report", () => {
  const c = conversation({
    state: "unfinished",
    computers: [{ computer: "gpu", status: "queued", position: 2, creditsPerHour: 310 }],
  });
  expect(boardFor([c], now)).toMatchObject({
    working: [],
    unfinished: [],
    done: [],
    needsYou: [],
  });
});

it("keeps recovered screenshot updates and automatic continuations neutral while real faults remain red", () => {
  const progress = {
    execution: "replied",
    verdict: "unknown",
    next: { owner: "aldo", kind: "delivery", at: ago(-60_000) },
    label: "Next step scheduled",
    detail: "Task completion has not been verified.",
  } as const;
  for (const title of ["Make a user's stop final", "Client pin, Oct 16, 3:56 PM"]) {
    const c = conversation({ title, state: "done", progress });
    expect(threadCardOf(homeWith(), c, now)).toMatchObject({
      tone: "quiet",
      dot: "quiet",
      status: progress.label,
      body: progress.detail,
      action: null,
    });
    expect(needsYouKind(c)).toBeNull();
    expect(stalledOf(homeWith([held()]), c, now)).toBeNull();
  }
  const retry = conversation({
    state: "failed",
    progress: { ...progress, execution: "failed", label: "Paused; retry scheduled" },
  });
  expect(needsYouKind(retry)).toBeNull();
  expect(threadCardOf(homeWith(), retry, now)).toMatchObject({ tone: "quiet", action: null });
  expect(threadCardOf(homeWith(), conversation({ state: "failed" }), now)).toMatchObject({
    tone: "problem",
  });
  expect(
    threadCardOf(
      homeWith(),
      conversation({
        state: "stopped",
        progress: {
          ...progress,
          execution: "stopped",
          next: { owner: "none", kind: "none" },
          label: "Stopped by you",
        },
      }),
      now,
    ).status,
  ).toBe("Stopped by you");
});

it("shows a Gemini quota pause on Home without a Retry or a needs-you card", () => {
  const c = conversation({
    state: "working",
    progress: {
      execution: "failed",
      verdict: "unknown",
      next: { owner: "aldo", kind: "delivery", at: "2026-11-28T10:03:00.000Z" },
      label: "Paused for usage limit",
      detail:
        "Gemini hit your Google plan’s limit. It resets at Sat 3:01 AM MST. Aldo will continue automatically.",
    },
  });
  expect(threadCardOf(homeWith(), c, now)).toMatchObject({
    status: "Paused for usage limit",
    body: expect.stringContaining("It resets at Sat 3:01 AM MST."),
    action: null,
  });
  expect(needsYouKind(c)).toBeNull();
  expect(boardFor([c], now)).toMatchObject({ needsYou: [], working: [], waiting: [c] });
});

it("distinguishes verified, reported-unverified, and verification-failed completions honestly", () => {
  const verified = conversation({
    state: "done",
    progress: {
      execution: "replied",
      verdict: "finished",
      verification: "verified",
      next: { owner: "none", kind: "none" },
      label: "Verified complete",
      detail: "Independent checks verified every completion criterion.",
    },
  });
  expect(threadCardOf(homeWith(), verified, now)).toMatchObject({
    tone: "quiet",
    dot: "done",
    status: "Verified complete",
    action: null,
  });

  const unverified = conversation({
    state: "done",
    progress: {
      execution: "replied",
      verdict: "finished",
      verification: "unverified",
      next: { owner: "none", kind: "none" },
      label: "Reported complete",
      detail: "Not yet independently verified.",
    },
  });
  expect(threadCardOf(homeWith(), unverified, now)).toMatchObject({
    tone: "quiet",
    dot: "quiet",
    status: "Reported complete",
    action: null,
  });

  const failed = conversation({
    state: "done",
    progress: {
      execution: "replied",
      verdict: "finished",
      verification: "failed",
      next: { owner: "none", kind: "none" },
      label: "Verification failed",
      detail: "Independent checks disagreed with the reported completion evidence.",
    },
  });
  expect(threadCardOf(homeWith(), failed, now)).toMatchObject({
    tone: "quiet",
    dot: "quiet",
    status: "Result unconfirmed",
    action: null,
  });
  expect(boardFor([verified, unverified, failed], now)).toMatchObject({
    unfinished: [failed],
    done: [verified, unverified],
  });
});

it("shows the unresolved check without offering to repeat work or hiding the remaining issue", () => {
  const progress = {
    execution: "replied",
    verdict: "finished",
    verification: "failed",
    issue: "incomplete",
    recheck: "scheduled",
    next: { owner: "aldo", kind: "delivery" },
    label: "Check pending",
    detail: "Checking the missing receipt again.",
  } as const;
  const c = conversation({ state: "scheduled", progress });
  expect(threadCardOf(homeWith(), c, now)).toMatchObject({
    tone: "quiet",
    action: null,
    status: progress.label,
    body: progress.detail,
  });
  expect(boardFor([c], now).done).toEqual([]);
  expect(
    threadCardOf(
      homeWith(),
      conversation({
        state: "working",
        progress: {
          execution: "working",
          verdict: "unknown",
          recheck: "running",
          next: { owner: "aldo", kind: "working" },
          label: "Rechecking",
          detail: "Reading the receipt.",
        },
      }),
      now,
    ),
  ).toMatchObject({ dot: "working", status: "Rechecking", action: null });
});
