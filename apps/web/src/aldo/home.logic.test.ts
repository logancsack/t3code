import { describe, expect, it } from "vite-plus/test";

import { type AldoHomeConversation, type AldoHomeUsage } from "./homeApi";
import {
  boardFor,
  capacityLines,
  healthIssues,
  planRunning,
  isStuck,
  needsYouKind,
  policyLines,
  sameTarget,
} from "./home.logic";

const NOW = Date.parse("2026-10-01T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const ahead = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function conversation(over: Partial<AldoHomeConversation> = {}): AldoHomeConversation {
  return {
    ref: "t1",
    thread: { environmentId: "aldo-t1", threadId: "th1" },
    title: "Fix checkout",
    repos: ["acme/shop"],
    branch: "aldo/t1",
    state: "working",
    machine: "running",
    at: ago(5),
    ...over,
  };
}

describe("needsYouKind", () => {
  it("names what a waiting conversation is waiting on", () => {
    expect(needsYouKind(conversation({ state: "working" }))).toBeNull();
    expect(needsYouKind(conversation({ state: "failed" }))).toBe("failed");
    // Waiting with nothing to answer (no question, approval or plan) isn't asking.
    expect(needsYouKind(conversation({ state: "waiting" }))).toBeNull();
    expect(
      needsYouKind(
        conversation({
          state: "waiting",
          progress: {
            execution: "replied",
            verdict: "finished",
            next: { owner: "you", kind: "release" },
            label: "Release held for you",
            detail: "Waiting for your merge decision.",
          },
        }),
      ),
    ).toBe("waiting");
    expect(needsYouKind(conversation({ state: "paused" }))).toBe("paused");
    // An older Aldo's read: working, on a machine asleep.
    expect(needsYouKind(conversation({ state: "working", machine: "asleep" }))).toBe("paused");
    expect(
      needsYouKind(
        conversation({
          state: "waiting",
          pending: { kind: "question", requestId: "r", questions: [] },
        }),
      ),
    ).toBe("question");
    expect(
      needsYouKind(
        conversation({
          state: "waiting",
          pending: { kind: "approval", requestId: "r", summary: "Run tests", options: [] },
        }),
      ),
    ).toBe("approval");
    expect(
      needsYouKind(
        conversation({
          state: "waiting",
          pending: { kind: "handoff", requestId: "ho_1", summary: "A quick check on OpenTable" },
        }),
      ),
    ).toBe("handoff");
    expect(needsYouKind(conversation({ state: "waiting", plan: { id: "p", text: "1. do" } }))).toBe(
      "plan",
    );
  });
});

describe("boardFor", () => {
  it("keeps recently stopped work visible without asking to continue it", () => {
    const stopped = conversation({ state: "stopped", at: ago(3000), stateAt: ago(1) });
    expect(boardFor([stopped], NOW)).toMatchObject({ needsYou: [], working: [], done: [stopped] });
  });

  it("puts a conversation paused mid-turn with what needs the user, not working", () => {
    const board = boardFor(
      [
        conversation({ ref: "p", state: "paused", machine: "asleep", at: ago(300) }),
        conversation({ ref: "o", state: "working", machine: "asleep", at: ago(200) }),
        conversation({ ref: "w", state: "working", machine: "running", at: ago(2) }),
      ],
      NOW,
    );
    expect(board.needsYou.map((c) => c.ref)).toEqual(["p", "o"]);
    expect(board.working.map((c) => c.ref)).toEqual(["w"]);
    expect(isStuck(board.needsYou[1]!, NOW)).toBe(false);
  });
});

describe("isStuck", () => {
  it("counts from the thread's latest activity, not from when its turn began", () => {
    // A long turn (began 90 min ago) that is still producing events is working.
    expect(isStuck(conversation({ at: ago(5), stateAt: ago(90) }), NOW)).toBe(false);
    // One with nothing at all for over an hour is not.
    expect(isStuck(conversation({ at: ago(90), stateAt: ago(120) }), NOW)).toBe(true);
    expect(isStuck(conversation({ at: ago(61), stateAt: ago(61) }), NOW)).toBe(true);
    expect(isStuck(conversation({ at: ago(59), stateAt: ago(61) }), NOW)).toBe(false);
    expect(isStuck(conversation({ at: ago(90) }), NOW)).toBe(true);
    expect(isStuck(conversation({ state: "waiting", at: ago(90) }), NOW)).toBe(false);
  });
});

