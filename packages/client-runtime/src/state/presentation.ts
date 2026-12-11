import type { MarkedText } from "../errors/translatable.ts";
import {
  resolveEnvironmentMachineKind,
  type EnvironmentMachineKind,
  type EnvironmentId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import {
  AVAILABLE_CONNECTION_STATE,
  DORMANT_CONNECTION_STATE,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import {
  connectionCatalogDisplayUrl,
  presentConnectionState,
  type EnvironmentConnectionPhase,
  type EnvironmentConnectionPresentation,
  type EnvironmentPresentation,
  type EnvironmentServerConfig,
} from "../connection/presentation.ts";
import { type EnvironmentCatalogState, enabledEnvironmentIds } from "./connections.ts";
import { hasRelayRoute } from "../connection/routes.ts";

function mapsEqual<K, V>(left: ReadonlyMap<K, V>, right: ReadonlyMap<K, V>): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const [key, value] of left) {
    if (right.get(key) !== value) {
      return false;
    }
  }
  return true;
}

function sameConnection(
  left: EnvironmentConnectionPresentation,
  right: EnvironmentConnectionPresentation,
): boolean {
  return left.phase === right.phase && left.error === right.error && left.traceId === right.traceId;
}

function sameRouteIds(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  return left.length === right.length && left.every((routeId, index) => right[index] === routeId);
}

function withoutProviders(
  config: ServerConfig | null,
  previous: EnvironmentServerConfig | null,
): EnvironmentServerConfig | null {
  if (config === null) {
    return null;
  }
  const { providers: _providers, ...next } = config;
  if (previous === null) {
    return next;
  }
  const keys = Object.keys(next) as Array<keyof EnvironmentServerConfig>;
  return keys.length === Object.keys(previous).length &&
    keys.every((key) => key in previous && previous[key] === next[key])
    ? previous
    : next;
}

export interface EnvironmentPresentationWithProviders extends Omit<
  EnvironmentPresentation,
  "serverConfig"
> {
  readonly serverConfig: ServerConfig | null;
}

