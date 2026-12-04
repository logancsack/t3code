// @effect-diagnostics nodeBuiltinImport:off - the test writes the file Aldo writes.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { RunId, ThreadId } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as TurnInstructions from "./TurnInstructions.ts";

const base = ServerConfig.layerTest(process.cwd(), { prefix: "t3-turn-instructions-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
  Layer.provideMerge(NodeSqliteClient.layer({ filename: ":memory:" })),
);

/** The service as a server started with (or without) `T3CODE_MANAGED_DEVPC` builds it. */
const withService = <A, E>(
  managedDevPc: boolean,
  body: (
    service: TurnInstructions.TurnInstructions["Service"],
    stateDir: string,
    sql: SqlClient.SqlClient,
  ) => Effect.Effect<A, E, never>,
) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    NodeFS.mkdirSync(config.stateDir, { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(config.stateDir, "turn-instructions.json"),
      JSON.stringify({ contract: "aldo-result", version: 7, text: "End with the result block." }),
    );
    const sql = yield* SqlClient.SqlClient;
    const service = yield* TurnInstructions.make.pipe(
      Effect.provideService(ServerConfig.ServerConfig, { ...config, managedDevPc }),
    );
    const tables = () =>
      sql<{ readonly name: string }>`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'aldo_%' ORDER BY name
      `.pipe(Effect.map((rows) => rows.map((row) => row.name)));
    return { result: yield* body(service, config.stateDir, sql), tables: yield* tables() };
  }).pipe(Effect.provide(base));

it.effect("gives a managed turn the file's text and records which version it was given", () =>
  Effect.gen(function* () {
    const sent = RunId.make("run-sent");
    const command = RunId.make("run-command");
    const { result } = yield* withService(true, (service) =>
      Effect.gen(function* () {
        const text = yield* service.supply({ runId: sent, userText: "Fix the bug" });
        // A slash command's arguments must stay the user's own.
        const none = yield* service.supply({ runId: command, userText: "/compact now" });
        return { text, none, supplied: yield* service.supplied([sent, command]) };
      }),
    );
    assert.strictEqual(result.text, "End with the result block.");
    assert.strictEqual(result.none, "");
    assert.deepStrictEqual([...result.supplied], [[sent, { contract: "aldo-result", version: 7 }]]);
  }),
);

