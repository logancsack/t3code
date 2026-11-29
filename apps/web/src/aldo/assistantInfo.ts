// Whether this Aldo has the assistant, and the images and files its written
// messages take: asked once per page and kept once answered. A request that
// fails isn't an answer, so it's forgotten and asked again, waiting longer
// each time: a phone waking offline, or Aldo restarting, never reads as an
// Aldo without the assistant for the rest of the page's life.

import { aldoAssistantInfo } from "./assistantApi";

export type AldoAssistantInfo = Awaited<ReturnType<typeof aldoAssistantInfo>>;

const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 30_000;

let asking: Promise<AldoAssistantInfo> | null = null;
let known: AldoAssistantInfo | null = null;

/** The answer, once there's been one: a screen that opens again doesn't wait a frame for it. */
export function knownAldoAssistantInfo(): AldoAssistantInfo | null {
  return known;
}

/**
 * Calls `onInfo` with the answer, asking until there is one; whoever asks at
 * the same time shares one request. Returns what stops waiting.
 */
export function watchAldoAssistantInfo(onInfo: (info: AldoAssistantInfo) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_RETRY_MS;
  const ask = () => {
    asking ??= aldoAssistantInfo().then(
      (info) => {
        known = info;
        return info;
      },
      (error: unknown) => {
        asking = null;
        throw error;
      },
    );
    asking.then(
      (info) => {
        if (!stopped) onInfo(info);
      },
      () => {
        if (stopped) return;
        timer = setTimeout(ask, wait);
        wait = Math.min(wait * 2, LONGEST_RETRY_MS);
      },
    );
  };
  ask();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Forgets the answer, for tests. */
export function resetAldoAssistantInfo(): void {
  asking = null;
  known = null;
}
