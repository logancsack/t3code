import { boardFor, needsYouKind, queuedComputer } from "./home.logic";
import type { AldoHome, AldoHomeConversation, AldoHomeTarget } from "./homeApi";

const RECENT_DONE_MS = 15 * 60_000;
const MAX_STRIP_ITEMS = 8;

export type ActiveTaskTone = "live" | "warn" | "done" | "bad" | "quiet";

export interface ActiveTaskStripItem {
  readonly ref: string;
  readonly thread: AldoHomeTarget;
  readonly title: string;
  readonly status: string;
  readonly tone: ActiveTaskTone;
}

function titleOf(c: AldoHomeConversation): string {
  const clean = c.title.trim();
  return clean || "Untitled task";
}

/**
 * Items for the compact active-tasks strip under Chat's header.
 * Returns [] when nothing is working or waiting so idle/fresh Chat stays quiet.
 */
export function activeTaskStripItems(
  home: Pick<AldoHome, "conversations">,
  now: number,
): ReadonlyArray<ActiveTaskStripItem> {
  const board = boardFor(home.conversations, now);
  if (board.needsYou.length === 0 && board.working.length === 0 && board.waiting.length === 0) {
    return [];
  }

  const items: ActiveTaskStripItem[] = [];
  const seen = new Set<string>();
  const push = (c: AldoHomeConversation, status: string, tone: ActiveTaskTone) => {
    if (seen.has(c.ref) || items.length >= MAX_STRIP_ITEMS) return;
    seen.add(c.ref);
    items.push({
      ref: c.ref,
      thread: c.thread,
      title: titleOf(c),
      status,
      tone,
    });
  };

  for (const c of board.needsYou) {
    const kind = needsYouKind(c);
    if (kind === "failed") push(c, "Stopped", "bad");
    else if (kind === "paused") push(c, "Paused", "warn");
    else push(c, "Needs you", "warn");
  }
  for (const c of board.working) {
    push(c, c.state === "starting" ? "Starting" : "Working", "live");
  }
  for (const c of board.waiting) {
    push(c, queuedComputer(c) ? "Queued" : "Waiting", "quiet");
  }
  for (const c of board.done) {
    if (c.state !== "done") continue;
    const at = Date.parse(c.stateAt ?? c.at);
    if (!Number.isFinite(at) || now - at > RECENT_DONE_MS) continue;
    push(c, "Done", "done");
  }

  return items;
}
