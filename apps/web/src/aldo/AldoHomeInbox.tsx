// What needs the user, answered in place: a question with its choices, an
// approval, a plan to carry out, or a thread that stopped. Answering goes to
// Aldo as the user (homeApi.ts answerAldoThread, approveAldoPlan), which wakes
// the thread's machine if it sleeps, so it can take a while. The card doesn't
// wait for that: it's gone the moment the answer is sent (homeFeed.ts
// sendAldoAnswer), and comes back, with the user's choices and why, only if
// Aldo refuses the answer.

import { Link, useRouter } from "@tanstack/react-router";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { ArrowUpRightIcon, CheckIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { Textarea } from "../components/ui/textarea";
import { toastManager } from "../components/ui/toast";
import { cn } from "~/lib/utils";
import {
  CHOICE_PRIMARY,
  CHOICE_ROW,
  CHOICE_SECONDARY,
  DecisionChoices,
  type DecisionChoiceItem,
} from "./AldoApprovalChoices";
import { AldoHandoffActions } from "./AldoHandoffCard";
import { AgentMarkdown, Quoted } from "./AldoQuoted";
import { ApprovalWords } from "./AldoApprovalWords";
import { aldoApprovalLabel, approvalHeadline, recommendedOption } from "./approvalWords";
import { AldoApiError } from "./api";
import { plainCardText } from "./plainCardText";
import {
  answerAldoThread,
  approveAldoPlan,
  type AldoHomeConversation,
  type AldoHomePending,
  type AldoHomeTarget,
} from "./homeApi";
import { needsYouKind } from "./home.logic";
import { sendAldoAnswer, useAldoHomeFeed } from "./homeFeed";
import { FOCUS } from "./surface";
import { aldoCanMorph, aldoMorphSource, morphIntoThread } from "./morph";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** Aldo refused because the thread is waiting on something else now: the board should show it. */
const movedOn = (error: unknown) => error instanceof AldoApiError && error.status === 409;

/** A thread's title or "Open" button: the row it's on grows into the thread (morph.ts). */
export function ThreadLink(props: {
  readonly target: AldoHomeTarget;
  readonly children?: ReactNode;
  readonly className?: string;
  /** What it opens, said, when its children don't say it (an icon). */
  readonly label?: string;
}) {
  const router = useRouter();
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{
        environmentId: props.target.environmentId as EnvironmentId,
        threadId: props.target.threadId as ThreadId,
      }}
      className={props.className}
      {...(props.label ? { "aria-label": props.label } : {})}
      viewTransition={aldoCanMorph()}
      onClick={(event) => {
        // Only a plain click opens it here; the others open a new tab or window.
        const plain =
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey;
        if (plain && !event.defaultPrevented)
          morphIntoThread(router, aldoMorphSource(event.currentTarget) ?? event.currentTarget);
      }}
    >
      {props.children}
    </Link>
  );
}

/**
 * What a conversation waits on, to answer in place: its question, approval or
 * plan. Keyed by what's asked, so a form's choices and words go when the
 * thread moves on to another. One paused mid-turn says so, with the way to
 * carry on (opening it). Nothing for one that waits on nothing to answer.
 */
export function PendingForm(props: {
  readonly conversation: AldoHomeConversation;
  readonly onActed: () => void;
  /** The answer is being sent: the card goes next (a keyboard on it can be moved on first). */
  readonly onSending?: () => void;
}) {
  const c = props.conversation;
  const kind = needsYouKind(c);
  if (kind === "question" && c.pending?.kind === "question")
    return (
      <QuestionForm
        key={c.pending.requestId}
        conversation={c}
        pending={c.pending}
        onActed={props.onActed}
        onSending={props.onSending}
      />
    );
  if (kind === "approval" && c.pending?.kind === "approval")
    return (
      <ApprovalForm
        key={c.pending.requestId}
        conversation={c}
        pending={c.pending}
        onActed={props.onActed}
        onSending={props.onSending}
      />
    );
  if (kind === "handoff" && c.pending?.kind === "handoff")
    return (
      <HandoffForm key={c.pending.requestId} id={c.pending.requestId} onActed={props.onActed} />
    );
  if (kind === "plan" && c.plan)
    return (
      <PlanForm
        key={c.plan.id}
        conversation={c}
        plan={c.plan}
        onActed={props.onActed}
        onSending={props.onSending}
      />
    );
  if (kind === "paused")
    return (
      <div className="flex flex-wrap items-center gap-2 text-muted-foreground text-sm">
        <span>Its computer went to sleep mid-turn.</span>
        <Button variant="outline" size="compact" render={<ThreadLink target={c.thread} />}>
          Open to carry on
          <ArrowUpRightIcon />
        </Button>
      </div>
    );
  return null;
}

