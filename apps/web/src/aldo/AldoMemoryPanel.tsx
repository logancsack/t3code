// Settings → About you → Memory. Active context stays separate from editable retired history.
import { BookOpenIcon, BrainIcon, CheckIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { SettingsSection } from "../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogPopup,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogClose,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { Textarea } from "../components/ui/textarea";
import { AldoApiError } from "./api";
import {
  aldoLessons,
  aldoMemory,
  type AldoMemoryItem,
  type AldoMemoryQuery,
  type AldoTaskLesson,
} from "./assistantApi";
import { filterLessonsByTaskType, formatTaskTypeTag, lessonKindLabel } from "./lessons.logic";
import { settingsMemory } from "./settingsData";
import { useMemoryPage } from "./useMemoryPage";

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const SOURCE: Record<string, string> = {
  aldo: "noted by Aldo",
  consolidation: "updated after a conversation",
  user: "edited by you",
};
const RETIRED: Record<string, string> = {
  expired: "One-time context expired",
  superseded: "Replaced by an updated note",
  duplicate: "Merged with another note",
  user: "Retired by you",
  stale: "No longer current",
};
function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
function Byline({ item }: { readonly item: AldoMemoryItem }) {
  return (
    <span className="text-xs text-muted-foreground">
      {SOURCE[item.source] ?? item.source}, {ago(item.updatedAt)}
    </span>
  );
}
function Retirement({
  item,
}: {
  readonly item: { archivedAt?: string | null; reason?: string | null };
}) {
  return item.archivedAt ? (
    <p className="mt-1 text-xs text-muted-foreground">
      Retired {ago(item.archivedAt)}
      {item.reason ? ` · ${RETIRED[item.reason] ?? item.reason}` : ""}
    </p>
  ) : null;
}
function ReadStatus({
  loading,
  error,
  retry,
}: {
  readonly loading: boolean;
  readonly error: unknown;
  readonly retry: () => Promise<void>;
}) {
  return (
    <>
      {loading ? (
        <p className="text-xs text-muted-foreground" role="status">
          Loading…
        </p>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-sm text-destructive-foreground"
        >
          <span>{messageOf(error)}</span>
          <Button variant="outline" size="sm" onClick={() => void retry()}>
            Retry
          </Button>
        </div>
      ) : null}
    </>
  );
}
function ItemActions({
  title,
  archived,
  modern,
  onEdit,
  onAction,
}: {
  readonly title: string;
  readonly archived: boolean;
  readonly modern: boolean;
  readonly onEdit?: (() => void) | undefined;
  readonly onAction: (action: "archive" | "restore" | "forget") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const run = async (action: "archive" | "restore" | "forget") => {
    setBusy(true);
    setError(null);
    try {
      await onAction(action);
      setConfirm(false);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1">
        {onEdit ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onEdit}>
            Edit
          </Button>
        ) : null}
        {modern ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(archived ? "restore" : "archive")}
          >
            {busy ? "Saving…" : archived ? "Restore" : "Retire"}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost-destructive"
          disabled={busy}
          onClick={() => setConfirm(true)}
        >
          Forget
        </Button>
      </div>
      {error && !confirm ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>Forget “{title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes this item and any earlier versions saved with it. You cannot
              undo this.
            </AlertDialogDescription>
            {error ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {error}
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
              Keep it
            </AlertDialogClose>
            <Button variant="destructive" disabled={busy} onClick={() => void run("forget")}>
              {busy ? "Forgetting…" : "Forget permanently"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
function ProfileEditor({
  profile,
  onSaved,
}: {
  readonly profile: AldoMemoryItem | null;
  readonly onSaved: (count: number) => Promise<void>;
}) {
  const body = profile?.body ?? "";
  const [base, setBase] = useState(body);
  const [draft, setDraft] = useState(body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (body !== base) {
    setBase(body);
    if (draft === base) setDraft(body);
  }
  const dirty = draft.trim() !== body;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium text-sm">About you</h3>
        {profile ? <Byline item={profile} /> : null}
      </div>
      <Textarea
        aria-label="About you"
        value={draft}
        placeholder="Who you are, how you work and what matters to you."
        onChange={(event) => setDraft(event.target.value)}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {dirty ? (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft(body)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={busy || !draft.trim()}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onSaved(await aldoMemory.saveProfile(draft));
              } catch (cause) {
                setError(messageOf(cause));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
function NoteEditor({
  note,
  modern,
  onSaved,
  onCancel,
  retainDraft,
}: {
  readonly retainDraft: (id: string) => () => void;
  readonly note: AldoMemoryItem | null;
  readonly modern: boolean;
  readonly onSaved: (count: number) => Promise<void>;
  readonly onCancel?: () => void;
}) {
  const [editing, setEditing] = useState(note === null);
  const [editVersion, setEditVersion] = useState(note?.updatedAt);
  const [title, setTitle] = useState(note?.title ?? "");
  const [body, setBody] = useState(note?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = note?.id;
  useEffect(
    () => (editing && noteId ? retainDraft(noteId) : undefined),
    [editing, noteId, retainDraft],
  );
  if (!editing && note)
    return (
      <li className="min-w-0 rounded-lg border border-border/60 px-3 py-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="wrap-anywhere font-medium text-sm">{note.title}</span>
          <Byline item={note} />
        </div>
        {note.scope && note.scope !== "*" ? (
          <p className="mt-1 wrap-anywhere text-xs text-muted-foreground">{note.scope}</p>
        ) : null}
        <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-sm">{note.body}</p>
        <Retirement item={note} />
        <ItemActions
          title={note.title}
          archived={Boolean(note.archivedAt)}
          modern={modern}
          onEdit={
            modern || !note.scope || note.scope === "*"
              ? () => {
                  setTitle(note.title);
                  setBody(note.body);
                  setEditVersion(note.updatedAt);
                  setEditing(true);
                }
              : undefined
          }
          onAction={async (action) => {
            await onSaved(
              action === "forget"
                ? await aldoMemory.forget(note.id)
                : await aldoMemory.archive(note.id, action, note.updatedAt),
            );
          }}
        />
      </li>
    );
  return (
    <li className="space-y-2 rounded-lg border border-border/60 px-3 py-2">
      <Input
        aria-label="Note title"
        value={title}
        maxLength={120}
        placeholder="Title"
        onChange={(event) => setTitle(event.target.value)}
      />
      <Textarea
        aria-label="Note text"
        value={body}
        maxLength={2000}
        placeholder="What should Aldo remember?"
        onChange={(event) => setBody(event.target.value)}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setEditing(false);
            setTitle(note?.title ?? "");
            setBody(note?.body ?? "");
            onCancel?.();
          }}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || !title.trim() || !body.trim()}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              let items = await aldoMemory.saveNote(
                title,
                body,
                modern && note
                  ? { id: note.id, updatedAt: editVersion ?? note.updatedAt }
                  : undefined,
              );
              if (!modern && note && note.title.toLowerCase() !== title.trim().toLowerCase())
                items = await aldoMemory.forget(note.id);
              await onSaved(items);
              setEditing(false);
            } catch (cause) {
              setError(messageOf(cause));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </li>
  );
}
function LessonRow({
  lesson,
  modern,
  onSaved,
  onTaskType,
  retainDraft,
}: {
  readonly retainDraft: (id: string) => () => void;
  readonly lesson: AldoTaskLesson;
  readonly modern: boolean;
  readonly onSaved: (items: AldoTaskLesson[]) => Promise<void>;
  readonly onTaskType: (tag: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [editVersion, setEditVersion] = useState(lesson.updatedAt);
  const [title, setTitle] = useState(lesson.title);
  const [text, setText] = useState(lesson.lesson);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () => (editing ? retainDraft(lesson.id) : undefined),
    [editing, lesson.id, retainDraft],
  );
  return (
    <li className="min-w-0 rounded-lg border border-border/60 px-3 py-2.5">
      {editing ? (
        <div className="space-y-2">
          <Input
            aria-label="Lesson title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <Textarea
            aria-label="Lesson text"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          {error ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || !title.trim() || !text.trim()}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await onSaved(await aldoLessons.save(lesson.id, title, text, editVersion));
                  setEditing(false);
                } catch (cause) {
                  setError(messageOf(cause));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="wrap-anywhere font-medium text-sm">{lesson.title}</span>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              {lessonKindLabel(lesson.kind)}
              {lesson.verified ? (
                <>
                  <CheckIcon className="size-3" aria-hidden="true" />
                  Verified
                </>
              ) : null}
              <span>{ago(lesson.updatedAt)}</span>
            </span>
          </div>
          <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-sm">{lesson.lesson}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            {lesson.taskTypes.map((tag) => (
              <Button key={tag} size="sm" variant="outline" onClick={() => onTaskType(tag)}>
                {formatTaskTypeTag(tag)}
              </Button>
            ))}
            {lesson.usedCount > 0 ? (
              <span className="text-xs text-muted-foreground">Used {lesson.usedCount}×</span>
            ) : null}
          </div>
          <Retirement item={lesson} />
          <ItemActions
            title={lesson.title}
            archived={Boolean(lesson.archivedAt)}
            modern={modern}
            onEdit={
              modern
                ? () => {
                    setTitle(lesson.title);
                    setText(lesson.lesson);
                    setEditVersion(lesson.updatedAt);
                    setEditing(true);
                  }
                : undefined
            }
            onAction={async (action) => {
              await onSaved(
                action === "forget"
                  ? await aldoLessons.remove(lesson.id)
                  : await aldoLessons.archive(lesson.id, action, lesson.updatedAt),
              );
            }}
          />
        </>
      )}
    </li>
  );
}
function TaskLessonsSection({
  view,
  q,
}: {
  readonly view: AldoMemoryQuery["view"];
  readonly q: string;
}) {
  const [taskType, setTaskType] = useState<string | null>(null);
  const page = useMemoryPage(aldoLessons.page, view, q, taskType);
  if (page.error instanceof AldoApiError && page.error.status === 404) return null;
  const visible =
    page.items && !page.modern ? filterLessonsByTaskType(page.items, taskType) : page.items;
  const saved = async () => {
    await page.reload();
  };
  return (
    <SettingsSection title="Lessons from past work" icon={<BookOpenIcon className="size-4" />}>
      <div className="space-y-3 px-3 py-3 sm:px-4">
        <p className="text-xs text-muted-foreground">
          Starting context from past work. Agents verify lessons before relying on them.
        </p>
        {taskType ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>{formatTaskTypeTag(taskType)}</span>
            <Button size="sm" variant="ghost" onClick={() => setTaskType(null)}>
              Clear task filter
            </Button>
          </div>
        ) : null}
        <ReadStatus loading={page.loading} error={page.error} retry={page.reload} />
        {visible ? (
          <ul className="space-y-2">
            {visible.map((lesson) => (
              <LessonRow
                key={lesson.id}
                lesson={lesson}
                modern={page.modern}
                onSaved={saved}
                onTaskType={setTaskType}
                retainDraft={page.retainDraft}
              />
            ))}
          </ul>
        ) : page.loading ? (
          <Skeleton className="h-16 rounded-lg" />
        ) : null}
        {visible?.length === 0 && !page.error && !page.loading ? (
          <p className="text-sm text-muted-foreground">
            {q || taskType
              ? "No matching lessons. Try another search or clear the filter."
              : view === "archived"
                ? "No retired lessons."
                : "No lessons saved yet."}
          </p>
        ) : null}
        {page.more ? (
          <Button
            variant="outline"
            size="sm"
            disabled={page.loading}
            onClick={() => void page.loadMore()}
          >
            {page.loading ? "Loading…" : "Load more lessons"}
          </Button>
        ) : null}
      </div>
    </SettingsSection>
  );
}
export function AldoMemoryPanel() {
  const [view, setView] = useState<AldoMemoryQuery["view"]>("active");
  const [search, setSearch] = useState("");
  const [q, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const page = useMemoryPage(aldoMemory.page, view, q);
  const unsupported = page.error instanceof AldoApiError && page.error.status === 404;
  const profile = page.items?.find((item) => item.kind === "profile") ?? null;
  const notes = page.items?.filter((item) => item.kind === "note") ?? [];
  const saved = async (count: number) => {
    settingsMemory.set(count);
    await page.reload();
  };
  return (
    <>
      <SettingsSection
        title="Memory"
        icon={<BrainIcon className="size-4" />}
        headerAction={
          page.items && view === "active" ? (
            <Button
              size="compact"
              variant="outline"
              disabled={adding}
              onClick={() => setAdding(true)}
            >
              <PlusIcon className="size-3.5" />
              Add a note
            </Button>
          ) : null
        }
      >
        <div className="space-y-4 px-3 py-3 sm:px-4">
          <p className="text-xs text-muted-foreground">
            {page.modern
              ? "Shared across chats. Retire a note to stop using it, or restore it later."
              : "Facts Aldo remembers across chats."}
          </p>
          {page.modern ? (
            <div className="flex gap-1" role="group" aria-label="Memory view">
              {(["active", "archived"] as const).map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant={view === value ? "secondary" : "ghost"}
                  aria-pressed={view === value}
                  onClick={() => {
                    setView(value);
                    setAdding(false);
                  }}
                >
                  {value === "active" ? "Active" : "Retired"}
                </Button>
              ))}
            </div>
          ) : null}
          {!unsupported ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                setQuery(search.trim());
              }}
            >
              <Input
                type="search"
                aria-label="Search memory"
                value={search}
                placeholder="Notes and lessons"
                onChange={(event) => setSearch(event.target.value)}
              />
              <Button size="sm" type="submit" variant="outline">
                Search
              </Button>
              {q ? (
                <Button
                  size="sm"
                  variant="ghost"
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setQuery("");
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </form>
          ) : null}
          {unsupported ? (
            <p className="text-sm text-muted-foreground">
              This Aldo server doesn’t support memory yet.
            </p>
          ) : (
            <ReadStatus loading={page.loading} error={page.error} retry={page.reload} />
          )}
          {page.items ? (
            <>
              {view === "active" ? <ProfileEditor profile={profile} onSaved={saved} /> : null}
              <div className="space-y-2">
                <h3 className="font-medium text-sm">Notes</h3>
                {!page.modern && notes.some((note) => note.scope && note.scope !== "*") ? (
                  <p className="text-xs text-muted-foreground">
                    Project notes are read-only on this older server.
                  </p>
                ) : null}
                <ul className="space-y-2">
                  {adding ? (
                    <NoteEditor
                      note={null}
                      modern={page.modern}
                      onSaved={async (count) => {
                        await saved(count);
                        if (page.isCurrent()) setAdding(false);
                      }}
                      onCancel={() => setAdding(false)}
                      retainDraft={page.retainDraft}
                    />
                  ) : null}
                  {notes.map((note) => (
                    <NoteEditor
                      key={note.id}
                      note={note}
                      modern={page.modern}
                      onSaved={saved}
                      retainDraft={page.retainDraft}
                    />
                  ))}
                </ul>
                {notes.length === 0 && !adding && !page.error && !page.loading ? (
                  <p className="text-sm text-muted-foreground">
                    {q
                      ? "No matching notes. Try another search."
                      : view === "archived"
                        ? "No retired notes."
                        : "No notes saved yet. Add a note or tell Aldo what to remember."}
                  </p>
                ) : null}
              </div>
              {page.more ? (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page.loading}
                  onClick={() => void page.loadMore()}
                >
                  {page.loading ? "Loading…" : "Load more notes"}
                </Button>
              ) : null}
            </>
          ) : page.loading ? (
            <Skeleton className="h-24 rounded-lg" />
          ) : null}
        </div>
      </SettingsSection>
      <TaskLessonsSection view={view} q={q} />
    </>
  );
}
