import { settingsLessons, settingsMemory } from "./settingsData";
import { useSettingsResource } from "./settingsResource";
// Settings → Memory: what Aldo knows about the user, as Aldo keeps it — its
// profile of them (always in its mind), its notes (one fact each), and reusable
// lessons captured from finished threads and real failures by task type.

import { BookOpenIcon, BrainIcon, CheckIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Skeleton } from "../components/ui/skeleton";
import { Textarea } from "../components/ui/textarea";
import { AldoApiError } from "./api";
import { aldoLessons, aldoMemory, type AldoMemoryItem, type AldoTaskLesson } from "./assistantApi";
import {
  filterLessonsByTaskType,
  formatTaskTypeTag,
  lessonKindLabel,
  lessonTaskTypeCounts,
} from "./lessons.logic";

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

const SOURCE: Record<string, string> = {
  aldo: "noted by Aldo",
  consolidation: "updated by Aldo after a conversation",
  user: "edited by you",
};

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86_400)}d ago`;
}

function Byline({ item }: { readonly item: AldoMemoryItem }) {
  return (
    <span className="text-muted-foreground text-xs">
      {SOURCE[item.source] ?? item.source}, {ago(item.updatedAt)}
    </span>
  );
}

function ProfileEditor(props: {
  readonly profile: AldoMemoryItem | null;
  readonly onSaved: (items: AldoMemoryItem[]) => void;
}) {
  const body = props.profile?.body ?? "";
  const [base, setBase] = useState(body);
  const [draft, setDraft] = useState(body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A background read updates a clean editor without replacing what the user is typing.
  if (body !== base) {
    setBase(body);
    if (draft === base) setDraft(body);
  }
  const dirty = draft.trim() !== (props.profile?.body ?? "");
  return (
    <div className="space-y-2 px-3 sm:px-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-medium text-sm">About you</h3>
        {props.profile ? <Byline item={props.profile} /> : null}
      </div>
      <Textarea
        value={draft}
        placeholder="Nothing yet. Aldo writes this as it gets to know you: who you are, how you work, your projects and priorities, and how much you want it to do on its own."
        onChange={(event) => setDraft(event.target.value)}
      />
      {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
      {dirty ? (
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setDraft(props.profile?.body ?? "")}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={busy || !draft.trim()}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                props.onSaved(await aldoMemory.saveProfile(draft));
              } catch (cause) {
                setError(messageOf(cause));
              } finally {
                setBusy(false);
              }
            }}
          >
            Save
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function NoteEditor(props: {
  readonly note: AldoMemoryItem | null;
  readonly onSaved: (items: AldoMemoryItem[]) => void;
  readonly onCancel?: () => void;
}) {
  const [editing, setEditing] = useState(props.note === null);
  const [title, setTitle] = useState(props.note?.title ?? "");
  const [body, setBody] = useState(props.note?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<AldoMemoryItem[]>) => {
    setBusy(true);
    setError(null);
    try {
      props.onSaved(await work());
      setEditing(false);
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setBusy(false);
    }
  };
  if (!editing && props.note) {
    const note = props.note;
    return (
      <li className="group rounded-lg border border-border/60 px-3 py-2">
        <div className="flex items-baseline justify-between gap-2">
          <span className="font-medium text-sm">{note.title}</span>
          <Byline item={note} />
        </div>
        <p className="mt-0.5 whitespace-pre-wrap text-sm text-foreground/90">{note.body}</p>
        <div className="mt-1 flex gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setTitle(note.title);
              setBody(note.body);
              setEditing(true);
            }}
          >
            Edit
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => void run(() => aldoMemory.forget(note.id))}
          >
            Forget
          </Button>
        </div>
        {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
      </li>
    );
  }
  return (
    <li className="space-y-2 rounded-lg border border-border/60 px-3 py-2">
      <Input
        value={title}
        placeholder="Title, e.g. Time zone or writing style"
        onChange={(event) => setTitle(event.target.value)}
      />
      <Textarea
        size="sm"
        value={body}
        placeholder="The fact, e.g. Works in Pacific time and prefers bullet summaries."
        onChange={(event) => setBody(event.target.value)}
      />
      {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setEditing(false);
            setTitle(props.note?.title ?? "");
            setBody(props.note?.body ?? "");
            props.onCancel?.();
          }}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || !title.trim() || !body.trim()}
          onClick={() =>
            void run(async () => {
              // A new title is a new note: the old one goes.
              const items = await aldoMemory.saveNote(title, body);
              return props.note && props.note.title.toLowerCase() !== title.trim().toLowerCase()
                ? aldoMemory.forget(props.note.id)
                : items;
            })
          }
        >
          Save
        </Button>
      </div>
    </li>
  );
}

function LessonRow(props: {
  readonly lesson: AldoTaskLesson;
  readonly activeFilter: string | null;
  readonly onSelectTaskType: (tag: string) => void;
  readonly onRemoved: (items: AldoTaskLesson[]) => void;
}) {
  const { lesson } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <li className="rounded-lg border border-border/60 px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium text-sm text-foreground">{lesson.title}</span>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <span>{lessonKindLabel(lesson.kind)}</span>
          {lesson.verified ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-0.5 text-foreground/80">
                <CheckIcon className="size-3" aria-hidden="true" />
                Verified
              </span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>{ago(lesson.updatedAt)}</span>
        </span>
      </div>
      <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
        {lesson.lesson}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {lesson.taskTypes.map((tag) => {
            const active = props.activeFilter === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => props.onSelectTaskType(tag)}
                className={`rounded-md border px-2 py-0.5 text-xs transition-colors ${
                  active
                    ? "border-foreground/30 bg-secondary text-foreground"
                    : "border-border/60 bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                }`}
              >
                {formatTaskTypeTag(tag)}
              </button>
            );
          })}
          {lesson.usedCount > 0 ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              Used {lesson.usedCount}×
            </span>
          ) : null}
        </div>
        <Button
          size="xs"
          variant="ghost"
          className="-ml-2 sm:ml-0"
          disabled={busy}
          aria-label={`Remove lesson ${lesson.title}`}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              props.onRemoved(await aldoLessons.remove(lesson.id));
            } catch (cause) {
              setError(messageOf(cause));
            } finally {
              setBusy(false);
            }
          }}
        >
          Remove
        </Button>
      </div>
      {error ? <p className="mt-1 text-sm text-destructive-foreground">{error}</p> : null}
    </li>
  );
}

