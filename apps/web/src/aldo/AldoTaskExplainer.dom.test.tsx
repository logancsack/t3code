// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { AldoTaskExplainer } from "./AldoTaskExplainer";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.localStorage.clear();
  document.cookie = "aldo-who=00000000000000000000000000000001; Path=/";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.cookie = "aldo-who=; Max-Age=0; Path=/";
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

it("shows the first-visit explainer once per account and stays hidden after dismissal", async () => {
  await act(async () => root.render(<AldoTaskExplainer />));
  expect(container.textContent).toContain(
    "This task has its own files and history. Updates come back to your chat.",
  );

  const dismiss = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Dismiss task explainer"]',
  );
  expect(dismiss).not.toBeNull();
  await act(async () => dismiss!.click());
  expect(container.querySelector("[data-aldo-task-explainer]")).toBeNull();

  // Re-mounting for the same account keeps it dismissed.
  await act(async () => root.render(null));
  await act(async () => root.render(<AldoTaskExplainer />));
  expect(container.querySelector("[data-aldo-task-explainer]")).toBeNull();

  // Another account on the same browser still sees it once.
  document.cookie = "aldo-who=00000000000000000000000000000002; Path=/";
  await act(async () => root.render(null));
  await act(async () => root.render(<AldoTaskExplainer />));
  expect(container.querySelector("[data-aldo-task-explainer]")).not.toBeNull();
});