describe("capacityLines", () => {
  it("shows server credit balances including holds and preserves exhausted-credit alerts", () => {
    const usage: AldoHomeUsage = {
      configured: true,
      metered: true,
      plan: { id: "plus", name: "Plus", includedCredits: 3000 },
      period: { status: "active", start: ago(60), end: ahead(60) },
      credits: { used: 10, included: 3000, authorized: 3000, remaining: 2990, projected: null },
      bill: { estimatedCents: 3500, projectedCents: null, spendLimitCents: 2000 },
      alert: "none",
      agents: { running: 1, limit: 3 },
      sharedAllowance: {
        totalCredits: 21,
        usedCredits: 15,
        heldCredits: 3,
        remainingCredits: 2.9,
        resetAt: ahead(60),
        status: "warning",
        windowsCredits: 1,
        gpuCredits: 2,
      },
    };
    expect(capacityLines(usage, { once: 0, monthly: 0, recent: [] })[1]).toEqual({
      text: "Shared service allowance: 15 used · 3 held · 2.9 remaining of 21 credits",
      tone: "warn",
    });
    const health = { providers: [], connected: [], environments: [] };
    expect(healthIssues({ usage, health })[0]?.tone).toBe("warn");
    for (const [alert, reason] of [
      ["included_exhausted", "included credits are used up"],
      ["spend_reached", "extra usage limit has been reached"],
    ] as const) {
      expect(healthIssues({ usage: { ...usage, alert }, health })[0]).toMatchObject({
        id: "credits",
        text: expect.stringContaining(reason),
        tone: "bad",
      });
    }
    const paused = {
      ...usage,
      sharedAllowance: { ...usage.sharedAllowance!, status: "exhausted" as const, heldCredits: 6 },
    };
    expect(healthIssues({ usage: paused, health })[0]?.text).toContain("Costly work pauses");
    expect(healthIssues({ usage: paused, health })[0]?.text).not.toContain("Raise");
  });
  it("warns at the plan's limit and when credits run low", () => {
    const lines = capacityLines(
      {
        configured: true,
        metered: true,
        plan: { id: "starter", name: "Starter", includedCredits: 40 },
        period: { status: "active", start: ago(60), end: ahead(60) },
        credits: { used: 39, included: 40, authorized: 73, remaining: 34, projected: null },
        bill: { estimatedCents: 2000, projectedCents: null, spendLimitCents: 2000 },
        alert: "included_warning",
        agents: { running: 2, limit: 2 },
      },
      { once: 0, monthly: 0, recent: [] },
    );
    expect(lines.map((l) => l.tone)).toEqual(["warn", "warn"]);
    expect(
      capacityLines(
        {
          configured: false,
          metered: false,
          plan: null,
          period: null,
          credits: null,
          bill: null,
          alert: "none",
          agents: { running: 0, limit: null },
        },
        { once: 0, monthly: 0, recent: [] },
      )[1],
    ).toEqual({ text: "No plan yet", tone: "bad" });
  });
});

describe("planRunning", () => {
  const usage = {
    configured: true,
    metered: true,
    plan: null,
    period: { status: "active", start: ago(60), end: ago(-60) },
    credits: null,
    bill: null,
    alert: "none",
    agents: { running: 0, limit: null },
  };

  it("runs on an active or complimentary plan, not without one or past due", () => {
    expect(planRunning(usage)).toBe(true);
    expect(planRunning({ ...usage, metered: false, period: null })).toBe(true);
    expect(planRunning({ ...usage, configured: false, period: null })).toBe(false);
    expect(planRunning({ ...usage, period: { ...usage.period, status: "past_due" } })).toBe(false);
  });
});

describe("policyLines", () => {
  const ASKS =
    "Whether Aldo merges green pull requests itself hasn't come up yet: an agent asks the first time.";

  it("says how Aldo works for an account that has answered nothing, from Aldo's defaults", () => {
    const defaults = { merge: "auto", reviews: "important" } as const;
    expect(policyLines({ everywhere: {}, workspaces: [], defaults })).toEqual([
      "Aldo merges pull requests once they're green.",
      "Agents fix what matters from automated reviews and answer the rest.",
    ]);
    // Their own answers win over the defaults, and a workspace's exception is still said.
    expect(
      policyLines({
        everywhere: { merge: "approve", reviews: "all", spendThreshold: 20 },
        workspaces: [{ repos: ["acme/shop"], policy: { merge: "auto" } }],
        defaults,
      }),
    ).toEqual([
      "Aldo waits for you to merge, except where you said otherwise.",
      "Agents may spend up to $20 without asking.",
      "Agents address every automated review finding.",
    ]);
  });

  it("still says an agent asks, on an Aldo that has no defaults", () => {
    expect(policyLines({ everywhere: {}, workspaces: [] })).toEqual([ASKS]);
  });
});

describe("sameTarget", () => {
  const at = (id: string) => ({ environmentId: `aldo-${id}`, threadId: id });

  it("matches a thread by its machine and its T3 thread", () => {
    expect(sameTarget(at("a"), at("a"))).toBe(true);
    expect(sameTarget({ environmentId: "aldo-a", threadId: "b" }, at("a"))).toBe(false);
    expect(sameTarget(null, at("a"))).toBe(false);
  });
});

it("retains capacity and computer queues in a separate waiting board section", () => {
  const capacity = conversation({
    ref: "capacity",
    state: "queued",
    activity: { working: false, needsYou: false },
  });
  const computer = conversation({
    ref: "computer",
    state: "done",
    computers: [{ computer: "gpu", status: "queued", creditsPerHour: 310 }],
  });
  const board = boardFor([capacity, computer], NOW);
  expect(board).toMatchObject({
    working: [],
    needsYou: [],
    unfinished: [],
    done: [],
    waiting: [capacity, computer],
  });
});

it("a thread waiting with nothing to ask is not shown as asking, however its notes read", () => {
  const c = conversation({
    state: "waiting",
    title: "Run Grok study",
    summary: "I need your decision before I can finish.",
    result: {
      state: "blocked_on_user",
      doneWhen: [
        { criterion: "Run study", met: false, evidence: "Grok Bot needs Premium access." },
      ],
      checked: [],
      notChecked: [],
      decided: [],
    },
  });
  expect(needsYouKind(c)).toBeNull();
  expect(needsYouKind({ ...c, activity: { working: false, needsYou: true } })).toBeNull();
});

it("a thread asking for one of their computers still needs them, on its own card", () => {
  const c = conversation({
    state: "waiting",
    computers: [{ computer: "windows", status: "asked", creditsPerHour: 38.4 }],
  });
  expect(needsYouKind(c)).toBe("waiting");
});
