import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentSessionAtoms } from "@t3tools/client-runtime/state/session";
import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  type AuthSessionState,
  AuthRelayConfigureScope,
  type EnvironmentId,
  sessionGrantsScope,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { isAldoCloud, isAldoEnvironmentId } from "../aldo/api";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentAtomList, environmentIdsKey } from "./environmentAtomList";

const EMPTY_SESSION_RESULT = AsyncResult.initial<AuthSessionState>();
const liveEnvironmentSession = createEnvironmentSessionAtoms(connectionAtomRuntime);
export const environmentSession = {
  ...liveEnvironmentSession,
  sessionStateAtom: Atom.family((environmentId: EnvironmentId) =>
    Atom.readable(
      (get) =>
        get(environmentCatalog.dormantEnvironmentIdsAtom).has(environmentId)
          ? EMPTY_SESSION_RESULT
          : get(liveEnvironmentSession.sessionStateAtom(environmentId)),
      (refresh) => refresh(liveEnvironmentSession.sessionStateAtom(environmentId)),
    ),
  ),
};
export const environmentSessionStatesAtom = environmentAtomList(
  "web-environment-session-states",
  environmentSession.sessionStateAtom,
);

const EMPTY_SESSION_STATE_ATOM = Atom.make(AsyncResult.initial<AuthSessionState>());

export function useEnvironmentScope(
  environmentId: EnvironmentId | null,
  scope: AuthEnvironmentScope,
): boolean {
  // Select the grant: every revalidation emits a new result, and most consumers are list rows.
  return useAtomValue(
    environmentId === null
      ? EMPTY_SESSION_STATE_ATOM
      : environmentSession.sessionStateAtom(environmentId),
    (result) => hasEnvironmentScope(environmentId, result, scope),
  );
}

export function useEnvironmentCanConfigureRelay(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(
    environmentId === null
      ? EMPTY_SESSION_STATE_ATOM
      : environmentSession.sessionStateAtom(environmentId),
    (result) => sessionHasScope(result, AuthRelayConfigureScope),
  );
}

export function readEnvironmentCanConfigureRelay(environmentId: EnvironmentId): boolean {
  const result = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return sessionHasScope(result, AuthRelayConfigureScope);
}

export function sessionHasScope(
  result: AsyncResult.AsyncResult<AuthSessionState, unknown>,
  scope: AuthEnvironmentScope,
): boolean {
  const session = AsyncResult.getOrElse(result, () => null);
  return result._tag !== "Failure" && session !== null && sessionGrantsScope(session, scope);
}

function hasEnvironmentScope(
  environmentId: EnvironmentId | null,
  result: AsyncResult.AsyncResult<AuthSessionState, unknown>,
  scope: AuthEnvironmentScope,
): boolean {
  if (sessionHasScope(result, scope)) return true;
  // Sleeping Aldo cloud environments are dormant (no live WebSocket session yet),
  // so Aldo routes operate commands (settle, archive, pin, rename) through its own
  // signed-in server endpoint. Once a live session exists or fails, honor it directly.
  return (
    isAldoCloud &&
    environmentId !== null &&
    isAldoEnvironmentId(environmentId) &&
    scope === AuthOrchestrationOperateScope &&
    result._tag !== "Failure" &&
    AsyncResult.getOrElse(result, () => null) === null
  );
}

const environmentsWithScopeAtom = Atom.family((key: string) => {
  const [scope, idsKey = ""] = key.split(/\n(.*)/s) as [AuthEnvironmentScope, string?];
  const ids = idsKey === "" ? [] : (idsKey.split("\n") as EnvironmentId[]);
  const statesAtom = environmentSessionStatesAtom(idsKey);
  return Atom.make((get) => {
    const states = get(statesAtom);
    return new Set(ids.filter((id, index) => hasEnvironmentScope(id, states[index]!, scope)));
  }).pipe(Atom.withLabel(`web-environments-with-scope:${key}`));
});

export function useEnvironmentsWithScope(
  environments: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
  scope: AuthEnvironmentScope,
): ReadonlySet<EnvironmentId> {
  return useAtomValue(
    environmentsWithScopeAtom(
      `${scope}\n${environmentIdsKey(environments.map(({ environmentId }) => environmentId))}`,
    ),
  );
}

export function readEnvironmentScope(
  environmentId: EnvironmentId,
  scope: AuthEnvironmentScope,
): boolean {
  return hasEnvironmentScope(
    environmentId,
    appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
    scope,
  );
}

const EMPTY_PREPARED_CONNECTION_ATOM = Atom.make(Option.none()).pipe(
  Atom.withLabel("web-prepared-connection:empty"),
);

export function usePreparedConnection(environmentId: EnvironmentId | null) {
  return useAtomValue(
    environmentId === null
      ? EMPTY_PREPARED_CONNECTION_ATOM
      : environmentSession.preparedConnectionValueAtom(environmentId),
  );
}

export function readPreparedConnection(environmentId: EnvironmentId) {
  return Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
}

/** data survives SWR revalidation; isPending applies only before first resolve. */
export function useEnvironmentSessionState(environmentId: EnvironmentId | null) {
  const result = useAtomValue(
    environmentId === null
      ? EMPTY_SESSION_STATE_ATOM
      : environmentSession.sessionStateAtom(environmentId),
  );
  return {
    data: AsyncResult.getOrElse(result, () => null),
    hasError: result._tag === "Failure",
    isPending: result.waiting,
  };
}