/** What its agent waits on the user for in its browser, with the card's buttons. */
function HandoffForm(props: { readonly id: string; readonly onActed: () => void }) {
  const handoff = useAldoHomeFeed((s) => s.home?.handoffs?.find((h) => h.id === props.id));
  return handoff ? (
    <div>
      <AldoHandoffActions handoff={handoff} onActed={props.onActed} />
    </div>
  ) : null;
}

/**
 * What a form had when Aldo refused its answer, so the card comes back as it
 * was (it's gone while the answer is on its way) with why: by what it asked.
 */
const returned = new Map<
  string,
  {
    readonly error: string;
    readonly answers?: Record<string, string | string[]>;
    readonly other?: string;
    readonly changes?: string;
  }
>();

/**
 * Sends a form's answer with its card gone from the start (homeFeed.ts). If
 * Aldo refuses it, what the form had is kept before the card comes back, so
 * the card that comes back has it and says why; the card may not (a thread
 * that had moved on), so the reason is also said in a toast.
 */
async function sendAnswer<T>(
  conversation: AldoHomeConversation,
  key: string,
  kept: Omit<Parameters<typeof returned.set>[1], "error">,
  send: () => Promise<T>,
): Promise<T> {
  return sendAldoAnswer(
    conversation,
    async () => {
      try {
        return await send();
      } catch (cause) {
        if (
          cause instanceof AldoApiError &&
          (cause.body as { decisionChanged?: boolean })?.decisionChanged
        )
          throw cause;
        returned.set(key, { ...kept, error: messageOf(cause) });
        toastManager.add({
          type: "error",
          title: movedOn(cause) ? "It had already moved on" : "Couldn't send that",
          description: messageOf(cause),
        });
        throw cause;
      }
    },
    { afterAccepted: true },
  );
}

