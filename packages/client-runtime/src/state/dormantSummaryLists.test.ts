import { EnvironmentId, ThreadId, type OrchestrationV2ShellSnapshot } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { PrimaryConnectionTarget } from "../connection/model.ts";
import type { EnvironmentCatalogState } from "./connections.ts";
import { v2Project, v2ShellSnapshot, v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { createEnvironmentProjectAtoms } from "./projectEntities.ts";
import { createEnvironmentThreadShellAtoms } from "./threadShell.ts";

it("keeps dormant lists, filters and point reads complete without mounting detailed projections", () => {
  const environmentId = EnvironmentId.make("sleeping");
  const catalog: EnvironmentCatalogState = {
    isReady: true,
    dormantEnvironmentIds: new Set([environmentId]),
    entries: new Map([
      [
        environmentId,
        {
          target: new PrimaryConnectionTarget({
            environmentId,
            label: "Sleeping",
            httpBaseUrl: "https://example.test",
            wsBaseUrl: "wss://example.test",
          }),
          profile: Option.none(),
          enabled: true,
        },
      ],
    ]),
  };
  const catalogValueAtom = Atom.make(catalog);
  const hidden = { ...v2ThreadShell, id: ThreadId.make("hidden"), tags: ["private"] };
  const snapshot = { ...v2ShellSnapshot, projects: [v2Project], threads: [v2ThreadShell, hidden] };
  const cachedSnapshotsAtom = Atom.make(new Map([[environmentId, snapshot]]));
  let snapshotReads = 0;
  let configReads = 0;
  let filterReads = 0;
  const snapshotAtom = Atom.family((_id: EnvironmentId) =>
    Atom.make<OrchestrationV2ShellSnapshot>(() => {
      snapshotReads++;
      return { ...snapshot, threads: [{ ...v2ThreadShell, title: "Live title" }] };
    }),
  );
  const observed = Atom.make<ReadonlySet<EnvironmentId>>(new Set<EnvironmentId>());
  const threads = createEnvironmentThreadShellAtoms({
    catalogValueAtom,
    snapshotAtom,
    cachedSnapshotsAtom,
    detailObservedEnvironmentIdsAtom: observed,
    cachedHiddenThreadTagsAtom: Atom.make(new Map([[environmentId, ["private"]]])),
    hiddenThreadTagsAtom: () =>
      Atom.make(() => {
        filterReads++;
        return null;
      }),
  });
  const projects = createEnvironmentProjectAtoms({
    catalogValueAtom,
    snapshotAtom,
    cachedSnapshotsAtom,
    cachedServerConfigsAtom: Atom.make(
      new Map([[environmentId, { scratchWorkspaceRoot: v2Project.workspaceRoot }]]),
    ),
    serverConfigValueAtom: () =>
      Atom.make(() => {
        configReads++;
        return null;
      }),
  });
  const registry = AtomRegistry.make();
  try {
    expect(registry.get(threads.threadRefsAtom)).toHaveLength(2);
    expect(registry.get(threads.threadShellsAtom)).toHaveLength(2);
    expect(registry.get(threads.navigationThreadShellsAtom).map((thread) => thread.id)).toEqual([
      v2ThreadShell.id,
    ]);
    expect(registry.get(threads.quietThreadShellsAtom)).toHaveLength(1);
    expect(registry.get(threads.threadShellAtom({ environmentId, threadId: hidden.id }))?.id).toBe(
      hidden.id,
    );
    expect(registry.get(projects.projectRefsAtom)).toHaveLength(1);
    expect(registry.get(projects.projectsAtom)[0]?.isScratch).toBe(true);
    expect(registry.get(projects.projectConfigsReadyAtom)).toBe(true);
    expect([snapshotReads, configReads, filterReads]).toEqual([0, 0, 0]);

    registry.set(observed, new Set([environmentId]));
    expect(registry.get(threads.threadShellsAtom).map((thread) => thread.title)).toEqual([
      "Live title",
    ]);
    registry.set(observed, new Set<EnvironmentId>());
    expect(registry.get(threads.threadShellsAtom)).toHaveLength(2);

    registry.set(catalogValueAtom, { ...catalog, dormantEnvironmentIds: new Set<EnvironmentId>() });
    expect(registry.get(threads.threadShellsAtom).map((thread) => thread.title)).toEqual([
      "Live title",
    ]);
    expect(snapshotReads).toBeGreaterThan(0);
    expect(registry.get(threads.threadRefsAtom)).toHaveLength(1);

    registry.set(catalogValueAtom, { ...catalog, entries: new Map() });
    expect(registry.get(threads.threadShellsAtom)).toEqual([]);
    expect(registry.get(projects.projectsAtom)).toEqual([]);
  } finally {
    registry.dispose();
  }
});
