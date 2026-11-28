// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { AldoUpdateCard } from "./AldoUpdateCard";
import type { AldoHomeUpdate } from "./homeUpdate.logic";
vi.mock("./AldoWorkstream", () => ({
  threadLink: (_: unknown, children: ReactNode) => <a href="/aldo-demo/work">{children}</a>,
}));
vi.mock("./AldoQuoted", () => ({
  AgentMarkdown: ({ text }: { text: string }) => <p>{text}</p>,
}));
const update: AldoHomeUpdate = {
  id: "report-1",
  title: "Agent practices",
  thread: { environmentId: "aldo-demo", threadId: "work" },
  state: "unfinished",
  summary: "I’ve checked the safeguards. I still need to run the first real-world comparison.",
  checked: ["Type checking and lint passed."],
  notChecked: ["First live model comparison and its saved results."],
  links: [],
};
const container = document.createElement("div");
document.body.append(container);
const root = createRoot(container);
afterEach(async () => {
  await act(async () => root.render(null));
});
it("renders only the short reply by default, without checkmarks or Details clutter, and reveals a longer answer only when toggled", async () => {
  await act(async () =>
    root.render(
      <AldoUpdateCard update={{ ...update, answer: "Full details of the safeguards." }} />,
    ),
  );
  expect(container.querySelectorAll("article")).toHaveLength(1);
  expect(container.querySelector("article > p")?.textContent).toBe(update.summary);
  expect(container.querySelector("details")).toBeNull();
  expect(container.textContent).not.toContain("Open work");
  expect(container.textContent).not.toContain("Type checking and lint passed.");
  expect(container.textContent).not.toContain("Full details of the safeguards.");
  const toggle = container.querySelector<HTMLButtonElement>("button")!;
  expect(toggle.textContent).toContain("Read more");
  await act(async () => toggle.click());
  expect(container.textContent).toContain("Full details of the safeguards.");
  await act(async () => toggle.click());
  expect(container.textContent).not.toContain("Full details of the safeguards.");
});
