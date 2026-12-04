// @effect-diagnostics nodeBuiltinImport:off
/**
 * Per-turn managed instructions from `<stateDir>/turn-instructions.json` and optional per-thread
 * files under `<stateDir>/turn-instructions/`, recorded per run so Aldo reads results by version.
 */
import * as NodeCrypto from "node:crypto";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS, type RunId, type ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fn from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as ServerConfig from "../config.ts";
import { ensureAldoSchema } from "./AldoSchema.ts";

const decode = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      contract: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,79}$/)),
      version: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 })),
      text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(12_000)),
    }),
  ),
);

const decodeThread = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      contract: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,79}$/)),
      version: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 })),
      rev: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 })),
      ),
      text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(20_000)),
      freshContext: Schema.optional(
        Schema.Struct({
          rev: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000_000 })),
        }),
      ),
    }),
  ),
);

/** Injective, path-traversal-safe filename for per-thread managed turn instructions. */
export function threadInstructionFileName(threadId: string): string {
  const encoded = encodeURIComponent(threadId);
  return encoded.length <= 180 && encoded !== "." && encoded !== ".."
    ? `${encoded}.json`
    : `${NodeCrypto.createHash("sha256").update(threadId).digest("hex")}.json`;
}

/** The file's instructions, or null when it is malformed or would push the turn over its limit. */
export function parseTurnInstructions(value: string, userTextLength = 0) {
  if (value.length > 16_000) return null;
  const instructions = Option.getOrNull(decode(value));
  return instructions &&
    userTextLength + 2 + instructions.text.length <= PROVIDER_SEND_TURN_MAX_INPUT_CHARS
    ? instructions
    : null;
}

/** Per-thread instructions, or null when malformed or exceeding the turn's input budget. */
function parseThreadTurnInstructions(value: string, existingLength = 0) {
  if (value.length > 28_000) return null;
  const instructions = Option.getOrNull(decodeThread(value));
  return instructions &&
    existingLength + 2 + instructions.text.length <= PROVIDER_SEND_TURN_MAX_INPUT_CHARS
    ? instructions
    : null;
}

const OMITTED_TASK_STATE_MARKER =
  "TASK STATE omitted: turn exceeds input limit. Run `aldo state` before acting.";

function isManagedTaskStatePayload(raw: string): boolean {
  if (raw.length <= 28_000) {
    return Option.isSome(decodeThread(raw));
  }
  return raw.includes('"aldo-task-state"');
}

// A provider can read slash input as a native command's arguments; context must not join them.
const isSlashCommand = (text: string) => /^\/[^\s/]+(?:\s|$)/.test(text);

export interface SuppliedTurnInstructions {
  readonly contract: string;
  readonly version: number;
}

