import { useDecisionUpdates } from "./decisionUpdates";
import { plainCardText } from "./plainCardText";
// What waits on the user, in Aldo's conversation (AldoConversationPage.tsx):
// each decision (decisions.logic.ts) as a compact card with one plain line and
// its choices, at its creation time among messages and activity.

import { ArrowUpRightIcon, ChevronDownIcon, LoaderCircleIcon, MoonIcon } from "lucide-react";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { cn } from "~/lib/utils";
import { useAldoAssistant } from "./assistantSession";
import { currentDecisionReport, legacyHomeUpdate } from "./homeUpdate.logic";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import { DismissChatDecision } from "./DismissChatDecision";
import {
  ApprovalAsk,
  ApprovalCard,
  ApprovalText,
  DecidedApproval,
  FieldValue,
  RewriteNote,
} from "./AldoApprovals";
import {
  ApprovalChoices,
  CHOICE_PRIMARY,
  CHOICE_ROW,
  CHOICE_SECONDARY,
  DecisionChoices,
  type DecisionChoiceItem,
} from "./AldoApprovalChoices";
import { approvalChoices, approvalQuestion } from "./approvals.logic";
import { confirmQuickChoice, DecisionIcon } from "./AldoBrief";
import { AldoHandoffActions } from "./AldoHandoffCard";
import { PendingForm, ThreadLink } from "./AldoHomeInbox";
import { ContinueButton } from "./AldoContinue";
import { AldoOpenContext } from "./AldoLiveCard";
import { ApproveInLink, PaymentDetails } from "./AldoPaymentCard";
import { setAldoMergeHold } from "./mergeHold";
import { AgentMarkdown, Quoted } from "./AldoQuoted";
import { aldoApprovalLabel, approvalHeadline, recommendedOption } from "./approvalWords";
import { ApprovalWords } from "./AldoApprovalWords";
import { useAldoArrive } from "./arrive";
import { useAldoBrief } from "./briefFeed";
import { type AldoHome, type AldoHomeConversation } from "./homeApi";
import { decideAldoOutcome, type AldoChoice } from "./decide";
import {
  aldoChatDecisions,
  chatDecisionOf,
  decisionThread,
  pausedInChat,
  type AldoDecision,
} from "./decisions.logic";
import { completeAldo } from "./presenceReactions";
import { refreshAldoHome, useAldoHomeFeed } from "./homeFeed";
import { elapsed } from "./home.logic";
import { addAldoReceipt, useAldoReceipts } from "./receipts";
import { movedOnText, receiptText } from "./receipts.logic";
import { FOCUS, ICON_BUTTON, INSET, SECONDARY, SURFACE } from "./surface";
import { approvalFromUrl, revealAldoCard, scrollMotion, SHOW_ALDO_DECISION } from "./show";
import { stalledOf, threadCardOf } from "./threadCard.logic";
import { paymentWords } from "./payments.logic";

/** Cards shown before the rest unfold. */
const SHOWN = 3;

