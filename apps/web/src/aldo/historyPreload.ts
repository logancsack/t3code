// The HTML can start this read while the app downloads. Only the normal Home
// history loader consumes it, applies messages and settles pending sends.
declare global {
  interface Window {
    __aldoHistoryPreload?: { who: string; result: Promise<unknown | null> };
  }
}

/** Self-contained because the Aldo build inlines this function before its entry script. */
export function preloadAldoHistory(): void {
  const url = new URL(location.href);
  const who = /(?:^|;\s*)aldo-who=([0-9a-f]{32})(?:;|$)/.exec(document.cookie)?.[1];
  if (
    !who ||
    url.pathname !== "/" ||
    url.searchParams.get("aldoDemo") === "1" ||
    url.searchParams.get("aldoReplay") === "1"
  ) {
    delete window.__aldoHistoryPreload;
    return;
  }
  if (window.__aldoHistoryPreload?.who === who) return;
  const pending = {
    who,
    result: Promise.resolve<unknown | null>(null),
  };
  window.__aldoHistoryPreload = pending;
  pending.result = fetch("/api/assistant/history?limit=50&calls=preview", {
    credentials: "same-origin",
    signal: AbortSignal.timeout(10_000),
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((body: unknown) => {
      const current = /(?:^|;\s*)aldo-who=([0-9a-f]{32})(?:;|$)/.exec(document.cookie)?.[1];
      if (
        current === who &&
        body &&
        typeof body === "object" &&
        "messages" in body &&
        Array.isArray(body.messages) &&
        "calls" in body &&
        body.calls === true
      )
        return body;
      if (window.__aldoHistoryPreload === pending) delete window.__aldoHistoryPreload;
      return null;
    })
    .catch(() => {
      if (window.__aldoHistoryPreload === pending) delete window.__aldoHistoryPreload;
      return null;
    });
}

/** A single consumer, under the account that asked. A failed early read uses the normal API path. */
export function takePreloadedAldoHistory(): Promise<unknown | null> | null {
  if (typeof window === "undefined") return null;
  const pending = window.__aldoHistoryPreload;
  delete window.__aldoHistoryPreload;
  const who = /(?:^|;\s*)aldo-who=([0-9a-f]{32})(?:;|$)/.exec(document.cookie)?.[1];
  if (!who || pending?.who !== who) return null;
  return pending.result.then((body) => {
    const current = /(?:^|;\s*)aldo-who=([0-9a-f]{32})(?:;|$)/.exec(document.cookie)?.[1];
    return current === who ? body : null;
  });
}