export class TurnInstructions extends Context.Service<
  TurnInstructions,
  {
    /** True when running inside a managed Aldo workspace (`managedDevPc: true`). */
    readonly enabled?: boolean;
    /** The text to send with this run's message, or "" for none. Records what it answers. */
    readonly supply: (input: {
      readonly runId: RunId;
      readonly threadId?: ThreadId | string;
      readonly userText: string;
    }) => Effect.Effect<string>;
    readonly supplied: (
      runIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, SuppliedTurnInstructions>>;
    /** Checks for an unconsumed freshContext rotation revision without mutating state. */
    readonly pendingFreshContext: (input: {
      readonly threadId: ThreadId;
      readonly alreadyFresh?: boolean;
      readonly userText?: string;
    }) => Effect.Effect<{
      readonly rev: number;
      readonly freshContext: boolean;
      readonly text: string;
    } | null>;
    /** Persists a consumed freshContext rotation revision (run inside the command commit transaction). */
    readonly markFreshContextConsumed: (input: {
      readonly threadId: ThreadId;
      readonly rev: number;
      readonly runId?: RunId;
      readonly text?: string;
    }) => Effect.Effect<void, SqlError.SqlError>;
    /** Consumes a one-shot freshContext rotation revision from the per-thread instructions file. */
    readonly consumeFreshContext: (input: {
      readonly threadId: ThreadId;
      readonly alreadyFresh?: boolean;
      readonly userText?: string;
    }) => Effect.Effect<boolean>;
  }
>()("t3/managedDevPc/TurnInstructions") {}

const none: TurnInstructions["Service"] = {
  enabled: false,
  supply: Fn.constant(Effect.succeed("")),
  supplied: Fn.constant(Effect.succeed(new Map())),
  pendingFreshContext: Fn.constant(Effect.succeed(null)),
  markFreshContextConsumed: Fn.constant(Effect.void),
  consumeFreshContext: Fn.constant(Effect.succeed(false)),
};

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  // Only a managed workspace has the file, and only its database gets the table.
  if (!config.managedDevPc) return none;
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(config.stateDir, "turn-instructions.json");
  const threadDir = path.join(config.stateDir, "turn-instructions");
  yield* ensureAldoSchema().pipe(Effect.provideService(SqlClient.SqlClient, sql));

  const readThreadFile = (threadId: string) =>
    fileSystem
      .readFileString(path.join(threadDir, threadInstructionFileName(threadId)))
      .pipe(Effect.orElseSucceed(() => null));

  const supply = Effect.fn("TurnInstructions.supply")(
    function* (input: {
      readonly runId: RunId;
      readonly threadId?: ThreadId | string;
      readonly userText: string;
    }) {
      if (isSlashCommand(input.userText)) return "";
      let globalText = "";
      const rawGlobal = yield* fileSystem
        .readFileString(file)
        .pipe(Effect.orElseSucceed(() => null));
      if (rawGlobal !== null) {
        const instructions = parseTurnInstructions(rawGlobal, input.userText.length);
        if (instructions !== null) {
          // Unrecorded global contract would be read back as never sent, so a DB failure sends none.
          const recorded = yield* sql`
            INSERT INTO aldo_turn_instructions (run_id, contract, version)
            VALUES (${input.runId}, ${instructions.contract}, ${instructions.version})
            ON CONFLICT (run_id) DO UPDATE SET contract = excluded.contract, version = excluded.version
          `.pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (recorded) globalText = instructions.text;
        }
      }

      let threadText = "";
      const usedLen = input.userText.length + (globalText ? 2 + globalText.length : 0);
      const snapshot = yield* sql<{ readonly text: string }>`
        SELECT text FROM aldo_run_rotation_instructions WHERE run_id = ${input.runId}
      `;
      if (snapshot[0] !== undefined) {
        if (usedLen + 2 + snapshot[0].text.length <= PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
          threadText = snapshot[0].text;
        } else if (
          usedLen + 2 + OMITTED_TASK_STATE_MARKER.length <=
          PROVIDER_SEND_TURN_MAX_INPUT_CHARS
        ) {
          threadText = OMITTED_TASK_STATE_MARKER;
        }
      } else if (input.threadId) {
        const rawThread = yield* readThreadFile(input.threadId);
        if (rawThread !== null) {
          const threadInstr = parseThreadTurnInstructions(rawThread, usedLen);
          if (threadInstr !== null) {
            threadText = threadInstr.text;
          } else if (
            isManagedTaskStatePayload(rawThread) &&
            usedLen + 2 + OMITTED_TASK_STATE_MARKER.length <= PROVIDER_SEND_TURN_MAX_INPUT_CHARS
          ) {
            threadText = OMITTED_TASK_STATE_MARKER;
          }
        }
      }

      if (globalText && threadText) return `${globalText}\n\n${threadText}`;
      return threadText || globalText;
    },
    Effect.orElseSucceed(() => ""),
  );

  const pendingFreshContext = Effect.fn("TurnInstructions.pendingFreshContext")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly alreadyFresh?: boolean;
      readonly userText?: string;
    }) {
      if (input.userText && isSlashCommand(input.userText)) return null;
      const rawThread = yield* readThreadFile(input.threadId);
      if (rawThread === null) return null;
      const userLen = input.userText?.length ?? 0;
      const rawGlobal = yield* fileSystem
        .readFileString(file)
        .pipe(Effect.orElseSucceed(() => null));
      const globalInstr = rawGlobal !== null ? parseTurnInstructions(rawGlobal, userLen) : null;
      const usedLen = userLen + (globalInstr ? 2 + globalInstr.text.length : 0);
      const threadInstr = parseThreadTurnInstructions(rawThread, usedLen);
      const rev = threadInstr?.freshContext?.rev;
      if (threadInstr === null || rev === undefined || rev < 1) return null;
      const existing = yield* sql<{ readonly rev: number }>`
        SELECT rev FROM aldo_consumed_fresh_context WHERE thread_id = ${input.threadId}
      `;
      if ((existing[0]?.rev ?? 0) >= rev) return null;
      return { rev, freshContext: input.alreadyFresh !== true, text: threadInstr.text };
    },
    Effect.orElseSucceed(() => null),
  );

  const markFreshContextConsumed = Effect.fn("TurnInstructions.markFreshContextConsumed")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly rev: number;
      readonly runId?: RunId;
      readonly text?: string;
    }) {
      yield* sql`
        INSERT INTO aldo_consumed_fresh_context (thread_id, rev)
        VALUES (${input.threadId}, ${input.rev})
        ON CONFLICT (thread_id) DO UPDATE SET rev = MAX(aldo_consumed_fresh_context.rev, excluded.rev)
      `;
      if (input.runId !== undefined && input.text !== undefined) {
        yield* sql`
          INSERT INTO aldo_run_rotation_instructions (run_id, thread_id, rev, text)
          VALUES (${input.runId}, ${input.threadId}, ${input.rev}, ${input.text})
          ON CONFLICT (run_id) DO UPDATE SET
            thread_id = excluded.thread_id,
            rev = excluded.rev,
            text = excluded.text
        `;
      }
    },
  );

  const consumeFreshContext = Effect.fn("TurnInstructions.consumeFreshContext")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly alreadyFresh?: boolean;
      readonly userText?: string;
    }) {
      const pending = yield* pendingFreshContext(input);
      if (pending === null) return false;
      yield* markFreshContextConsumed({ threadId: input.threadId, rev: pending.rev });
      return pending.freshContext;
    },
    Effect.orElseSucceed(() => false),
  );

  const supplied = Effect.fn("TurnInstructions.supplied")(
    function* (runIds: ReadonlyArray<string>) {
      if (runIds.length === 0) return new Map<string, SuppliedTurnInstructions>();
      const rows = yield* sql<{
        readonly run_id: string;
        readonly contract: string;
        readonly version: number;
      }>`
        SELECT run_id, contract, version FROM aldo_turn_instructions
        WHERE run_id IN ${sql.in(runIds)}
      `;
      return new Map(
        rows.map((row) => [row.run_id, { contract: row.contract, version: row.version }]),
      );
    },
    Effect.orElseSucceed(() => new Map<string, SuppliedTurnInstructions>()),
  );

  return TurnInstructions.of({
    enabled: true,
    supply,
    supplied,
    pendingFreshContext,
    markFreshContextConsumed,
    consumeFreshContext,
  });
});

export const layer = Layer.effect(TurnInstructions, make.pipe(Effect.orDie));