export function createEnvironmentPresentationAtoms<E>(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly stateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<SupervisorConnectionState, E>>;
  readonly serverConfigValueAtom: (environmentId: EnvironmentId) => Atom.Atom<ServerConfig | null>;
  readonly cachedServerConfigsAtom?: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig | null>>;
}) {
  const presentationAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const catalog = get(input.catalogValueAtom);
      const entry = catalog.entries.get(environmentId);
      if (entry === undefined) {
        return null;
      }
      const state = AsyncResult.getOrElse(
        get(input.stateAtom(environmentId)),
        () => AVAILABLE_CONNECTION_STATE,
      );
      const previous = Option.getOrNull(get.self<EnvironmentPresentation | null>());
      // The supervisor never publishes this placeholder; an enabled one starts out connecting.
      const connection: EnvironmentConnectionPresentation =
        entry.unsupportedReason !== undefined
          ? { phase: "unsupported", error: entry.unsupportedReason, traceId: null }
          : state === AVAILABLE_CONNECTION_STATE && entry.enabled
            ? { phase: "connecting", error: null, traceId: null }
            : presentConnectionState(state);
      const next = {
        entry,
        connection:
          previous !== null && sameConnection(previous.connection, connection)
            ? previous.connection
            : connection,
        serverConfig: withoutProviders(
          input.cachedServerConfigsAtom && catalog.dormantEnvironmentIds?.has(environmentId)
            ? (get(input.cachedServerConfigsAtom).get(environmentId) ?? null)
            : get(input.serverConfigValueAtom(environmentId)),
          previous?.serverConfig ?? null,
        ),
        refusedRouteIds:
          previous !== null && sameRouteIds(previous.refusedRouteIds, state.refusedRouteIds)
            ? previous.refusedRouteIds
            : state.refusedRouteIds,
      } satisfies EnvironmentPresentation;
      return previous !== null &&
        previous.entry === next.entry &&
        previous.connection === next.connection &&
        previous.serverConfig === next.serverConfig &&
        previous.refusedRouteIds === next.refusedRouteIds
        ? previous
        : next;
    }).pipe(Atom.withLabel(`environment-presentation:${environmentId}`)),
  );

  const DORMANT_CONNECTION_PRESENTATION = presentConnectionState(DORMANT_CONNECTION_STATE);

  function dormantPresentation(
    entry: EnvironmentCatalogState["entries"] extends ReadonlyMap<EnvironmentId, infer E>
      ? E
      : never,
    config: ServerConfig | null,
    previous: EnvironmentPresentation | null,
  ): EnvironmentPresentation {
    const connection: EnvironmentConnectionPresentation =
      entry.unsupportedReason !== undefined
        ? { phase: "unsupported", error: entry.unsupportedReason, traceId: null }
        : DORMANT_CONNECTION_PRESENTATION;
    const next = {
      entry,
      connection:
        previous !== null && sameConnection(previous.connection, connection)
          ? previous.connection
          : connection,
      serverConfig: withoutProviders(config, previous?.serverConfig ?? null),
      refusedRouteIds:
        previous !== null &&
        sameRouteIds(previous.refusedRouteIds, DORMANT_CONNECTION_STATE.refusedRouteIds)
          ? previous.refusedRouteIds
          : DORMANT_CONNECTION_STATE.refusedRouteIds,
    } satisfies EnvironmentPresentation;
    return previous !== null &&
      previous.entry === next.entry &&
      previous.connection === next.connection &&
      previous.serverConfig === next.serverConfig &&
      previous.refusedRouteIds === next.refusedRouteIds
      ? previous
      : next;
  }

  let previous: ReadonlyMap<EnvironmentId, EnvironmentPresentation> = new Map();
  const presentationsAtom = Atom.make((get) => {
    const catalog = get(input.catalogValueAtom);
    const dormant = catalog.dormantEnvironmentIds;
    const cachedConfigs =
      input.cachedServerConfigsAtom && dormant !== undefined && dormant.size > 0
        ? get(input.cachedServerConfigsAtom)
        : null;
    const next = new Map<EnvironmentId, EnvironmentPresentation>();
    for (const [environmentId, entry] of catalog.entries) {
      if (dormant?.has(environmentId)) {
        next.set(
          environmentId,
          dormantPresentation(
            entry,
            cachedConfigs?.get(environmentId) ?? null,
            previous.get(environmentId) ?? null,
          ),
        );
        continue;
      }
      const presentation = get(presentationAtom(environmentId));
      if (presentation !== null) {
        next.set(environmentId, presentation);
      }
    }
    if (mapsEqual(previous, next)) {
      return previous;
    }
    previous = next;
    return previous;
  }).pipe(Atom.withLabel("environment-presentations"));

  // Enabled environments only, like the full server-configs map, but without providers, so
  // capability checks on every sidebar row and markdown link skip provider status pushes.
  const serverConfigsAtom = Atom.make((get) => {
    const catalog = get(input.catalogValueAtom);
    const presentations = get(presentationsAtom);
    const next = new Map<EnvironmentId, EnvironmentServerConfig>();
    for (const environmentId of enabledEnvironmentIds(catalog)) {
      const serverConfig = presentations.get(environmentId)?.serverConfig;
      if (serverConfig != null) {
        next.set(environmentId, serverConfig);
      }
    }
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, EnvironmentServerConfig>>(),
    );
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("environment-server-configs-without-providers"));

  const providersByEnvironmentAtom = Atom.make((get) => {
    const catalog = get(input.catalogValueAtom);
    const dormant = catalog.dormantEnvironmentIds;
    const cachedConfigs =
      input.cachedServerConfigsAtom && dormant !== undefined && dormant.size > 0
        ? get(input.cachedServerConfigsAtom)
        : null;
    const next = new Map<EnvironmentId, ReadonlyArray<ServerProvider>>();
    for (const environmentId of catalog.entries.keys()) {
      const providers =
        cachedConfigs !== null && dormant?.has(environmentId)
          ? cachedConfigs.get(environmentId)?.providers
          : get(input.serverConfigValueAtom(environmentId))?.providers;
      if (providers !== undefined) {
        next.set(environmentId, providers);
      }
    }
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>>(),
    );
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("environment-providers"));

  // Enabled environments only, like serverConfigsAtom: a disabled connection keeps its cached
  // config, and its accounts would otherwise count in usage limits. Usage limits ride on provider
  // statuses, so these surfaces rebuild on every push by design.
  const presentationsWithProvidersAtom = Atom.make((get) => {
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, EnvironmentPresentationWithProviders>>(),
    );
    const catalog = get(input.catalogValueAtom);
    const presentations = get(presentationsAtom);
    const dormant = catalog.dormantEnvironmentIds;
    const cachedConfigs =
      input.cachedServerConfigsAtom && dormant !== undefined && dormant.size > 0
        ? get(input.cachedServerConfigsAtom)
        : null;
    const next = new Map<EnvironmentId, EnvironmentPresentationWithProviders>();
    for (const environmentId of enabledEnvironmentIds(catalog)) {
      const presentation = presentations.get(environmentId);
      if (presentation === undefined) continue;
      const serverConfig =
        cachedConfigs !== null && dormant?.has(environmentId)
          ? (cachedConfigs.get(environmentId) ?? null)
          : get(input.serverConfigValueAtom(environmentId));
      const prior = previous?.get(environmentId);
      next.set(
        environmentId,
        prior !== undefined &&
          prior.entry === presentation.entry &&
          prior.connection === presentation.connection &&
          prior.refusedRouteIds === presentation.refusedRouteIds &&
          prior.serverConfig === serverConfig
          ? prior
          : { ...presentation, serverConfig },
      );
    }
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  }).pipe(Atom.withLabel("environment-presentations-with-providers"));

  return {
    presentationAtom,
    presentationsAtom,
    serverConfigsAtom,
    providersByEnvironmentAtom,
    presentationsWithProvidersAtom,
  };
}

