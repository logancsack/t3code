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

it("shows a quiet task-title eyebrow and renders inline external citations as links", async () => {
  await act(async () =>
    root.render(
      <AldoUpdateCard
        update={{
          ...update,
          title: "Inflation comparison",
          summary:
            "US PCE rose 3.8% YoY ([BEA](https://www.bea.gov/news/2026/pce)), while UK CPI hit 3.4% ([ONS](https://www.ons.gov.uk/economy/inflation)).",
        }}
      />,
    ),
  );
  expect(container.querySelector("[data-aldo-update-title]")?.textContent).toBe(
    "Inflation comparison",
  );
  const links = [...container.querySelectorAll<HTMLAnchorElement>("article > p a")];
  expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
    ["BEA", "https://www.bea.gov/news/2026/pce"],
    ["ONS", "https://www.ons.gov.uk/economy/inflation"],
  ]);
  for (const link of links) {
    expect(link.classList).toContain("inline");
    expect(link.classList).toContain("px-0.5");
    expect(link.parentElement?.textContent).toContain("\u2060");
  }
});
