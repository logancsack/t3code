// Simple mode's decisions (simpleMode.ts, AldoSimpleRail.tsx), pure so they're
// tested on their own: whether it's on, where its rail shows, which of its
// places the page is on, and what its Needs-you place lists.

import {
  type AldoApproval,
  type AldoHome,
  type AldoHomeConversation,
  type AldoPayment,
} from "./homeApi";
import { aldoDecisions, putAway, threadDecisionKey, type AldoDecision } from "./decisions.logic";
import { boardFor, sameTarget } from "./home.logic";
import { needsYouNow } from "./needsYou.logic";
import { parseAldoPlans, type AldoPlan } from "./plans.logic";
import { waitingPayments } from "./payments.logic";
import { aldoSimpleByDefault, type AldoInterest } from "./onboarding.logic";

/** The three places on simple mode's rail, each a view of the home screen. */
export type AldoSimplePlace = "aldo" | "needs" | "library";

export const ALDO_SIMPLE_PLACES: ReadonlyArray<{
  readonly place: AldoSimplePlace;
  readonly label: string;
}> = [
  { place: "aldo", label: "Chat" },
  { place: "needs", label: "Needs you" },
  { place: "library", label: "Library" },
];

/**
 * Kept per device as "on" or "off" once the user sets it. Until they have
 * (nothing kept, or private mode), it follows the welcome's answer: on for
 * one without code, off for code and for an account that was never asked.
 */
export function simpleModeFrom(
  stored: string | null | undefined,
  interests: ReadonlyArray<AldoInterest> | null = null,
): boolean {
  if (stored === "on") return true;
  if (stored === "off") return false;
  return aldoSimpleByDefault(interests);
}

/**
 * The rail stands in for the sidebar in Aldo when it's on, except in settings,
 * which lists its own pages there, and on an Aldo without the assistant, where
 * there's no Aldo to talk to (it shows until that's known, so it doesn't flash in).
 */
export function simpleRailShows(input: {
  readonly cloud: boolean;
  readonly on: boolean;
  readonly settings: boolean;
  /** Whether this Aldo has the assistant; null until it's known. */
  readonly assistant: boolean | null;
}): boolean {
  return input.cloud && input.on && !input.settings && input.assistant !== false;
}

/** The standalone Library stays selected when switching from the full sidebar. */
export function currentSimplePlace(
  pathname: string,
  place: AldoSimplePlace,
): AldoSimplePlace | null {
  if (pathname === "/library") return "library";
  return pathname === "/" ? place : null;
}

/** Whether the home screen shows Aldo's conversation: always, but for simple mode's other places. */
export function homeShowsConversation(input: {
  readonly simple: boolean;
  readonly place: AldoSimplePlace;
}): boolean {
  return !input.simple || input.place === "aldo";
}

export interface AldoSimpleNeedsYou {
  /** Payments waiting on the user's approval in Link, the one that stops waiting soonest first. */
  readonly payments: ReadonlyArray<AldoPayment>;
  /** Threads waiting on the user, waited longest first, without the ones they put away. */
  readonly conversations: ReadonlyArray<AldoHomeConversation>;
  /** Pull requests ready to merge that no thread above already asks about. */
  readonly merges: ReadonlyArray<Extract<AldoDecision, { kind: "merge" }>>;
  /** Aldo's approvals: the waiting ones that count, and those just decided or being sent. */
  readonly approvals: ReadonlyArray<AldoApproval>;
  /** Plans waiting for the user's Start. */
  readonly plans: ReadonlyArray<AldoPlan>;
}

/**
 * What the Needs-you place lists: exactly what aldoWaitingCount counts
 * (needsYou.logic.ts needsYouNow), so its number matches its list: payments
 * waiting on the user in Link, Aldo's approvals, the threads that wait, plans
 * to start and the pull requests ready to merge, but not what they hid, put
 * off or dismissed.
 */
export function simpleNeedsYou(home: AldoHome, now: number): AldoSimpleNeedsYou {
  const counted = needsYouNow(home, now);
  const keys = new Set(counted.map((item) => item.key));
  return {
    payments: waitingPayments(home, now).filter((p) => keys.has(`payment:${p.id}`)),
    // By what it asks itself (its own decision, a pause, a computer request), not by a card,
    // payment or pull request for its thread: those are listed in their own sections.
    conversations: boardFor(home.conversations, now).needsYou.filter((c) => {
      if (putAway(c, now)) return false;
      const own = threadDecisionKey(c);
      return counted.some(
        (item) =>
          item.key === own ||
          item.key === `paused:${c.ref}` ||
          (item.key.startsWith("computer:") && !!item.thread && sameTarget(item.thread, c.thread)),
      );
    }),
    merges: aldoDecisions(home, now).filter(
      (d): d is Extract<AldoDecision, { kind: "merge" }> => d.kind === "merge" && keys.has(d.key),
    ),
    approvals: (home.approvals ?? []).filter(
      (a) => a.status !== "pending" || keys.has(`aldo:${a.id}`),
    ),
    plans: parseAldoPlans(home.plans).filter((p) => keys.has(`home-plan:${p.id}`)),
  };
}
