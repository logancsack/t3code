// The live step of a thread whose machine this page is connected to, for its
// card and its drop-down row (liveWork.logic.ts). T3's shell of the thread says
// whether a run is under way and since when, and on Aldo's machines what it's
// doing now (`liveWork`: thinking, writing, or a tool call, worded as the
// thread's timeline words it) and its plan's step. A machine whose T3 doesn't
// report that gives no words, only that it's working. Nothing here wakes a
// machine or opens a thread: a machine this page isn't connected to has no live
// step, nor one whose shell is only what it last kept (cached, or catching up
// after the connection dropped), and the card says what Aldo's read has.

import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useEffect, useMemo, useState } from "react";

import { useThreadShell } from "../state/entities";
import { environmentShell } from "../state/shell";
import type { AldoHomeTarget } from "./homeApi";
import { useAldoGpuRender } from "./liveFrames";
import type { AldoLiveWork } from "./liveWork.logic";
import { readShellWork } from "./liveWorkShell";
import { loadAldoOptionalCode } from "./chunkPrefetch";

/** What a thread is doing now, live, with its render on the GPU computer; null when this page has no live word of it. */
export function useAldoLiveWork(target: AldoHomeTarget): AldoLiveWork | null {
  const ref = useMemo(
    () => scopeThreadRef(target.environmentId as EnvironmentId, target.threadId as ThreadId),
    [target.environmentId, target.threadId],
  );
  const status = useAtomValue(
    environmentShell.stateValueAtom(target.environmentId as EnvironmentId),
  ).status;
  const shell = useThreadShell(ref);
  const [format, setFormat] = useState<typeof import("./liveWork").shellWork | null>(null);
  const hasTool =
    status === "live" &&
    shell?.runtime?.status === "running" &&
    shell.latestRun?.status === "running" &&
    !!shell.source.liveWork?.tool;
  useEffect(() => {
    if (!hasTool || format) return;
    let current = true;
    void loadAldoOptionalCode(() => import("./liveWork")).then(
      (module) => {
        if (current) setFormat(() => module.shellWork);
      },
      () => {
        /* The plan's current step remains useful if optional wording cannot load. */
      },
    );
    return () => {
      current = false;
    };
  }, [hasTool, format]);
  const work = (format ?? readShellWork)(shell, status);
  const render = useAldoGpuRender(target);
  return work && render ? { ...work, render } : work;
}

/** The time, taken again every 15 seconds: often enough for a line's "· 4 min". */
export function useAldoLiveNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}
