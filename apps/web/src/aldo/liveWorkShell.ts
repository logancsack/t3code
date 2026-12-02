import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2ThreadLiveWork } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import type { useThreadShell } from "../state/entities";
import type { AldoLiveWork } from "./liveWork.logic";
import { aldoStepUnderWay } from "./progress.logic";

export type Shell = Pick<
  NonNullable<ReturnType<typeof useThreadShell>>,
  "latestRun" | "runtime"
> & {
  readonly source: { readonly liveWork?: OrchestrationV2ThreadLiveWork | undefined };
};

/** The step a thread's shell says is under way; null while no run is, or the shell isn't live. */
export function readShellWork(
  shell: Shell | null,
  status: EnvironmentShellStatus,
  formatTool?: (
    tool: NonNullable<OrchestrationV2ThreadLiveWork["tool"]>,
  ) => Pick<AldoLiveWork, "doing" | "surface" | "site"> | null,
): AldoLiveWork | null {
  const run = shell?.latestRun;
  if (status !== "live" || !run) return null;
  if (shell?.runtime?.status !== "running" || run.status !== "running") return null;
  const reported = shell.source.liveWork;
  if (reported === undefined) {
    const since = shell.runtime.activityStartedAt ?? run.startedAt ?? run.requestedAt;
    return since ? { kind: "tool", doing: null, since } : null;
  }
  const tool = reported.tool ? formatTool?.(reported.tool) : null;
  return {
    kind: reported.kind,
    // A call it has no words for is on the plan's step.
    doing: tool?.doing ?? (reported.plan ? aldoStepUnderWay(reported.plan.step) : null),
    since: DateTime.formatIso(reported.startedAt),
    plan: reported.plan
      ? { done: reported.plan.completedSteps, total: reported.plan.totalSteps }
      : null,
    surface: tool?.surface ?? null,
    site: tool?.site ?? null,
  };
}
