// @vitest-environment jsdom
import { act, createContext, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { BLOCKED_NOTE, homeActionsFixture } from "./homeActions.test-fixtures";
import { aldoDecisions } from "./decisions.logic";
import { needsYouKind } from "./home.logic";
import type { AldoHomePending } from "./homeApi";
import { DecisionCard } from "./AldoUpNext";
import { useAldoReceipts } from "./receipts";
const backend = vi.hoisted(() => ({ fetch: vi.fn(), toast: vi.fn() }));
vi.mock("../components/ui/toast", () => ({ toastManager: { add: backend.toast } }));
vi.mock("./AldoBrief", () => ({ DecisionIcon: () => null, confirmQuickChoice: async () => true }));
vi.mock("./AldoLiveCard", () => ({ AldoOpenContext: createContext(null) }));
vi.mock("./AldoHomeInbox", async (original) => ({
  ...(await original<typeof import("./AldoHomeInbox")>()),
  ThreadLink: ({ children, label }: { children: ReactNode; label?: string }) => (
    <a aria-label={label} href="#thread">
      {children}
    </a>
  ),
}));
vi.mock("./AldoFrame", () => ({ AldoFrame: () => null }));
vi.mock("./presenceReactions", () => ({ completeAldo: vi.fn() }));
vi.mock("./AldoQuoted", () => ({
  AgentMarkdown: ({ text }: { text: string }) => <p>{text}</p>,
  Quoted: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("./homeFeed", () => ({
  refreshAldoHome: async () => {},
  sendAldoAnswer: (_c: unknown, send: () => Promise<unknown>) => send(),
  sendAldoApproval: async (a: { id: string }, decision: "approve" | "discard" | "always") => {
    const { decideAldoApproval } = await import("./homeApi");
    return decideAldoApproval(a.id, decision);
  },
  useAldoHomeFeed: (select: (s: { home: null }) => unknown) => select({ home: null }),
}));
let root: Root;
let el: HTMLDivElement;
const home = homeActionsFixture();
const decisions = aldoDecisions(home, Date.now());
// A choice row is named by its label; the line under it says what it does.
const button = (name: string) =>
  Array.from(el.querySelectorAll("button")).find(
    (b) => (b.querySelector("[data-aldo-choice-label]") ?? b).textContent?.trim() === name,
  )!;
const mount = async (kind: string, approvalKind?: string, ref?: string) => {
  const d = decisions.find(
    (d) =>
      d.kind === kind &&
      (!approvalKind || (d.kind === "aldo-approval" && d.approval.kind === approvalKind)) &&
      (!ref || ("conversation" in d && d.conversation.ref === ref)),
  )!;
  await act(async () =>
    root.render(
      <DecisionCard key={d.key} decision={d} now={Date.now()} pick={null} open onOpen={() => {}} />,
    ),
  );
  return d;
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", backend.fetch);
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
  backend.fetch.mockReset();
  backend.toast.mockReset();
  useAldoReceipts.setState({ receipts: [] });
  backend.fetch.mockImplementation(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    return Response.json({
      status: "answered",
      approval: {
        ...home.approvals![0],
        status: body.decision === "discard" ? "discarded" : "approved",
      },
      message: "Decision received",
    });
  });
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.unstubAllGlobals();
});
it("keeps the question visible while sending, prevents repeat taps and records success only after acceptance", async () => {
  let finish!: (r: Response) => void;
  backend.fetch.mockReturnValue(
    new Promise<Response>((r) => {
      finish = r;
    }),
  );
  await mount("question", undefined, "question");
  expect(el.textContent).toContain("Recommended");
  const choice = button("Only my account");
  expect(choice.hasAttribute("data-aldo-choice-row")).toBe(true);
  expect(choice.className).toContain("rounded-xl");
  expect(choice.className).toContain("bg-foreground");
  expect(choice.className).not.toContain("rounded-full");
  await act(async () => {
    choice.click();
    choice.click();
  });
  expect(backend.fetch).toHaveBeenCalledTimes(1);
  expect(el.querySelector('[role="status"]')?.textContent).toBe("Sending…");
  expect(useAldoReceipts.getState().receipts).toHaveLength(0);
  expect(JSON.parse(backend.fetch.mock.calls[0]![1].body)).toEqual({
    action: "answer",
    t3ThreadId: "c-question",
    requestId: "rollout",
    questionIds: ["scope"],
    answers: { scope: "Only my account (Recommended)" },
  });
  await act(async () => finish(Response.json({ status: "answered" })));
  expect(useAldoReceipts.getState().receipts[0]?.text).toContain("Answered");
});
it.each([
  ["plan", "Approve the plan", "approve_plan"],
  ["approval", "Allow", "answer"],
  ["failed", "Retry", "continue"],
] as const)("%s uses the thread action route", async (kind, label, action) => {
  await mount(kind);
  await act(async () => button(label).click());
  const [url, init] = backend.fetch.mock.calls[0]!;
  expect(url).toBe(`/api/environments/${kind}/actions`);
  expect(JSON.parse(init.body).action).toBe(action);
  expect(useAldoReceipts.getState().receipts).toHaveLength(1);
});
it("requests plan changes without approving it", async () => {
  await mount("plan");
  await act(async () => button("Request changes").click());
  const input = el.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      input,
      "Check my account first",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    el
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(JSON.parse(backend.fetch.mock.calls[0]![1].body)).toMatchObject({
    action: "approve_plan",
    planId: "launch-plan",
    changes: "Check my account first",
  });
});
const sent = () => JSON.parse(backend.fetch.mock.calls[0]![1].body);
const JARGON = /holdout|provenance|unadmitted|coverage|dedicated account/i;

it("a thread that only waits is no card: with nothing to ask, nothing is shown", async () => {
  const waiting = home.conversations.find((c) => c.ref === "waiting")!;
  expect(waiting.summary).toBe(BLOCKED_NOTE);
  expect(needsYouKind(waiting)).toBeNull();
  expect(decisions.some((d) => "conversation" in d && d.conversation.ref === "waiting")).toBe(
    false,
  );
});

it("a turn's own ask is its question, answered with a tap, without extra link or Details clutter", async () => {
  await mount("question", undefined, "turn-ask");
  expect(el.querySelector("h4")?.textContent).toBe(
    "Which account should the live model comparisons use?",
  );
  expect(el.textContent).not.toMatch(JARGON);
  expect(el.querySelector("input")).toBeNull();
  expect(el.querySelector('a[aria-label="Open task"]')).not.toBeNull();
  const primaryChoice = button("Aldo's included model usage");
  expect(primaryChoice.className).toContain("bg-foreground");
  expect(primaryChoice.className).toContain("rounded-xl");
  expect(primaryChoice.querySelector("[data-aldo-choice-badge]")?.textContent).toBe("Recommended");
  const secondaryChoice = button("A separate subscription account");
  expect(secondaryChoice.className).toContain("border");
  expect(secondaryChoice.className).toContain("rounded-xl");
  expect(secondaryChoice.className).not.toContain("rounded-full");
  await act(async () => primaryChoice.click());
  expect(sent()).toEqual({
    action: "answer",
    t3ThreadId: "c-turn-ask",
    requestId: "ask:turn-9",
    questionIds: ["ask"],
    answers: { ask: "Aldo's included model usage (Recommended)" },
  });
  expect(useAldoReceipts.getState().receipts[0]?.text).toBe(
    "Answered “Aldo's included model usage” for Advisory comparisons",
  );
});

it("the board's form for a thread that only waits is empty, not a made-up question", async () => {
  const { PendingForm } = await import("./AldoHomeInbox");
  const waiting = home.conversations.find((c) => c.ref === "waiting")!;
  await act(async () => root.render(<PendingForm conversation={waiting} onActed={() => {}} />));
  expect(el.textContent).toBe("");
  expect(el.querySelector("button")).toBeNull();
});

it("no thread waiting on Home is left with only a text box", async () => {
  // A computer to start has its own card (AldoComputerRequest), as Up next leaves it out.
  const waits = decisions.filter((d) => d.kind === "question");
  expect(waits.map((d) => d.key.split(":")[1]).toSorted()).toEqual(["question", "turn-ask"]);
  for (const d of waits) {
    // A key of its own: no words kept from another test's card.
    const fresh = { ...d, key: `${d.key}:fresh` };
    await act(async () =>
      root.render(
        <DecisionCard
          key={fresh.key}
          decision={fresh}
          now={Date.now()}
          pick={null}
          open
          onOpen={() => {}}
        />,
      ),
    );
    const choices = Array.from(el.querySelectorAll("button[data-aldo-choice-row]"));
    expect(choices.length, d.key).toBeGreaterThanOrEqual(2);
    expect(choices.length, d.key).toBeLessThanOrEqual(4);
    expect(el.querySelector("input"), d.key).toBeNull();
    expect(el.textContent, d.key).not.toMatch(JARGON);
    // Every question ask renders in the unified stacked rounded-xl choice design with a solid primary Recommended row.
    const marked = choices.filter((b) =>
      /Recommended|Aldo's pick/.test(
        b.querySelector("[data-aldo-choice-badge]")?.textContent ?? "",
      ),
    );
    for (const b of marked) {
      expect(b.className, d.key).toContain("rounded-xl");
      expect(b.className, d.key).toContain("bg-foreground");
      expect(b.querySelector("[data-aldo-frame], [style*='--aldo-frame-ink']"), d.key).toBeNull();
    }
    expect(marked.length, d.key).toBeGreaterThan(0);
  }
});

it.each([
  ["email", "Send email"],
  ["event", "Add to calendar"],
] as const)("%s uses the saved approval and waits for the server result", async (kind, label) => {
  await mount("aldo-approval", kind);
  await act(async () => button(label).click());
  expect(backend.fetch.mock.calls[0]![0]).toBe(`/api/approvals/${kind}`);
  expect(useAldoReceipts.getState().receipts[0]?.text).toBe("Decision received");
});
const explained = (
  explain: NonNullable<Extract<AldoHomePending, { kind: "approval" }>["explain"]>,
  detail: string,
) => {
  const base = decisions.find((d) => d.kind === "approval")!;
  if (base.kind !== "approval") throw new Error("Approval fixture missing");
  return {
    ...base,
    key: `${base.key}:explained`,
    pending: {
      ...base.pending,
      summary: "Approval requested",
      detail,
      requestKind: "command",
      explain,
    },
  };
};
const mountDecision = async (d: ReturnType<typeof explained>) =>
  act(async () =>
    root.render(
      <DecisionCard key={d.key} decision={d} now={Date.now()} pick={null} open onOpen={() => {}} />,
    ),
  );

it("an approval says what the step is, why, whether it's safe and which answer Aldo recommends, with the raw command behind Details", async () => {
  await mountDecision(
    explained(
      {
        what: "Run a command that reads",
        why: "The agent is looking at its workspace.",
        safety: {
          level: "safe",
          text: "It looks like it only reads or lists things. Nothing is changed.",
        },
        recommended: "accept",
      },
      "git status --short",
    ),
  );
  expect(el.querySelector("h4")?.textContent).toBe("Run a command that reads?");
  expect(el.textContent).toContain("The agent is looking at its workspace.");
  expect(el.textContent).toContain("Safe to allow.");
  expect(el.textContent).not.toMatch(/Approval requested|git status/);
  // The recommended answer is first, primary-filled, and marked with its badge.
  const choices = Array.from(el.querySelectorAll("button[data-aldo-choice-row]"));
  expect(choices.map((b) => b.querySelector("[data-aldo-choice-label]")?.textContent)).toEqual([
    "Allow",
    "Don't allow",
  ]);
  expect(choices[0]?.querySelector("[data-aldo-choice-badge]")?.textContent).toBe("Recommended");
  expect(choices[0]?.className).toContain("bg-foreground");
  expect(choices[1]?.className).toContain("border");
  // The command is one tap away, not in the way.
  await act(async () => button("Details").click());
  expect(el.textContent).toContain("git status --short");
  await act(async () => button("Allow").click());
  expect(JSON.parse(backend.fetch.mock.calls[0]![1].body)).toMatchObject({
    action: "answer",
    decision: "accept",
  });
});

it("an approval that could do harm recommends not allowing it, and says why in plain words", async () => {
  await mountDecision(
    explained(
      {
        what: "Run a command that looks like it force-pushes code, overwriting work in a remote repository",
        why: "This thread asks before it runs commands.",
        safety: {
          level: "risky",
          text: "It can overwrite published work, which can't easily be undone. Allow it only if you asked for something like this.",
        },
        recommended: "decline",
      },
      "git push --force origin main",
    ),
  );
  expect(el.textContent).toContain("Be careful.");
  const choices = Array.from(el.querySelectorAll("button[data-aldo-choice-row]"));
  expect(choices.map((b) => b.querySelector("[data-aldo-choice-label]")?.textContent)).toEqual([
    "Don't allow",
    "Allow",
  ]);
  expect(choices[0]?.querySelector("[data-aldo-choice-badge]")?.textContent).toBe("Recommended");
  expect(choices[0]?.className).toContain("bg-foreground");
  expect(el.textContent).not.toMatch(/force origin|git push/);
});

it("a refused command approval stays actionable with the actual reason", async () => {
  backend.fetch.mockResolvedValue(
    Response.json({ error: "This request was replaced." }, { status: 409 }),
  );
  await mount("approval");
  await act(async () => button("Allow").click());
  expect(el.querySelector('[role="alert"]')?.textContent).toBe("This request was replaced.");
  expect(button("Allow").disabled).toBe(false);
  expect(useAldoReceipts.getState().receipts).toHaveLength(0);
});

it.each([
  ["confirm", "Allow"],
  ["start", "Start"],
] as const)(
  "%s approval submits through the full card without losing its terms",
  async (kind, label) => {
    await mount("aldo-approval", kind);
    await act(async () => {
      await import("./AldoApprovalCard");
    });
    if (kind === "confirm") expect(el.textContent).toContain("Return within 30 days");
    await act(async () => button(label).click());
    expect(backend.fetch.mock.calls[0]![0]).toBe(`/api/approvals/${kind}`);
    expect(JSON.parse(backend.fetch.mock.calls[0]![1].body)).toEqual({
      decision: "approve",
      seen: "",
    });
  },
);
it.each(["email", "event"])("discards a %s through its existing approval route", async (kind) => {
  await mount("aldo-approval", kind);
  await act(async () => button("Discard").click());
  expect(JSON.parse(backend.fetch.mock.calls[0]![1].body)).toEqual({
    decision: "discard",
    seen: "",
  });
});

it("submits several selected answers through the same request without a one-choice shortcut", async () => {
  const original = decisions.find((d) => d.kind === "question")!;
  if (original.kind !== "question") throw new Error("Question fixture missing");
  const d = {
    ...original,
    key: "question:multi",
    pending: {
      ...original.pending,
      requestId: "multi",
      questions: [
        {
          id: "format",
          header: "Files",
          question: "Which files?",
          multiSelect: true,
          options: [
            { label: "PDF", description: "" },
            { label: "Workbook", description: "" },
          ],
        },
      ],
    },
  };
  d.conversation = { ...d.conversation, pending: d.pending };
  await act(async () =>
    root.render(<DecisionCard decision={d} now={Date.now()} pick={null} open onOpen={() => {}} />),
  );
  await act(async () => {
    button("PDF").click();
    button("Workbook").click();
  });
  expect(backend.fetch).not.toHaveBeenCalled();
  await act(async () =>
    el
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(JSON.parse(backend.fetch.mock.calls[0]![1].body)).toMatchObject({
    action: "answer",
    requestId: "multi",
    answers: { format: ["PDF", "Workbook"] },
  });
});

it("retries against older servers through the existing message route", async () => {
  const d = decisions.find((d) => d.kind === "failed")!;
  if (d.kind !== "failed") throw new Error("Failed fixture missing");
  const { canRetry: _capability, ...conversation } = d.conversation;
  await act(async () =>
    root.render(
      <DecisionCard
        decision={{ ...d, conversation }}
        now={Date.now()}
        pick={null}
        open
        onOpen={() => {}}
      />,
    ),
  );
  await act(async () => button("Retry").click());
  expect(backend.fetch.mock.calls[0]![0]).toBe("/api/environments/failed/messages");
  expect(JSON.parse(backend.fetch.mock.calls[0]![1].body).text).toBe(
    "Carry on where you left off.",
  );
});

it("keeps an approval open when a successful HTTP response says the effect is still pending", async () => {
  backend.fetch.mockResolvedValue(
    Response.json({
      approval: { ...home.approvals![0], status: "pending", failed: true },
      message: "The draft could not be sent. It is still pending.",
    }),
  );
  await mount("aldo-approval", "email");
  await act(async () => button("Send email").click());
  expect(el.querySelector('[role="alert"]')?.textContent).toContain("could not be sent");
  expect(useAldoReceipts.getState().receipts).toHaveLength(0);
  expect(button("Send email").disabled).toBe(false);
});
it("a handoff whose details have not arrived still has a direct way into the request", async () => {
  await mount("handoff");
  expect(el.textContent).toContain("Open browser request");
});

it("shows a known runtime failure on the card beside its retry action", async () => {
  const found = decisions.find((d) => d.kind === "failed")!;
  if (found.kind !== "failed") throw new Error("Failed fixture missing");
  const d = {
    ...found,
    conversation: {
      ...found.conversation,
      summary: "The connection to the model closed.",
    },
  };
  await act(async () =>
    root.render(<DecisionCard decision={d} now={Date.now()} open onOpen={() => {}} pick={null} />),
  );
  expect(el.textContent).toContain("The connection to the model closed.");
  expect(el.textContent).not.toContain("I couldn’t finish this attempt.");
  expect(button("Retry")).toBeDefined();
});

it("uses the current Home-written failure summary with the retry card", async () => {
  const { useAldoAssistant } = await import("./assistantSession");
  const previous = useAldoAssistant.getState().entries;
  const d = decisions.find((d) => d.kind === "failed")!;
  if (d.kind !== "failed") throw new Error("Failed fixture missing");
  const summary = "I couldn’t reach the supplier’s website. The draft is saved.";
  useAldoAssistant.setState({
    entries: [
      {
        kind: "message",
        role: "assistant",
        at: new Date().toISOString(),
        text: summary,
        update: {
          id: "failure",
          title: d.conversation.title,
          thread: d.conversation.thread,
          state: "failed",
          summary,
          checked: [],
          notChecked: [],
          notes: ["The saved draft is ready to retry."],
          links: [{ label: "Change evidence", url: "https://github.com/acme/guide/pull/7" }],
        },
      },
    ],
  });
  try {
    await act(async () =>
      root.render(
        <DecisionCard decision={d} now={Date.now()} pick={null} open onOpen={() => {}} />,
      ),
    );
    expect(el.textContent).toContain(summary);
    expect(el.textContent).not.toContain("I couldn’t finish this attempt.");
    expect(el.querySelector("details")).toBeNull();
  } finally {
    await act(async () => useAldoAssistant.setState({ entries: previous }));
  }
});

it("shows a launch failure's next step in the Home conversation", async () => {
  const { AldoConversation } = await import("./AldoAssistant");
  const { actionFor } = await import("./assistant.logic");
  const { useAldoAssistant } = await import("./assistantSession");
  const { entries, historyLoaded } = useAldoAssistant.getState();
  const reason = "“neon” matches more than one model. Reply with the full model name.";
  const action = actionFor(
    { callId: "start", name: "start_thread", arguments: { title: "Review the brand book" } },
    { error: "Internal diagnostic", failureReason: reason },
  )!;
  try {
    await act(async () => {
      useAldoAssistant.setState({ entries: [{ kind: "action", ...action }], historyLoaded: true });
      root.render(<AldoConversation feed={[]} />);
    });
    expect(el.textContent).toContain("Couldn't start a thread");
    expect(el.textContent).toContain(reason);
    expect(el.textContent).not.toContain("Internal diagnostic");
  } finally {
    await act(async () => useAldoAssistant.setState({ entries, historyLoaded }));
  }
});

it.each(["272 deterministic reliability checks passed.", "I’ve prepared the draft."])(
  "keeps supplementary notes off the question card so only the question and choices show: %s",
  async (note) => {
    const found = decisions.find((d) => d.kind === "question")!;
    if (found.kind !== "question") throw new Error("Question fixture missing");
    const question = found.pending.questions[0]!.question;
    const d = {
      ...found,
      conversation: {
        ...found.conversation,
        summary: `${question} ${note}`,
      },
    };
    await act(async () =>
      root.render(
        <DecisionCard decision={d} now={Date.now()} pick={null} open onOpen={() => {}} />,
      ),
    );
    expect(el.textContent).toContain(question);
    expect(el.querySelector("details")).toBeNull();
    expect(el.textContent).not.toContain(note);
    const label = found.pending.questions[0]!.options[0]!.label.replace(/\s*\(recommended\)/i, "");
    expect([...el.querySelectorAll("button")].some((b) => b.textContent?.includes(label))).toBe(
      true,
    );
  },
);

it("a bare blocked report with no question is no card, whatever its notes say", () => {
  const base = home.conversations.find((c) => c.ref === "waiting")!;
  const c = {
    ...base,
    title: "Learn from Grok Bot",
    summary: "I need your decision before I can finish.",
    result: {
      state: "blocked_on_user" as const,
      doneWhen: [
        {
          criterion: "Run Grok tasks",
          met: false,
          evidence: "Grok needs Premium; payment was declined and the account shows Free.",
        },
      ],
      checked: [],
      notChecked: [],
      decided: [],
    },
  };
  expect(needsYouKind(c)).toBeNull();
  expect(
    aldoDecisions({ ...home, conversations: [c] }, Date.now()).filter((d) => "conversation" in d),
  ).toEqual([]);
});

it("an old server's generic made-up question is no card either", () => {
  const base = home.conversations.find((c) => c.ref === "turn-ask")!;
  for (const question of [
    "I need your decision before I can finish.",
    "I haven't recorded what I need from you to finish “Learn from Grok Bot”.",
  ]) {
    const c = {
      ...base,
      title: "Learn from Grok Bot",
      pending: {
        kind: "question" as const,
        requestId: "ask:old",
        questions: [
          {
            id: "ask",
            header: "",
            question,
            options: [
              { label: "Explain exactly what you need from me (Recommended)", description: "" },
              { label: "Finish only the parts you can do without me", description: "" },
            ],
            multiSelect: false,
          },
        ],
      },
    };
    expect(needsYouKind(c), question).toBeNull();
    expect(
      aldoDecisions({ ...home, conversations: [c] }, Date.now()).filter((d) => "conversation" in d),
      question,
    ).toEqual([]);
  }
});

it("a changed decision refreshes without an approval receipt or a dead-end error", async () => {
  await mount("plan");
  backend.fetch.mockResolvedValueOnce(
    Response.json(
      { error: "The request changed. Review what it asks now.", decisionChanged: true },
      { status: 409 },
    ),
  );
  await act(async () => button("Approve the plan").click());
  expect(el.querySelector('[role="alert"]')).toBeNull();
  expect(el.textContent).toContain("This request changed. Review it before choosing.");
  expect(useAldoReceipts.getState().receipts).toHaveLength(0);
  expect(backend.toast).not.toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
});

it.each([
  ["your model went silent", "Aldo stopped getting a response"],
  ["this machine restarted", "Aldo’s computer restarted"],
  ["this machine was paused", "Aldo’s computer paused and lost its connection"],
])("explains a cutoff and what Retry does when %s", async (cause, expected) => {
  const found = decisions.find((d) => d.kind === "failed")!;
  if (found.kind !== "failed") throw new Error("Failed fixture missing");
  const decision = {
    ...found,
    conversation: { ...found.conversation, summary: `Cut off before it finished: ${cause}.` },
  };
  await act(async () =>
    root.render(
      <DecisionCard decision={decision} now={Date.now()} open onOpen={() => {}} pick={null} />,
    ),
  );
  expect(el.textContent).toContain(`${expected} before this attempt finished.`);
  expect(el.textContent).toContain(
    "Your conversation and files saved so far are still in this task.",
  );
  expect(el.textContent).toContain("Retry asks Aldo to pick up where it stopped.");
  expect(el.textContent).not.toContain("your model went silent");
  expect(button("Retry")).toBeDefined();
});

it("renders a plan-approval question with its plain decision context and per-option meaning, while keeping short asks short", async () => {
  const base = decisions.find((d) => d.kind === "question")!;
  if (base.kind !== "question") throw new Error("Question fixture missing");
  const memoryPending: Extract<AldoHomePending, { kind: "question" }> = {
    kind: "question",
    requestId: "ask:memory-1",
    questions: [
      {
        id: "ask",
        header: "",
        question: "Approve the memory redesign for Aldo's web app and backend?",
        context:
          "Proposed: give each subject one current record; remove the 300-note cap while ranking what agents read; auto-archive unused temporary notes after 30 days; add search and editing in Settings. Optional cleanup archives the October irrigation controller question and combines two identical notes about plan approvals syncing to Aldo chat. Archived notes stay restorable. Nothing is built until you answer.",
        options: [
          {
            label: "Build with the two reversible cleanup steps (Recommended)",
            description:
              "Builds the redesign and runs both reversible cleanups: archive the October irrigation controller question and combine the two identical plan-approval notes.",
          },
          {
            label: "Build without the two cleanup steps",
            description: "Builds the redesign and leaves your other existing notes untouched.",
          },
          {
            label: "Revise the plan before building",
            description: "Pauses before building so you can change the plan first.",
          },
        ],
        multiSelect: false,
      },
    ],
  };
  const memoryDecision = {
    ...base,
    key: "question:memory:ask:memory-1",
    conversation: {
      ...base.conversation,
      title: "Redesign Aldo's memory so it never fills up",
      pending: memoryPending,
    },
    pending: memoryPending,
  };
  await act(async () =>
    root.render(
      <DecisionCard
        key={memoryDecision.key}
        decision={memoryDecision}
        now={Date.now()}
        pick={null}
        open
        onOpen={() => {}}
      />,
    ),
  );
  expect(el.querySelector("h4")?.textContent).toBe(
    "Approve the memory redesign for Aldo's web app and backend?",
  );
  expect(el.textContent).toContain("give each subject one current record");
  expect(el.textContent).toContain("October irrigation controller question");
  expect(el.textContent).toContain("Nothing is built until you answer.");
  expect(button("Build with the two reversible cleanup steps").textContent).toContain(
    "Builds the redesign and runs both reversible cleanups",
  );
  expect(button("Build without the two cleanup steps").textContent).toContain(
    "leaves your other existing notes untouched",
  );
  expect(button("Revise the plan before building").textContent).toContain(
    "Pauses before building so you can change the plan first",
  );
  await act(async () => button("Build with the two reversible cleanup steps").click());
  expect(sent()).toEqual({
    action: "answer",
    t3ThreadId: base.conversation.thread.threadId,
    requestId: "ask:memory-1",
    questionIds: ["ask"],
    answers: { ask: "Build with the two reversible cleanup steps (Recommended)" },
  });

  // Short self-contained asks have no extra context paragraph.
  const shortPending: Extract<AldoHomePending, { kind: "question" }> = {
    kind: "question",
    requestId: "ask:short-1",
    questions: [
      {
        id: "ask",
        header: "",
        question: "Which colour: blue or green?",
        options: [
          { label: "Blue (Recommended)", description: "" },
          { label: "Green", description: "" },
        ],
        multiSelect: false,
      },
    ],
  };
  const shortDecision = {
    ...base,
    key: "question:short:ask:short-1",
    conversation: { ...base.conversation, pending: shortPending },
    pending: shortPending,
  };
  await act(async () =>
    root.render(
      <DecisionCard
        key={shortDecision.key}
        decision={shortDecision}
        now={Date.now()}
        pick={null}
        open
        onOpen={() => {}}
      />,
    ),
  );
  expect(el.querySelector("h4")?.textContent).toBe("Which colour: blue or green?");
  expect(el.querySelectorAll("p")).toHaveLength(0);
});
