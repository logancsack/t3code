import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { act, render, stubGlobal } from "../../test/render";
import "../index.css";
import { AldoMemoryPanel } from "./AldoMemoryPanel";
import { aldoMemory, type AldoMemoryItem, type AldoTaskLesson } from "./assistantApi";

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
  let heldWrite:
    | {
        started: ReturnType<typeof Promise.withResolvers<void>>;
        released: ReturnType<typeof Promise.withResolvers<void>>;
        completed: ReturnType<typeof Promise.withResolvers<void>>;
      }
    | undefined;
  const pauseNextWrite = () => {
    const pause = {
      started: Promise.withResolvers<void>(),
      released: Promise.withResolvers<void>(),
      completed: Promise.withResolvers<void>(),
    };
    heldWrite = pause;
    return pause;
  };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin);
    const isLesson = url.pathname.endsWith("lessons");
    const collection = isLesson ? lessons : notes;
    if (init?.method && init.method !== "GET") {
      const body = JSON.parse(String(init.body ?? "{}")) as Record<string, string>;
      writes.push({ path: url.pathname, method: init.method, body });
      const pause = heldWrite;
      heldWrite = undefined;
      if (pause) {
        pause.started.resolve();
        await pause.released.promise;
      }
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
      else if (!isLesson && body.kind === "note")
        notes.push({
          ...notes[0]!,
          id: "created",
          title: body.title!,
          body: body.body!,
          archivedAt: null,
        });
      pause?.completed.resolve();
      return Response.json(
        !legacy && !isLesson && url.searchParams.has("summary")
          ? { count: collection.filter((item) => !item.archivedAt).length + 1 }
          : {
              items: [
                ...(isLesson ? [] : [profile]),
                ...collection.filter((item) => !item.archivedAt),
              ],
            },
      );
    }
    if (!legacy && !isLesson && url.searchParams.has("summary"))
      return Response.json({ count: notes.filter((item) => !item.archivedAt).length + 1 });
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
    pauseNextWrite,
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
  expect(await aldoMemory.list()).toBe(46);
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
  await screen.getByRole("button", { name: "Add a note" }).click();
  await screen.getByRole("textbox", { name: "Note title" }).fill("Draft project context");
  await screen
    .getByRole("textbox", { name: "Note text" })
    .fill("Keep this new note draft while another note is retired.");
  await screen
    .getByRole("listitem")
    .filter({ hasText: "Project fact 1" })
    .first()
    .getByRole("button", { name: "Retire", exact: true })
    .click();
  await expect.element(screen.getByText("Project fact 1", { exact: true })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("textbox", { name: "Note title" }))
    .toHaveValue("Draft project context");
  await screen.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(screen.getByText("Draft project context", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Add a note" })).toBeEnabled();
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
  await expect.element(page.getByText(/any earlier versions saved with it/)).toBeVisible();
  expect(fixture.writes.some((write) => write.method === "DELETE")).toBe(false);
  await page.getByRole("button", { name: "Forget permanently" }).click();
  await expect
    .element(screen.getByText("Aldo brand overview", { exact: true }))
    .not.toBeInTheDocument();
});

it("keeps legacy servers usable and hides unavailable retirement controls", async () => {
  const fixture = setup(true);
  using _fetch = stubGlobal("fetch", fixture.fetch);
  expect(await aldoMemory.list()).toBe(46);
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

it.each(["search", "view"] as const)(
  "keeps the current %s when an earlier save finishes",
  async (change) => {
    const fixture = setup();
    using _fetch = stubGlobal("fetch", fixture.fetch);
    await using screen = await render(<AldoMemoryPanel />);
    await screen
      .getByRole("listitem")
      .filter({ hasText: "Aldo brand overview" })
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    await screen.getByRole("textbox", { name: "Note text" }).fill("New brand wording");
    const pause = fixture.pauseNextWrite();
    await screen.getByRole("button", { name: "Save", exact: true }).click();
    await pause.started.promise;
    if (change === "search") {
      await screen.getByRole("searchbox", { name: "Search memory" }).fill("Project fact 44");
      await screen.getByRole("button", { name: "Search", exact: true }).click();
      await expect.element(screen.getByText("Project fact 44", { exact: true })).toBeVisible();
    } else {
      await screen.getByRole("button", { name: "Retired", exact: true }).click();
      await expect
        .element(screen.getByText("Irrigation controller question", { exact: true }))
        .toBeVisible();
    }
    await act(async () => {
      pause.released.resolve();
      await pause.completed.promise;
    });
    await expect
      .element(screen.getByText("Aldo brand overview", { exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(
        screen.getByText(
          change === "search" ? "Project fact 44" : "Irrigation controller question",
          { exact: true },
        ),
      )
      .toBeVisible();
  },
);

it("keeps loaded pages and other drafts after saving notes and lessons on the last page", async () => {
  const fixture = setup();
  using _fetch = stubGlobal("fetch", fixture.fetch);
  await using screen = await render(<AldoMemoryPanel />);
  await screen.getByRole("button", { name: "Load more notes" }).click();
  await screen.getByRole("button", { name: "Load more lessons" }).click();
  for (const title of ["Project fact 43", "Project fact 44", "Work lesson 43", "Work lesson 44"]) {
    await screen
      .getByRole("listitem")
      .filter({ hasText: title })
      .getByRole("button", { name: "Edit", exact: true })
      .click();
  }
  await screen.getByRole("textbox", { name: "Note text" }).nth(0).fill("Unsaved note draft");
  await screen.getByRole("textbox", { name: "Note text" }).nth(1).fill("Saved last-page note");
  await screen.getByRole("textbox", { name: "Lesson text" }).nth(0).fill("Unsaved lesson draft");
  await screen.getByRole("textbox", { name: "Lesson text" }).nth(1).fill("Saved last-page lesson");
  await screen.getByRole("button", { name: "Save", exact: true }).nth(1).click();
  await expect.element(screen.getByText("Saved last-page note", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Project fact 42", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "Note text" }))
    .toHaveValue("Unsaved note draft");
  await screen.getByRole("button", { name: "Save", exact: true }).nth(2).click();
  await expect.element(screen.getByText("Saved last-page lesson", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Work lesson 42", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "Lesson text" }))
    .toHaveValue("Unsaved lesson draft");

  fixture.notes.unshift(
    ...Array.from({ length: 60 }, (_, i) => ({
      ...fixture.notes[1]!,
      id: `new-note-${i}`,
      title: `New note ${i}`,
    })),
  );
  fixture.lessons.unshift(
    ...Array.from({ length: 60 }, (_, i) => ({
      ...fixture.lessons[1]!,
      id: `new-lesson-${i}`,
      title: `New lesson ${i}`,
    })),
  );
  await screen
    .getByRole("listitem")
    .filter({ hasText: "Aldo brand overview" })
    .getByRole("button", { name: "Retire", exact: true })
    .click();
  await expect.element(screen.getByText("New note 0", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "Note text" }))
    .toHaveValue("Unsaved note draft");
  await screen
    .getByRole("listitem")
    .filter({ hasText: "Verify the result" })
    .getByRole("button", { name: "Retire", exact: true })
    .click();
  await expect.element(screen.getByText("New lesson 0", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "Lesson text" }))
    .toHaveValue("Unsaved lesson draft");
});
