import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render, stubGlobal } from "../../test/render";
import "../index.css";
import { AldoMemoryPanel } from "./AldoMemoryPanel";
import type { AldoMemoryItem, AldoTaskLesson } from "./assistantApi";

function setup(legacy = false) {
  const profile: AldoMemoryItem = {
    id: "profile",
    kind: "profile",
    title: "Profile",
    body: "Logan builds Aldo, a professional assistant and work-executing teammate.",
    source: "aldo",
    updatedAt: "2026-12-12T00:00:00Z",
  };
  const notes: AldoMemoryItem[] = Array.from({ length: 45 }, (_, i) => ({
    id: `n${i}`,
    kind: "note",
    title: i === 0 ? "Aldo brand overview" : `Project fact ${i}`,
    body:
      i === 0
        ? "Aldo handles complex work end-to-end. The brand is serious with no mascots or faces."
        : `Durable project context ${i}`,
    source: "aldo",
    scope: "logancsack/aldo",
    updatedAt: "2026-12-12T00:00:00Z",
    archivedAt: null,
  }));
  notes.push({
    ...notes[0]!,
    id: "old",
    title: "Irrigation controller question",
    body: "A one-time question about an irrigation controller.",
    archivedAt: "2026-12-12T00:00:00Z",
    reason: "expired",
  });
  const lessons: AldoTaskLesson[] = Array.from({ length: 45 }, (_, i) => ({
    id: `l${i}`,
    title: i === 0 ? "Verify the result" : `Work lesson ${i}`,
    lesson: "Check the user's outcome in the real app before calling the work complete.",
    taskTypes: ["code-engineering"],
    topicKey: `lesson-${i}`,
    kind: "worked",
    verified: true,
    evidenceRef: null,
    sourceThreadId: null,
    repo: null,
    confidence: 90,
    usedCount: 4,
    lastUsedAt: null,
    createdAt: "2026-12-12T00:00:00Z",
    updatedAt: "2026-12-12T00:00:00Z",
    archivedAt: null,
  }));
  const writes: { path: string; method: string; body: Record<string, string> }[] = [];
  let conflict = false;
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin);
    const isLesson = url.pathname.endsWith("lessons");
    const collection = isLesson ? lessons : notes;
    if (init?.method && init.method !== "GET") {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, string>;
      writes.push({ path: url.pathname, method: init.method, body });
      if (conflict)
        return Response.json(
          { error: "This note changed. Reload before editing." },
          { status: 409 },
        );
      const id = body.id ?? url.searchParams.get("id");
      const index = collection.findIndex((item) => item.id === id);
      const item = collection[index];
      if (init.method === "DELETE") collection.splice(index, 1);
      else if (item && body.action)
        Object.assign(item, {
          archivedAt: body.action === "restore" ? null : "2026-12-12T01:00:00Z",
        });
      else if (item) Object.assign(item, body, { updatedAt: "2026-12-12T01:00:00Z" });
      return Response.json({
        items: [...(isLesson ? [] : [profile]), ...collection.filter((item) => !item.archivedAt)],
      });
    }
    const archived = url.searchParams.get("view") === "archived";
    const q = url.searchParams.get("q")?.toLowerCase() ?? "";
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const matches = collection.filter(
      (item) =>
        Boolean(item.archivedAt) === archived && JSON.stringify(item).toLowerCase().includes(q),
    );
    return Response.json(
      legacy
        ? {
            items: [
              ...(isLesson ? [] : [profile]),
              ...collection.filter((item) => !item.archivedAt),
            ],
          }
        : {
            items: [
              ...(isLesson || archived ? [] : [profile]),
              ...matches.slice(offset, offset + 40),
            ],
            more: matches.length > offset + 40,
            nextOffset: offset + 40,
          },
    );
  });
  return {
    notes,
    lessons,
    writes,
    fetch,
    conflict: () => {
      conflict = true;
    },
  };
}

it("edits the same scoped note and keeps a rejected draft available", async () => {
  const fixture = setup();
  using _fetch = stubGlobal("fetch", fixture.fetch);
  await using screen = await render(<AldoMemoryPanel />);
  const row = screen.getByRole("listitem").filter({ hasText: "Aldo brand overview" });
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await screen.getByRole("textbox", { name: "Note title" }).fill("Updated Aldo overview");
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(screen.getByText("Updated Aldo overview", { exact: true })).toBeVisible();
  expect(fixture.writes[0]?.body).toMatchObject({
    id: "n0",
    title: "Updated Aldo overview",
    updatedAt: "2026-12-12T00:00:00Z",
  });
  expect(fixture.notes[0]?.scope).toBe("logancsack/aldo");
  expect(fixture.writes).toHaveLength(1);
  await screen
    .getByRole("listitem")
    .filter({ hasText: "Updated Aldo overview" })
    .getByRole("button", { name: "Edit", exact: true })
    .click();
  await screen.getByRole("textbox", { name: "Note text" }).fill("My unsaved correction");
  Object.assign(fixture.notes[0]!, { updatedAt: "2026-12-12T02:00:00Z" });
  await screen
    .getByRole("listitem")
    .filter({ hasText: "Project fact 1" })
    .first()
    .getByRole("button", { name: "Retire", exact: true })
    .click();
  await expect.element(screen.getByText("Project fact 1", { exact: true })).not.toBeInTheDocument();
  fixture.conflict();
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  expect(fixture.writes.at(-1)?.body.updatedAt).toBe("2026-12-12T01:00:00Z");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This note changed. Reload before editing.");
  await expect
    .element(screen.getByRole("textbox", { name: "Note text" }))
    .toHaveValue("My unsaved correction");
});

