import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type { OrchestrationV2ThreadLiveWork } from "@t3tools/contracts";
import { deriveTimelineEntriesFromVisibleTurnItems } from "../session-logic";
import type { AldoLiveWork } from "./liveWork.logic";
import { aldoWorkStep, aldoWorkWords } from "./workLabels.logic";
import { readShellWork, type Shell } from "./liveWorkShell";

/** A tool call under way in the thread's own words ("Running tests"), and the site, for one in the browser. */
function toolStep(
  item: NonNullable<OrchestrationV2ThreadLiveWork["tool"]>,
): Pick<AldoLiveWork, "doing" | "surface" | "site"> | null {
  const [row] = deriveTimelineEntriesFromVisibleTurnItems({
    visibleTurnItems: [
      {
        position: 0,
        visibility: "local",
        sourceThreadId: item.threadId,
        sourceItemId: item.id,
        item,
      },
    ],
    optimisticMessages: [],
  });
  if (row?.kind !== "work") return null;
  const step = aldoWorkStep(row.entry);
  return {
    doing: aldoWorkWords.step(row.entry, true),
    surface: step?.kind === "browse" ? "browser" : null,
    site: step?.site ?? null,
  };
}

/** The synchronous rich formatter remains available to non-UI callers. */
export function shellWork(
  shell: Shell | null,
  status: EnvironmentShellStatus,
): AldoLiveWork | null {
  return readShellWork(shell, status, toolStep);
}

export { useAldoLiveWork, useAldoLiveNow } from "./useLiveWork";
