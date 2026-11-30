import { AldoFrame } from "./AldoFrame";
// Simple mode's places besides Aldo's conversation (AldoHome.tsx shows them,
// AldoSimpleRail.tsx goes to them). Needs you is what waits on the user, each
// answered in place as on the board: Aldo's approvals, then threads, then pull
// requests ready to merge. The Library is everything the user's agents
// shared. Asking Aldo from either (Ask Aldo, or "/") goes to Aldo's place,
// where its composer is.

import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Button } from "../components/ui/button";
import { SidebarInset } from "../components/ui/sidebar";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "~/lib/utils";
import { ApprovalsSection } from "./AldoApprovals";
import { AldoMobileAccountButton } from "./AldoAccountMenu";
import { AldoPlanCard } from "./AldoPlanCard";
import { AldoComputerRequest } from "./AldoComputerRequest";
import { confirmQuickChoice, DecisionIcon, quickChoice } from "./AldoBrief";
import { HealthStrip, Section } from "./AldoHomeBoard";
import { ThreadLink } from "./AldoHomeInbox";
import { DecisionCard, PausedCard } from "./AldoUpNext";
import { AldoHandedToYou } from "./AldoHandedToYou";
import { AldoSharedFiles } from "./AldoLibrary";
import { AldoPaymentWaiting } from "./AldoPaymentCard";
import { waitingApprovals } from "./approvals.logic";
import { seedAldoComposer, useAldoAssistant } from "./assistantSession";
import { type AldoHome } from "./homeApi";
import { decideAldo } from "./decide";
import { aldoDecisions, decisionAsk, decisionTitle, type AldoDecision } from "./decisions.logic";
import { refreshAldoHome } from "./homeFeed";
import { aldoWaitingCount, computerRequests, needsYouNow } from "./needsYou.logic";
import { isPausedMidTurn, type healthIssues } from "./home.logic";
import { setAldoSimplePlace } from "./simpleMode";
import { simpleNeedsYou } from "./simpleMode.logic";
import { startAldoWalkthrough } from "./walkthrough";
import { FOCUS, SURFACE } from "./surface";

function inField(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return (
    element.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(element.tagName) ||
    element.closest("[role=dialog]") !== null
  );
}

/** Words seeded for Aldo's composer (Ask Aldo, "/") take the user to it. */
function useAskingGoesToAldo(): void {
  useEffect(
    () =>
      useAldoAssistant.subscribe((state) => {
        if (state.unsent !== null) setAldoSimplePlace("aldo");
      }),
    [],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || inField(event.target)) return;
      if (event.key !== "/") return;
      event.preventDefault();
      seedAldoComposer("");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function PlacePage(props: {
  readonly title: string;
  readonly count?: number;
  /** On a phone, the places as tabs, at the foot. */
  readonly tabs: ReactNode;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  useAskingGoesToAldo();
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none bg-background text-foreground">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          className={cn(
            "mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pt-3 sm:px-5 sm:pt-6",
            props.tabs ? "pb-6" : "pb-[max(2rem,env(safe-area-inset-bottom))]",
          )}
        >
          <header className="flex min-h-11 flex-wrap items-center gap-2">
            <h1 className="font-semibold text-lg leading-10">
              {props.title}
              {props.count ? (
                <span className="ms-2 font-normal text-muted-foreground text-sm">
                  {props.count}
                </span>
              ) : null}
            </h1>
            {props.tabs ? <AldoMobileAccountButton className="ms-auto -me-1.5 md:hidden" /> : null}
            {props.action ? (
              <span className={props.tabs ? "w-full" : "ms-auto"}>{props.action}</span>
            ) : null}
          </header>
          {props.children}
        </div>
      </div>
      {props.tabs ? (
        <div className="shrink-0 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {props.tabs}
        </div>
      ) : null}
    </SidebarInset>
  );
}

