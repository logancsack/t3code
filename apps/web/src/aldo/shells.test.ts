import { EnvironmentId } from "@t3tools/contracts";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { AldoEnvironment } from "./directory";

const host = vi.hoisted(() => ({
  sync: null as ((environments: ReadonlyArray<AldoEnvironment>) => Promise<void>) | null,
  template: { providers: [] as Record<string, unknown>[], environment: {}, settings: {} },
  settings: {} as Record<string, unknown>,
  cached: new Map<string, string>(),
  local: new Map<string, string>(),
  seeds: vi.fn(),
  refreshed: vi.fn(),
  seedShells: vi.fn(),
  shells: {} as Record<string, unknown>,
}));

vi.mock("../connection/storage", async () => {
  const { withAldoTemplate } = await import("./serverConfig.logic");
  return {
    readCachedShells: async () => new Map(),
    seedEnvironmentCache: host.seedShells,
    seedMissingServerConfigs: async (
      config: typeof host.template,
      ids: EnvironmentId[],
      settings: Record<string, unknown>,
    ) => {
      host.seeds(ids);
      const written: EnvironmentId[] = [];
      const kept: EnvironmentId[] = [];
      for (const id of ids) {
        const next = withAldoTemplate(host.cached.get(id), config, settings);
        if (next === null) kept.push(id);
        else {
          host.cached.set(id, next);
          written.push(id);
        }
      }
      return { written, kept };
    },
  };
});
vi.mock("../rpc/atomRegistry", () => ({
  appAtomRegistry: {
    get: (atom: string) =>
      atom === "dormant"
        ? new Set(["aldo-sleeping"])
        : new Map([["aldo-sleeping", { connection: { phase: "available" } }]]),
    subscribe: () => () => undefined,
    refresh: host.refreshed,
  },
}));
vi.mock("../connection/catalog", () => ({
  environmentCatalog: { dormantEnvironmentIdsAtom: "dormant" },
}));
vi.mock("../state/presentation", () => ({
  environmentPresentations: { presentationsAtom: "presentations" },
}));
vi.mock("../state/server", () => ({
  serverEnvironment: {
    cachedProjectionsAtom: "cached-configs",
    configProjection: ({ environmentId }: { environmentId: string }) => environmentId,
  },
}));
vi.mock("../state/shell", () => ({
  environmentShell: { cachedStatesAtom: "cached-shells", stateAtom: vi.fn() },
}));
vi.mock("./threadApi", () => ({
  fetchAldoShells: vi.fn(async () => host.shells),
  offerAldoShell: vi.fn(),
}));
vi.mock("./api", () => ({ isAldoCloud: true }));
vi.mock("./directory", () => ({
  setAldoDirectorySync: (sync: typeof host.sync) => {
    host.sync = sync;
  },
}));
vi.mock("./machineSettings", () => ({
  getAldoMachineSettings: () => host.settings,
  loadAldoMachineSettings: async () => host.settings,
  subscribeAldoMachineSettings: () => () => undefined,
}));
vi.mock("./serverConfig", () => ({ aldoServerConfigTemplate: async () => host.template }));
vi.mock("./startingThreads", () => ({
  aldoShowsStartingThread: () => false,
  clearLeftoverAldoThreads: async () => undefined,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  host.cached.clear();
  host.local.clear();
  host.seeds.mockClear();
  host.refreshed.mockClear();
  host.seedShells.mockReset();
  host.shells = {};
  host.template = { providers: [], environment: {}, settings: {} };
  host.sync = null;
  host.settings = {};
});

it("updates an already-seeded sleeping picker when models change, including across visits", async () => {
  const id = EnvironmentId.make("aldo-sleeping");
  const provider = {
    instanceId: "claudeAgent",
    driver: "claudeAgent",
    checkedAt: "2026-11-19T01:00:00Z",
    usageLimits: { checkedAt: "2026-11-19T01:00:00Z", windows: [] },
    models: [{ slug: "incumbent", name: "Incumbent", isDefault: true }],
  };
  host.template.providers = [provider];
  host.cached.set(id, JSON.stringify({ config: { providers: [provider], settings: {} } }));
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (key: string) => host.local.get(key) ?? null,
      setItem: (key: string, value: string) => host.local.set(key, value),
    },
  });
  (await import("./shells")).installAldoShellSync();
  host.shells = { sleeping: { snapshotSequence: 1 } };
  const environment: AldoEnvironment = {
    environmentId: id,
    threadId: "sleeping",
    label: "Sleeping",
    repo: "",
    branch: "",
    state: "stopped",
    shellSequence: 1,
  };
  const sync = async () => {
    await host.sync!([environment]);
    // Model seeding is intentionally detached from shell downloads; drain its resolved promises.
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const cached = () => JSON.parse(host.cached.get(id)!).config;
  await sync();
  expect(host.seeds).toHaveBeenCalledOnce();
  await sync();
  expect(host.seeds).toHaveBeenCalledOnce();

  const future = { slug: "future", name: "Future", capabilities: { reasoning: ["high"] } };
  host.template.providers = [
    { ...provider, checkedAt: "2026-11-19T02:00:00Z", models: [...provider.models, future] },
  ];
  await sync();
  expect(cached().providers[0].models).toEqual([...provider.models, future]);
  expect(host.refreshed).toHaveBeenCalledWith("cached-configs");
  expect(host.refreshed).not.toHaveBeenCalledWith(id);

  // A new page loads the persisted modelsChecked entry for the same provider IDs.
  vi.resetModules();
  (await import("./shells")).installAldoShellSync();
  const renamed = {
    ...future,
    name: "Future model",
    capabilities: { reasoning: ["high", "xhigh"] },
  };
  host.template.providers = [
    { ...provider, checkedAt: "2026-11-19T03:00:00Z", models: [...provider.models, renamed] },
  ];
  await sync();
  expect(cached().providers[0].models).toEqual([...provider.models, renamed]);
  expect(host.seeds).toHaveBeenCalledTimes(3);

  host.template.providers = [
    {
      ...host.template.providers[0],
      checkedAt: "2026-11-19T04:00:00Z",
      usageLimits: { checkedAt: "2026-11-19T04:00:00Z", windows: [{ usedPercent: 20 }] },
    },
  ];
  await sync();
  expect(host.seeds).toHaveBeenCalledTimes(3);
  const configRefreshes = host.refreshed.mock.calls.filter(
    ([atom]) => atom === "cached-configs",
  ).length;
  host.settings = { responseStreamingMode: "turn" };
  await sync();
  expect(host.refreshed.mock.calls.filter(([atom]) => atom === "cached-configs")).toHaveLength(
    configRefreshes + 1,
  );
  expect(cached().settings.responseStreamingMode).toBe("turn");
  expect(cached().providers[0].models[0].isDefault).toBe(true);

  host.template.providers = [
    {
      ...host.template.providers[0],
      checkedAt: "2026-11-19T05:00:00Z",
      availability: "unavailable",
    },
  ];
  await sync();
  expect(cached().providers[0].availability).toBe("unavailable");
});