export function AldoUpNext(props: {
  readonly home: AldoHome;
  readonly now: number;
  /**
   * The cards placed together under something said (their keys); left out,
   * the conversation's end: what wasn't placed (`placedAt`), with the threads
   * paused mid-turn and the way to go through them all with Aldo.
   */
  readonly only?: ReadonlyArray<string> | null;
  /** When, in the conversation, each placed card is: what it becomes once decided stays there. */
  readonly placedAt?: ReadonlyMap<string, string>;
}) {
  const end = props.only === undefined || props.only === null;
  const brief = useAldoBrief((s) => s.brief);
  const receipts = useAldoReceipts((s) => s.receipts);
  const [all, setAll] = useState(false);
  const everything = useMemo(() => {
    // One answered here is a line in the conversation now, while the home read catches up.
    const list: ReadonlyArray<AldoDecision> = [
      ...aldoChatDecisions(props.home, props.now).filter(
        (d) => !receipts.some((r) => r.key === d.key),
      ),
      ...(props.home.approvals ?? [])
        .filter(
          (a) => a.status !== "pending" && a.status !== "withdrawn" && !a.chatDecision?.dismissed,
        )
        .map((approval) => ({
          kind: "aldo-approval" as const,
          key: `aldo:${approval.id}`,
          approval,
        })),
    ];
    // What can't wait first (a payment Link stops waiting for, soonest first;
    // a site handed to the user times out), then the brief's order: what Aldo
    // said matters most today.
    const urgent: ReadonlyArray<AldoDecision> = [
      ...list.filter((d) => d.kind === "payment"),
      ...list.filter((d) => d.kind === "handoff"),
    ];
    const first = (brief?.top ?? []).flatMap((item) =>
      list.filter((d) => d.key === item.key && !urgent.includes(d)),
    );
    return [...urgent, ...first, ...list.filter((d) => !urgent.includes(d) && !first.includes(d))];
  }, [props.home, props.now, brief, receipts]);
  const { only, placedAt } = props;
  const decisions = useMemo(
    () =>
      end
        ? everything.filter((d) => !placedAt?.has(d.key))
        : everything.filter((d) => only!.includes(d.key)),
    [everything, end, only, placedAt],
  );
  // Paused threads use the same timeline positions as the cards.
  const paused = useMemo(
    () =>
      pausedInChat(props.home, props.now).filter(
        (c) =>
          !c.computers?.some((computer) => computer.status === "asked") &&
          (end ? !placedAt?.has(`paused:${c.ref}`) : only!.includes(`paused:${c.ref}`)),
      ),
    [end, props.home, props.now, only, placedAt],
  );
  const picks = useMemo(() => {
    const out: Record<string, { readonly label: string; readonly reason: string | null }> = {};
    for (const item of brief?.top ?? [])
      if (item.suggestion) out[item.key] = { label: item.suggestion, reason: item.reason };
    return out;
  }, [brief]);
  // One set of keys for every card on the page, wherever it sits.
  useCardKeys(end);
  const revealedApproval = useRef<string | null>(null);
  useEffect(() => {
    // A live card's "Needs you" (its thread) or a line in the brief (its key): unfold to its card, open it, and bring it into view.
    const onShow = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      const at = decisions.findIndex((d) => {
        if (d.key === detail) return true;
        const t = decisionThread(d);
        return t !== null && `${t.environmentId}:${t.threadId}` === detail;
      });
      if (at < 0) return;
      if (detail === `aldo:${approvalFromUrl(new URL(window.location.href))}`) {
        revealedApproval.current = detail;
      }
      event.preventDefault();
      if (at >= SHOWN) setAll(true);
      focusCardSoon(decisions[at]!.key, true);
    };
    window.addEventListener(SHOW_ALDO_DECISION, onShow);
    const approval = approvalFromUrl(new URL(window.location.href));
    if (approval && revealedApproval.current !== `aldo:${approval}`) {
      onShow(new CustomEvent(SHOW_ALDO_DECISION, { detail: `aldo:${approval}`, cancelable: true }));
    }
    return () => window.removeEventListener(SHOW_ALDO_DECISION, onShow);
  }, [decisions]);
  // What the user hid is under Aldo's name at the top (AldoHiddenFromChat), not here.
  if (decisions.length === 0 && paused.length === 0) return null;
  // Actions remain visible on every shown card; no opening step before deciding.
  const shown = all ? decisions : decisions.slice(0, SHOWN);
  return (
    <section aria-label="Needs you" className="my-1 flex flex-col gap-2" data-aldo-up-next="">
      {shown.map((d) => (
        <DecisionCard
          key={d.key}
          decision={d}
          now={props.now}
          pick={picks[d.key] ?? null}
          receiptAt={placedAt?.get(d.key)}
          open
          onOpen={() => {
            // The line tapped becomes the card, and focus goes with it.
            focusCardSoon(d.key);
          }}
        />
      ))}
      {paused.map((c) => (
        <PausedCard key={c.ref} home={props.home} conversation={c} now={props.now} />
      ))}
      {decisions.length > SHOWN ? (
        <button
          type="button"
          className={cn(
            FOCUS,
            "mx-auto flex items-center gap-1 rounded-full px-3 py-1.5 text-[13px] text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
          )}
          // The first folded away, for the Needs you pill to show (NeedsYouPill.tsx).
          data-aldo-folded={all ? undefined : decisions[SHOWN]!.key}
          onClick={() => setAll((v) => !v)}
        >
          {all ? "Show fewer" : `${decisions.length - SHOWN} more`}
          <ChevronDownIcon
            className={cn("size-3.5 transition-transform", all && "rotate-180")}
            strokeWidth={1.75}
          />
        </button>
      ) : null}
    </section>
  );
}

/** Where focus can't take a letter: something being typed in. */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
  );
}

/** Where a keyboard on a card goes once it's answered: the card after (or before), or the composer once none's left. */
function focusAfter(card: HTMLElement | null): HTMLElement | null {
  if (!card?.contains(document.activeElement)) return null;
  const cards = [...document.querySelectorAll<HTMLElement>("[data-aldo-decision]")];
  const at = cards.indexOf(card);
  return (
    cards[at + 1] ??
    cards[at - 1] ??
    document.querySelector<HTMLElement>("[data-aldo-composer] textarea")
  );
}

/**
 * After the cards next render: the card for `key` focused, without a jump;
 * with `reveal`, brought into view with a glance drawn to it.
 */
