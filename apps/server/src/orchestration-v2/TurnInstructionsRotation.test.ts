// @effect-diagnostics nodeBuiltinImport:off - writes the per-thread TurnInstructions file Aldo writes.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  ComposerContextId,
  ContextHandoffId,
  EventId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  type RunId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as TurnInstructions from "../managedDevPc/TurnInstructions.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };

function makeRecordingAdapter(
  recordedTurns: Array<{
    readonly threadId: ThreadId;
    readonly runId: string;
    readonly text: string;
  }>,
  waiters: Map<
    string,
    Deferred.Deferred<{
      readonly threadId: ThreadId;
      readonly runId: string;
      readonly text: string;
    }>
  >,
): ProviderAdapter.ProviderAdapterV2["Service"] {
  const driver = ProviderDriverKind.make("codex");
  return {
    instanceId,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
    openSession: (input) =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        return {
          instanceId,
          driver,
          providerSessionId: input.providerSessionId,
          providerSession: {
            id: input.providerSessionId,
            driver,
            providerInstanceId: instanceId,
            status: "ready" as const,
            cwd: "/tmp/rotation-delivery",
            model: modelSelection.model,
            capabilities: CodexProviderCapabilitiesV2,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          },
          events: Stream.never,
          getModelContextWindow: () => 256_000,
          ensureThread: ({ threadId, existingProviderThread }) =>
            Effect.succeed({
              ...existingProviderThread!,
              appThreadId: threadId,
              nativeThreadRef: {
                driver,
                nativeId: `native-${threadId}-${existingProviderThread?.id ?? "new"}`,
                strength: "strong" as const,
              },
              status: "idle" as const,
              updatedAt: now,
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (turn) =>
            Effect.gen(function* () {
              const entry = {
                threadId: turn.threadId,
                runId: turn.runId,
                text: turn.message.text,
              };
              recordedTurns.push(entry);
              const waiter = waiters.get(turn.threadId);
              if (waiter !== undefined) {
                yield* Deferred.succeed(waiter, entry);
              }
            }),
          steerTurn: () => Effect.void,
          interruptTurn: () => Effect.void,
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused"),
          rollbackThread: () => Effect.die("unused"),
          forkThread: () => Effect.die("unused"),
        } satisfies ProviderAdapter.ProviderAdapterV2SessionRuntime;
      }),
  };
}

function makeTestLayer(
  name: string,
  recordedTurns: Array<{
    readonly threadId: ThreadId;
    readonly runId: string;
    readonly text: string;
  }>,
  waiters: Map<
    string,
    Deferred.Deferred<{
      readonly threadId: ThreadId;
      readonly runId: string;
      readonly text: string;
    }>
  >,
) {
  const layerDatabase = SqlitePersistence.layerMemory;
  const configLayer = Layer.effect(
    ServerConfig.ServerConfig,
    ProviderReplayHarness.makeReplayServerConfig(name).pipe(
      Effect.map((config) => ({ ...config, managedDevPc: true })),
      Effect.orDie,
    ),
  ).pipe(Layer.provide(NodeServices.layer));

  const instructionLayer = TurnInstructions.layer.pipe(
    Layer.provide(Layer.mergeAll(configLayer, NodeServices.layer, layerDatabase)),
  );

  return Layer.mergeAll(
    layerDatabase,
    configLayer,
    instructionLayer,
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
    EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
    ProviderReplayHarness.layerWithRegistry(
      { name },
      ProviderAdapterRegistry.layerFromAdapters([makeRecordingAdapter(recordedTurns, waiters)]),
      { databaseLayer: layerDatabase, runEffectWorker: false },
    ).pipe(Layer.provide(instructionLayer)),
  );
}

it.effect(
  "preserves pending freshContext rotation across failed command commits and consumes once on commit",
  () => {
    const recordedTurns: Array<{
      readonly threadId: ThreadId;
      readonly runId: string;
      readonly text: string;
    }> = [];
    return Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const sql = yield* SqlClient.SqlClient;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const config = yield* ServerConfig.ServerConfig;
      const directory = NodePath.join(config.stateDir, "turn-instructions");
      NodeFS.mkdirSync(directory, { recursive: true });

      for (const fault of ["none", "events_write", "consume_write", "snapshot_write"] as const) {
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
        } else if (fault === "consume_write") {
          yield* sql`CREATE TRIGGER sim_consume_fail BEFORE INSERT ON aldo_consumed_fresh_context
          BEGIN SELECT RAISE(ABORT, 'simulated consume write failure'); END`;
          const rejected = yield* Effect.exit(send(`rotate-${fault}`, `msg-${fault}-1`));
          assert.ok(Exit.isFailure(rejected));
          yield* sql`DROP TRIGGER sim_consume_fail`;
        } else if (fault === "snapshot_write") {
          yield* sql`CREATE TRIGGER sim_snapshot_fail BEFORE INSERT ON aldo_run_rotation_instructions
          BEGIN SELECT RAISE(ABORT, 'simulated snapshot write failure'); END`;
          const rejected = yield* Effect.exit(send(`rotate-${fault}`, `msg-${fault}-1`));
          assert.ok(Exit.isFailure(rejected));
          yield* sql`DROP TRIGGER sim_snapshot_fail`;
        }

        if (fault !== "none") {
          const consumed = yield* sql<{ readonly rev: number }>`
            SELECT rev FROM aldo_consumed_fresh_context WHERE thread_id = ${threadId}
          `;
          const snapshots = yield* sql<{ readonly run_id: string }>`
            SELECT run_id FROM aldo_run_rotation_instructions WHERE thread_id = ${threadId}
          `;
          const proj = yield* projections.getThreadProjection(threadId);
          assert.strictEqual(consumed.length, 0);
          assert.strictEqual(snapshots.length, 0);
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
    }).pipe(Effect.provide(makeTestLayer("rotation-commit", recordedTurns, new Map())));
  },
);

