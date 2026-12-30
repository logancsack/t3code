// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { AldoHomeConversation } from "./homeApi";
const host = vi.hoisted(() => ({
  phone: true,
  close: vi.fn(),
  toggle: vi.fn(),
  actions: vi.fn(),
  connection: { phase: "connected", protocol: 2, cachedProtocol: 2 },
  providerConnected: true,
  feed: {
    home: { conversations: [] as AldoHomeConversation[], handoffs: [] },
    error: null,
    supported: true,
  },
}));
vi.mock("../state/presentation", () => ({
  useEnvironmentPresentation: () => ({
    presentation: {
      connection: { phase: host.connection.phase },
      serverConfig: {
        environment: { orchestrationProtocolVersion: host.connection.cachedProtocol },
      },
    },
  }),
}));
vi.mock("../state/session", async (original) => ({
  ...(await original<typeof import("../state/session")>()),
  usePreparedConnection: () => ({
    _tag: "Some",
    value: { descriptor: { orchestrationProtocolVersion: host.connection.protocol } },
  }),
}));
vi.mock("./useAldoAccounts", () => ({
  useAldoAccounts: () => ({ accounts: { opencode: { connected: host.providerConnected } } }),
}));
vi.mock("../hooks/useMediaQuery", () => ({ useIsMobile: () => host.phone }));
vi.mock("./developerTools", () => ({ useAldoDeveloperTools: () => true }));
vi.mock("./layers", () => ({ aldoLayersActive: () => true, closeAldoThread: host.close }));
vi.mock("./homeFeed", () => ({ useAldoHomeRead: () => host.feed, refreshAldoHome: vi.fn() }));
vi.mock("../rightPanelStore", () => ({
  useRightPanelStore: { getState: () => ({ open: vi.fn(), toggleVisibility: host.toggle }) },
}));
vi.mock("./workspaceApi", () => ({
  fetchAldoPreviews: async () => ({ running: false, ports: [], services: [] }),
  fetchAldoPullRequests: async () => [],
  fetchAldoCost: async () => null,
  aldoPreviewUrl: vi.fn(),
  mergeAldoPullRequest: vi.fn(),
  stopAldoFollowThrough: vi.fn(),
}));
vi.mock("./AldoComputer", () => ({
  AldoGpuComputerControl: () => null,
  useAldoComputerAsk: () => {},
}));
vi.mock("./AldoMachine", () => ({
  AldoMachineMenuSection: () => null,
  useAldoMachineOffer: () => {},
}));
vi.mock("./AldoHandoffCard", () => ({ openAldoHandoffTakeover: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, onClick }: { children: ReactNode; onClick: () => void }) => (
    <a href="#" onClick={onClick}>
      {children}
    </a>
  ),
}));
import { AldoThreadHeader } from "./AldoThreadHeader";

let root: Root, container: HTMLDivElement;
const title = "Widen the Home column while keeping Android keyboard behavior";
const place = {
  name: "aldo + t3code",
  repos: ["logan/aldo", "logan/t3code"],
  project: null,
  detail: "Repositories",
  activeAt: null,
};
const thread = (threadId: string, name: string) =>
  ({
    ref: threadId,
    thread: { environmentId: "aldo-a", threadId },
    title: name,
    repos: place.repos,
    branch: "main",
    state: "done",
    machine: "asleep",
    at: "2026-10-29T00:00:00.000Z",
  }) satisfies AldoHomeConversation;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host.phone = true;
  host.connection = { phase: "connected", protocol: 2, cachedProtocol: 2 };
  host.providerConnected = true;
  host.close.mockClear();
  host.toggle.mockClear();
  host.actions.mockClear();
  host.feed.home.conversations = [thread("one", title), thread("two", "Another thread")];
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () =>
    root.render(
      <AldoThreadHeader
        environmentId={"aldo-a" as EnvironmentId}
        threadId={"one" as ThreadId}
        title={title}
        place={place}
        working
        titleEditor={null}
        onActions={host.actions}
        isServerThread
        actionsRef={null}
        actionsClassName=""
      />,
    ),
  );
}
async function click(label: string) {
  const el = [...document.querySelectorAll<HTMLElement>('button,[role="menuitem"]')].find(
    (e) => e.getAttribute("aria-label") === label || e.textContent?.trim() === label,
  );
  expect(el, label).toBeTruthy();
  await act(async () => el!.click());
}

it("a phone's app bar goes back to Chat with a Chat › Title breadcrumb and task popover", async () => {
  await render();
  expect(container.querySelector("h2")?.textContent).toBe(title);
  expect(container.textContent).toContain("Chat›");
  expect(container.textContent).toContain("Aldo · Working");
  await click("Back to Chat");
  expect(host.close).toHaveBeenCalledOnce();

  await click(`Chat › ${title} Aldo · Working, about this task`);
  await vi.waitFor(() =>
    expect(document.querySelector('[data-slot="popover-popup"]')?.textContent).toContain(
      "Tasks in Aldo",
    ),
  );
  expect(document.querySelector('[data-slot="popover-popup"]')?.textContent).toContain(
    "Another thread",
  );
  await click(`Task actions for ${title}`);
  expect(host.actions).toHaveBeenCalledOnce();
});

it("a phone opens files, terminal and changes from the menu; a desktop keeps the breadcrumbs and its panel toggle", async () => {
  await render();
  await click("Task tools");
  await click("Files, terminal and changes");
  expect(host.toggle).toHaveBeenCalledOnce();

  await act(async () => root.unmount());
  document.body.innerHTML = "";
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  host.phone = false;
  await render();
  expect(container.querySelector('[aria-label="Task breadcrumb"]')).not.toBeNull();
  await click("Task tools");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Open agent browser"));
  expect(document.body.textContent).not.toContain("Files, terminal and changes");
});

it.each([true, false])("shows Stopped by you in the thread header on phone=%s", async (phone) => {
  host.phone = phone;
  host.feed.home.conversations = [
    {
      thread: { environmentId: "aldo-a", threadId: "one" },
      state: "stopped",
    } as AldoHomeConversation,
  ];
  await render();
  expect(container.textContent).toContain("Stopped by you");
  expect(container.textContent).not.toContain("Working");
});

it.each([
  { phase: "connecting", protocol: 1, providerConnected: true, showsAction: false },
  { phase: "connected", protocol: 2, providerConnected: true, showsAction: false },
  { phase: "connected", protocol: 1, providerConnected: false, showsAction: false },
  { phase: "connected", protocol: 1, providerConnected: true, showsAction: true },
])(
  "offers the follow-up in Task tools only for a connected older computer with a model ($phase, protocol $protocol, provider $providerConnected)",
  async ({ phase, protocol, providerConnected, showsAction }) => {
    host.connection = { phase, protocol, cachedProtocol: 1 };
    host.providerConnected = providerConnected;
    await render();
    expect(container.textContent).not.toContain("Continue on a new machine");
    expect(container.textContent).not.toContain("Start a follow-up with another model");
    await click("Task tools");
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull());
    const actions = Array.from(document.querySelectorAll('[role="menuitem"]'));
    const item = actions.find(
      (action) => action.textContent === "Start a follow-up with another model",
    );
    expect(Boolean(item)).toBe(showsAction);
    if (showsAction) {
      await click("Start a follow-up with another model");
      await vi.waitFor(() =>
        expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Use OpenCode"),
      );
    }
  },
);