function focusCardSoon(key: string, reveal = false): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const card = document.querySelector<HTMLElement>(`[data-aldo-decision="${CSS.escape(key)}"]`);
      if (!card) return;
      if (reveal) revealAldoCard(card);
      else card.focus({ preventScroll: true });
    }),
  );
}

/**
 * j and k move between the cards, while the conversation has the keyboard:
 * nothing focused, or a card. Not from a field or anything over the page (a
 * dialog, a call going through them).
 */
function useCardKeys(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || typing(event.target)) return;
      if (event.key !== "j" && event.key !== "k") return;
      const focused = document.activeElement;
      const free =
        !focused || focused === document.body || focused.closest("[data-aldo-up-next]") !== null;
      // Not behind anything over the page: a dialog, or a call's screen.
      const over = document.querySelector(
        '[role="dialog"], [role="alertdialog"], [data-aldo-call-screen]',
      );
      if (!free || over) return;
      const cards = [...document.querySelectorAll<HTMLElement>("[data-aldo-decision]")];
      if (cards.length === 0) return;
      event.preventDefault();
      const at = cards.findIndex((card) => card.contains(document.activeElement));
      const next =
        at < 0
          ? event.key === "j"
            ? 0
            : cards.length - 1
          : Math.min(cards.length - 1, Math.max(0, at + (event.key === "j" ? 1 : -1)));
      cards[next]?.focus();
      cards[next]?.scrollIntoView({ behavior: scrollMotion(), block: "nearest" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);
}

/** A compact rounded-xl action button matching DecisionChoices for merge and retry cards. */
function ActionButton(props: {
  readonly children: ReactNode;
  readonly primary?: boolean;
  readonly busy?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled || props.busy}
      aria-busy={props.busy || undefined}
      className={cn(
        "inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold text-[15px] leading-5 transition-[background-color,transform,opacity] duration-150 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100",
        FOCUS,
        props.primary ? CHOICE_PRIMARY : CHOICE_SECONDARY,
        props.className,
      )}
      onClick={props.onClick}
    >
      <span className="min-w-0 break-words">{props.children}</span>
      {props.busy ? (
        <LoaderCircleIcon aria-hidden className="size-4 shrink-0 animate-spin" />
      ) : null}
    </button>
  );
}

/** Own answers being written, by card: one folded away keeps what was typed. */
const drafts = new Map<string, string>();
const decisionErrors = new Map<string, string>();

/** "Something else…": the user's own answer (or what should change), a field once asked for. */
function OwnWords(props: {
  /** The card's key, for what's been typed. */
  readonly draft: string;
  readonly disabled: boolean;
  /** What asks for the field, and what it asks. */
  readonly ask?: string;
  readonly detail?: string;
  readonly placeholder?: string;
  readonly onSend: (text: string) => void;
  readonly initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(() => props.initiallyOpen || drafts.has(props.draft));
  const [words, setWordsState] = useState(() => drafts.get(props.draft) ?? "");
  const setWords = (next: string) => {
    setWordsState(next);
    if (next) drafts.set(props.draft, next);
    else drafts.delete(props.draft);
  };
  if (!open)
    return (
      <button
        type="button"
        {...(props.ask === "Request changes" ? { "data-aldo-choice-row": "" } : {})}
        className={cn(
          props.ask === "Request changes"
            ? cn(CHOICE_ROW, CHOICE_SECONDARY)
            : cn(
                FOCUS,
                "flex min-h-11 w-full items-center rounded-xl border border-dashed border-foreground/[0.18] px-4 py-2.5 text-left font-medium text-[14px] leading-5 text-foreground/75 transition-colors hover:border-foreground/30 hover:bg-foreground/[0.03] hover:text-foreground dark:border-white/[0.2] dark:text-foreground/80 dark:hover:border-white/30 dark:hover:bg-white/[0.05]",
              ),
        )}
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      >
        {props.ask === "Request changes" ? (
          <>
            <span data-aldo-choice-label="" className="font-semibold text-[15px] leading-5">
              {props.ask}
            </span>
            {props.detail ? (
              <span className="text-[13px] leading-[18px] text-muted-foreground">
                {props.detail}
              </span>
            ) : null}
          </>
        ) : (
          (props.ask ?? "Something else…")
        )}
      </button>
    );
  return (
    <form
      data-aldo-arrive=""
      className="flex min-h-11 items-center gap-1.5 rounded-xl border border-foreground/[0.1] bg-foreground/[0.025] ps-3.5 pe-1.5 focus-within:border-foreground/25 dark:border-white/[0.12] dark:bg-white/[0.03] dark:focus-within:border-white/25"
      onSubmit={(event) => {
        event.preventDefault();
        if (words.trim()) props.onSend(words.trim());
      }}
    >
      <input
        autoFocus
        aria-label={props.placeholder ?? "Your answer"}
        className="min-w-0 flex-1 bg-transparent py-2 text-[15px] leading-5 outline-none placeholder:text-muted-foreground/70"
        placeholder={props.placeholder ?? "Say it in your own words"}
        value={words}
        disabled={props.disabled}
        onChange={(event) => setWords(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !words) setOpen(false);
        }}
      />
      <button
        type="submit"
        className={cn(
          "inline-flex h-8 shrink-0 items-center justify-center rounded-lg px-3.5 font-semibold text-sm transition-[background-color,opacity] disabled:pointer-events-none disabled:opacity-50",
          FOCUS,
          CHOICE_PRIMARY,
        )}
        disabled={props.disabled || !words.trim()}
      >
        Send
      </button>
    </form>
  );
}