it("loads every page and searches notes and lessons on the server", async () => {
  const fixture = setup();
  using _fetch = stubGlobal("fetch", fixture.fetch);
  await using screen = await render(<AldoMemoryPanel />);
  await screen.getByRole("button", { name: "Load more notes" }).click();
  await expect.element(screen.getByText("Project fact 44", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: "Load more lessons" }).click();
  await expect.element(screen.getByText("Work lesson 44", { exact: true })).toBeVisible();
  await screen.getByRole("searchbox", { name: "Search memory" }).fill("brand");
  await screen.getByRole("button", { name: "Search", exact: true }).click();
  await expect
    .element(screen.getByText("No matching lessons. Try another search or clear the filter."))
    .toBeVisible();
  await expect.element(screen.getByText("Aldo brand overview", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText("Project fact 44", { exact: true }))
    .not.toBeInTheDocument();
});

it("edits retired notes, restores them and confirms permanent forgetting", async () => {
  const fixture = setup();
  using _fetch = stubGlobal("fetch", fixture.fetch);
  await using screen = await render(<AldoMemoryPanel />);
  await screen.getByRole("button", { name: "Retired", exact: true }).click();
  await expect.element(screen.getByText(/One-time context expired/)).toBeVisible();
  await screen.getByRole("button", { name: "Edit", exact: true }).click();
  await screen.getByRole("textbox", { name: "Note title" }).fill("Controller reference");
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(screen.getByText("Controller reference", { exact: true })).toBeVisible();
  expect(fixture.notes.at(-1)?.archivedAt).toBeTruthy();
  await screen.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.element(screen.getByText("No retired notes.")).toBeVisible();
  expect(fixture.notes.at(-1)?.archivedAt).toBeNull();
  await screen.getByRole("button", { name: "Active", exact: true }).click();
  const row = screen.getByRole("listitem").filter({ hasText: "Aldo brand overview" });
  await row.getByRole("button", { name: "Forget", exact: true }).click();
  await expect.element(page.getByRole("alertdialog")).toBeVisible();
  expect(fixture.writes.some((write) => write.method === "DELETE")).toBe(false);
  await page.getByRole("button", { name: "Forget permanently" }).click();
  await expect
    .element(screen.getByText("Aldo brand overview", { exact: true }))
    .not.toBeInTheDocument();
});

it("keeps legacy servers usable and hides unavailable retirement controls", async () => {
  const fixture = setup(true);
  using _fetch = stubGlobal("fetch", fixture.fetch);
  await using screen = await render(<AldoMemoryPanel />);
  await expect.element(screen.getByText("Aldo brand overview", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Retired", exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByText("Project notes are read-only on this older server."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Edit", exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("searchbox", { name: "Search memory" }).fill("brand");
  await screen.getByRole("button", { name: "Search", exact: true }).click();
  await expect
    .element(screen.getByText("Project fact 44", { exact: true }))
    .not.toBeInTheDocument();
});

it("corrects lessons and can retire and restore them", async () => {
  const fixture = setup();
  using _fetch = stubGlobal("fetch", fixture.fetch);
  await using screen = await render(<AldoMemoryPanel />);
  const row = screen.getByRole("listitem").filter({ hasText: "Verify the result" });
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  await screen
    .getByRole("textbox", { name: "Lesson text" })
    .fill("Verify the saved record and the visible result before reporting completion.");
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  await expect
    .element(
      row.getByText("Verify the saved record and the visible result before reporting completion."),
    )
    .toBeVisible();
  expect(fixture.writes[0]?.body).toMatchObject({ id: "l0", updatedAt: "2026-12-12T00:00:00Z" });
  await row.getByRole("button", { name: "Retire", exact: true }).click();
  await expect
    .element(screen.getByText("Verify the result", { exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Retired", exact: true }).click();
  const retired = screen.getByRole("listitem").filter({ hasText: "Verify the result" });
  await retired.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.element(screen.getByText("No retired lessons.")).toBeVisible();
});
