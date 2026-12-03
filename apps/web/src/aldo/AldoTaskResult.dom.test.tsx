// @vitest-environment jsdom
vi.mock("../components/ChatMarkdown", () => ({
  default: ({ text }: { text: string }) => <span>{text}</span>,
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import AldoTaskResultDetails from "./AldoTaskResultDetails";
import type { TaskResult } from "./taskResult.logic";

const result = (overrides: Partial<TaskResult> = {}): TaskResult => ({
  state: "finished",
  doneWhen: [
    {
      criterion: "Fix the RL Export counter in the UI",
      met: true,
      evidence: "Updated bocca1_rl_ui/index.html to show KTO samples.",
    },
  ],
  checked: ["human_rl_feedback.jsonl row count (209 total)"],
  notChecked: ["Automated export run"],
  decided: [
    {
      what: "Changed the tab badge to KTO samples",
      why: "Zero-repeat queues increment KTO samples on every vote",
      undo: "Revert the 2-line edit in bocca1_rl_ui/index.html",
    },
  ],
  ...overrides,
});

let container: HTMLDivElement;
let root: Root;

const render = (r: TaskResult) =>
  act(async () => root.render(<AldoTaskResultDetails result={r} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("collapses the entire completion report behind one drop-down until opened", async () => {
  await render(result());
  expect(container.textContent).toContain("Reported complete");
  expect(container.textContent).not.toContain("Agent’s report");
  expect(container.textContent).not.toContain("Fix the RL Export counter in the UI");
  expect(container.textContent).not.toContain(
    "Updated bocca1_rl_ui/index.html to show KTO samples.",
  );
  expect(container.textContent).not.toContain("human_rl_feedback.jsonl row count");
  expect(container.textContent).not.toContain("Automated export run");
  expect(container.textContent).not.toContain("Changed the tab badge to KTO samples");
  expect(container.textContent).not.toContain("Undo: Revert the 2-line edit");

  const toggle = container.querySelector("button")!;
  expect(toggle.textContent).toBe("Reported complete");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.getAttribute("aria-controls")).toBeNull();

  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const panelId = toggle.getAttribute("aria-controls");
  expect(panelId).toBeTruthy();
  const panel = document.getElementById(panelId!);
  expect(panel).not.toBeNull();
  expect(panel!.textContent).toContain("Agent’s report");
  expect(panel!.textContent).toContain("Fix the RL Export counter in the UI");
  expect(panel!.textContent).toContain("Updated bocca1_rl_ui/index.html to show KTO samples.");
  expect(panel!.textContent).toContain("Checked");
  expect(panel!.textContent).toContain("human_rl_feedback.jsonl row count");
  expect(panel!.textContent).toContain("Not checked");
  expect(panel!.textContent).toContain("Automated export run");
  expect(panel!.textContent).toContain("Decisions");
  expect(panel!.textContent).toContain("Changed the tab badge to KTO samples");
  expect(panel!.textContent).toContain("Undo: Revert the 2-line edit in bocca1_rl_ui/index.html");

  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.getAttribute("aria-controls")).toBeNull();
  expect(container.textContent).not.toContain("Fix the RL Export counter in the UI");
  expect(container.textContent).not.toContain("Undo: Revert the 2-line edit");
});

it("omits the disclosure button when the report has no body items", async () => {
  await render(
    result({ state: "blocked_on_user", doneWhen: [], checked: [], notChecked: [], decided: [] }),
  );
  expect(container.textContent).toContain("Needs you");
  expect(container.querySelector("button")).toBeNull();
});