export function DecisionCard(props: {
  readonly decision: AldoDecision;
  readonly now: number;
  readonly pick: { readonly label: string; readonly reason: string | null } | null;
  /** Where the line it becomes once decided goes, in time: where it sits, when it's placed under something said. */
  readonly receiptAt?: string | undefined;
  /** Shown in full; otherwise a line that opens it. */
  readonly open: boolean;
  /** Show muted thread/source context above the headline (used in Needs you queue). */
  readonly showContext?: boolean | undefined;
  readonly onOpen: () => void;
}) {
  const d = props.decision;
  const [busy, setBusy] = useState<string | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const refreshed = useDecisionUpdates(
    (s) => "conversation" in d && s.refs.includes(d.conversation.ref),
  );
  const [error, setError] = useState<string | null>(() => decisionErrors.get(d.key) ?? null);
  const sending = useRef(false);
  const card = useRef<HTMLElement>(null);
  // Where a keyboard on the card goes once it's answered; worked out before the card goes.
  const keyboardTo = useRef<HTMLElement | null>(null);
  const decide = async (key: string, choice: AldoChoice) => {
    if (sending.current) return;
    sending.current = true;
    if (!(await confirmQuickChoice(d, choice, { seen: true, ruleShown: true }))) {
      sending.current = false;
      return;
    }
    setBusy(key);
    setError(null);
    decisionErrors.delete(d.key);
    keyboardTo.current = focusAfter(card.current);
    const { outcome, said } = await decideAldoOutcome(d, choice, { quiet: true });
    sending.current = false;
    setBusy(null);
    if (outcome === "refreshed") return;
    if (outcome === "failed") {
      const why = said ?? "Couldn't do that. Try again.";
      decisionErrors.set(d.key, why);
      setError(why);
      return;
    }
    const receipt = (text: string) =>
      addAldoReceipt({
        key: d.key,
        at: props.receiptAt ?? new Date().toISOString(),
        text,
        thread: decisionThread(d),
      });
    if (outcome === "done") completeAldo();
    drafts.delete(d.key);
    const text = outcome === "done" ? receiptText(d, choice, said) : movedOnText(d, said);
    receipt(text);
    keyboardTo.current?.focus({ preventScroll: true });
  };
  // Its own form sent its answer (a longer question, a handoff, a step with terms): the card goes with it.
  const acted = () => {
    const next = keyboardTo.current ?? focusAfter(card.current);
    void refreshAldoHome().then(() => {
      const lost = !document.activeElement || document.activeElement === document.body;
      if (next?.isConnected && lost) next.focus({ preventScroll: true });
    });
  };
  const who =
    d.kind === "aldo-approval"
      ? (d.approval.threadTitle ?? "Aldo")
      : d.kind === "payment"
        ? (d.payment.threadTitle ?? "Link")
        : d.kind === "merge"
          ? d.pullRequest.repo.split("/").at(-1)
          : d.conversation.title;
  const since =
    d.kind === "aldo-approval"
      ? d.approval.createdAt
      : d.kind === "payment"
        ? d.payment.createdAt
        : d.kind === "merge"
          ? (d.pullRequest.greenSince ?? d.pullRequest.updatedAt)
          : (d.conversation.stateAt ?? d.conversation.at);
  const frame = {
    decision: d,
    who: who ?? "",
    when: elapsed(since, props.now),
    showContext: props.showContext,
    cardRef: card,
    open: props.open,
    onOpen: props.onOpen,
  };

  const report = useAldoAssistant((s) =>
    d.kind === "failed" || d.kind === "question"
      ? currentDecisionReport(
          s.entries,
          d.conversation,
          d.kind === "failed" ? "failed" : "needs-you",
        )
      : undefined,
  );
  const update =
    report?.kind === "message" ? (report.update ?? legacyHomeUpdate(report.text)) : undefined;
  const failure = d.kind === "failed" ? update : undefined;
  let headline: string;
  // The headline with what Aldo changed underlined, where it rewrote the ask.
  let headlineNode: ReactNode;
  let body: ReactNode = null;
  let actions: ReactNode = null;
  switch (d.kind) {
    case "aldo-approval": {
      const a = d.approval;
      if (a.status !== "pending")
        return (
          <ul>
            <DecidedApproval approval={a} now={props.now} />
          </ul>
        );
      if (a.kind === "confirm" || a.kind === "start") {
        // A step with a total and terms, or a thread to start, is said yes to in its own card, in full.
        return (
          <CardFrame
            {...frame}
            headline={approvalQuestion(a)}
            headlineNode={
              <ApprovalAsk
                approval={a}
                ask={(title) => approvalQuestion({ kind: a.kind, title })}
              />
            }
          >
            <ApprovalCard inline approval={a} now={props.now} onActed={acted} />
          </CardFrame>
        );
      }
      const ask = (title: string) =>
        a.kind === "email" ? `Send “${title}”?` : `Add “${title}” to your calendar?`;
      headline = ask(a.title);
      headlineNode = <ApprovalAsk approval={a} ask={(title) => plainCardText(ask(title))} />;
      body = (
        <div className={cn(INSET, "flex flex-col gap-1.5 text-sm")}>
          {a.fields.length > 0 ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
              {a.fields
                .filter((f) => f.label !== "Account")
                .map((f) => (
                  <div key={f.label} className="contents">
                    <dt className="text-muted-foreground">{f.label}</dt>
                    <dd className="min-w-0 break-words">
                      <FieldValue approval={a} field={f} />
                    </dd>
                  </div>
                ))}
            </dl>
          ) : null}
          {a.body ? (
            <Quoted
              lines={4}
              defaultExpanded={a.kind === "email"}
              className="whitespace-pre-wrap text-foreground/85 leading-6"
            >
              <ApprovalText approval={a} />
            </Quoted>
          ) : null}
          <RewriteNote approval={a} />
        </div>
      );
      // Each answer says what it does; the rule "Always allow" saves is on its row.
      const choices = approvalChoices(a);
      actions = (
        <ApprovalChoices
          choices={choices}
          busy={busy === null ? null : choices.findIndex((c) => c.decision === busy)}
          disabled={busy !== null}
          onChoose={(choice) =>
            void decide(choice.decision, { kind: "aldo", decision: choice.decision })
          }
        />
      );
      break;
    }
    case "payment":
      // Only the user decides it, in Link: the card shows what Link will, and opens it.
      headline = paymentWords(d.payment, props.now).headline;
      body = <PaymentDetails payment={d.payment} />;
      actions = <ApproveInLink payment={d.payment} now={props.now} />;
      break;
    case "question": {
      const pending = d.pending;
      const q = pending.questions[0];
      headline = q?.question ?? "It asks you something";
      const answer = (label: string): AldoChoice => ({
        kind: "answer",
        answers: { [q!.id]: label },
      });
      if (pending.questions.length !== 1 || !q || q.multiSelect) {
        actions = (
          <PendingForm
            conversation={d.conversation}
            onActed={acted}
            onSending={() => {
              keyboardTo.current = focusAfter(card.current);
            }}
          />
        );
        break;
      }
      const pick = props.pick && q.options.some((o) => o.label === props.pick!.label);
      const ordered = pick
        ? [
            ...q.options.filter((o) => o.label === props.pick!.label),
            ...q.options.filter((o) => o.label !== props.pick!.label),
          ]
        : q.options;
      const context = q.context?.trim();
      if (context || (pick && props.pick!.reason))
        body = (
          <div className="flex flex-col gap-2 text-[14px] leading-5">
            {context ? (
              <p className="whitespace-pre-line text-muted-foreground dark:text-foreground/75">
                {plainCardText(context)}
              </p>
            ) : null}
            {pick && props.pick!.reason ? (
              <p>
                <span className="font-medium">Aldo would pick “{props.pick!.label}”.</span>{" "}
                <span className="text-muted-foreground dark:text-foreground/70">
                  {props.pick!.reason}
                </span>
              </p>
            ) : null}
          </div>
        );
      const recommendedIndex = ordered.findIndex(
        (o, index) => /\(recommended\)/i.test(o.label) || (Boolean(pick) && index === 0),
      );
      const choiceItems: DecisionChoiceItem[] = ordered.map((o, index) => ({
        key: o.label,
        label: o.label.replace(/\s*\(recommended\)/i, ""),
        detail: o.description || null,
        primary: index === recommendedIndex,
        badge: /\(recommended\)/i.test(o.label)
          ? "Recommended"
          : pick && index === 0
            ? "Aldo's pick"
            : null,
      }));
      const busyIndex = busy === null ? null : ordered.findIndex((o) => o.label === busy);
      actions = (
        <div className="flex flex-col gap-2">
          <DecisionChoices
            choices={choiceItems}
            busy={busyIndex !== null && busyIndex >= 0 ? busyIndex : null}
            disabled={busy !== null}
            onChoose={(_choice, index) => {
              const option = ordered[index];
              if (option) void decide(option.label, answer(option.label));
            }}
          />
          <OwnWords
            draft={d.key}
            disabled={busy !== null}
            onSend={(text) => void decide("words", { kind: "answer", text })}
          />
        </div>
      );
      break;
    }
    case "approval": {
      const e = d.pending.explain;
      const options = d.pending.options.map((o) => ({
        ...o,
        label: aldoApprovalLabel(o.decision, o.label),
      }));
      // The answer Aldo recommends goes first, filled as primary and marked with its badge.
      const suggested = e ? recommendedOption(options, e.recommended) : undefined;
      const ordered = suggested ? [suggested, ...options.filter((o) => o !== suggested)] : options;
      const primaryOption = suggested ?? options[0];
      headline = e ? approvalHeadline(e.what) : d.pending.summary;
      body = e ? (
        <ApprovalWords explain={e} detail={d.pending.detail} kind={d.pending.requestKind} />
      ) : d.pending.detail ? (
        <div className={cn(INSET, "flex flex-col gap-2")}>
          <Quoted lines={4} className="whitespace-pre-wrap font-mono text-[12.5px] leading-5">
            {d.pending.detail}
          </Quoted>
        </div>
      ) : null;
      const choiceItems: DecisionChoiceItem[] = ordered.map((o) => ({
        key: o.decision,
        label: o.label,
        primary: o === primaryOption,
        badge: o === suggested ? "Recommended" : null,
        dataChoice: o.decision,
      }));
      const busyIndex = busy === null ? null : ordered.findIndex((o) => o.decision === busy);
      actions = (
        <DecisionChoices
          choices={choiceItems}
          busy={busyIndex !== null && busyIndex >= 0 ? busyIndex : null}
          disabled={busy !== null}
          onChoose={(_choice, index) => {
            const option = ordered[index];
            if (option) {
              void decide(option.decision, {
                kind: "decision",
                decision: option.decision,
                label: option.label,
              });
            }
          }}
        />
      );
      break;
    }
    case "handoff":
      headline = d.pending.summary || "It needs you in its browser";
      actions = (
        <HandoffActions
          requestId={d.pending.requestId}
          target={d.conversation.thread}
          onActed={acted}
        />
      );
      break;
    case "plan": {
      // A plan that opens on its title is headed by it, as in its thread (ProposedPlanCard).
      const title = /^ {0,3}#{1,6}\s/.test(d.plan.text) ? proposedPlanTitle(d.plan.text) : null;
      headline = title ?? "Has a plan for you to approve";
      body = (
        <div className={cn(INSET, "flex flex-col gap-2")}>
          <p className="text-sm text-foreground/80 leading-6">
            {plainCardText(
              stripDisplayedPlanMarkdown(d.plan.text)
                .replace(/^#+ .*\n?/, "")
                .trim()
                .split("\n\n")[0] ?? "",
            ).slice(0, 240)}
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              aria-expanded={planOpen}
              className={cn(
                FOCUS,
                "-mx-2 inline-flex min-h-10 sm:min-h-8 pointer-coarse:min-h-11 w-fit items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-foreground/80 transition-colors hover:bg-foreground/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]",
              )}
              onClick={() => setPlanOpen((on) => !on)}
            >
              View plan
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3.5 transition-transform", planOpen && "rotate-180")}
                strokeWidth={1.75}
              />
            </button>
            {planOpen ? (
              <AgentMarkdown text={title ? stripDisplayedPlanMarkdown(d.plan.text) : d.plan.text} />
            ) : null}
          </div>
        </div>
      );
      actions = (
        <div className="flex flex-col gap-2">
          <DecisionChoices
            choices={[
              {
                key: "plan",
                label: "Approve the plan",
                detail: "Start carrying out this plan",
                primary: true,
                dataChoice: "approve",
              },
            ]}
            busy={busy === "plan" ? 0 : null}
            disabled={busy !== null}
            onChoose={() => void decide("plan", { kind: "plan" })}
          />
          <OwnWords
            draft={d.key}
            disabled={busy !== null}
            ask="Request changes"
            detail="Tell the agent what to revise"
            placeholder="What should change?"
            onSend={(changes) => void decide("changes", { kind: "plan", changes })}
          />
        </div>
      );
      break;
    }
    case "merge": {
      const pr = d.pullRequest;
      headline = `Merge “${pr.title}”?`;
      body = pr.held ? (
        <p className="text-[14px] text-muted-foreground leading-5 dark:text-foreground/70">
          Held for your merge.{" "}
          <button
            type="button"
            className={cn(
              FOCUS,
              "inline-flex min-h-11 items-center rounded-sm px-1 font-medium text-foreground/80 underline decoration-foreground/25 underline-offset-4 hover:text-foreground hover:decoration-foreground/60",
            )}
            disabled={busy !== null}
            onClick={async () => {
              if (sending.current) return;
              sending.current = true;
              setBusy("hold");
              setError(null);
              const accepted = await setAldoMergeHold(pr, false);
              sending.current = false;
              setBusy(null);
              if (!accepted) setError("Couldn't release the merge hold. Try again.");
            }}
          >
            Let Aldo merge it
          </button>
        </p>
      ) : null;
      actions = (
        <div className="grid grid-cols-2 gap-2">
          <a
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className={cn(
              "inline-flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold text-[15px] leading-5 transition-[background-color,transform,opacity] duration-150",
              FOCUS,
              CHOICE_SECONDARY,
            )}
          >
            View changes
            <ArrowUpRightIcon className="-me-1 size-4" strokeWidth={1.75} />
          </a>
          <ActionButton
            primary
            busy={busy === "merge"}
            disabled={busy !== null}
            onClick={() => void decide("merge", { kind: "merge" })}
          >
            Merge
          </ActionButton>
        </div>
      );
      break;
    }
    case "failed": {
      const c = d.conversation;
      const reason = c.progress?.execution === "failed" ? c.progress.detail : c.summary;
      const writtenSummary = failure?.summary;
      const cutoff = [reason, c.summary, writtenSummary].find((text) =>
        /cut off before it finished|your model went silent/i.test(text ?? ""),
      );
      const summary = cutoff
        ? /machine restarted/i.test(cutoff)
          ? "Aldo’s computer restarted before this attempt finished."
          : /machine was paused/i.test(cutoff)
            ? "Aldo’s computer paused and lost its connection before this attempt finished."
            : "Aldo stopped getting a response before this attempt finished."
        : plainCardText(
            writtenSummary && !/^I couldn[’']t finish this attempt[.!]/i.test(writtenSummary)
              ? writtenSummary
              : reason || "",
          );
      headline = c.title || c.progress?.label || "Couldn’t finish";
      body = (
        <p className="text-sm text-muted-foreground leading-5">
          {summary || "I couldn’t finish this attempt."} Your conversation and files saved so far
          are still in this task. Retry asks Aldo to pick up where it stopped.
        </p>
      );
      actions = (
        <ActionButton
          primary
          className="self-start px-5"
          busy={busy === "continue"}
          disabled={busy !== null}
          onClick={() => void decide("continue", { kind: "continue" })}
        >
          Retry
        </ActionButton>
      );
      break;
    }
  }

  return (
    <CardFrame {...frame} headline={plainCardText(headline)} headlineNode={headlineNode}>
      {refreshed ? (
        <p role="status" className="text-sm text-muted-foreground">
          This request changed. Review it before choosing.
        </p>
      ) : null}
      {body}
      {error ? (
        <p role="alert" className="break-words text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {busy ? (
        <p role="status" className="text-sm text-muted-foreground">
          Sending…
        </p>
      ) : null}
      {actions}
    </CardFrame>
  );
}

/** A card's frame: what asks and since when (a tap, or ↗, opens its thread), what it asks, then the rest. */
function CardFrame(props: {
  readonly decision: AldoDecision;
  readonly who: string;
  readonly when: string;
  readonly showContext?: boolean | undefined;
  readonly headline: string;
  /** The headline as shown, where it isn't plain text. */
  readonly headlineNode?: ReactNode;
  readonly cardRef: RefObject<HTMLElement | null>;
  readonly open: boolean;
  readonly onOpen: () => void;
  readonly children: ReactNode;
}) {
  const d = props.decision;
  const surface = cn(
    SURFACE,
    d.kind === "failed" &&
      "rounded-2xl border-destructive/30 bg-destructive/[0.04] dark:border-destructive/35 dark:bg-destructive/[0.08]",
  );
  const openThread = useContext(AldoOpenContext);
  const arrive = useAldoArrive();
  const thread = decisionThread(d);
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // Only the card itself: its buttons and fields keep their own keys.
    if (event.target !== event.currentTarget || event.key !== "Enter") return;
    event.preventDefault();
    // A line unfolds into its card; an open card opens its thread.
    if (!props.open) props.onOpen();
    else if (thread && openThread) openThread(thread, event.currentTarget);
  };
  const who = (
    <>
      <span className="truncate">{props.who}</span>
      <span aria-hidden>·</span>
      <span className="shrink-0 tabular-nums">{props.when}</span>
    </>
  );
  const shared = {
    ref: props.cardRef,
    ...arrive,
    tabIndex: -1,
    "aria-label": props.headline,
    "data-aldo-decision": d.key,
    ...(thread
      ? { "data-aldo-decision-thread": `${thread.environmentId}:${thread.threadId}` }
      : {}),
    onKeyDown,
  };
  if (!props.open)
    return (
      <article {...shared} className={cn(surface, FOCUS, "flex items-center overflow-hidden pe-2")}>
        <button
          type="button"
          className={cn(
            FOCUS,
            "flex min-h-13 min-w-0 flex-1 items-center gap-3 rounded-[20px] px-4 py-2.5 text-left transition-colors hover:bg-foreground/[0.025]",
          )}
          aria-expanded={false}
          onClick={props.onOpen}
        >
          <DecisionIcon decision={d} plain />
          <span className="min-w-0 flex-1 truncate font-medium text-[14px] leading-5">
            {props.headlineNode ?? props.headline}
          </span>
          <span className="flex min-w-0 max-w-[40%] shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground max-sm:hidden">
            {who}
          </span>
          <ChevronDownIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
            strokeWidth={1.75}
          />
        </button>
        <DismissChatDecision decision={chatDecisionOf(d)} title={props.who} />
      </article>
    );
  return (
    <article {...shared} className={cn(surface, FOCUS, "flex w-full flex-col gap-3 p-4")}>
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1 pt-0.5">
          {d.kind === "failed" ? (
            <p className="mb-1 flex min-w-0 items-center gap-1.5 font-medium text-[12px] leading-4 text-destructive-foreground">
              <span>Stopped</span>
              {props.when ? (
                <>
                  <span aria-hidden className="text-muted-foreground">
                    ·
                  </span>
                  <span className="shrink-0 font-normal tabular-nums text-muted-foreground">
                    {props.when}
                  </span>
                </>
              ) : null}
            </p>
          ) : props.showContext && props.who && props.who !== props.headline ? (
            <p className="mb-1 flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
              {who}
            </p>
          ) : null}
          <h4 className="text-balance font-semibold text-[16px] leading-[22px] tracking-[-0.01em]">
            {props.headlineNode ?? props.headline}
          </h4>
        </div>
        <div className="-me-1.5 -mt-1 flex shrink-0 items-center">
          <DismissChatDecision decision={chatDecisionOf(d)} title={props.who} />
          {thread ? (
            <ThreadLink
              target={thread}
              className={cn(ICON_BUTTON, "text-foreground/65 hover:text-foreground")}
              label="Open task"
            >
              <ArrowUpRightIcon className="size-4" strokeWidth={1.75} />
            </ThreadLink>
          ) : null}
        </div>
      </header>
      {props.children}
    </article>
  );
}

