// Load likely destinations while the page is quiet. Thread code follows a link's
// navigation intent, so opening Home does not compile the editor while someone types.
import type { AppRouter } from "../router";
import { loadThreadRouteView } from "../threadRoutes";
import { isAldoCloud } from "./api";
import { warmDeferred } from "./deferred";
import { isThreadPath } from "./layers";

type RouteId = keyof AppRouter["routesById"];
interface NetworkInformationLike {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

let prefetching = false;
let optionalImports = 0;
let appRouter: AppRouter | null = null;
const RELOADED_AT = "aldo:reloaded-for-code";
const RELOAD_AGAIN_AFTER_MS = 60_000;
const QUIET_MS = 1_500;

function reloadForMissingCode(event: Event): void {
  if (((prefetching || optionalImports > 0) && !appRouter?.state.isLoading) || !navigator.onLine)
    return;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT) ?? 0) < RELOAD_AGAIN_AFTER_MS)
      return;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
}

/** Optional wording can fail in place; a navigation still recovers missing release chunks. */
export async function loadAldoOptionalCode<T>(load: () => Promise<T>): Promise<T> {
  optionalImports++;
  try {
    return await load();
  } finally {
    optionalImports--;
  }
}

export function installAldoChunkPrefetch(router: AppRouter): () => void {
  appRouter = router;
  if (isAldoCloud) window.addEventListener("vite:preloadError", reloadForMissingCode);
  const connection = (navigator as { connection?: NetworkInformationLike }).connection;
  if (connection?.saveData || connection?.effectiveType?.endsWith("2g"))
    return () => window.removeEventListener("vite:preloadError", reloadForMissingCode);

  const route = (id: RouteId) => () => {
    const match = router.routesById[id];
    return match ? router.loadRouteChunk(match) : undefined;
  };
  const thread = [
    route("/_chat"),
    loadThreadRouteView,
    route("/_chat/$environmentId/$threadId"),
    route("/_chat/draft/$draftId"),
  ];
  const pending: Array<() => unknown> = [];
  let threadWanted = false;
  let usedAt = 0;
  let timer: number | undefined;
  let idle: number | undefined;
  let running = false;
  let stopped = false;

  const schedule = (delay = 0) => {
    if (stopped || running || pending.length === 0) return;
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    idle = undefined;
    timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function")
        idle = window.requestIdleCallback(() => void next(), { timeout: 5_000 });
      else void next();
    }, delay);
  };
  const next = async () => {
    idle = undefined;
    if (stopped || running || document.visibilityState === "hidden") return;
    const wait = QUIET_MS - (Date.now() - usedAt);
    // An idle callback's timeout is permission to check again, never to interrupt input.
    if (wait > 0) return schedule(wait);
    const load = pending.shift();
    if (!load) return;
    running = prefetching = true;
    try {
      await load();
    } catch {
      // The destination reports failures if the person opens it.
    } finally {
      running = prefetching = false;
      schedule();
    }
  };
  const used = () => {
    usedAt = Date.now();
    schedule(QUIET_MS);
  };
  const visible = () => {
    if (document.visibilityState === "visible") schedule();
  };
  const intent = (event: Event) => {
    if (threadWanted || !(event.target instanceof Element)) return;
    const row = event.target.closest("[data-sidebar-row], [data-aldo-open-thread]");
    const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!row) {
      if (!anchor) return;
      try {
        const url = new URL(anchor.href, location.href);
        if (url.origin !== location.origin || !isThreadPath(url.pathname)) return;
      } catch {
        return;
      }
    }
    threadWanted = true;
    pending.unshift(...thread);
    schedule();
  };
  for (const type of ["keydown", "input", "wheel", "touchmove"])
    window.addEventListener(type, used, { capture: true, passive: true });
  document.addEventListener("visibilitychange", visible);
  document.addEventListener("pointerover", intent, true);
  document.addEventListener("focusin", intent, true);
  document.addEventListener("pointerdown", intent, true);

  const unsubscribe = router.subscribe("onResolved", () => {
    unsubscribe();
    // In cloud mode these hosts load when opened. Warming them after removing the
    // thread warmup would move their work into Home's startup and first keystrokes.
    if (isAldoCloud) return;
    pending.push(
      ...(!threadWanted ? thread : []),
      route("/_chat/"),
      () => import("../components/files/ProjectFilePicker"),
      () => import("../components/search/ProjectContentSearchDialog"),
      ...warmDeferred(),
      route("/_chat/settings"),
      route("/_chat/settings/general"),
      () => import("../components/settings/SettingsSidebarNav"),
    );
    schedule(2_000);
  });
  return () => {
    stopped = true;
    unsubscribe();
    clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    for (const type of ["keydown", "input", "wheel", "touchmove"])
      window.removeEventListener(type, used, true);
    document.removeEventListener("visibilitychange", visible);
    document.removeEventListener("pointerover", intent, true);
    document.removeEventListener("focusin", intent, true);
    document.removeEventListener("pointerdown", intent, true);
    window.removeEventListener("vite:preloadError", reloadForMissingCode);
  };
}
