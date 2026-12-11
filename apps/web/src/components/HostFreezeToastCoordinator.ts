import { hostFreezeNotice } from "@t3tools/client-runtime/connection";
import { m } from "../i18n/messages";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations, environmentSummaries } from "../state/presentation";
import { environmentServerConfigsAtom } from "../state/server";
import { toastManager } from "./ui/toast";

/** Tells the user why a host dropped, once per stall, when it reports one on reconnect. */
export function startHostFreezeToasts(): () => void {
  const shown = new Set<string>();
  return appAtomRegistry.subscribe(
    environmentServerConfigsAtom,
    (configs) => {
      const dormant = appAtomRegistry.get(environmentCatalog.dormantEnvironmentIdsAtom);
      const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
      for (const [environmentId, config] of configs) {
        // Sleeping/cached environments cannot report live stalls; ignore template or stale copies.
        if (dormant.has(environmentId)) continue;
        if (presentations.get(environmentId)?.connection.phase !== "connected") continue;
        const stall = config.lastEventLoopStall;
        if (stall === undefined) continue;
        const key = `${environmentId}:${stall.detectedAt}`;
        if (shown.has(key)) continue;
        shown.add(key);
        const label =
          appAtomRegistry
            .get(environmentSummaries.identitiesAtom)
            .find((identity) => identity.environmentId === environmentId)?.label ??
          config.environment.label;
        const notice = hostFreezeNotice(label, stall, m);
        if (notice !== null) {
          toastManager.add({ type: "warning", ...notice });
        }
      }
    },
    { immediate: true },
  );
}