/**
 * A thread whose computer went to sleep mid-turn, as a card at its state time:
 * one short line and Continue.
 */
export function PausedCard(props: {
  readonly home: AldoHome;
  readonly conversation: AldoHomeConversation;
  readonly now: number;
}) {
  const c = props.conversation;
  const view = threadCardOf(props.home, c, props.now);
  const stalled = stalledOf(props.home, c, props.now);
  const arrive = useAldoArrive();
  return (
    <article
      {...arrive}
      className={cn(
        SURFACE,
        "border-warning/40 bg-warning-surface flex w-full flex-col gap-2.5 p-4",
      )}
      data-aldo-paused={c.ref}
      aria-label={`${view.status}: ${c.title}`}
    >
      <div className="flex items-start gap-2">
        <MoonIcon
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-warning-foreground"
          strokeWidth={1.75}
        />
        <h4 className="min-w-0 flex-1 line-clamp-2 break-words font-semibold text-[15px] leading-5">
          {c.title}
        </h4>
        <div className="-me-1.5 -mt-1 flex shrink-0 items-center">
          <DismissChatDecision decision={c.chatDecision} title={c.title} />
          <ThreadLink target={c.thread} className={ICON_BUTTON} label="Open task">
            <ArrowUpRightIcon className="size-4" strokeWidth={1.75} />
          </ThreadLink>
        </div>
      </div>
      <ContinueButton conversation={c} blocked={stalled?.blocked} />
    </article>
  );
}

/** What only the user can get past in an agent's browser, with its card's own buttons. */
function HandoffActions(props: {
  readonly requestId: string;
  readonly target: AldoHomeConversation["thread"];
  readonly onActed: () => void;
}) {
  const handoff = useAldoHomeFeed((s) => s.home?.handoffs?.find((h) => h.id === props.requestId));
  if (!handoff)
    return (
      <ThreadLink target={props.target} className={SECONDARY}>
        Open browser request
      </ThreadLink>
    );
  return (
    <div className="flex flex-col gap-2.5">
      <AldoHandoffActions handoff={handoff} onActed={props.onActed} pills />
    </div>
  );
}