function QuestionForm(props: {
  readonly conversation: AldoHomeConversation;
  readonly pending: Extract<AldoHomePending, { kind: "question" }>;
  readonly onActed: () => void;
  readonly onSending?: (() => void) | undefined;
}) {
  const { requestId } = props.pending;
  const back = returned.get(requestId);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>(back?.answers ?? {});
  const [other, setOther] = useState(back?.other ?? "");
  const [busy, setBusy] = useState(false);
  const [busyOption, setBusyOption] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(back?.error ?? null);
  const questions = props.pending.questions;
  const single = questions.length === 1;
  const complete = questions.every((q) => {
    const a = answers[q.id];
    return Array.isArray(a) ? a.length > 0 : !!a;
  });
  const submit = async (given: Record<string, string | string[]>, index: number | null = null) => {
    setBusy(true);
    setBusyOption(index);
    setError(null);
    returned.delete(requestId);
    props.onSending?.();
    try {
      await sendAnswer(props.conversation, requestId, { answers: given, other }, () =>
        answerAldoThread(props.conversation.thread, {
          requestId,
          answers: given,
          decisionKey: props.conversation.decisionKey,
          questionIds: props.pending.questions.map((q) => q.id),
        }),
      );
      props.onActed();
    } catch (cause) {
      setError(
        cause instanceof AldoApiError &&
          (cause.body as { decisionChanged?: boolean })?.decisionChanged
          ? null
          : messageOf(cause),
      );
      if (movedOn(cause)) props.onActed();
    } finally {
      setBusy(false);
      setBusyOption(null);
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!single) {
          if (complete) void submit(answers);
          return;
        }
        // One question: typed words join the choices of a multi-select, or answer it instead.
        const q = questions[0]!;
        const chosen = answers[q.id];
        const typed = other.trim();
        const answer: string | string[] | undefined = q.multiSelect
          ? [...(Array.isArray(chosen) ? chosen : []), ...(typed ? [typed] : [])]
          : typed || chosen;
        if (answer === undefined || (Array.isArray(answer) ? answer.length === 0 : !answer)) return;
        void submit({ [q.id]: answer });
      }}
    >
      {questions.map((q) => {
        const chosen = answers[q.id];
        const recommendedIndex = q.options.findIndex((o) => /\(recommended\)/i.test(o.label));
        if (single && !q.multiSelect) {
          const items: DecisionChoiceItem[] = q.options.map((o, index) => ({
            key: o.label,
            label: o.label.replace(/\s*\(recommended\)/i, ""),
            detail: o.description || null,
            primary: index === recommendedIndex,
            badge: /\(recommended\)/i.test(o.label) ? "Recommended" : null,
          }));
          return (
            <fieldset key={q.id} className="flex flex-col gap-2" disabled={busy}>
              <legend className="font-medium text-sm leading-5">
                {q.header ? <span>{q.header}: </span> : null}
                {plainCardText(q.question)}
              </legend>
              {q.context?.trim() ? (
                <p className="whitespace-pre-line text-[14px] leading-5 text-muted-foreground dark:text-foreground/75">
                  {plainCardText(q.context)}
                </p>
              ) : null}
              <DecisionChoices
                choices={items}
                busy={busyOption}
                disabled={busy}
                onChoose={(_choice, index) => {
                  const option = q.options[index];
                  if (option) void submit({ [q.id]: option.label }, index);
                }}
              />
            </fieldset>
          );
        }
        return (
          <fieldset key={q.id} className="flex flex-col gap-2" disabled={busy}>
            <legend className="font-medium text-sm leading-5">
              {q.header ? <span>{q.header}: </span> : null}
              {plainCardText(q.question)}
            </legend>
            {q.context?.trim() ? (
              <p className="whitespace-pre-line text-[14px] leading-5 text-muted-foreground dark:text-foreground/75">
                {plainCardText(q.context)}
              </p>
            ) : null}
            <div className="flex flex-col gap-2">
              {q.options.map((o) => {
                const on = Array.isArray(chosen) ? chosen.includes(o.label) : chosen === o.label;
                const cleanLabel = o.label.replace(/\s*\(recommended\)/i, "");
                const recommended = /\(recommended\)/i.test(o.label);
                const choose = () => {
                  setAnswers((prev) => {
                    if (!q.multiSelect) return { ...prev, [q.id]: o.label };
                    const list = Array.isArray(prev[q.id]) ? (prev[q.id] as string[]) : [];
                    return {
                      ...prev,
                      [q.id]: list.includes(o.label)
                        ? list.filter((l) => l !== o.label)
                        : [...list, o.label],
                    };
                  });
                };
                return (
                  <button
                    key={o.label}
                    type="button"
                    data-aldo-choice-row=""
                    aria-pressed={on}
                    className={cn(CHOICE_ROW, on ? CHOICE_PRIMARY : CHOICE_SECONDARY)}
                    onClick={choose}
                  >
                    <span className="flex w-full min-w-0 items-start justify-between gap-2 font-semibold text-[15px] leading-5">
                      <span data-aldo-choice-label="" className="min-w-0 break-words">
                        {cleanLabel}
                      </span>
                      {on ? <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" /> : null}
                    </span>
                    {recommended || o.description ? (
                      <span
                        className={cn(
                          "flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] leading-[18px]",
                          on ? "text-background/80" : "text-muted-foreground",
                        )}
                      >
                        {recommended ? (
                          <span
                            data-aldo-choice-badge=""
                            className={cn(
                              "font-medium",
                              on ? "text-background/90" : "text-foreground/75",
                            )}
                          >
                            Recommended
                          </span>
                        ) : null}
                        {recommended && o.description ? <span aria-hidden>·</span> : null}
                        {o.description ? (
                          <span className="min-w-0 break-words">{o.description}</span>
                        ) : null}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </fieldset>
        );
      })}
      {single ? (
        <div className="flex min-h-11 items-center gap-1.5 rounded-xl border border-foreground/[0.1] bg-foreground/[0.025] ps-3.5 pe-1.5 focus-within:border-foreground/25 dark:border-white/[0.12] dark:bg-white/[0.03] dark:focus-within:border-white/25">
          <input
            aria-label="Or answer in your own words"
            className="min-w-0 flex-1 bg-transparent py-2 text-[15px] leading-5 outline-none placeholder:text-muted-foreground/70"
            placeholder="Or answer in your own words…"
            value={other}
            disabled={busy}
            onChange={(event) => setOther(event.target.value)}
          />
          {other.trim() || (questions[0]!.multiSelect && complete) ? (
            <button
              type="submit"
              className={cn(
                "inline-flex h-8 shrink-0 items-center justify-center rounded-lg px-3.5 font-semibold text-sm transition-[background-color,opacity] disabled:pointer-events-none disabled:opacity-50",
                FOCUS,
                CHOICE_PRIMARY,
              )}
              disabled={busy || !(other.trim() || complete)}
            >
              {busy ? "Sending…" : "Send"}
            </button>
          ) : null}
        </div>
      ) : (
        <button
          type="submit"
          className={cn(
            "inline-flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2.5 font-semibold text-[15px] leading-5 transition-[background-color,opacity] disabled:pointer-events-none disabled:opacity-50",
            FOCUS,
            CHOICE_PRIMARY,
          )}
          disabled={busy || !complete}
        >
          {busy ? "Sending…" : "Send"}
        </button>
      )}
      {error ? (
        <p role="alert" className="text-destructive-foreground text-sm">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function ApprovalForm(props: {
  readonly conversation: AldoHomeConversation;
  readonly pending: Extract<AldoHomePending, { kind: "approval" }>;
  readonly onActed: () => void;
  readonly onSending?: (() => void) | undefined;
}) {
  const { requestId } = props.pending;
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(returned.get(requestId)?.error ?? null);
  const [showDetail, setShowDetail] = useState(false);
  const decide = async (decision: string, index: number) => {
    setBusy(index);
    setError(null);
    returned.delete(requestId);
    props.onSending?.();
    try {
      await sendAnswer(props.conversation, requestId, {}, () =>
        answerAldoThread(props.conversation.thread, {
          requestId,
          decision,
          decisionKey: props.conversation.decisionKey,
        }),
      );
      props.onActed();
    } catch (cause) {
      setError(
        cause instanceof AldoApiError &&
          (cause.body as { decisionChanged?: boolean })?.decisionChanged
          ? null
          : messageOf(cause),
      );
      if (movedOn(cause)) props.onActed();
    } finally {
      setBusy(null);
    }
  };
  const e = props.pending.explain;
  const options = props.pending.options.map((o) => ({
    ...o,
    label: aldoApprovalLabel(o.decision, o.label),
  }));
  const suggested = e ? recommendedOption(options, e.recommended) : undefined;
  const ordered = suggested ? [suggested, ...options.filter((o) => o !== suggested)] : options;
  const primaryOption =
    suggested ??
    options.find((o) => o.decision !== "decline" && o.decision !== "cancel") ??
    options[0];
  const choiceItems: DecisionChoiceItem[] = ordered.map((o) => ({
    key: o.decision,
    label: o.label,
    primary: o === primaryOption,
    badge: o === suggested ? "Recommended" : null,
    dataChoice: o.decision,
  }));
  return (
    <div className="flex flex-col gap-2.5">
      {e ? (
        <>
          <p className="font-semibold text-[15px] leading-5">{approvalHeadline(e.what)}</p>
          <ApprovalWords
            explain={e}
            detail={props.pending.detail}
            kind={props.pending.requestKind}
          />
        </>
      ) : (
        <>
          <p className="text-sm leading-5">{plainCardText(props.pending.summary)}</p>
          {props.pending.detail ? (
            <div>
              <button
                type="button"
                className="text-muted-foreground text-xs hover:text-foreground"
                onClick={() => setShowDetail((v) => !v)}
              >
                {showDetail ? "Hide details" : "Show details"}
              </button>
              {showDetail ? (
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded-md bg-muted/50 p-2 font-mono text-xs">
                  {props.pending.detail}
                </pre>
              ) : null}
            </div>
          ) : null}
        </>
      )}
      <DecisionChoices
        choices={choiceItems}
        busy={busy}
        disabled={busy !== null}
        onChoose={(_choice, index) => {
          const option = ordered[index];
          if (option) void decide(option.decision, index);
        }}
      />
      {error ? (
        <p role="alert" className="text-destructive-foreground text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function PlanForm(props: {
  readonly conversation: AldoHomeConversation;
  readonly plan: { readonly id: string; readonly text: string };
  readonly onActed: () => void;
  readonly onSending?: (() => void) | undefined;
}) {
  const back = returned.get(props.plan.id);
  const [changing, setChanging] = useState(back?.changes !== undefined);
  const [changes, setChanges] = useState(back?.changes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(back?.error ?? null);
  const act = async (withChanges?: string) => {
    setBusy(true);
    setError(null);
    returned.delete(props.plan.id);
    props.onSending?.();
    try {
      await sendAnswer(
        props.conversation,
        props.plan.id,
        withChanges !== undefined ? { changes: withChanges } : {},
        () =>
          approveAldoPlan(
            props.conversation.thread,
            props.plan.id,
            withChanges,
            props.conversation.decisionKey,
          ),
      );
      props.onActed();
    } catch (cause) {
      setError(
        cause instanceof AldoApiError &&
          (cause.body as { decisionChanged?: boolean })?.decisionChanged
          ? null
          : messageOf(cause),
      );
      if (movedOn(cause)) props.onActed();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-col gap-1.5 rounded-xl bg-foreground/[0.035] p-3 dark:bg-white/[0.04]">
        <Quoted lines={10} className="text-sm leading-6">
          <AgentMarkdown text={props.plan.text} />
        </Quoted>
      </div>
      {changing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (changes.trim()) void act(changes.trim());
          }}
        >
          <Textarea
            size="sm"
            rows={3}
            placeholder="What should change in the plan?"
            value={changes}
            disabled={busy}
            onChange={(event) => setChanges(event.target.value)}
          />
          <div className="flex gap-2">
            <button
              type="submit"
              className={cn(
                "inline-flex min-h-11 flex-1 items-center justify-center rounded-xl px-4 py-2.5 font-semibold text-[15px] leading-5 transition-[background-color,opacity] disabled:pointer-events-none disabled:opacity-50",
                FOCUS,
                CHOICE_PRIMARY,
              )}
              disabled={busy || !changes.trim()}
            >
              {busy ? "Sending…" : "Send changes"}
            </button>
            <button
              type="button"
              className={cn(
                "inline-flex min-h-11 items-center justify-center rounded-xl px-4 py-2.5 font-semibold text-[15px] leading-5 transition-[background-color,opacity] disabled:pointer-events-none disabled:opacity-50",
                FOCUS,
                CHOICE_SECONDARY,
              )}
              disabled={busy}
              onClick={() => setChanging(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <DecisionChoices
          choices={[
            {
              key: "approve",
              label: "Approve the plan",
              detail: "Start carrying out this plan",
              primary: true,
              dataChoice: "approve",
            },
            {
              key: "changes",
              label: "Request changes",
              primary: false,
            },
          ]}
          busy={busy ? 0 : null}
          disabled={busy}
          onChoose={(choice) => {
            if (choice.key === "approve") void act();
            else setChanging(true);
          }}
        />
      )}
      {error ? (
        <p role="alert" className="text-destructive-foreground text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
