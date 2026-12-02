import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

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
      const followed: EnvironmentId[] = [];
      const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
        environmentId,
      ) => {
        followed.push(environmentId);
        return Stream.never;
      };
      let sequence = v2ShellSnapshot.snapshotSequence;
      const config = {
        providers: [],
        environment: { serverVersion: "test" },
      } as unknown as ServerConfig;
      const runtime = Atom.runtime(
        Layer.mergeAll(
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, {
            followStream,
          } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
          Layer.succeed(Persistence.EnvironmentCacheStore, {
            loadShell: () => Effect.succeedSome({ ...v2ShellSnapshot, snapshotSequence: sequence }),
            loadServerConfig: () => Effect.succeedSome(config),
          } as unknown as Persistence.EnvironmentCacheStore["Service"]),
          Layer.succeed(ShellSnapshotLoader.ShellSnapshotLoader, {
            load: () => Effect.succeedNone,
          }),
        ),
      );
      const shells = createEnvironmentShellAtoms(runtime, {
        dormantEnvironmentIdsAtom: dormantIds,
      });
      const configs = createServerEnvironmentAtoms(runtime, {
        initialConfigValueAtom: () => Atom.make<ServerConfig | null>(null),
        dormantEnvironmentIdsAtom: dormantIds,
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

      sequence += 1;
      registry.refresh(shells.cachedStatesAtom);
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
    }).pipe(Effect.scoped),
  );
});