it.effect("appends distinct per-thread packets after global instructions without cross-talk", () =>
  Effect.gen(function* () {
    const threadA = ThreadId.make("thread:alpha/one");
    const threadB = ThreadId.make("thread:beta:two");
    const threadC = ThreadId.make("thread:no-file");
    const { result } = yield* withService(true, (service, stateDir) =>
      Effect.gen(function* () {
        const dir = NodePath.join(stateDir, "turn-instructions");
        NodeFS.mkdirSync(dir, { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(dir, TurnInstructions.threadInstructionFileName(threadA)),
          JSON.stringify({
            contract: "aldo-task-state",
            version: 1,
            rev: 3,
            text: "TASK STATE [rev=3] Alpha rule: never use eval().",
          }),
        );
        NodeFS.writeFileSync(
          NodePath.join(dir, TurnInstructions.threadInstructionFileName(threadB)),
          JSON.stringify({
            contract: "aldo-task-state",
            version: 1,
            rev: 9,
            text: "TASK STATE [rev=9] Beta rule: keep CSV header exact.",
          }),
        );
        const a = yield* service.supply({
          runId: RunId.make("run-a"),
          threadId: threadA,
          userText: "Continue alpha",
        });
        const b = yield* service.supply({
          runId: RunId.make("run-b"),
          threadId: threadB,
          userText: "Continue beta",
        });
        const c = yield* service.supply({
          runId: RunId.make("run-c"),
          threadId: threadC,
          userText: "Continue gamma",
        });
        return { a, b, c };
      }),
    );
    assert.strictEqual(
      result.a,
      "End with the result block.\n\nTASK STATE [rev=3] Alpha rule: never use eval().",
    );
    assert.strictEqual(
      result.b,
      "End with the result block.\n\nTASK STATE [rev=9] Beta rule: keep CSV header exact.",
    );
    assert.strictEqual(result.c, "End with the result block.");
  }),
);

it.effect("consumes one-shot freshContext rotation revisions exactly once per revision", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread:rotate-1");
    const { result } = yield* withService(true, (service, stateDir) =>
      Effect.gen(function* () {
        const dir = NodePath.join(stateDir, "turn-instructions");
        NodeFS.mkdirSync(dir, { recursive: true });
        const file = NodePath.join(dir, TurnInstructions.threadInstructionFileName(threadId));
        NodeFS.writeFileSync(
          file,
          JSON.stringify({
            contract: "aldo-task-state",
            version: 1,
            rev: 5,
            text: "TASK STATE [rev=5]",
            freshContext: { rev: 5 },
          }),
        );
        // Slash command does not consume rotation.
        const slash = yield* service.consumeFreshContext({
          threadId,
          userText: "/compact",
        });
        // First normal turn consumes rev=5.
        const first = yield* service.consumeFreshContext({
          threadId,
          userText: "Continue phase 2",
        });
        // Second turn at rev=5 does NOT rotate again.
        const second = yield* service.consumeFreshContext({
          threadId,
          userText: "Next step",
        });
        // A newer rev=8 rotates again, unless caller already passed freshContext.
        NodeFS.writeFileSync(
          file,
          JSON.stringify({
            contract: "aldo-task-state",
            version: 1,
            rev: 8,
            text: "TASK STATE [rev=8]",
            freshContext: { rev: 8 },
          }),
        );
        const already = yield* service.consumeFreshContext({
          threadId,
          alreadyFresh: true,
          userText: "Delivered fresh",
        });
        const afterAlready = yield* service.consumeFreshContext({
          threadId,
          userText: "Follow-up after alreadyFresh",
        });
        return { slash, first, second, already, afterAlready };
      }),
    );
    assert.strictEqual(result.slash, false);
    assert.strictEqual(result.first, true);
    assert.strictEqual(result.second, false);
    assert.strictEqual(result.already, false);
    assert.strictEqual(result.afterAlready, false);
  }),
);

it.effect("leaves a server that is not managed alone: no text, no tables", () =>
  Effect.gen(function* () {
    const { result, tables } = yield* withService(false, (service) =>
      Effect.gen(function* () {
        const text = yield* service.supply({
          runId: RunId.make("run-1"),
          threadId: ThreadId.make("thread:1"),
          userText: "Fix the bug",
        });
        const fresh = yield* service.consumeFreshContext({
          threadId: ThreadId.make("thread:1"),
          userText: "Fix the bug",
        });
        return { text, fresh };
      }),
    );
    assert.strictEqual(result.text, "");
    assert.strictEqual(result.fresh, false);
    assert.deepStrictEqual(tables, []);
  }),
);

it.effect("keeps its own ledger, so building it twice changes nothing", () =>
  Effect.gen(function* () {
    const { tables } = yield* withService(true, () =>
      TurnInstructions.make.pipe(
        Effect.provideServiceEffect(
          ServerConfig.ServerConfig,
          Effect.map(ServerConfig.ServerConfig, (config) => ({ ...config, managedDevPc: true })),
        ),
        Effect.provide(base),
        Effect.asVoid,
      ),
    );
    assert.deepStrictEqual(tables, [
      "aldo_consumed_fresh_context",
      "aldo_run_rotation_instructions",
      "aldo_schema_migrations",
      "aldo_turn_instructions",
    ]);
  }),
);