it("refreshes the shared shell cache once per changed batch and leaves dormant runtime atoms closed", async () => {
  const id = EnvironmentId.make("aldo-sleeping");
  host.shells = { sleeping: { snapshotSequence: 3 } };
  (await import("./shells")).installAldoShellSync();
  const environment: AldoEnvironment = {
    environmentId: id,
    threadId: "sleeping",
    label: "Sleeping",
    repo: "",
    branch: "",
    state: "stopped",
    shellSequence: 3,
  };
  await host.sync!([environment]);
  expect(host.seedShells).toHaveBeenCalledWith({
    environmentId: id,
    shell: { snapshotSequence: 3 },
    serverConfig: null,
    fromDirectory: true,
  });
  expect(host.refreshed.mock.calls.filter(([atom]) => atom === "cached-shells")).toHaveLength(1);
  expect(host.refreshed).not.toHaveBeenCalledWith(id);
  await host.sync!([environment]);
  expect(host.refreshed.mock.calls.filter(([atom]) => atom === "cached-shells")).toHaveLength(1);
  host.shells = { sleeping: { snapshotSequence: 4 } };
  await host.sync!([{ ...environment, shellSequence: 4 }]);
  expect(host.refreshed.mock.calls.filter(([atom]) => atom === "cached-shells")).toHaveLength(2);
});