it.effect(
  "delivers managed per-thread packets on normal and rotated turns and preserves the committed rotation packet across later delta writes",
  () => {
    const recordedTurns: Array<{
      readonly threadId: ThreadId;
      readonly runId: string;
      readonly text: string;
    }> = [];
    const waiters = new Map<
      string,
      Deferred.Deferred<{
        readonly threadId: ThreadId;
        readonly runId: string;
        readonly text: string;
      }>
    >();
    return Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const config = yield* ServerConfig.ServerConfig;
      const directory = NodePath.join(config.stateDir, "turn-instructions");
      NodeFS.mkdirSync(directory, { recursive: true });

      const createThread = (threadId: ThreadId, cmd: string) =>
        orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make(cmd),
          threadId,
          projectId: ProjectId.make("p"),
          title: "Managed delivery",
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: config.baseDir,
          createdBy: "user",
          creationSource: "web",
        });

      const send = (threadId: ThreadId, cmd: string, msg: string, text = "Continue") =>
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make(cmd),
          threadId,
          messageId: MessageId.make(msg),
          text,
          attachments: [],
          dispatchMode: { type: "start_immediately" },
          createdBy: "user",
          creationSource: "web",
        });

      const drainAndAwaitTurn = (threadId: ThreadId) =>
        Effect.gen(function* () {
          const waiter = yield* Deferred.make<{
            readonly threadId: ThreadId;
            readonly runId: string;
            readonly text: string;
          }>();
          waiters.set(threadId, waiter);
          const drained = yield* worker.drain();
          const done = yield* Deferred.poll(waiter);
          if (done._tag === "None") {
            const proj = yield* projections.getThreadProjection(threadId);
            const sql = yield* SqlClient.SqlClient;
            const outboxRows = yield* sql`SELECT * FROM orchestration_v2_effect_outbox`;
            throw new Error(
              `startTurn not called (drained=${drained}) for ${threadId}: outbox=${JSON.stringify(outboxRows)} runs=${JSON.stringify(proj.runs)}`,
            );
          }
          return yield* Deferred.await(waiter);
        });

      // 1. Normal managed turn (no handoffs, no rotation) must deliver the per-thread packet.
      const normalThread = ThreadId.make("thread:managed-normal");
      yield* createThread(normalThread, "create-normal");
      NodeFS.writeFileSync(
        NodePath.join(directory, TurnInstructions.threadInstructionFileName(normalThread)),
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 2,
          text: "TASK STATE [rev=2] Keep the original workbook intact.",
        }),
      );
      yield* send(normalThread, "dispatch-normal-1", "msg-normal-1", "Continue");
      const normalTurn = yield* drainAndAwaitTurn(normalThread);
      assert.include(normalTurn.text, "Continue");
      assert.include(normalTurn.text, "Keep the original workbook intact.");

      // 2. Rotated managed turn with rev 4 file unchanged must deliver the full rev 4 packet.
      const rotatedThread = ThreadId.make("thread:managed-rotated");
      yield* createThread(rotatedThread, "create-rotated");
      NodeFS.writeFileSync(
        NodePath.join(directory, TurnInstructions.threadInstructionFileName(rotatedThread)),
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: "TASK STATE [rev=4 full] Keep the original workbook intact.",
        }),
      );
      yield* send(rotatedThread, "dispatch-rot-1", "msg-rot-1", "Continue");
      const rotatedProj = yield* projections.getThreadProjection(rotatedThread);
      assert.strictEqual(Boolean(rotatedProj.runs.at(-1)?.freshContext), true);
      const rotatedTurn = yield* drainAndAwaitTurn(rotatedThread);
      assert.include(rotatedTurn.text, "Keep the original workbook intact.");

      // 3. Commit-vs-supply interleaving: rev 5 delta overwrites the shared file after rev 4
      //    rotation commits, BEFORE the effect worker drains. The fresh-context run must still
      //    deliver the committed rev 4 full packet (not the rev 5 delta).
      const raceThread = ThreadId.make("thread:managed-race");
      yield* createThread(raceThread, "create-race");
      const raceFile = NodePath.join(
        directory,
        TurnInstructions.threadInstructionFileName(raceThread),
      );
      NodeFS.writeFileSync(
        raceFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: "TASK STATE [rev=4 full] Keep the original workbook intact.",
        }),
      );
      yield* send(raceThread, "dispatch-race-1", "msg-race-1", "Continue");
      const raceProjAfterCommit = yield* projections.getThreadProjection(raceThread);
      const raceRun1Id = raceProjAfterCommit.runs.at(-1)!.id;
      assert.strictEqual(Boolean(raceProjAfterCommit.runs.at(-1)?.freshContext), true);

      // Overwrite the shared file with rev 5 delta before provider turn start executes.
      NodeFS.writeFileSync(
        raceFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 5,
          text: "TASK STATE [rev=5 delta] Unchanged constraints omitted.",
        }),
      );
      const raceTurn1 = yield* drainAndAwaitTurn(raceThread);
      assert.strictEqual(raceTurn1.runId, raceRun1Id);
      assert.include(raceTurn1.text, "Keep the original workbook intact.");
      assert.notInclude(raceTurn1.text, "rev=5 delta");

      // A follow-up non-rotation turn on a second thread receives the rev 5 delta.
      const deltaThread = ThreadId.make("thread:managed-delta");
      yield* createThread(deltaThread, "create-delta");
      NodeFS.writeFileSync(
        NodePath.join(directory, TurnInstructions.threadInstructionFileName(deltaThread)),
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 5,
          text: "TASK STATE [rev=5 delta] Unchanged constraints omitted.",
        }),
      );
      yield* send(deltaThread, "dispatch-delta-1", "msg-delta-1", "Next step");
      const deltaTurn = yield* drainAndAwaitTurn(deltaThread);
      assert.include(deltaTurn.text, "rev=5 delta");

      // 4. Post-commit global contract install AND ready inline handoff on a near-limit prompt
      //    (118,700 chars) must NOT displace the committed rev 4 rotation snapshot or push provider
      //    input over 120,000 chars, and the snapshot must remain retained while the run is active
      //    (Astra R56/R57 + Opus B1-T3-57).
      const nearLimitThread = ThreadId.make("thread:managed-near-limit");
      yield* createThread(nearLimitThread, "create-near-limit");
      const nearLimitFile = NodePath.join(
        directory,
        TurnInstructions.threadInstructionFileName(nearLimitThread),
      );
      const nearLimitRotText = `TASK STATE [rev=4] Keep the original workbook intact. ${"W".repeat(520)}`;
      NodeFS.writeFileSync(
        nearLimitFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: nearLimitRotText,
        }),
      );
      yield* send(
        nearLimitThread,
        "dispatch-near-limit-1",
        "msg-near-limit-1",
        "x".repeat(118_700),
      );
      const nearLimitProj = yield* projections.getThreadProjection(nearLimitThread);
      const nearLimitRunId = nearLimitProj.runs.at(-1)!.id;
      assert.strictEqual(Boolean(nearLimitProj.runs.at(-1)?.freshContext), true);
      // Install global contract, overwrite thread file with rev 5 delta, AND attach a ready inline
      // handoff BEFORE the effect worker drains.
      NodeFS.writeFileSync(
        NodePath.join(config.stateDir, "turn-instructions.json"),
        JSON.stringify({
          contract: "aldo-result",
          version: 7,
          text: `ALDO GLOBAL CONTRACT ${"G".repeat(1_276)}`,
        }),
      );
      NodeFS.writeFileSync(
        nearLimitFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 5,
          text: "TASK STATE [rev=5 delta] Unchanged constraints omitted.",
        }),
      );
      const handoffStamp = yield* DateTime.now;
      const nearLimitProviderThreadId = nearLimitProj.runs.at(-1)!.providerThreadId!;
      yield* projections.apply({
        id: EventId.make("event:rotation-inline-handoff"),
        type: "context-handoff.updated",
        threadId: nearLimitThread,
        occurredAt: handoffStamp,
        payload: {
          id: ContextHandoffId.make("handoff:rotation-inline"),
          transferId: null,
          threadId: nearLimitThread,
          targetRunId: nearLimitRunId,
          fromProviderThreadIds: [],
          toProviderThreadId: nearLimitProviderThreadId,
          coveredRunOrdinals: { from: 1, to: 1 },
          strategy: "full_thread_summary",
          status: "ready",
          summaryMessageId: null,
          summaryText: `HANDOFF-CHECK ${"h".repeat(800)}`,
          createdByProviderInstanceId: instanceId,
          createdAt: handoffStamp,
          updatedAt: handoffStamp,
        },
      });
      const nearLimitTurn = yield* drainAndAwaitTurn(nearLimitThread);
      assert.strictEqual(nearLimitTurn.runId, nearLimitRunId);
      assert.include(nearLimitTurn.text, "Keep the original workbook intact.");
      assert.notInclude(nearLimitTurn.text, "HANDOFF-CHECK");
      assert.isAtMost(nearLimitTurn.text.length, 120_000);
      const sql = yield* SqlClient.SqlClient;
      const retainedSnap = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM aldo_run_rotation_instructions WHERE run_id = ${nearLimitRunId}
      `;
      assert.strictEqual(retainedSnap[0]?.count, 1);

      // 5. Agent-sent near-limit turn with sender prefix (119,400 chars + sender note + 582-char
      //    rotation > 120,000) must include the sender prefix in budget calculation at both dispatch
      //    and supply so provider input never exceeds 120,000 chars and rev 4 stays unconsumed (Astra R56).
      NodeFS.rmSync(NodePath.join(config.stateDir, "turn-instructions.json"), { force: true });
      const agentThread = ThreadId.make("thread:managed-agent-budget");
      yield* createThread(agentThread, "create-agent-budget");
      NodeFS.writeFileSync(
        NodePath.join(directory, TurnInstructions.threadInstructionFileName(agentThread)),
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: nearLimitRotText,
        }),
      );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("dispatch-agent-budget-1"),
        threadId: agentThread,
        messageId: MessageId.make("msg-agent-budget-1"),
        text: "a".repeat(119_400),
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: ThreadId.make("thread:sender-agent"),
      });
      const agentProj = yield* projections.getThreadProjection(agentThread);
      assert.strictEqual(Boolean(agentProj.runs.at(-1)?.freshContext), false);
      const agentTurn = yield* drainAndAwaitTurn(agentThread);
      assert.isAtMost(agentTurn.text.length, 120_000);
      assert.include(agentTurn.text, "TASK STATE omitted");

      // 6. Agent-sent message whose sender note alone pushes the prompt over 120,000 chars
      //    (119,980 + 90-char sender note = 120,070) must fail cleanly before calling the provider
      //    and must never forward an oversized input to the adapter (Astra R57).
      const overCapThread = ThreadId.make("thread:managed-agent-overcap");
      yield* createThread(overCapThread, "create-agent-overcap");
      NodeFS.writeFileSync(
        NodePath.join(directory, TurnInstructions.threadInstructionFileName(overCapThread)),
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: nearLimitRotText,
        }),
      );
      const turnsBeforeOverCap = recordedTurns.length;
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("dispatch-agent-overcap-1"),
        threadId: overCapThread,
        messageId: MessageId.make("msg-agent-overcap-1"),
        text: "a".repeat(119_980),
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "mcp",
        senderThreadId: ThreadId.make("thread:sender-agent"),
      });
      yield* worker.drain();
      const overCapProj = yield* projections.getThreadProjection(overCapThread);
      assert.strictEqual(recordedTurns.length, turnsBeforeOverCap);
      assert.strictEqual(Boolean(overCapProj.runs.at(-1)?.freshContext), false);
      assert.strictEqual(overCapProj.runs.at(-1)?.status, "failed");
    }).pipe(Effect.provide(makeTestLayer("rotation-delivery", recordedTurns, waiters)));
  },
);

it.live(
  "retains a committed rotation snapshot across mid-turn restart onto a separate-home provider and clears it once the run completes",
  () => {
    const driver = ProviderDriverKind.make("codex");
    const firstId = ProviderInstanceId.make("codex-restart-first");
    const targetId = ProviderInstanceId.make("codex-restart-target");
    const RUNNING_MODEL = "running-model";
    const capabilities: OrchestrationV2ProviderCapabilities = {
      ...CodexProviderCapabilitiesV2,
      sessions: {
        ...CodexProviderCapabilitiesV2.sessions,
        supportsMultipleProviderThreadsPerSession: false,
        supportsModelSwitchInSession: false,
      },
    };
    const started: Array<{
      readonly instanceId: string;
      readonly runId: string;
      readonly attemptId: string;
      readonly text: string;
    }> = [];
    const activeRef: {
      current: {
        readonly input: ProviderAdapter.ProviderAdapterV2TurnInput;
        readonly providerTurnId: ProviderTurnId;
        readonly events: Queue.Queue<ProviderAdapter.ProviderAdapterV2Event>;
      } | null;
    } = { current: null };

    const makeRestartAdapter = (
      adapterInstanceId: ProviderInstanceId,
    ): ProviderAdapter.ProviderAdapterV2["Service"] => ({
      instanceId: adapterInstanceId,
      driver,
      getCapabilities: () => Effect.succeed(capabilities),
      planSelectionTransition: ({ current, target }) =>
        Effect.succeed(
          current.model === target.model
            ? ({ type: "apply_on_next_turn" } as const)
            : ({ type: "restart_session" } as const),
        ),
      openSession: (sessionInput) =>
        Effect.gen(function* () {
          const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
          const now = yield* DateTime.now;
          const providerSession: OrchestrationV2ProviderSession = {
            id: sessionInput.providerSessionId,
            driver,
            providerInstanceId: adapterInstanceId,
            status: "ready",
            cwd: sessionInput.runtimePolicy.cwd ?? "/fallback",
            model: sessionInput.modelSelection.model,
            capabilities,
            createdAt: now,
            updatedAt: now,
            lastError: null,
          };
          const publishTerminal = (
            active: {
              readonly input: ProviderAdapter.ProviderAdapterV2TurnInput;
              readonly providerTurnId: ProviderTurnId;
            },
            status: "completed" | "interrupted",
          ) =>
            Effect.gen(function* () {
              const occurredAt = yield* DateTime.now;
              yield* Queue.offer(events, {
                type: "provider_turn.updated",
                driver,
                providerTurn: {
                  id: active.providerTurnId,
                  providerThreadId: active.input.providerThread.id,
                  nodeId: active.input.rootNodeId,
                  runAttemptId: active.input.attemptId,
                  nativeTurnRef: {
                    driver,
                    nativeId: `native:${active.providerTurnId}`,
                    strength: "strong",
                  },
                  ordinal: active.input.providerTurnOrdinal,
                  status,
                  startedAt: occurredAt,
                  completedAt: occurredAt,
                },
              });
              yield* Queue.offer(events, {
                type: "turn.terminal",
                driver,
                providerThreadId: active.input.providerThread.id,
                providerTurnId: active.providerTurnId,
                runOrdinal: active.input.runOrdinal,
                status,
                failure: null,
                threadDisposition: "reusable",
              });
            });
          return {
            instanceId: adapterInstanceId,
            driver,
            providerSessionId: sessionInput.providerSessionId,
            providerSession,
            events: Stream.fromQueue(events),
            ensureThread: (threadInput) =>
              Effect.gen(function* () {
                const createdAt = yield* DateTime.now;
                return {
                  id: ProviderThreadId.make(
                    `provider-thread:${adapterInstanceId}:${threadInput.threadId}`,
                  ),
                  driver,
                  providerInstanceId: adapterInstanceId,
                  providerSessionId: sessionInput.providerSessionId,
                  appThreadId: threadInput.threadId,
                  ownerNodeId: null,
                  nativeThreadRef: {
                    driver,
                    nativeId: `native-thread:${adapterInstanceId}:${threadInput.threadId}`,
                    strength: "strong",
                  },
                  nativeConversationHeadRef: null,
                  status: "idle",
                  firstRunOrdinal: null,
                  lastRunOrdinal: null,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt,
                  updatedAt: createdAt,
                } satisfies OrchestrationV2ProviderThread;
              }),
            resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
            startTurn: (input) =>
              Effect.gen(function* () {
                started.push({
                  instanceId: adapterInstanceId,
                  runId: input.runId,
                  attemptId: input.attemptId,
                  text: input.message.text,
                });
                const active = {
                  input,
                  providerTurnId: ProviderTurnId.make(`provider-turn:${input.attemptId}`),
                };
                if (input.modelSelection.model === RUNNING_MODEL) {
                  const occurredAt = yield* DateTime.now;
                  activeRef.current = { ...active, events };
                  yield* Queue.offer(events, {
                    type: "provider_turn.updated",
                    driver,
                    providerTurn: {
                      id: active.providerTurnId,
                      providerThreadId: input.providerThread.id,
                      nodeId: input.rootNodeId,
                      runAttemptId: input.attemptId,
                      nativeTurnRef: {
                        driver,
                        nativeId: `native:${active.providerTurnId}`,
                        strength: "strong",
                      },
                      ordinal: input.providerTurnOrdinal,
                      status: "running",
                      startedAt: occurredAt,
                      completedAt: null,
                    },
                  });
                  return;
                }
                yield* publishTerminal(active, "completed");
              }),
            steerTurn: () => Effect.void,
            interruptTurn: () =>
              Effect.gen(function* () {
                const active = activeRef.current;
                if (active !== null) {
                  const updatedAt = yield* DateTime.now;
                  yield* Queue.offer(active.events, {
                    type: "provider_thread.updated",
                    driver,
                    providerThread: { ...active.input.providerThread, status: "idle", updatedAt },
                  });
                  yield* publishTerminal(active, "interrupted");
                  activeRef.current = null;
                }
              }),
            respondToRuntimeRequest: () => Effect.void,
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          };
        }),
    });

    const adapters = [makeRestartAdapter(firstId), makeRestartAdapter(targetId)];
    const registry = Layer.succeed(ProviderAdapterRegistry.ProviderAdapterRegistryV2, {
      get: (id: ProviderInstanceId) => Effect.succeed(adapters.find((a) => a.instanceId === id)!),
      list: () => Effect.succeed([firstId, targetId]),
      getMetadata: (id: ProviderInstanceId) =>
        Effect.succeed({
          driver,
          continuationKey: `codex:home:/${id}`,
          enabled: true,
          capabilities,
        }),
    } as never);
    const layerDatabase = SqlitePersistence.layerMemory;
    const configLayer = Layer.effect(
      ServerConfig.ServerConfig,
      ProviderReplayHarness.makeReplayServerConfig("rotation-restart-separate-home").pipe(
        Effect.map((config) => ({ ...config, managedDevPc: true })),
        Effect.orDie,
      ),
    ).pipe(Layer.provide(NodeServices.layer));
    const instructionLayer = TurnInstructions.layer.pipe(
      Layer.provide(Layer.mergeAll(configLayer, NodeServices.layer, layerDatabase)),
    );
    const testLayer = Layer.mergeAll(
      layerDatabase,
      configLayer,
      instructionLayer,
      ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
      EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
      ProviderReplayHarness.layerWithRegistry(
        { name: "rotation-restart-separate-home" },
        registry,
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ).pipe(Layer.provide(instructionLayer)),
    );

    return Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const config = yield* ServerConfig.ServerConfig;
      const sql = yield* SqlClient.SqlClient;
      const directory = NodePath.join(config.stateDir, "turn-instructions");
      NodeFS.mkdirSync(directory, { recursive: true });

      const threadId = ThreadId.make("thread:rotation-restart-own-home");
      const firstSel: ModelSelection = { instanceId: firstId, model: RUNNING_MODEL };
      const targetSel: ModelSelection = { instanceId: targetId, model: "complete" };
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("restart:create"),
        threadId,
        projectId: ProjectId.make("project:restart"),
        title: "Rotation restart",
        modelSelection: firstSel,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: config.baseDir,
        createdBy: "user",
        creationSource: "web",
      });
      const threadFile = NodePath.join(
        directory,
        TurnInstructions.threadInstructionFileName(threadId),
      );
      NodeFS.writeFileSync(
        threadFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: `TASK STATE [rev=4] Keep the original workbook intact. ${"W".repeat(200)}`,
        }),
      );

      const dispatchAndAwait = (step: string, sel: ModelSelection, targetRunId?: RunId) =>
        Effect.gen(function* () {
          const done = yield* orchestrator.streamDomainEvents.pipe(
            Stream.filter((event) =>
              step === "first"
                ? event.type === "provider-turn.updated" && event.payload.status === "running"
                : event.type === "run.updated" &&
                  (event.payload.status === "waiting" || event.payload.status === "completed"),
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* orchestrator.dispatch({
            type: "message.dispatch",
            commandId: CommandId.make(`restart:${step}`),
            threadId,
            messageId: MessageId.make(`restart:${step}`),
            text: step,
            attachments: [],
            modelSelection: sel,
            dispatchMode:
              targetRunId === undefined
                ? { type: "start_immediately" }
                : { type: "restart_active", targetRunId },
            createdBy: "user",
            creationSource: "web",
          });
          yield* worker.drain();
          yield* Fiber.join(done);
          yield* worker.drain();
          return yield* orchestrator.getThreadProjection(threadId);
        });

      const firstProj = yield* dispatchAndAwait("first", firstSel);
      const runId = firstProj.runs[0]!.id;
      assert.strictEqual(Boolean(firstProj.runs[0]?.freshContext), true);
      const snapWhileRunning = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM aldo_run_rotation_instructions WHERE run_id = ${runId}
      `;
      assert.strictEqual(snapWhileRunning[0]?.count, 1);

      // Overwrite the thread file with a rev 5 delta while the run is still active, then restart
      // the SAME run onto a separate-home provider instance.
      NodeFS.writeFileSync(
        threadFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 5,
          text: "TASK STATE [rev=5 delta] Unchanged constraints omitted.",
        }),
      );
      // An oversized mid-turn restart (119,995 user chars + 262-char committed snapshot > 120,000)
      // must be rejected BEFORE interrupting the running attempt or dropping its snapshot (Astra R58).
      const oversizedExit = yield* Effect.exit(
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("restart:oversized"),
          threadId,
          messageId: MessageId.make("restart:oversized"),
          text: "r".repeat(119_995),
          attachments: [],
          modelSelection: targetSel,
          dispatchMode: { type: "restart_active", targetRunId: runId },
          createdBy: "user",
          creationSource: "web",
        }),
      );
      assert.strictEqual(Exit.isFailure(oversizedExit), true);
      assert.strictEqual(started.length, 1);
      // A restart carrying composer terminal records whose projected length + committed snapshot
      // exceeds 120,000 must also be rejected before interrupting (Opus B1-T3-59).
      const composerOversizedExit = yield* Effect.exit(
        orchestrator.dispatch({
          type: "message.dispatch",
          commandId: CommandId.make("restart:composer-oversized"),
          threadId,
          messageId: MessageId.make("restart:composer-oversized"),
          text: `See [term-1](t3-context://v1/terminal/term-1) ${"c".repeat(56_850)}`,
          context: {
            version: 1,
            records: [
              {
                version: 1,
                kind: "terminal",
                contextId: ComposerContextId.make("term-1"),
                label: "term-1",
                terminalId: "terminal",
                terminalLabel: "Terminal",
                lineStart: 1,
                lineEnd: 1,
                text: "y".repeat(63_000),
              },
            ],
          },
          attachments: [],
          modelSelection: targetSel,
          dispatchMode: { type: "restart_active", targetRunId: runId },
          createdBy: "user",
          creationSource: "web",
        }),
      );
      assert.strictEqual(Exit.isFailure(composerOversizedExit), true);
      assert.strictEqual(started.length, 1);
      // A promoted queued agent message must be pre-checked with its real agent sender note
      // (92 chars) so 119,744 + 92 + 2 + 254 > 120,000 rejects before interrupting (Opus B2-T3-59).
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("restart:queue-agent"),
        threadId,
        messageId: MessageId.make("restart:queue-agent"),
        text: "a".repeat(119_744),
        attachments: [],
        modelSelection: targetSel,
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "mcp",
      });
      const queuedAgentRun = (yield* orchestrator.getThreadProjection(threadId)).runs.find(
        (candidate) => candidate.status === "queued",
      )!;
      const promotedAgentExit = yield* Effect.exit(
        orchestrator.dispatch({
          type: "queued-message.promote-to-steer",
          commandId: CommandId.make("restart:promote-agent"),
          threadId,
          queuedRunId: queuedAgentRun.id,
          targetRunId: runId,
        }),
      );
      assert.strictEqual(Exit.isFailure(promotedAgentExit), true);
      assert.strictEqual(started.length, 1);
      yield* orchestrator.dispatch({
        type: "queued-run.cancel",
        commandId: CommandId.make("restart:cancel-queued-agent"),
        threadId,
        runId: queuedAgentRun.id,
      });
      const snapAfterRejectedRestart = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM aldo_run_rotation_instructions WHERE run_id = ${runId}
      `;
      assert.strictEqual(snapAfterRejectedRestart[0]?.count, 1);

      const finalProj = yield* dispatchAndAwait("second", targetSel, runId);
      assert.strictEqual(
        finalProj.runs.filter((candidate) => candidate.status !== "cancelled").length,
        1,
      );
      assert.strictEqual(
        finalProj.runs.find((candidate) => candidate.id === runId)?.status,
        "completed",
      );
      assert.strictEqual(started.length, 2);
      assert.include(started[0]!.text, "Keep the original workbook intact.");
      assert.include(started[1]!.text, "Keep the original workbook intact.");
      assert.notInclude(started[1]!.text, "rev=5 delta");

      // Once the run reaches a terminal state, its per-run rotation snapshot is cleaned up.
      const snapAfterCompleted = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM aldo_run_rotation_instructions WHERE run_id = ${runId}
      `;
      assert.strictEqual(snapAfterCompleted[0]?.count, 0);
    }).pipe(Effect.provide(testLayer));
  },
);