function TaskLessonsSection() {
  const cached = useSettingsResource(settingsLessons, true, false);
  const items = cached.data ?? null;
  const unsupported = cached.cause instanceof AldoApiError && cached.cause.status === 404;
  const error = unsupported ? null : cached.error;
  const [selectedTaskType, setSelectedTaskType] = useState<string | null>(null);

  // Older Aldo servers don't expose /api/assistant/lessons; hide cleanly without noise.
  if (unsupported) return null;

  const taskTypeOptions = items ? lessonTaskTypeCounts(items) : [];
  const activeFilter =
    selectedTaskType && taskTypeOptions.some((o) => o.tag === selectedTaskType)
      ? selectedTaskType
      : null;
  const visible = items ? filterLessonsByTaskType(items, activeFilter) : [];

  const handleRemoved = (next: AldoTaskLesson[]) => {
    settingsLessons.set(next);
  };

  return (
    <SettingsSection
      title="Lessons from past work"
      icon={<BookOpenIcon className="size-4" />}
      headerAction={
        items && items.length > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {activeFilter ? `${visible.length} of ${items.length}` : `${items.length}`}
          </span>
        ) : null
      }
    >
      <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground sm:px-4">
        Starting context from past work, not hard rules — threads are instructed to verify notes
        before relying on them and replace stale ones as they learn. Vault secrets are blocked and
        personal details are filtered; remove any item anytime.
      </p>
      {error ? (
        <p className="px-3 py-2 text-sm text-destructive-foreground sm:px-4">{error}</p>
      ) : null}
      {items === null && !error ? (
        <div className="space-y-2.5 px-3 py-3 sm:px-4" aria-busy="true">
          <Skeleton className="h-16 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </div>
      ) : null}
      {items ? (
        <div className="space-y-3 px-3 py-3 sm:px-4">
          {taskTypeOptions.length > 1 ? (
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Filter lessons by task type"
            >
              <button
                type="button"
                aria-pressed={activeFilter === null}
                onClick={() => setSelectedTaskType(null)}
                className={`rounded-md border px-2.5 py-1 text-xs transition-colors tabular-nums ${
                  activeFilter === null
                    ? "border-foreground/30 bg-secondary font-medium text-foreground"
                    : "border-border/60 bg-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                }`}
              >
                All ({items.length})
              </button>
              {taskTypeOptions.map((opt) => {
                const pressed = activeFilter === opt.tag;
                return (
                  <button
                    key={opt.tag}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => setSelectedTaskType(pressed ? null : opt.tag)}
                    className={`rounded-md border px-2.5 py-1 text-xs transition-colors tabular-nums ${
                      pressed
                        ? "border-foreground/30 bg-secondary font-medium text-foreground"
                        : "border-border/60 bg-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                    }`}
                  >
                    {opt.label} ({opt.count})
                  </button>
                );
              })}
            </div>
          ) : null}
          {visible.length > 0 ? (
            <ul className="space-y-2">
              {visible.map((lesson) => (
                <LessonRow
                  key={lesson.id}
                  lesson={lesson}
                  activeFilter={activeFilter}
                  onSelectTaskType={(tag) =>
                    setSelectedTaskType((cur) => (cur === tag ? null : tag))
                  }
                  onRemoved={handleRemoved}
                />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              No lessons saved yet. As threads finish work or hit real failures, short reusable
              takeaways appear here by task type.
            </p>
          )}
        </div>
      ) : null}
    </SettingsSection>
  );
}

export function AldoMemoryPanel() {
  const cached = useSettingsResource(settingsMemory, true, false);
  const items = cached.data ?? null;
  const unsupported = cached.cause instanceof AldoApiError && cached.cause.status === 404;
  const error = unsupported ? null : cached.error;
  const [adding, setAdding] = useState(false);
  const profile = items?.find((i) => i.kind === "profile") ?? null;
  const notes = items?.filter((i) => i.kind === "note") ?? [];
  const saved = (next: AldoMemoryItem[]) => {
    settingsMemory.set(next);
    setAdding(false);
  };
  return (
    <>
      <SettingsSection
        title="Memory"
        icon={<BrainIcon className="size-4" />}
        headerAction={
          items ? (
            <Button
              size="compact"
              variant="outline"
              onClick={() => setAdding(true)}
              disabled={adding}
            >
              <PlusIcon className="size-3.5" /> Add a note
            </Button>
          ) : null
        }
      >
        <p className="px-3 pt-3 pb-1 text-xs text-muted-foreground sm:px-4">
          Facts Aldo remembers across conversations. Edit or forget anything here; vault secrets are
          never stored in memory.
        </p>
        {unsupported ? (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            This Aldo server doesn’t support memory yet.
          </p>
        ) : null}
        {error ? <p className="px-3 text-sm text-destructive-foreground sm:px-4">{error}</p> : null}
        {items === null && !unsupported && !error ? (
          <div className="space-y-3 px-3 py-3 sm:px-4" aria-busy="true">
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-14 w-full rounded-lg" />
          </div>
        ) : null}
        {items ? (
          <div className="space-y-4 py-3">
            <ProfileEditor profile={profile} onSaved={saved} />
            <div className="space-y-2 px-3 sm:px-4">
              <h3 className="font-medium text-sm">Notes</h3>
              <ul className="space-y-2">
                {adding ? (
                  <NoteEditor note={null} onSaved={saved} onCancel={() => setAdding(false)} />
                ) : null}
                {notes.map((note) => (
                  <NoteEditor key={note.id} note={note} onSaved={saved} />
                ))}
              </ul>
              {notes.length === 0 && !adding ? (
                <p className="text-muted-foreground text-sm">
                  No notes yet. Facts about your work appear here as Aldo learns them.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </SettingsSection>
      <TaskLessonsSection />
    </>
  );
}