export interface EnvironmentConnectionSummary {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly displayUrl: string;
  readonly isRelayManaged: boolean;
  readonly isEnabled: boolean;
  readonly connectionState: EnvironmentConnectionPhase;
  readonly connectionError: string | null;
  /** `connectionError` as marked text; display sites resolve it with `resolveMarkedText`. */
  readonly i18nConnectionError?: MarkedText;
  readonly connectionErrorTraceId: string | null;
}

export function projectEnvironmentConnectionSummary(
  environmentId: EnvironmentId,
  environment: EnvironmentPresentation,
): EnvironmentConnectionSummary {
  return {
    environmentId,
    environmentLabel: environment.entry.target.label,
    displayUrl: connectionCatalogDisplayUrl(environment.entry) ?? "",
    isRelayManaged: hasRelayRoute(environment.entry),
    isEnabled: environment.entry.enabled,
    connectionState: environment.connection.phase,
    connectionError: environment.connection.error,
    ...(environment.connection.i18nError === undefined
      ? {}
      : { i18nConnectionError: environment.connection.i18nError }),
    connectionErrorTraceId: environment.connection.traceId,
  };
}

export function createEnvironmentSummaryAtoms(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly presentationAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentPresentation | null>;
  readonly presentationsAtom?: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
}) {
  const environmentIdsAtom = Atom.make((get) => {
    const next = [...get(input.catalogValueAtom).entries.keys()];
    const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentId>>());
    return previous !== null &&
      previous.length === next.length &&
      next.every((id, index) => id === previous[index])
      ? previous
      : next;
  });
  const identitiesAtom = Atom.make((get) => {
    const next = [...get(input.catalogValueAtom).entries].map(([environmentId, entry]) => ({
      environmentId,
      label: entry.target.label,
    }));
    const previous = Option.getOrNull(
      get.self<ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>>(),
    );
    return previous !== null &&
      previous.length === next.length &&
      next.every(
        (value, index) =>
          value.environmentId === previous[index]?.environmentId &&
          value.label === previous[index]?.label,
      )
      ? previous
      : next;
  });
  const environmentAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => {
      const presentation = get(input.presentationAtom(environmentId));
      if (presentation === null) return null;
      const next = projectEnvironmentConnectionSummary(environmentId, presentation);
      const previous = Option.getOrNull(get.self<EnvironmentConnectionSummary | null>());
      if (
        previous !== null &&
        previous.environmentId === next.environmentId &&
        previous.environmentLabel === next.environmentLabel &&
        previous.displayUrl === next.displayUrl &&
        previous.isRelayManaged === next.isRelayManaged &&
        previous.isEnabled === next.isEnabled &&
        previous.connectionState === next.connectionState &&
        previous.connectionError === next.connectionError &&
        previous.connectionErrorTraceId === next.connectionErrorTraceId
      )
        return previous;
      return next;
    }),
  );
  const environmentsAtom = Atom.make((get) => {
    const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentConnectionSummary>>());
    const next: Array<EnvironmentConnectionSummary> = [];
    if (input.presentationsAtom !== undefined) {
      const prevById =
        previous === null ? null : new Map(previous.map((item) => [item.environmentId, item]));
      for (const [environmentId, presentation] of get(input.presentationsAtom)) {
        const projected = projectEnvironmentConnectionSummary(environmentId, presentation);
        const prior = prevById?.get(environmentId);
        next.push(
          prior !== undefined &&
            prior.environmentId === projected.environmentId &&
            prior.environmentLabel === projected.environmentLabel &&
            prior.displayUrl === projected.displayUrl &&
            prior.isRelayManaged === projected.isRelayManaged &&
            prior.isEnabled === projected.isEnabled &&
            prior.connectionState === projected.connectionState &&
            prior.connectionError === projected.connectionError &&
            prior.connectionErrorTraceId === projected.connectionErrorTraceId
            ? prior
            : projected,
        );
      }
    } else {
      for (const environmentId of get(input.catalogValueAtom).entries.keys()) {
        const environment = get(environmentAtom(environmentId));
        if (environment !== null) next.push(environment);
      }
    }
    return previous !== null &&
      previous.length === next.length &&
      next.every((value, index) => value === previous[index])
      ? previous
      : next;
  }).pipe(Atom.withLabel("environment-connection-summaries"));
  const connectedEnvironmentIdsAtom = Atom.make((get) => {
    const catalog = get(input.catalogValueAtom);
    const dormant = catalog.dormantEnvironmentIds;
    const next = get(environmentIdsAtom).filter(
      (id) => !dormant?.has(id) && get(environmentAtom(id))?.connectionState === "connected",
    );
    const previous = Option.getOrNull(get.self<ReadonlyArray<EnvironmentId>>());
    return previous !== null &&
      previous.length === next.length &&
      next.every((id, index) => id === previous[index])
      ? previous
      : next;
  });
  const machineByIdAtom = Atom.make((get) => {
    const presentations = input.presentationsAtom ? get(input.presentationsAtom) : null;
    const next = new Map(
      get(environmentIdsAtom).map(
        (environmentId) =>
          [
            environmentId,
            resolveEnvironmentMachineKind(
              (presentations
                ? presentations.get(environmentId)?.serverConfig
                : get(input.presentationAtom(environmentId))?.serverConfig) ?? null,
            ),
          ] as const,
      ),
    );
    const previous = Option.getOrNull(
      get.self<ReadonlyMap<EnvironmentId, EnvironmentMachineKind>>(),
    );
    return previous !== null && mapsEqual(previous, next) ? previous : next;
  });
  const pullRequestsSupportedAtom = Atom.make((get) => {
    if (input.presentationsAtom) {
      for (const presentation of get(input.presentationsAtom).values()) {
        if (presentation.serverConfig !== null) return true;
      }
      return false;
    }
    return get(environmentIdsAtom).some(
      (environmentId) =>
        (get(input.presentationAtom(environmentId))?.serverConfig ?? null) !== null,
    );
  });
  const issuesSupportedAtom = Atom.make((get) => {
    if (input.presentationsAtom) {
      for (const presentation of get(input.presentationsAtom).values()) {
        if (presentation.serverConfig?.environment.capabilities.issues === true) return true;
      }
      return false;
    }
    return get(environmentIdsAtom).some(
      (environmentId) =>
        get(input.presentationAtom(environmentId))?.serverConfig?.environment.capabilities
          .issues === true,
    );
  });
  return {
    environmentIdsAtom,
    connectedEnvironmentIdsAtom,
    identitiesAtom,
    environmentsAtom,
    machineByIdAtom,
    pullRequestsSupportedAtom,
    issuesSupportedAtom,
  };
}
