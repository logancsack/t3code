// @effect-diagnostics nodeBuiltinImport:off - writes the per-thread TurnInstructions file Aldo writes.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import * as TurnInstructions from "../managedDevPc/TurnInstructions.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for rotation commit test"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const layerDatabase = SqlitePersistence.layerMemory;
const configLayer = Layer.effect(
  ServerConfig.ServerConfig,
  ProviderReplayHarness.makeReplayServerConfig("rotation-commit").pipe(
    Effect.map((config) => ({ ...config, managedDevPc: true })),
    Effect.orDie,
  ),
).pipe(Layer.provide(NodeServices.layer));

const instructionLayer = TurnInstructions.layer.pipe(
  Layer.provide(Layer.mergeAll(configLayer, NodeServices.layer, layerDatabase)),
);

const layerTest = Layer.mergeAll(
  layerDatabase,
  configLayer,
  ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
  EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
  ProviderReplayHarness.layerWithRegistry(
    { name: "rotation-commit" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ).pipe(Layer.provide(instructionLayer)),
);

it.effect(
  "preserves pending freshContext rotation across failed command commits and consumes once on commit",
  () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const config = yield* ServerConfig.ServerConfig;
      const directory = NodePath.join(config.stateDir, "turn-instructions");
      NodeFS.mkdirSync(directory, { recursive: true });

      for (const fault of ["none", "events_write", "consume_write"] as const) {
        const threadId = ThreadId.make(`thread:rotation-${fault}`);
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(`create-${fault}`),
          threadId,
          projectId: ProjectId.make("p"),
          title: "Rotation",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
        NodeFS.writeFileSync(
          NodePath.join(directory, TurnInstructions.threadInstructionFileName(threadId)),
          JSON.stringify({
            contract: "aldo-task-state",
            version: 1,
            rev: 4,
            freshContext: { rev: 4 },
            text: "TASK STATE rev 4",
          }),
        );
        const send = (cmd: string, msg: string) =>
          orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(cmd),
            threadId,
            messageId: MessageId.make(msg),
            text: "Continue",
            attachments: [],
            dispatchMode: { type: "start_immediately" },
            createdBy: "user",
            creationSource: "web",
          });

        if (fault === "events_write") {
          yield* sql`CREATE TRIGGER sim_event_fail BEFORE INSERT ON orchestration_events
          BEGIN SELECT RAISE(ABORT, 'simulated event write failure'); END`;
          const rejected = yield* Effect.exit(send(`rotate-${fault}`, `msg-${fault}-1`));
          assert.ok(Exit.isFailure(rejected));
          yield* sql`DROP TRIGGER sim_event_fail`;
          const consumed = yield* sql<{ readonly rev: number }>`
          SELECT rev FROM aldo_consumed_fresh_context WHERE thread_id = ${threadId}
        `;
          const proj = yield* projections.getThreadProjection(threadId);
          assert.strictEqual(consumed.length, 0);
          assert.strictEqual(proj.runs.length, 0);
        } else if (fault === "consume_write") {
          yield* sql`CREATE TRIGGER sim_consume_fail BEFORE INSERT ON aldo_consumed_fresh_context
          BEGIN SELECT RAISE(ABORT, 'simulated consume write failure'); END`;
          const rejected = yield* Effect.exit(send(`rotate-${fault}`, `msg-${fault}-1`));
          assert.ok(Exit.isFailure(rejected));
          yield* sql`DROP TRIGGER sim_consume_fail`;
          const consumed = yield* sql<{ readonly rev: number }>`
          SELECT rev FROM aldo_consumed_fresh_context WHERE thread_id = ${threadId}
        `;
          const proj = yield* projections.getThreadProjection(threadId);
          assert.strictEqual(consumed.length, 0);
          assert.strictEqual(proj.runs.length, 0);
        }

        yield* send(`rotate-${fault}`, `msg-${fault}-1`);
        const afterFirst = yield* projections.getThreadProjection(threadId);
        assert.strictEqual(afterFirst.runs.length, 1);
        assert.strictEqual(Boolean(afterFirst.runs.at(-1)?.freshContext), true);
        const consumedAfterFirst = yield* sql<{ readonly rev: number }>`
        SELECT rev FROM aldo_consumed_fresh_context WHERE thread_id = ${threadId}
      `;
        assert.strictEqual(consumedAfterFirst[0]?.rev, 4);

        // A second turn against the same rev-4 file must not rotate again.
        yield* send(`follow-${fault}`, `msg-${fault}-2`);
        const afterSecond = yield* projections.getThreadProjection(threadId);
        assert.strictEqual(afterSecond.runs.length, 2);
        assert.strictEqual(Boolean(afterSecond.runs.at(-1)?.freshContext), false);
      }
    }).pipe(Effect.provide(layerTest)),
);