export function AldoSimpleNeedsYou(props: {
  readonly home: AldoHome | null;
  /** Whether this Aldo has the home read; null until it's known. */
  readonly supported: boolean | null;
  /** Why the last read failed, if it did. */
  readonly error: string | null;
  readonly now: number;
  readonly tabs: ReactNode;
  readonly issues: ReturnType<typeof healthIssues>;
  readonly assistant: boolean;
}) {
  const { home, now } = props;
  const list = useMemo(() => (home ? simpleNeedsYou(home, now) : null), [home, now]);
  const allDecisions = useMemo(() => (home ? aldoDecisions(home, now) : []), [home, now]);
  const decisions = useMemo(() => {
    if (!home) return [];
    const keys = new Set(needsYouNow(home, now).map((item) => item.key));
    return allDecisions.filter((d) => keys.has(d.key));
  }, [allDecisions, home, now]);
  const decisionByConversation = useMemo(() => {
    const map = new Map<string, AldoDecision>();
    for (const d of allDecisions) {
      if ("conversation" in d && !map.has(d.conversation.ref)) map.set(d.conversation.ref, d);
    }
    return map;
  }, [allDecisions]);
  const computerByConversation = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computerRequests>[number][]>();
    if (!home) return map;
    for (const req of computerRequests(home)) {
      const list = map.get(req.conversation.ref);
      if (list) list.push(req);
      else map.set(req.conversation.ref, [req]);
    }
    return map;
  }, [home]);
  const refresh = () => void refreshAldoHome();
  const nothing =
    list !== null &&
    list.payments.length === 0 &&
    list.conversations.length === 0 &&
    list.merges.length === 0 &&
    list.plans.length === 0 &&
    waitingApprovals(list.approvals).length === 0;
  return (
    <PlacePage
      title="Needs you"
      count={home ? aldoWaitingCount(home, now) : 0}
      tabs={props.tabs}
      action={
        props.assistant && decisions.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            className="rounded-full"
            onClick={() => startAldoWalkthrough(decisions)}
          >
            <AldoFrame size={12} />
            Go through them with Aldo
          </Button>
        ) : null
      }
    >
      <HealthStrip issues={props.issues} />
      {props.supported === false ? (
        <p className="text-muted-foreground text-sm">
          This Aldo can't list what needs you yet. Ask Aldo instead.
        </p>
      ) : null}
      {props.error && !home ? (
        <p className="text-destructive-foreground text-sm">{props.error}</p>
      ) : null}
      {props.supported === null && !home && !props.error ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : null}
      {list && list.payments.length > 0 ? (
        <Section title="Payments" count={list.payments.length}>
          <ul className="flex flex-col gap-2">
            {list.payments.map((p) => (
              <AldoPaymentWaiting key={p.id} payment={p} now={now} />
            ))}
          </ul>
        </Section>
      ) : null}
      {list && list.approvals.length > 0 ? (
        <ApprovalsSection approvals={list.approvals} now={now} onActed={refresh} />
      ) : null}
      {list && list.plans.length > 0 ? (
        <Section title="Plans" count={list.plans.length}>
          <ul className="flex flex-col gap-2">
            {list.plans.map((plan) => (
              <li key={plan.id}>
                <AldoPlanCard plan={plan} />
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {list && home && list.conversations.length > 0 ? (
        <Section title="Threads" count={list.conversations.length}>
          <div className="flex flex-col gap-3">
            {list.conversations.flatMap<ReactNode>((c) => {
              const computerReqs = computerByConversation.get(c.ref) ?? [];
              const decision = decisionByConversation.get(c.ref);
              const cards: ReactNode[] = [];
              for (const req of computerReqs) {
                cards.push(<AldoComputerRequest key={req.key} request={req} />);
              }
              if (decision) {
                cards.push(
                  <DecisionCard
                    key={decision.key}
                    decision={decision}
                    now={now}
                    pick={null}
                    open
                    showContext
                    onOpen={() => undefined}
                  />,
                );
              }
              if (cards.length > 0) return cards;
              if (isPausedMidTurn(c))
                return [<PausedCard key={c.ref} home={home} conversation={c} now={now} />];
              return [
                <article
                  key={c.ref}
                  className={cn(SURFACE, "flex items-center justify-between gap-3 p-4")}
                >
                  <div className="min-w-0">
                    <h4 className="truncate font-semibold text-[15px] leading-5">{c.title}</h4>
                    {c.progress?.label ? (
                      <p className="mt-1 text-[13px] text-muted-foreground">{c.progress.label}</p>
                    ) : null}
                  </div>
                  <ThreadLink
                    target={c.thread}
                    className={cn(
                      FOCUS,
                      "shrink-0 rounded-xl border border-foreground/[0.18] bg-foreground/[0.025] px-3 py-1.5 font-medium text-[13px] hover:bg-foreground/[0.06] dark:border-white/[0.2] dark:bg-white/[0.04]",
                    )}
                  >
                    Open
                  </ThreadLink>
                </article>,
              ];
            })}
          </div>
        </Section>
      ) : null}
      {list && list.merges.length > 0 ? (
        <Section title="Ready to merge" count={list.merges.length}>
          <ul className="flex flex-col gap-2">
            {list.merges.map((d) => (
              <MergeRow key={d.key} decision={d} />
            ))}
          </ul>
        </Section>
      ) : null}
      {nothing ? (
        <div className="rounded-xl border border-border/60 border-dashed px-5 py-8 text-center">
          <p className="font-medium text-sm">Nothing needs you</p>
          <p className="mt-1 text-muted-foreground text-xs">
            When an agent has a question, wants your OK, or needs you on a site, it shows here, and
            you can answer it right here.
          </p>
        </div>
      ) : null}
    </PlacePage>
  );
}

function MergeRow(props: { readonly decision: Extract<AldoDecision, { kind: "merge" }> }) {
  const d = props.decision;
  const thread = d.pullRequest.thread;
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border/60 bg-card/30 p-3">
      <DecisionIcon decision={d} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-sm">{decisionTitle(d)}</p>
        <p className="truncate text-muted-foreground text-xs">
          {decisionAsk(d)}
          {thread ? (
            <>
              {" · "}
              <ThreadLink target={thread} className="hover:text-foreground hover:underline">
                {d.pullRequest.threadTitle}
              </ThreadLink>
            </>
          ) : null}
        </p>
      </div>
      <QuickButton decision={d} />
    </li>
  );
}

export function AldoSimpleLibrary(props: { readonly tabs: ReactNode }) {
  return (
    <PlacePage title="Library" tabs={props.tabs}>
      <p className="text-muted-foreground text-sm">
        Pages and files your agents shared by link, newest first, with any you pin above them. Open
        one, copy its link, or stop sharing it.
      </p>
      {/* The list lines up with the page; it's inset for settings. */}
      <div className="-mx-3 flex flex-col gap-2 sm:-mx-4">
        <AldoHandedToYou />
        <AldoSharedFiles />
      </div>
    </PlacePage>
  );
}

/** A row's one tap, if it has one (send, merge, Aldo's pick), on the row itself. */
function QuickButton(props: {
  readonly decision: AldoDecision;
  readonly suggestion?: string | null;
}) {
  const [busy, setBusy] = useState(false);
  const quick = quickChoice(props.decision, props.suggestion ?? null);
  if (!quick) return null;
  return (
    <Button
      size="sm"
      variant={quick.primary ? "default" : "outline"}
      className="shrink-0"
      disabled={busy}
      onClick={(event) => {
        event.stopPropagation();
        void (async () => {
          if (!(await confirmQuickChoice(props.decision))) return;
          setBusy(true);
          await decideAldo(props.decision, quick.choice);
          setBusy(false);
        })();
      }}
    >
      {busy ? <LoaderCircleIcon className="animate-spin" /> : quick.label}
    </Button>
  );
}