it("waits for successful cache writes before bulk refresh when another shell fails", async () => {
  const id = EnvironmentId.make("aldo-sleeping");
  const badId = EnvironmentId.make("aldo-bad");
  host.shells = { sleeping: { snapshotSequence: 2 }, bad: { snapshotSequence: 2 } };
  let finishWrite!: () => void;
  const writing = new Promise<void>((resolve) => {
    finishWrite = resolve;
  });
  host.seedShells.mockImplementation(
    async ({ environmentId }: { environmentId: EnvironmentId }) => {
      if (environmentId === badId) throw new Error("Invalid cache row");
      await writing;
    },
  );
  (await import("./shells")).installAldoShellSync();
  const environment: AldoEnvironment = {
    environmentId: id,
    threadId: "sleeping",
    label: "Sleeping",
    repo: "",
    branch: "",
    state: "stopped",
    shellSequence: 2,
  };
  const syncing = host.sync!([
    { ...environment, environmentId: badId, threadId: "bad" },
    environment,
  ]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(host.refreshed.mock.calls.filter(([atom]) => atom === "cached-shells")).toHaveLength(0);
  finishWrite();
  await syncing;
  expect(host.refreshed.mock.calls.filter(([atom]) => atom === "cached-shells")).toHaveLength(1);
});

it("retries a stale response and a failed cache write without needing a newer directory", async () => {
  const id = EnvironmentId.make("aldo-sleeping");
  const environment: AldoEnvironment = {
    environmentId: id,
    threadId: "sleeping",
    label: "Sleeping",
    repo: "",
    branch: "",
    state: "stopped",
    shellSequence: 4,
  };
  const settled = { snapshotSequence: 4, threads: [{ id: "one", settledOverride: "settled" }] };
  host.shells = {
    sleeping: { snapshotSequence: 3, threads: [{ id: "one", settledOverride: null }] },
  };
  (await import("./shells")).installAldoShellSync();
  await host.sync!([environment]);
  expect(host.seedShells).not.toHaveBeenCalled();
  host.shells = { sleeping: settled };
  host.seedShells.mockRejectedValueOnce(new Error("temporary storage error"));
  await host.sync!([environment]);
  await host.sync!([environment]);
  expect(host.seedShells).toHaveBeenCalledTimes(2);
  expect(host.seedShells.mock.calls.at(-1)?.[0].shell).toEqual(settled);
});

it("applies a newer listing received while a sleeping machine's older shell is downloading", async () => {
  const environment: AldoEnvironment = {
    environmentId: "aldo-sleeping",
    threadId: "sleeping",
    label: "Sleeping",
    repo: "",
    branch: "",
    state: "stopped",
    shellSequence: 3,
  };
  const first = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  host.seedShells.mockImplementationOnce(() => {
    started.resolve();
    return first.promise;
  });
  (await import("./shells")).installAldoShellSync();
  host.shells = { sleeping: { snapshotSequence: 3 } };
  const older = host.sync!([environment]);
  await started.promise;
  host.shells = { sleeping: { snapshotSequence: 4 } };
  const newer = host.sync!([{ ...environment, shellSequence: 4 }]);
  first.resolve();
  await Promise.all([older, newer]);
  expect(host.seedShells.mock.calls.map(([input]) => input.shell.snapshotSequence)).toEqual([3, 4]);
});
