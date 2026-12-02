// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import * as DateTime from "effect/DateTime";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({ shell: null as unknown, status: "live", load: vi.fn() }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => ({ status: mocks.status }) }));
vi.mock("../state/entities", () => ({ useThreadShell: () => mocks.shell }));
vi.mock("../state/shell", () => ({ environmentShell: { stateValueAtom: () => null } }));
vi.mock("./liveFrames", () => ({ useAldoGpuRender: () => null }));
vi.mock("./chunkPrefetch", () => ({ loadAldoOptionalCode: mocks.load }));
vi.mock("./liveWork", () => ({ shellWork: vi.fn() }));
import { useAldoLiveWork } from "./useLiveWork";

function Probe() {
  const work = useAldoLiveWork({ environmentId: "aldo-machine", threadId: "thread" });
  return <output>{work?.doing ?? (work ? "Working" : "Idle")}</output>;
}
const liveShell = () => ({
  latestRun: { status: "running", startedAt: null, requestedAt: "2026-12-01T00:00:00Z" },
  runtime: { status: "running", activityStartedAt: null },
  source: {
    liveWork: {
      kind: "tool",
      startedAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
      tool: { id: "tool" },
      plan: { step: "Run the checks", completedSteps: 1, totalSteps: 3 },
    },
  },
});
beforeEach(() => {
  mocks.shell = null;
  mocks.status = "live";
  mocks.load.mockReset();
});

async function withProbe(
  run: (container: HTMLDivElement, rerender: () => Promise<void>) => Promise<void>,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const rerender = async () => {
    await act(() => root.render(<Probe />));
  };
  try {
    await rerender();
    await run(container, rerender);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
}

it("does not load timeline wording for an idle or cached card", async () => {
  await withProbe(async (container, rerender) => {
    expect(container.textContent).toBe("Idle");
    expect(mocks.load).not.toHaveBeenCalled();
    mocks.shell = liveShell();
    mocks.status = "cached";
    await rerender();
    expect(container.textContent).toBe("Idle");
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
it("shows the plan immediately, then the existing rich tool words when ready", async () => {
  mocks.shell = liveShell();
  let ready!: (module: unknown) => void;
  mocks.load.mockReturnValue(
    new Promise((resolve) => {
      ready = resolve;
    }),
  );
  await withProbe(async (container) => {
    expect(container.textContent).toBe("Running the checks");
    expect(mocks.load).toHaveBeenCalledOnce();
    await act(async () => ready({ shellWork: () => ({ doing: "Reading example.com" }) }));
    expect(container.textContent).toBe("Reading example.com");
  });
});
it("keeps the current plan and does not retry in a render loop after a failed optional load", async () => {
  mocks.shell = liveShell();
  mocks.load.mockRejectedValue(new Error("Offline"));
  await withProbe(async (container, rerender) => {
    expect(container.textContent).toBe("Running the checks");
    await rerender();
    await rerender();
    expect(container.textContent).toBe("Running the checks");
    expect(mocks.load).toHaveBeenCalledOnce();
  });
});
