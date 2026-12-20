import { Persistence } from "@t3tools/client-runtime/platform";
import { EnvironmentQueryStore } from "@t3tools/client-runtime/state/query-persistence";
import { EnvironmentId, OrchestrationV2ShellSnapshotJson } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { makeThreadFixture } from "../test-fixtures";
import { TestClock } from "effect/testing";

import * as ConnectionStorage from "./storage";

describe("IndexedDB query cache", () => {
  it.effect("round trips per environment and clears with the environment", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const first = EnvironmentId.make("query-first");
      yield* store.save(first, "pr", "cached");
      expect(yield* store.load(first, "pr")).toEqual(Option.some("cached"));
      expect(yield* store.load(EnvironmentId.make("query-second"), "pr")).toEqual(Option.none());
      yield* (yield* Persistence.EnvironmentCacheStore).clear(first);
      expect(yield* store.load(first, "pr")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );

  it.effect("two tabs' bursts of saves end within 256 rows and 32 MiB", () =>
    Effect.gen(function* () {
      const openTab = Layer.build(Layer.fresh(ConnectionStorage.layer)).pipe(
        Effect.map((context) => Context.get(context, EnvironmentQueryStore)!),
      );
      const tabs = [yield* openTab, yield* openTab];
      const environmentId = EnvironmentId.make("query-bounded");
      const saveAll = (keys: ReadonlyArray<string>, payload: (key: string) => string) =>
        Effect.forEach(keys, (key, index) =>
          tabs[index % 2]!.save(environmentId, key, payload(key)).pipe(
            Effect.andThen(TestClock.adjust("1 millis")),
          ),
        );
      const loadAll = (keys: ReadonlyArray<string>) =>
        Effect.forEach(keys, (key) => tabs[0]!.load(environmentId, key)).pipe(
          Effect.map((loaded) => loaded.filter(Option.isSome).map((stored) => stored.value)),
        );

      const rows = Array.from({ length: 300 }, (_, index) => `row-${index}`);
      yield* saveAll(rows, (key) => key);
      const keptRows = yield* loadAll(rows);
      expect(keptRows.length).toBeLessThanOrEqual(256);
      expect(keptRows).not.toContain("row-0");
      expect(keptRows).toContain("row-299");

      const answer = "x".repeat(4 * 1024 * 1024);
      const large = Array.from({ length: 9 }, (_, index) => `large-${index}`);
      yield* saveAll(large, () => answer);
      const keptBytes = (yield* loadAll([...rows, ...large])).reduce(
        (total, payload) => total + payload.length,
        0,
      );
      expect(keptBytes).toBeLessThanOrEqual(32 * 1024 * 1024);
      expect(yield* tabs[1]!.load(environmentId, "large-8")).toEqual(Option.some(answer));
    }),
  );

  it.effect("drops the older copy when an answer grows too large to keep", () =>
    Effect.gen(function* () {
      const store = (yield* EnvironmentQueryStore)!;
      const environmentId = EnvironmentId.make("query-oversize");
      yield* store.save(environmentId, "diff", "small");
      yield* store.save(environmentId, "diff", "x".repeat(4 * 1024 * 1024 + 1));
      expect(yield* store.load(environmentId, "diff")).toEqual(Option.none());
    }).pipe(Effect.provide(ConnectionStorage.layer)),
  );
});

const encodeShell = Schema.encodeSync(OrchestrationV2ShellSnapshotJson);

it("retains the newest settlement across out-of-order IndexedDB writes and fresh reads", async () => {
  const environmentId = EnvironmentId.make("aldo-sleeping-inbox");
  const save = (sequence: number, settled: boolean, fromDirectory = true) =>
    ConnectionStorage.seedEnvironmentCache({
      environmentId,
      serverConfig: null,
      fromDirectory,
      shell: encodeShell({
        schemaVersion: 1,
        snapshotSequence: sequence,
        projects: [],
        archivedThreads: [],
        threads: [
          makeThreadFixture({
            settledOverride: settled ? "settled" : "active",
            settledAt: settled ? "2026-12-19T00:00:00Z" : null,
          }).source,
        ],
      }),
    });
  const read = async () =>
    (await ConnectionStorage.readCachedShells([environmentId])).get(environmentId)?.snapshot;
  await ConnectionStorage.clearEnvironmentCache(environmentId);
  try {
    await save(1500, false, false);
    await save(4, true);
    await save(3, false);
    expect(await read()).toMatchObject({
      snapshotSequence: 4,
      threads: [{ settledOverride: "settled" }],
    });
    await save(5, false);
    await save(4, true);
    expect(await read()).toMatchObject({
      snapshotSequence: 5,
      threads: [{ settledOverride: "active" }],
    });
  } finally {
    await ConnectionStorage.clearEnvironmentCache(environmentId);
  }
});