it("drops instructions that are malformed or would push the turn past its limit", () => {
  const file = JSON.stringify({ contract: "aldo-result", version: 1, text: "x".repeat(100) });
  assert.strictEqual(TurnInstructions.parseTurnInstructions(file)?.version, 1);
  assert.isNull(TurnInstructions.parseTurnInstructions(file, 119_950));
  assert.isNull(
    TurnInstructions.parseTurnInstructions('{"contract":"Bad Name","version":1,"text":"x"}'),
  );
  assert.isNull(TurnInstructions.parseTurnInstructions("not json"));
  // Per-thread filename is injective and traversal-safe.
  assert.notStrictEqual(
    TurnInstructions.threadInstructionFileName("a/b"),
    TurnInstructions.threadInstructionFileName("a_b"),
  );
  assert.isFalse(TurnInstructions.threadInstructionFileName("../../etc/passwd").includes("/"));
  assert.isFalse(TurnInstructions.threadInstructionFileName("..").includes(".."));
});

it.effect(
  "refuses freshContext consumption and emits an omission marker when a packet overflows the turn budget",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:budget-overflow");
      const { result } = yield* withService(true, (service, stateDir) =>
        Effect.gen(function* () {
          const dir = NodePath.join(stateDir, "turn-instructions");
          NodeFS.mkdirSync(dir, { recursive: true });
          const file = NodePath.join(dir, TurnInstructions.threadInstructionFileName(threadId));
          NodeFS.writeFileSync(
            file,
            JSON.stringify({
              contract: "aldo-task-state",
              version: 1,
              rev: 4,
              text: `TASK STATE rev 4\n${"R".repeat(1_500)}`,
              freshContext: { rev: 4 },
            }),
          );
          const hugeUser = "u".repeat(119_500);
          // Must NOT consume freshContext when the rotation packet does not fit alongside userText.
          const freshOversized = yield* service.consumeFreshContext({
            threadId,
            userText: hugeUser,
          });
          // Supply emits an explicit short omission marker rather than dropping state silently.
          const suppliedOversized = yield* service.supply({
            runId: RunId.make("run-overflow"),
            threadId,
            userText: hugeUser,
          });
          // Once a normal-sized user turn arrives, rev 4 is still unconsumed and rotates cleanly.
          const freshNormal = yield* service.consumeFreshContext({
            threadId,
            userText: "Continue",
          });
          return { freshOversized, suppliedOversized, freshNormal };
        }),
      );
      assert.strictEqual(result.freshOversized, false);
      assert.include(result.suppliedOversized, "TASK STATE omitted");
      assert.include(result.suppliedOversized, "aldo state");
      assert.strictEqual(result.freshNormal, true);
    }),
);

it.effect(
  "delivers the committed full rotation snapshot even if a delta overwrites the file before supply",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:rotation-snapshot");
      const rotationRun = RunId.make("run-rotation-rev4");
      const followRun = RunId.make("run-delta-rev5");
      const { result } = yield* withService(true, (service, stateDir) =>
        Effect.gen(function* () {
          const dir = NodePath.join(stateDir, "turn-instructions");
          NodeFS.mkdirSync(dir, { recursive: true });
          const file = NodePath.join(dir, TurnInstructions.threadInstructionFileName(threadId));
          NodeFS.writeFileSync(
            file,
            JSON.stringify({
              contract: "aldo-task-state",
              version: 1,
              rev: 4,
              text: "TASK STATE [rev=4] Keep the original workbook intact.",
              freshContext: { rev: 4 },
            }),
          );
          const pending = yield* service.pendingFreshContext({
            threadId,
            userText: "Continue",
          });
          assert.isNotNull(pending);
          yield* service.markFreshContextConsumed({
            threadId,
            rev: pending!.rev,
            runId: rotationRun,
            text: pending!.text,
          });
          // Simulate a subsequent delta packet overwriting the shared file before provider turn start.
          NodeFS.writeFileSync(
            file,
            JSON.stringify({
              contract: "aldo-task-state",
              version: 1,
              rev: 5,
              text: "TASK STATE [rev=5 delta] Step 2 updated.",
            }),
          );
          const rotationSupplied = yield* service.supply({
            runId: rotationRun,
            threadId,
            userText: "Continue",
          });
          const followSupplied = yield* service.supply({
            runId: followRun,
            threadId,
            userText: "Next step",
          });
          return { rotationSupplied, followSupplied };
        }),
      );
      assert.include(result.rotationSupplied, "Keep the original workbook intact.");
      assert.notInclude(result.rotationSupplied, "rev=5 delta");
      assert.include(result.followSupplied, "rev=5 delta");
      assert.notInclude(result.followSupplied, "Keep the original workbook intact.");
    }),
);

