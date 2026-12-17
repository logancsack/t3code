// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const backend = vi.hoisted(() => ({ send: vi.fn(), turn: vi.fn(), profile: vi.fn() }));
vi.mock("./homeOutbox", () => ({
  keepHomeMessage: async () => {},
  dropHomeMessage: async () => {},
  homeMessages: async () => [],
}));
vi.mock("./assistantApi", () => ({
  aldoAssistant: { send: backend.send, turn: backend.turn },
  requestAldoProfile: backend.profile,
  aldoAssistantInfo: async () => ({ available: true, images: null }),
}));
vi.mock("./directory", () => ({
  getAldoEnvironments: () => [],
  requestAldoDirectoryRefresh: vi.fn(),
  subscribeAldoEnvironments: () => () => {},
}));
vi.mock("./screen", () => ({ aldoOnScreen: () => null, subscribeAldoOnScreen: () => () => {} }));
vi.mock("../components/ui/toast", () => ({ toastManager: { add: vi.fn() } }));
vi.mock("./AldoBrief", () => ({ AldoBriefEntry: () => null }));
vi.mock("./AldoLiveCard", () => ({ AldoThreadCard: () => null }));
vi.mock("./AldoFrame", () => ({ AldoFrame: () => null }));
vi.mock("./AldoPlanPicker", () => ({ AldoPlanPicker: () => null }));
vi.mock("./homeFeed", () => ({
  noteAldoAnswered: vi.fn(),
  useAldoHomeFeed: (select: (state: { home: null }) => unknown) => select({ home: null }),
}));
vi.mock("./presenceReactions", () => ({ acknowledgeAldo: vi.fn(), setAldoReading: vi.fn() }));
vi.mock("./firstView", () => ({ useAldoFirstViewHold: vi.fn() }));
vi.mock("./arrive", () => ({ useAldoArrive: () => ({}), useAldoArrived: () => true }));

import { AldoComposer, AldoConversation } from "./AldoAssistant";
import { seedAldoComposer, useAldoAssistant } from "./assistantSession";
import { useAldoHomeDraft } from "./homeDraft";

