import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import { PrimaryConnectionTarget } from "../connection/model.ts";
import type { EnvironmentCatalogState } from "./connections.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";
import { createEnvironmentShellAtoms, ShellSnapshotLoader } from "./shell.ts";
import { createServerEnvironmentAtoms } from "./server.ts";
import { v2ShellSnapshot } from "./orchestrationV2TestFixtures.ts";

// Full fleet summaries must remain readable without installing one runtime stream per host.
describe("dormant environment projections", () => {
  it.effect("loads fleet caches, refreshes them and follows only acquired environments", () =>
    Effect.gen(function* () {
      const ids = Array.from({ length: 10 }, (_, index) => EnvironmentId.make(`sleeping-${index}`));
      const dormantIds = Atom.make<ReadonlySet<EnvironmentId>>(new Set(ids));
      const catalog: EnvironmentCatalogState = {
        isReady: true,
        entries: new Map(
          ids.map((environmentId) => [
            environmentId,
            {
              target: new PrimaryConnectionTarget({
                environmentId,
                label: environmentId,
                httpBaseUrl: "https://example.test",
                wsBaseUrl: "wss://example.test",
              }),
              profile: Option.none(),
              enabled: true,
            },
          ]),
        ),
      };
      const catalogAtom = Atom.make(catalog);
      const followed: EnvironmentId[] = [];
      const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
        environmentId,
      ) => {
        followed.push(environmentId);
        return Stream.never;
      };
      let cacheRead: Effect.Effect<void> = Effect.void;
      let sequence = v2ShellSnapshot.snapshotSequence;
      let config = {
        providers: [],
        environment: { serverVersion: "test" },
      } as unknown as ServerConfig;
      let projectTitle = v2ShellSnapshot.projects[0]!.title;
      let threadTitle = v2ShellSnapshot.threads[0]!.title;
      const runtime = Atom.runtime(
        Layer.mergeAll(
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
            followStream,
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
          Layer.succeed(Persistence.EnvironmentCacheStore, {
            loadShell: () =>
              Effect.as(
                cacheRead,
                Option.some({
                  ...v2ShellSnapshot,
                  snapshotSequence: sequence,
                  projects: v2ShellSnapshot.projects.map((project) => ({
                    ...project,
                    title: projectTitle,
                  })),
                  threads: v2ShellSnapshot.threads.map((thread) => ({
                    ...thread,
                    title: threadTitle,
                  })),
                }),
              ),
            loadServerConfig: () => Effect.as(cacheRead, Option.some(config)),
          } as unknown as Persistence.EnvironmentCacheStore["Service"]),
          Layer.succeed(ShellSnapshotLoader.ShellSnapshotLoader, {
            load: () => Effect.succeedNone,
          }),
        ),
      );
      const shells = createEnvironmentShellAtoms(runtime, {
        dormantEnvironmentIdsAtom: dormantIds,
        catalogValueAtom: catalogAtom,
      });
      const configs = createServerEnvironmentAtoms(runtime, {
        initialConfigValueAtom: () => Atom.make<ServerConfig | null>(config),
        dormantEnvironmentIdsAtom: dormantIds,
        catalogValueAtom: catalogAtom,
      });
      const registry = yield* Effect.acquireRelease(Effect.sync(AtomRegistry.make), (atoms) =>
        Effect.sync(() => atoms.dispose()),
      );
      for (const id of ids.slice(0, -1)) {
        yield* AtomRegistry.mount(registry, shells.stateValueAtom(id));
        yield* AtomRegistry.mount(registry, configs.configValueAtom(id));
      }
      const loaded = (id: EnvironmentId) => registry.get(shells.stateValueAtom(id));
      yield* AtomRegistry.toStream(registry, shells.cachedStatesAtom).pipe(
        Stream.filter(AsyncResult.isSuccess),
        Stream.runHead,
      );
      yield* AtomRegistry.toStream(registry, configs.cachedProjectionsAtom).pipe(
        Stream.filter(AsyncResult.isSuccess),
        Stream.runHead,
      );
      expect(followed).toEqual([]);
      expect(AsyncResult.getOrThrow(registry.get(shells.cachedStatesAtom)).size).toBe(ids.length);
      for (const id of ids.slice(0, -1)) {
        expect(loaded(id).status).toBe("cached");
        expect(Option.getOrThrow(loaded(id).snapshot).projects).toEqual(v2ShellSnapshot.projects);
        expect(Option.getOrThrow(loaded(id).snapshot).threads).toEqual(v2ShellSnapshot.threads);
        expect(registry.get(configs.configValueAtom(id))).toEqual(config);
      }

      // The sidebar keeps displaying the last complete fleet while a cache write is reread.
      const beforeShells = AsyncResult.getOrThrow(registry.get(shells.cachedStatesAtom));
      const beforeConfigs = AsyncResult.getOrThrow(registry.get(configs.cachedProjectionsAtom));
      const releaseRead = yield* Deferred.make<void>();
      cacheRead = Deferred.await(releaseRead);
      sequence += 1;
      config = { ...config, cwd: "/refreshed" };
      registry.refresh(shells.cachedStatesAtom);
      registry.refresh(configs.cachedProjectionsAtom);
      const refreshingShells = registry.get(shells.cachedStatesAtom);
      const refreshingConfigs = registry.get(configs.cachedProjectionsAtom);
      expect(refreshingShells.waiting).toBe(true);
      expect(refreshingConfigs.waiting).toBe(true);
      expect(AsyncResult.getOrThrow(refreshingShells)).toEqual(beforeShells);
      expect(AsyncResult.getOrThrow(refreshingConfigs)).toEqual(beforeConfigs);
      expect(loaded(ids[1]!).snapshot).toBe(beforeShells.get(ids[1]!)!.snapshot);
      // Losing access during the read still hides that host immediately.
      const temporarilyRemoved = ids[2]!;
      const remaining = new Map(catalog.entries);
      remaining.delete(temporarilyRemoved);
      registry.set(catalogAtom, { ...catalog, entries: remaining });
      expect(Option.isNone(loaded(temporarilyRemoved).snapshot)).toBe(true);
      expect(registry.get(configs.configValueAtom(temporarilyRemoved))).toBeNull();
      expect(loaded(ids[1]!).snapshot).toBe(beforeShells.get(ids[1]!)!.snapshot);
      registry.set(catalogAtom, catalog);
      yield* Deferred.succeed(releaseRead, undefined);
      cacheRead = Effect.void;
      yield* AtomRegistry.toStream(registry, shells.cachedStatesAtom).pipe(
        Stream.filter(
          (result) =>
            AsyncResult.isSuccess(result) &&
            Option.exists(
              result.value.get(ids[0]!)?.snapshot ?? Option.none(),
              (snapshot) => snapshot.snapshotSequence === sequence,
            ),
        ),
        Stream.runHead,
      );
      yield* AtomRegistry.toStream(registry, configs.cachedProjectionsAtom).pipe(
        Stream.filter((result) => AsyncResult.isSuccess(result) && !result.waiting),
        Stream.runHead,
      );
      expect(registry.get(configs.configValueAtom(ids[0]!))?.cwd).toBe("/refreshed");
      expect(Option.getOrThrow(loaded(ids[0]!).snapshot).snapshotSequence).toBe(sequence);

      registry.set(dormantIds, new Set(ids.slice(1, -1)));
      // List aggregates use the shared cache without ever mounting this host's point atoms.
      const acquiredFromList = ids[ids.length - 1]!;
      expect(loaded(acquiredFromList).status).toBe("cached");
      expect(registry.get(configs.configValueAtom(acquiredFromList))).toEqual(config);
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      expect(followed.length).toBeGreaterThan(0);
      expect(new Set(followed)).toEqual(new Set([ids[0], acquiredFromList]));
      expect(loaded(ids[0]!).status).toBe("cached");
      expect(registry.get(configs.configValueAtom(ids[0]!))).toEqual(config);
      expect(loaded(ids[1]!).status).toBe("cached");

      // The acquired machine persists newer rows/config before returning to sleep.
      sequence += 1;
      projectTitle = "Renamed project";
      threadTitle = "Renamed thread";
      config = { ...config, cwd: "/updated" };
      const shellSequencesAfterSleep: number[] = [];
      const configRootsAfterSleep: string[] = [];
      const stopShell = registry.subscribe(shells.cachedStatesAtom, (result) => {
        const snapshot = AsyncResult.isSuccess(result)
          ? result.value.get(ids[0]!)?.snapshot
          : undefined;
        if (snapshot && Option.isSome(snapshot))
          shellSequencesAfterSleep.push(snapshot.value.snapshotSequence);
      });
      const stopConfig = registry.subscribe(configs.cachedProjectionsAtom, (result) => {
        const cwd = AsyncResult.isSuccess(result)
          ? result.value.get(ids[0]!)?.config.cwd
          : undefined;
        if (cwd !== undefined) configRootsAfterSleep.push(cwd);
      });
      registry.set(dormantIds, new Set(ids));
      const awaitPersisted = () =>
        Effect.gen(function* () {
          yield* AtomRegistry.toStream(registry, shells.cachedStatesAtom).pipe(
            Stream.filter(
              (result) =>
                AsyncResult.isSuccess(result) &&
                !result.waiting &&
                Option.exists(
                  result.value.get(ids[0]!)?.snapshot ?? Option.none(),
                  (snapshot) => snapshot.snapshotSequence === sequence,
                ),
            ),
            Stream.runHead,
          );
          yield* AtomRegistry.toStream(registry, configs.cachedProjectionsAtom).pipe(
            Stream.filter(
              (result) =>
                AsyncResult.isSuccess(result) &&
                !result.waiting &&
                result.value.get(ids[0]!)?.config.cwd === config.cwd,
            ),
            Stream.runHead,
          );
        });
      yield* awaitPersisted();
      stopShell();
      stopConfig();
      expect(shellSequencesAfterSleep).not.toContain(sequence - 1);
      expect(configRootsAfterSleep.every((cwd) => cwd === "/updated")).toBe(true);
      expect(Option.getOrThrow(loaded(ids[0]!).snapshot).projects[0]?.title).toBe(projectTitle);
      expect(Option.getOrThrow(loaded(ids[0]!).snapshot).threads[0]?.title).toBe(threadTitle);
      expect(registry.get(configs.configValueAtom(ids[0]!))?.cwd).toBe("/updated");

      for (const missing of ["removed", "disabled", "unsupported"] as const) {
        const entries = new Map(catalog.entries);
        if (missing === "removed") entries.delete(ids[0]!);
        else if (missing === "disabled")
          entries.set(ids[0]!, { ...entries.get(ids[0]!)!, enabled: false });
        else
          entries.set(ids[0]!, { ...entries.get(ids[0]!)!, unsupportedReason: "Update required" });
        registry.set(catalogAtom, { ...catalog, entries });
        expect(Option.isNone(loaded(ids[0]!).snapshot)).toBe(true);
        expect(registry.get(configs.configValueAtom(ids[0]!))).toBeNull();
        yield* AtomRegistry.toStream(registry, shells.cachedStatesAtom).pipe(
          Stream.filter(
            (result) =>
              AsyncResult.isSuccess(result) && !result.waiting && !result.value.has(ids[0]!),
          ),
          Stream.runHead,
        );
        yield* AtomRegistry.toStream(registry, configs.cachedProjectionsAtom).pipe(
          Stream.filter(
            (result) =>
              AsyncResult.isSuccess(result) && !result.waiting && !result.value.has(ids[0]!),
          ),
          Stream.runHead,
        );
        sequence += 1;
        config = { ...config, cwd: `/restored-${missing}` };
        registry.set(catalogAtom, catalog);
        yield* awaitPersisted();
        expect(Option.getOrThrow(loaded(ids[0]!).snapshot).snapshotSequence).toBe(sequence);
        expect(registry.get(configs.configValueAtom(ids[0]!))?.cwd).toBe(config.cwd);
      }
    }).pipe(Effect.scoped),
  );
});