it.effect(
  "preserves a committed rotation snapshot when a global contract is installed after commit near the input limit, records no global contract on snapshot lookup error, and prunes snapshots",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread:global-displace");
      const rotRun = RunId.make("run-rot-near-limit");
      const faultRun = RunId.make("run-snapshot-fault");
      const { result } = yield* withService(true, (service, stateDir, sql) =>
        Effect.gen(function* () {
          NodeFS.rmSync(NodePath.join(stateDir, "turn-instructions.json"), { force: true });
          const dir = NodePath.join(stateDir, "turn-instructions");
          NodeFS.mkdirSync(dir, { recursive: true });
          const threadFile = NodePath.join(
            dir,
            TurnInstructions.threadInstructionFileName(threadId),
          );
          const rotationText = `TASK STATE [rev=4] Keep the original workbook intact. ${"W".repeat(520)}`;
          NodeFS.writeFileSync(
            threadFile,
            JSON.stringify({
              contract: "aldo-task-state",
              version: 1,
              rev: 4,
              text: rotationText,
              freshContext: { rev: 4 },
            }),
          );
          const nearLimitUser = "u".repeat(118_700);
          const pending = yield* service.pendingFreshContext({
            threadId,
            userText: nearLimitUser,
          });
          assert.isNotNull(pending);
          yield* service.markFreshContextConsumed({
            threadId,
            rev: pending!.rev,
            runId: rotRun,
            text: pending!.text,
          });
          // Install a 1,297-char global contract AND overwrite the thread file with a rev 5 delta AFTER commit.
          const globalText = `ALDO CONTRACT ${"C".repeat(1_283)}`;
          NodeFS.writeFileSync(
            NodePath.join(stateDir, "turn-instructions.json"),
            JSON.stringify({ contract: "aldo-result", version: 7, text: globalText }),
          );
          NodeFS.writeFileSync(
            threadFile,
            JSON.stringify({
              contract: "aldo-task-state",
              version: 1,
              rev: 5,
              text: "TASK STATE [rev=5 delta] Unchanged constraints omitted.",
            }),
          );
          const suppliedNearLimit = yield* service.supply({
            runId: rotRun,
            threadId,
            userText: nearLimitUser,
          });
          const recordedAfterNearLimit = yield* service.supplied([rotRun]);
          // Pruning after provider acceptance deletes the run's snapshot row.
          yield* service.clearRunSnapshot!(rotRun);
          const remainingSnapshots = yield* sql<{ readonly count: number }>`
            SELECT COUNT(*) AS count FROM aldo_run_rotation_instructions WHERE run_id = ${rotRun}
          `;
          // A failed snapshot SELECT must return "" AND must NOT record the global contract as supplied (Opus SF-T3-56a).
          yield* sql`DROP TABLE aldo_run_rotation_instructions`;
          const suppliedOnFault = yield* service.supply({
            runId: faultRun,
            threadId,
            userText: "Short prompt",
          });
          const recordedOnFault = yield* service.supplied([faultRun]);
          return {
            suppliedNearLimit,
            nearLimitTotalLen: nearLimitUser.length + 2 + suppliedNearLimit.length,
            recordedAfterNearLimitSize: recordedAfterNearLimit.size,
            remainingCount: remainingSnapshots[0]?.count ?? -1,
            suppliedOnFault,
            recordedOnFaultSize: recordedOnFault.size,
          };
        }),
      );
      assert.include(result.suppliedNearLimit, "Keep the original workbook intact.");
      assert.isAtMost(result.nearLimitTotalLen, 120_000);
      assert.strictEqual(result.recordedAfterNearLimitSize, 0);
      assert.strictEqual(result.remainingCount, 0);
      assert.strictEqual(result.suppliedOnFault, "");
      assert.strictEqual(result.recordedOnFaultSize, 0);
    }),
);