let root: Root;
let container: HTMLDivElement;
let touch = false;
let account = 0;
beforeEach(() => {
  touch = false;
  sessionStorage.clear();
  backend.profile.mockReset().mockResolvedValue({ id: "u1" });
  document.cookie = `aldo-who=${(++account).toString(16).padStart(32, "0")}; Path=/`;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: touch && query === "(pointer: coarse)",
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView = vi.fn();
  useAldoAssistant.setState({ entries: [], historyLoaded: true, unsent: null });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.cookie = "aldo-who=; Max-Age=0; Path=/";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function type(text: string) {
  await act(async () => {
    const input = container.querySelector("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function send(text: string) {
  await type(text);
  const button = container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!;
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(container.querySelector("textarea")!.value).toBe("");
}

const taken = { kind: "taken", sessionId: "as_dom000000000" };

it("keeps Send enabled for three taps, sends each at once, and accepts another send while a reply arrives", async () => {
  type Turn = { sessionId: string; reply: string; calls: [] };
  const completions: ((turn: Turn) => void)[] = [];
  backend.send.mockResolvedValue(taken);
  backend.turn.mockImplementation(() => new Promise<Turn>((resolve) => completions.push(resolve)));
  await act(async () =>
    root.render(
      <>
        <AldoConversation feed={[]} />
        <AldoComposer chips={[]} onChip={vi.fn()} />
      </>,
    ),
  );
  await send("Plan dinner");
  await send("For four people");
  await send("Make it vegetarian");
  expect(container.textContent).toContain("Plan dinner");
  expect(container.textContent).toContain("For four people");
  expect(container.textContent).toContain("Make it vegetarian");
  // Nothing waits behind another message's reply, and nothing says "queued" or "sending" for a message that went.
  expect(backend.send).toHaveBeenCalledTimes(3);
  expect(container.textContent).not.toMatch(/Queued|Sending/);
  await act(async () =>
    completions[0]!({
      sessionId: "as_dom000000000",
      reply: "First paragraph.\n\nAnother paragraph still arriving.",
      calls: [],
    }),
  );
  expect(container.textContent).toContain("First paragraph.");
  expect(container.textContent).toContain("Another paragraph still arriving.");
  const reply = [...container.querySelectorAll("p")].filter((p) =>
    p.textContent?.includes("First paragraph."),
  );
  expect(reply).toHaveLength(1);
  expect(reply[0]?.textContent).toContain("Another paragraph still arriving.");
  await send("Include a shopping list");
  expect(backend.send).toHaveBeenCalledTimes(4);
  for (let i = 1; i < 4; i++) {
    await act(async () =>
      completions[i]!({ sessionId: "as_dom000000000", reply: `Reply ${i}`, calls: [] }),
    );
  }
  expect(backend.send.mock.calls.map((call) => call[2])).toEqual([
    "Plan dinner",
    "For four people",
    "Make it vegetarian",
    "Include a shopping list",
  ]);
  expect(useAldoAssistant.getState().replying).toBe(false);
});

it("says a message isn't sent yet when Aldo can't be reached, and sends it on Try again", async () => {
  vi.useFakeTimers();
  backend.send.mockRejectedValue(new TypeError("Failed to fetch"));
  backend.turn.mockResolvedValue("unknown");
  await act(async () =>
    root.render(
      <>
        <AldoConversation feed={[]} />
        <AldoComposer chips={[]} onChip={vi.fn()} />
      </>,
    ),
  );
  await send("Hi");
  await act(async () => vi.advanceTimersByTimeAsync(3_000));
  expect(container.textContent).toContain("Sending…");
  await act(async () => vi.advanceTimersByTimeAsync(4_000));
  expect(container.textContent).toContain("Can't reach Aldo yet. Still trying.");
  // The browser's own words never show.
  expect(container.textContent).not.toContain("Failed to fetch");
  backend.send.mockResolvedValue(taken);
  backend.turn.mockResolvedValue({ sessionId: "as_dom000000000", reply: "Hello.", calls: [] });
  const retry = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "Try again",
  )!;
  await act(async () => retry.click());
  expect(container.textContent).toContain("Hello.");
  expect(container.textContent).not.toMatch(/Sending|Try again/);
  vi.useRealTimers();
});

it.each([
  ["touch", true, false],
  ["mouse", false, true],
])(
  "with %s input, focus stays in the field after sending: %s",
  async (_input, isTouch, keepsFocus) => {
    touch = isTouch;
    backend.send.mockImplementation(() => new Promise(() => {}));
    await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
    const field = container.querySelector("textarea")!;
    field.focus();
    await send("Hello");
    expect(document.activeElement === field).toBe(keepsFocus);
  },
);

it("replaces untouched seeded words, then keeps a draft the user edited", async () => {
  useAldoAssistant.setState({ unsent: null });
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  for (const unsent of ["Roll", "Roll the board", "Roll the board forward", ""]) {
    await act(async () => useAldoAssistant.setState({ unsent }));
    expect(container.querySelector("textarea")!.value).toBe(unsent);
  }
  await type("My own draft");
  await act(async () => useAldoAssistant.setState({ unsent: "New suggestion" }));
  expect(container.querySelector("textarea")!.value).toBe("New suggestion My own draft");
});

async function remount() {
  await act(async () => root.render(null));
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
}

it("restores this account's draft after Home unmounts, including without a network read", async () => {
  backend.profile.mockImplementation(() => {
    throw new Error("Offline");
  });
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("Unsent words\nwith another line");
  const previous = container.querySelector("textarea");
  await remount();
  expect(container.querySelector("textarea")).not.toBe(previous);
  expect(container.querySelector("textarea")!.value).toBe("Unsent words\nwith another line");
  expect(backend.profile).not.toHaveBeenCalled();
});

it("keeps explicit erasing and sending cleared after remount", async () => {
  backend.send.mockImplementation(() => new Promise(() => {}));
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("Erase me");
  await type("");
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("");
  await send("Send me");
  expect(sessionStorage.getItem("aldo:home:draft")).toBeNull();
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("");
});

it("drops the old account's draft when the account cookie rotates or disappears", async () => {
  const first = "a".repeat(32);
  document.cookie = `aldo-who=${first}; Path=/`;
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("Private first account words");
  document.cookie = `aldo-who=${"b".repeat(32)}; Path=/`;
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("");
  await type("Private second account words");
  document.cookie = "aldo-who=; Max-Age=0; Path=/";
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("");
  await type("Unverified words");
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("");
  document.cookie = `aldo-who=${first}; Path=/`;
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("");
});

it("merges seeded words with the restored draft", async () => {
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("My draft");
  await act(async () => root.render(null));
  await act(async () => useAldoAssistant.setState({ unsent: "About this:" }));
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  expect(container.querySelector("textarea")!.value).toBe("About this: My draft");
});

it("does not let a delayed send erase a newer remounted draft", async () => {
  let finishSend!: () => void;
  backend.send.mockImplementation(() => new Promise(() => {}));
  await act(async () =>
    root.render(
      <AldoComposer chips={[]} onChip={vi.fn()} onSend={(send) => (finishSend = send)} />,
    ),
  );
  await type("Message being sent");
  await act(async () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click(),
  );
  await remount();
  await type("New draft");
  await act(async () => finishSend());
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("New draft");
});

it("does not let an old mounted setter overwrite the cookie's new owner", async () => {
  const setters: Record<string, (text: string) => void> = {};
  function Draft({ name }: { name: string }) {
    const [text, setText] = useAldoHomeDraft();
    setters[name] = setText;
    return <output>{text}</output>;
  }
  await act(async () => root.render(<Draft key="old" name="old" />));
  await act(async () => setters.old!("First account"));
  document.cookie = `aldo-who=${"c".repeat(32)}; Path=/`;
  await act(async () =>
    root.render(
      <>
        <Draft key="old" name="old" />
        <Draft key="new" name="new" />
      </>,
    ),
  );
  await act(async () => setters.new!("Second account"));
  await act(async () => setters.old!("Do not overwrite"));
  await act(async () => root.render(<Draft key="remounted" name="new" />));
  expect(container.textContent).toBe("Second account");
});

it("restores a draft and consumes a seed once through StrictMode replay", async () => {
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("My draft");
  await act(async () => root.render(null));
  await act(async () => useAldoAssistant.setState({ unsent: "About this:" }));
  await act(async () =>
    root.render(
      <StrictMode>
        <AldoComposer chips={[]} onChip={vi.fn()} />
      </StrictMode>,
    ),
  );
  expect(container.querySelector("textarea")!.value).toBe("About this: My draft");
});

it("restores only an unexpired draft belonging to this account", async () => {
  using _now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const who = (++account).toString(16).padStart(32, "0");
  document.cookie = `aldo-who=${who}; Path=/`;
  sessionStorage.setItem(
    "aldo:home:draft",
    JSON.stringify({ who, text: "My saved request", until: 2000 }),
  );
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  expect(container.querySelector("textarea")!.value).toBe("My saved request");
  await act(async () => root.render(null));
  sessionStorage.setItem(
    "aldo:home:draft",
    JSON.stringify({ who, text: "Expired request", until: 999 }),
  );
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  expect(container.querySelector("textarea")!.value).toBe("");
  expect(sessionStorage.getItem("aldo:home:draft")).toBeNull();
});

it("keeps obvious credentials out of persisted text and clears draft storage on sign-out", async () => {
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("Compare these quotes");
  expect(sessionStorage.getItem("aldo:home:draft")).not.toBeNull();
  await type("api_key=sk-abcdefghijklmnopqrstuvwxyz");
  expect(sessionStorage.getItem("aldo:home:draft")).toBeNull();
  await type("Compare these quotes");
  const { clearAldoHomeDraft } = await import("./homeDraft");
  clearAldoHomeDraft();
  expect(sessionStorage.getItem("aldo:home:draft")).toBeNull();
});

it("replaces composer text only when editing explicitly requests replacement", async () => {
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await type("A different request");
  await act(async () =>
    useAldoAssistant.setState({ unsent: "Original saved request", unsentMode: "replace" }),
  );
  expect(container.querySelector("textarea")!.value).toBe("Original saved request");
  expect(useAldoAssistant.getState().unsentMode).toBeNull();
});

it("appends a confirmed idea even when the first idea is still untouched", async () => {
  await act(async () => root.render(<AldoComposer chips={[]} onChip={vi.fn()} />));
  await act(async () => seedAldoComposer("First idea"));
  await act(async () => seedAldoComposer("Second idea", "append"));
  const field = container.querySelector("textarea")!;
  expect(field.value).toBe("First idea\n\nSecond idea");
  await type("My edited draft");
  await act(async () => seedAldoComposer("Third idea", "append"));
  expect(field.value).toBe("My edited draft\n\nThird idea");
  await remount();
  expect(container.querySelector("textarea")!.value).toBe("My edited draft\n\nThird idea");
});
