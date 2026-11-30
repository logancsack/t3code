// The brief's groups (AldoBrief.tsx BriefCard), read against the home screen
// now: the brief was written once, in the morning, but each item shows where
// its thread stands as the page is looked at. A thing that needed the user
// and has been decided shows as done (or working, once its thread carries
// on), so the brief never asks again for what's settled. Pure, so it's tested
// on its own.

import type { AldoBrief, AldoBriefGroupItem, AldoBriefGroups } from "./assistantApi";
import { aldoDecisions, chatDecisionOf } from "./decisions.logic";
import { dueIn, sameTarget } from "./home.logic";
import type { AldoHome } from "./homeApi";
import { workstreamState, type WorkstreamState } from "./workstream.logic";

export type AldoBriefGroupKey = keyof AldoBriefGroups;

/** The groups in the order they show, each with its label and the state its items were in when it was written. */
export const BRIEF_GROUPS: ReadonlyArray<{
  readonly key: AldoBriefGroupKey;
  readonly label: string;
  readonly state: WorkstreamState;
}> = [
  { key: "needs", label: "Needs you today", state: "needs" },
  { key: "watching", label: "I'm watching", state: "working" },
  { key: "later", label: "Can wait", state: "later" },
  { key: "fyi", label: "Good to know", state: "done" },
];

/** What the brief brought up for the user to decide: its top items and what it said needs them. */
export function briefRaised(brief: AldoBrief): {
  readonly at: string;
  readonly keys: ReadonlySet<string>;
} {
  const keys = new Set(brief.top.map((item) => item.key));
  for (const item of brief.groups?.needs ?? []) if (item.key !== undefined) keys.add(item.key);
  return { at: brief.at, keys };
}

/**
 * What waits on the user now, by key, and whether they hid it from chat or put
 * it off, so it has no card there (null until the home screen's read is in).
 */
export function liveDecisionKeys(
  home: AldoHome | null,
  now: number,
): ReadonlyMap<string, boolean> | null {
  return home
    ? new Map(aldoDecisions(home, now).map((d) => [d.key, Boolean(chatDecisionOf(d)?.dismissed)]))
    : null;
}

/**
 * Where an item stands now. A decision still waiting needs the user, or is
 * put off while they've put it off or hidden it (it has no card to show); one
 * decided is where its thread is now (working on the answer, say), or done,
 * as it is once its thread asks something else. Anything else is where its
 * thread is now, or as it was written when the page doesn't have its thread.
 */
export function briefItemState(
  item: AldoBriefGroupItem,
  written: WorkstreamState,
  home: AldoHome | null,
  decisions: ReadonlyMap<string, boolean> | null,
  now: number,
): WorkstreamState {
  if (!home || !decisions) return written;
  const hidden = item.key !== undefined ? decisions.get(item.key) : undefined;
  if (hidden !== undefined) return hidden ? "later" : "needs";
  const thread = item.thread;
  const conversation = thread
    ? home.conversations.find((c) => sameTarget(c.thread, thread))
    : undefined;
  // Auto-settled finished threads in "Good to know" keep their honest completion/verification state
  // rather than flipping to "Put off" with a clock icon.
  const settledDone =
    written === "done" &&
    conversation?.state === "done" &&
    conversation.settled === true &&
    !(conversation.snoozedUntil && Date.parse(conversation.snoozedUntil) > now);
  const live = settledDone
    ? conversation.progress?.verification === "failed"
      ? "failed"
      : conversation.progress?.verification === "unverified"
        ? "reported"
        : "done"
    : conversation
      ? workstreamState(conversation, now)
      : null;
  if (item.key !== undefined) return live === null || live === "needs" ? "done" : live;
  return live ?? written;
}

/** A word after its line when it's moved on since the brief was written, or when what can wait is back. */
export function briefItemNote(
  item: AldoBriefGroupItem,
  written: WorkstreamState,
  state: WorkstreamState,
  now: number,
): string | null {
  if (state === "later" && item.until && Date.parse(item.until) > now)
    return `back ${dueIn(item.until, now)}`;
  if (state === "failed") return "verification failed";
  if (state === "reported") return "reported complete, not checked";
  if (state === written) return null;
  if (state === "done") return "done";
  if (state === "working") return "working on it";
  if (state === "needs") return "needs you";
  return "put off";
}

/**
 * Reconciles a morning brief's cached headline against live home decisions:
 * once every item in `groups.needs` has been decided or put off, stop saying
 * "One thing needs you today." while the header says "All caught up".
 */
export function briefHeadline(
  brief: Pick<AldoBrief, "headline" | "groups">,
  home: AldoHome | null,
  now: number,
): string | undefined {
  if (!brief.headline || !brief.groups || !home || brief.groups.needs.length === 0) {
    return brief.headline;
  }
  const liveKeys = liveDecisionKeys(home, now);
  const openNeeds = brief.groups.needs.filter(
    (item) => briefItemState(item, "needs", home, liveKeys, now) === "needs",
  ).length;
  if (openNeeds > 0) return brief.headline;
  // Don't declare "Nothing needs you right now." when another live non-dismissed decision is waiting.
  if ([...(liveKeys?.values() ?? [])].some((dismissed) => !dismissed)) return brief.headline;
  return brief.headline.replace(
    /(?:(?:One|Two|Three|Four|Five|Six|Seven|Eight|Nine|\d+)\s+(?:of your \d+\s+)?things?)\s+needs?\s+you(?:\s+(?:today|right now))?\.?/i,
    "Nothing needs you right now.",
  );
}
