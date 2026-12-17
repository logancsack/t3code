// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const seed = vi.hoisted(() => vi.fn());
vi.mock("./assistantSession", () => ({ seedAldoComposer: seed }));
vi.mock("./onboarding", () => ({ useAldoInterests: () => null }));
vi.mock("../state/aldoWorkspaceUsage", () => ({
  useAldoWorkspaceUsage: () => ({
    state: { status: "ready", usage: { configured: true, metered: false } },
    refresh: vi.fn(),
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
const { AldoWelcome } = await import("./AldoWelcome");

it("leaves a draft untouched until the person chooses to add an optional idea", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  seed.mockReset();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () =>
      root.render(
        <>
          <AldoWelcome sourceReady={false} />
          <div data-aldo-composer="page">
            <textarea defaultValue="My existing request" />
          </div>
        </>,
      ),
    );
    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(seed).not.toHaveBeenCalled();
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent === label)!;
    await act(async () => button("Show me a few ideas").click());
    await act(async () => button("Make this reply shorter").click());
    expect(seed).not.toHaveBeenCalled();
    expect(container.querySelector("textarea")!.value).toBe("My existing request");
    await act(async () => button("Add to draft").click());
    expect(seed).toHaveBeenCalledTimes(1);
    expect(seed).toHaveBeenCalledWith(expect.stringContaining("Make this reply shorter"), "append");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
