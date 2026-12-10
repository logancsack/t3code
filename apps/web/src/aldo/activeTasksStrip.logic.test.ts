import { describe, expect, it } from "vite-plus/test";
import { activeTaskStripItems } from "./activeTasksStrip.logic";
import type { AldoHomeConversation } from "./homeApi";

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function task(overrides: Partial<AldoHomeConversation>): AldoHomeConversation {
  return {
    ref: "m:1",
    thread: { environmentId: "aldo-m", threadId: "t-1" },
    title: "Task",
    repos: [],
    branch: null,
    state: "done",
    machine: "awake",
    at: new Date(NOW - 60_000).toISOString(),
    ...overrides,
  } as AldoHomeConversation;
}

describe("activeTaskStripItems", () => {
  it("returns nothing when no tasks are working or waiting", () => {
    expect(
      activeTaskStripItems(
        {
          conversations: [
            task({ ref: "m:done", state: "done", stateAt: new Date(NOW - 60_000).toISOString() }),
          ],
        },
        NOW,
      ),
    ).toEqual([]);
  });

  it("orders needs-you before working, waiting, and recently done tasks", () => {
    const items = activeTaskStripItems(
      {
        conversations: [
          task({
            ref: "m:done-old",
            title: "Old finished",
            state: "done",
            stateAt: new Date(NOW - 30 * 60_000).toISOString(),
          }),
          task({
            ref: "m:done-recent",
            title: "Pricing page",
            state: "done",
            stateAt: new Date(NOW - 2 * 60_000).toISOString(),
          }),
          task({
            ref: "m:working",
            title: "Panes SEO",
            state: "working",
          }),
          task({
            ref: "m:needs",
            title: "Blog practices",
            state: "waiting",
            pending: {
              kind: "question",
              requestId: "r1",
              questions: [
                { id: "q1", header: "Release", question: "Ship?", options: [], multiSelect: false },
              ],
            },
          }),
        ],
      },
      NOW,
    );

    expect(items.map((i) => ({ title: i.title, status: i.status, tone: i.tone }))).toEqual([
      { title: "Blog practices", status: "Needs you", tone: "warn" },
      { title: "Panes SEO", status: "Working", tone: "live" },
      { title: "Pricing page", status: "Done", tone: "done" },
    ]);
  });
});