it.live(
  "delivers a budget-deferred inline handoff once on the next short turn and persists inline delivery",
  () => {
    const driver = ProviderDriverKind.make("codex");
    const recordedTurns: Array<{
      readonly threadId: ThreadId;
      readonly runId: string;
      readonly text: string;
    }> = [];
    const waiters = new Map<
      string,
      Deferred.Deferred<{
        readonly threadId: ThreadId;
        readonly runId: string;
        readonly text: string;
      }>
    >();
    const adapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
      openSession: (input) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterV2Event>();
          return {
            instanceId,
            driver,
            providerSessionId: input.providerSessionId,
            providerSession: {
              id: input.providerSessionId,
              driver,
              providerInstanceId: instanceId,
              status: "ready" as const,
              cwd: "/tmp/deferred-handoff",
              model: modelSelection.model,
              capabilities: CodexProviderCapabilitiesV2,
              createdAt: now,
              updatedAt: now,
              lastError: null,
            },
            events: Stream.fromQueue(events),
            getModelContextWindow: () => 256_000,
            ensureThread: ({ threadId, existingProviderThread }) =>
              Effect.succeed({
                ...existingProviderThread!,
                appThreadId: threadId,
                nativeThreadRef: {
                  driver,
                  nativeId: `native-${threadId}-${existingProviderThread?.id ?? "new"}`,
                  strength: "strong" as const,
                },
                status: "idle" as const,
                updatedAt: now,
              }),
            resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
            startTurn: (turn) =>
              Effect.gen(function* () {
                const entry = {
                  threadId: turn.threadId,
                  runId: turn.runId,
                  text: turn.message.text,
                };
                recordedTurns.push(entry);
                const occurredAt = yield* DateTime.now;
                const providerTurnId = ProviderTurnId.make(`provider-turn:${turn.attemptId}`);
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn: {
                    id: providerTurnId,
                    providerThreadId: turn.providerThread.id,
                    nodeId: turn.rootNodeId,
                    runAttemptId: turn.attemptId,
                    nativeTurnRef: {
                      driver,
                      nativeId: `native:${providerTurnId}`,
                      strength: "strong",
                    },
                    ordinal: turn.providerTurnOrdinal,
                    status: "completed",
                    startedAt: occurredAt,
                    completedAt: occurredAt,
                  },
                });
                yield* Queue.offer(events, {
                  type: "turn.terminal",
                  driver,
                  providerThreadId: turn.providerThread.id,
                  providerTurnId,
                  runOrdinal: turn.runOrdinal,
                  status: "completed",
                  failure: null,
                  threadDisposition: "reusable",
                });
                const waiter = waiters.get(turn.threadId);
                if (waiter !== undefined) {
                  yield* Deferred.succeed(waiter, entry);
                }
              }),
            steerTurn: () => Effect.void,
            interruptTurn: () => Effect.void,
            respondToRuntimeRequest: () => Effect.void,
            readThreadSnapshot: () => Effect.die("unused"),
            rollbackThread: () => Effect.die("unused"),
            forkThread: () => Effect.die("unused"),
          } satisfies ProviderAdapter.ProviderAdapterV2SessionRuntime;
        }),
    };
    const registry = Layer.succeed(ProviderAdapterRegistry.ProviderAdapterRegistryV2, {
      get: () => Effect.succeed(adapter),
      list: () => Effect.succeed([instanceId]),
      getMetadata: () =>
        Effect.succeed({
          driver,
          continuationKey: "codex:default",
          enabled: true,
          capabilities: CodexProviderCapabilitiesV2,
        }),
    } as never);
    const layerDatabase = SqlitePersistence.layerMemory;
    const configLayer = Layer.effect(
      ServerConfig.ServerConfig,
      ProviderReplayHarness.makeReplayServerConfig("deferred-handoff-followup").pipe(
        Effect.map((config) => ({ ...config, managedDevPc: true })),
        Effect.orDie,
      ),
    ).pipe(Layer.provide(NodeServices.layer));
    const instructionLayer = TurnInstructions.layer.pipe(
      Layer.provide(Layer.mergeAll(configLayer, NodeServices.layer, layerDatabase)),
    );
    const testLayer = Layer.mergeAll(
      layerDatabase,
      configLayer,
      instructionLayer,
      ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
      EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
      ProviderReplayHarness.layerWithRegistry({ name: "deferred-handoff-followup" }, registry, {
        databaseLayer: layerDatabase,
        runEffectWorker: false,
      }).pipe(Layer.provide(instructionLayer)),
    );

    return Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
      const config = yield* ServerConfig.ServerConfig;
      const directory = NodePath.join(config.stateDir, "turn-instructions");
      NodeFS.mkdirSync(directory, { recursive: true });

      const threadId = ThreadId.make("thread:managed-deferred-handoff");
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("defer:create"),
        threadId,
        projectId: ProjectId.make("project:defer"),
        title: "Deferred handoff follow-up",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: config.baseDir,
        createdBy: "user",
        creationSource: "web",
      });
      const threadFile = NodePath.join(
        directory,
        TurnInstructions.threadInstructionFileName(threadId),
      );
      NodeFS.writeFileSync(
        threadFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 4,
          freshContext: { rev: 4 },
          text: `TASK STATE [rev=4] Keep the original workbook intact. ${"W".repeat(520)}`,
        }),
      );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("defer:turn1"),
        threadId,
        messageId: MessageId.make("defer:msg1"),
        text: "u".repeat(118_700),
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const proj1 = yield* projections.getThreadProjection(threadId);
      const run1 = proj1.runs.at(-1)!;
      assert.strictEqual(Boolean(run1.freshContext), true);
      const stamp = yield* DateTime.now;
      yield* projections.apply({
        id: EventId.make("event:defer-inline-handoff"),
        type: "context-handoff.updated",
        threadId,
        occurredAt: stamp,
        payload: {
          id: ContextHandoffId.make("handoff:defer-inline"),
          transferId: null,
          threadId,
          targetRunId: run1.id,
          fromProviderThreadIds: [],
          toProviderThreadId: run1.providerThreadId!,
          coveredRunOrdinals: { from: 1, to: 1 },
          strategy: "full_thread_summary",
          status: "ready",
          summaryMessageId: null,
          summaryText: `HANDOFF-CHECK ${"h".repeat(800)}`,
          createdByProviderInstanceId: instanceId,
          createdAt: stamp,
          updatedAt: stamp,
        },
      });

      const runAndComplete = (runIdToWatch: RunId) =>
        Effect.gen(function* () {
          const turnWaiter = yield* Deferred.make<{
            readonly threadId: ThreadId;
            readonly runId: string;
            readonly text: string;
          }>();
          waiters.set(threadId, turnWaiter);
          const done = yield* orchestrator.streamDomainEvents.pipe(
            Stream.filter(
              (event) =>
                event.type === "run.updated" &&
                event.payload.id === runIdToWatch &&
                (event.payload.status === "waiting" || event.payload.status === "completed"),
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* worker.drain();
          const turn = yield* Deferred.await(turnWaiter);
          yield* Fiber.join(done);
          yield* worker.drain();
          return turn;
        });

      const turn1 = yield* runAndComplete(run1.id);
      assert.include(turn1.text, "Keep the original workbook intact.");
      assert.notInclude(turn1.text, "HANDOFF-CHECK");
      assert.isAtMost(turn1.text.length, 120_000);
      const afterTurn1 = yield* projections.getThreadProjection(threadId);
      assert.strictEqual(afterTurn1.runs.at(-1)?.status, "completed");
      assert.strictEqual(
        afterTurn1.contextHandoffs.find((h) => h.id === "handoff:defer-inline")?.delivery,
        undefined,
      );

      // A native slash command (/review) MUST open the prompt at offset 0 verbatim without
      // consuming or prepending the budget-deferred inline handoff (Astra R59).
      NodeFS.writeFileSync(
        threadFile,
        JSON.stringify({
          contract: "aldo-task-state",
          version: 1,
          rev: 5,
          text: "TASK STATE [rev=5 delta] Unchanged constraints omitted.",
        }),
      );
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("defer:turn-slash"),
        threadId,
        messageId: MessageId.make("defer:msg-slash"),
        text: "/review",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const projSlash = yield* projections.getThreadProjection(threadId);
      const turnSlash = yield* runAndComplete(projSlash.runs.at(-1)!.id);
      assert.strictEqual(turnSlash.text, "/review");
      assert.strictEqual(turnSlash.text.indexOf("/"), 0);
      assert.notInclude(turnSlash.text, "HANDOFF-CHECK");
      const afterSlash = yield* projections.getThreadProjection(threadId);
      assert.strictEqual(
        afterSlash.contextHandoffs.find((h) => h.id === "handoff:defer-inline")?.delivery,
        undefined,
      );

      // Next ordinary short turn MUST pick up and deliver the budget-deferred inline handoff ONCE.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("defer:turn2"),
        threadId,
        messageId: MessageId.make("defer:msg2"),
        text: "FOLLOWUP-SHORT",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const proj2 = yield* projections.getThreadProjection(threadId);
      const turn2 = yield* runAndComplete(proj2.runs.at(-1)!.id);
      assert.include(turn2.text, "HANDOFF-CHECK");
      const afterTurn2 = yield* projections.getThreadProjection(threadId);
      assert.strictEqual(
        afterTurn2.contextHandoffs.find((h) => h.id === "handoff:defer-inline")?.delivery?.status,
        "inline",
      );

      // Third turn MUST NOT re-deliver the already-delivered handoff.
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("defer:turn3"),
        threadId,
        messageId: MessageId.make("defer:msg3"),
        text: "FOLLOWUP-THIRD",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      const proj3 = yield* projections.getThreadProjection(threadId);
      const turn3 = yield* runAndComplete(proj3.runs.at(-1)!.id);
      assert.notInclude(turn3.text, "HANDOFF-CHECK");
    }).pipe(Effect.provide(testLayer));
  },
);
