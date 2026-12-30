// The Library: what agents made and shared. In a thread that isn't code it's
// a right-panel tab: the files its turns made, each opening beside the thread,
// and what it shared by link. The Library page (/library, AldoPlaces.tsx)
// lists everything the user's agents shared, and so does simple mode's Library
// (AldoSimplePlaces.tsx). A shared one says who can open it, and can be
// copied, opened, or stopped (its link stops working at once). A page or file
// with no copy beside the thread opens in Aldo's viewer (AldoShareViewer.tsx).
// One that stays current says when it was updated, and any can be pinned
// first. Grouping and labels are in library.logic.ts.

import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LibraryBigIcon,
  LinkIcon,
  LoaderCircleIcon,
  LockIcon,
  PinIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "../components/ui/button";
import { ScrollArea } from "../components/ui/scroll-area";
import { toastManager } from "../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { useRightPanelStore } from "../rightPanelStore";
import type { WorkLogEntry } from "../session-logic";
import type { TurnDiffSummary } from "../types";
import { AldoMadeThumb, aldoAskToShare } from "./AldoMadeCards";
import { AldoApiError } from "./api";
import { fetchAldoShares, pinAldoShare, stopAldoShare } from "./workspaceApi";
import { aldoShareChanged, onAldoShareChanged, openAldoShare } from "./shareViewer";
import { getAldoEnvironments, subscribeAldoEnvironments } from "./directory";
import {
  aldoLibraryGroups,
  aldoShareAudience,
  aldoShareItem,
  aldoShareProject,
  aldoShareUpdated,
  aldoShareViewable,
  aldoShareViews,
  aldoThreadLibrary,
  type AldoLibraryItem,
  type AldoShareView,
} from "./library.logic";
import { ALDO_MADE_KIND_LABEL } from "./made.logic";
import { formatMailSize } from "./mail.logic";
import { FOCUS } from "./surface";
import { aldoSharesByTurn } from "./workLabels.logic";

/** Aldo lists this many shares at most. */
const MOST_LISTED = 200;

/** Shares from other threads shown in a thread's Library, where Aldo can't say which are its own. */
const ELSEWHERE_SHOWN = 8;

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/**
 * Aldo's list of shares: undefined until read, null from an Aldo without one.
 * Read again when `key` changes (a turn ended, a share was made) and when the
 * window comes back into focus.
 */
function useAldoShares(key: string) {
  const [shares, setShares] = useState<ReadonlyArray<AldoShareView> | null | undefined>(undefined);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  // Only the latest read's answer shows.
  const latest = useRef(0);
  // Whether a read has answered yet.
  const read = useRef(false);
  const refresh = useCallback(() => {
    const request = ++latest.current;
    setStatus("loading");
    fetchAldoShares()
      .then((next) => {
        if (request !== latest.current) return;
        read.current = true;
        setShares(next);
        setStatus("ready");
      })
      .catch(() => {
        if (request === latest.current) setStatus("error");
      });
  }, []);
  useEffect(() => {
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  useEffect(() => {
    refresh();
  }, [key, refresh]);
  const removed = useCallback((id: string) => {
    // A read already on its way may predate the removal.
    latest.current += 1;
    setStatus("ready");
    setShares((current) => (current ? current.filter((share) => share.id !== id) : current));
  }, []);
  // Pinned or unpinned, here or in the viewer.
  useEffect(
    () =>
      onAldoShareChanged((changed) => {
        // Nothing read yet, and the read on its way may predate the change: read again.
        if (!read.current) {
          refresh();
          return;
        }
        latest.current += 1;
        setStatus("ready");
        setShares((current) =>
          current
            ? current.map((share) => (share.id === changed.id ? { ...share, ...changed } : share))
            : current,
        );
      }),
    [refresh],
  );
  return { shares, status, refresh, removed };
}

export function AldoLibraryIntro() {
  return (
    <p className="max-w-[64ch] text-pretty text-muted-foreground text-sm leading-normal">
      Pinned files come first. “Only you” requires your sign-in. Anyone with a public link can open
      it. Stop sharing turns off the link immediately.
    </p>
  );
}

function LoadingShares() {
  return (
    <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
      <LoaderCircleIcon aria-hidden className="size-4 motion-safe:animate-spin" />
      Loading shared files…
    </p>
  );
}

function ReloadShares({ refresh }: { readonly refresh: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
      <p className="font-medium text-destructive-foreground">I couldn’t load your shared files.</p>
      <Button size="lg" variant="outline" onClick={refresh}>
        Reload Library
      </Button>
    </div>
  );
}

function AudienceBadge(props: { readonly share: AldoShareView }) {
  const audience = aldoShareAudience(props.share);
  const Icon = props.share.public ? GlobeIcon : LockIcon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-semibold text-[11px]",
              props.share.public
                ? "bg-sky-500/10 text-sky-800 dark:text-sky-300"
                : "bg-blue-50 text-blue-900 dark:bg-blue-400/15 dark:text-blue-200",
            )}
          />
        }
      >
        <Icon className="size-3" />
        {audience.label}
      </TooltipTrigger>
      <TooltipPopup>{audience.detail}</TooltipPopup>
    </Tooltip>
  );
}

function CopyLinkButton(props: { readonly url: string; readonly className: string }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    onError: () => toastManager.add({ type: "error", title: "Couldn’t copy the link" }),
  });
  return (
    <button
      type="button"
      className={cn(props.className, "inline-flex items-center gap-1")}
      onClick={() => copyToClipboard(props.url)}
    >
      {isCopied ? <CheckIcon className="size-3.5" /> : <LinkIcon className="size-3.5" />}
      {isCopied ? "Copied" : "Copy link"}
    </button>
  );
}

/** One thing in the Library: open it (beside the thread, when it's a file there), and its share's actions. */
function LibraryRow(props: {
  readonly item: AldoLibraryItem;
  readonly threadRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | undefined;
  /** Where it came from, on the full list. */
  readonly place?: { readonly label: string; readonly threadRef: ScopedThreadRef | null } | null;
  readonly onStopped: (id: string) => void;
}) {
  const { item, threadRef, place } = props;
  const share = item.share;
  const url = share?.url ?? item.url;
  const [confirming, setConfirming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [pinning, setPinning] = useState(false);
  const besideThread = item.path !== null && threadRef !== null;
  const viewable = share !== null && aldoShareViewable(share.contentType);
  const canOpen = besideThread || viewable;
  const open = () => {
    if (item.path && threadRef) useRightPanelStore.getState().openFile(threadRef, item.path);
    else if (share && viewable) {
      openAldoShare({
        id: share.id,
        url: share.url,
        title: share.title,
        contentType: share.contentType,
        share,
      });
    }
  };
  const pin = () => {
    if (share?.pinned === undefined) return;
    setPinning(true);
    pinAldoShare(share.id, !share.pinned)
      .then(aldoShareChanged)
      .catch((cause: unknown) =>
        toastManager.add({
          type: "error",
          title: share.pinned ? "Couldn't unpin it" : "Couldn't pin it",
          description: messageOf(cause),
        }),
      )
      .finally(() => setPinning(false));
  };
  const stop = async () => {
    if (!share) return;
    setStopping(true);
    try {
      await stopAldoShare(share.id);
      props.onStopped(share.id);
      toastManager.add({ type: "success", title: `Stopped sharing ${share.title}` });
    } catch (cause) {
      // Already stopped (another tab, or the agent): it's gone either way.
      if (cause instanceof AldoApiError && cause.status === 404) props.onStopped(share.id);
      else {
        toastManager.add({
          type: "error",
          title: "Couldn't stop sharing",
          description: messageOf(cause),
        });
      }
    } finally {
      setStopping(false);
      setConfirming(false);
    }
  };
  const kindLabel = item.kind ? ALDO_MADE_KIND_LABEL[item.kind] : "File";
  const detail = [
    item.fileName ?? kindLabel,
    share ? aldoShareUpdated(share, new Date()) : null,
    share && share.bytes > 0 ? formatMailSize(share.bytes) : null,
    share ? aldoShareViews(share.views) : null,
    item.shared && !url ? "Shared" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const action = `${FOCUS} min-h-10 rounded-md px-2.5 py-1.5 font-medium text-sm hover:bg-accent pointer-coarse:min-h-11`;
  return (
    <li className="rounded-xl border border-border/60 bg-card/30 p-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          className={cn(
            FOCUS,
            "flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left disabled:cursor-default",
          )}
          disabled={!canOpen}
          onClick={open}
        >
          {canOpen ? <span className="sr-only">Open </span> : null}
          <AldoMadeThumb
            kind={item.kind}
            path={item.path}
            threadRef={threadRef}
            workspaceRoot={props.workspaceRoot}
          />
          <span className="min-w-0">
            <span className="flex min-w-0 items-center gap-1 font-semibold text-base">
              {share?.pinned ? (
                <PinIcon aria-label="Pinned" className="size-3 shrink-0 text-muted-foreground" />
              ) : null}
              <span className="truncate">{item.name}</span>
            </span>
            <span className="block truncate text-muted-foreground text-xs">{detail}</span>
          </span>
        </button>
        {share ? <AudienceBadge share={share} /> : null}
      </div>
      {confirming && share ? (
        <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
          <span role="status" className="me-auto text-muted-foreground text-sm">
            This link will stop working immediately.
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="lg"
              variant="ghost"
              disabled={stopping}
              onClick={() => setConfirming(false)}
            >
              Keep
            </Button>
            <button
              type="button"
              className={cn(
                action,
                "inline-flex items-center gap-2 bg-rose-800 text-white hover:bg-rose-900 disabled:opacity-60",
              )}
              disabled={stopping}
              onClick={() => void stop()}
            >
              {stopping ? (
                <LoaderCircleIcon aria-hidden className="size-4 motion-safe:animate-spin" />
              ) : null}
              Stop sharing
            </button>
          </div>
        </div>
      ) : url || (threadRef && item.path && !item.shared) || place ? (
        <div className="mt-1 flex flex-wrap items-center gap-0.5 ps-12 text-xs">
          {place ? (
            <span className="me-1 min-w-0 truncate text-muted-foreground">
              {place.threadRef ? (
                <Link
                  to="/$environmentId/$threadId"
                  params={{
                    environmentId: place.threadRef.environmentId as EnvironmentId,
                    threadId: place.threadRef.threadId as ThreadId,
                  }}
                  className="hover:text-foreground hover:underline"
                >
                  {place.label}
                </Link>
              ) : (
                place.label
              )}
            </span>
          ) : null}
          {url ? (
            <>
              <CopyLinkButton url={url} className={cn(action, "text-muted-foreground")} />
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  action,
                  "inline-flex items-center gap-1 font-semibold text-primary dark:text-blue-300",
                )}
              >
                <ExternalLinkIcon className="size-3.5" />
                {item.kind === "page" ? "Open page" : "Open file"}
              </a>
            </>
          ) : threadRef && item.path && !item.shared ? (
            <button
              type="button"
              className={action}
              onClick={() => aldoAskToShare(threadRef, item.path!)}
              aria-label={`Ask the agent to share ${item.name} by link`}
            >
              Share
            </button>
          ) : null}
          {share?.pinned !== undefined ? (
            <button type="button" className={action} disabled={pinning} onClick={pin}>
              {share.pinned ? "Unpin" : "Pin"}
            </button>
          ) : null}
          {share ? (
            <button
              type="button"
              className={cn(action, "text-destructive-foreground hover:bg-destructive/10")}
              onClick={() => setConfirming(true)}
            >
              Stop sharing
            </button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function LibraryGroups(props: {
  readonly items: ReadonlyArray<AldoLibraryItem>;
  readonly threadRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | undefined;
  readonly placeOf?: (item: AldoLibraryItem) => {
    readonly label: string;
    readonly threadRef: ScopedThreadRef | null;
  } | null;
  readonly onStopped: (id: string) => void;
}) {
  const groups = useMemo(
    () =>
      aldoLibraryGroups(
        props.items,
        (item) => item.at,
        new Date(),
        (item) => item.share?.pinned === true,
      ),
    [props.items],
  );
  return (
    <>
      {groups.map((group) => (
        <section key={group.when} aria-label={group.label}>
          <h3 className="mb-1.5 px-1 font-medium text-muted-foreground text-xs">{group.label}</h3>
          <ul className="flex flex-col gap-2">
            {group.items.map((item) => (
              <LibraryRow
                key={item.key}
                item={item}
                threadRef={props.threadRef}
                workspaceRoot={props.workspaceRoot}
                place={props.placeOf?.(item) ?? null}
                onStopped={props.onStopped}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function AllSharedLink(props: { readonly label: string }) {
  return (
    <Link
      to="/library"
      className="inline-flex items-center gap-0.5 px-1 text-muted-foreground text-xs hover:text-foreground"
    >
      {props.label}
      <ChevronRightIcon className="size-3.5" />
    </Link>
  );
}

const NO_CHECKPOINTS: ReadonlyArray<TurnDiffSummary> = [];

/** The right panel's Library, for a thread that isn't code. */
export function AldoLibraryPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly checkpoints: ReadonlyArray<TurnDiffSummary> | undefined;
  readonly workLogEntries: ReadonlyArray<WorkLogEntry>;
  readonly workspaceRoot: string | undefined;
}) {
  const checkpoints = props.checkpoints ?? NO_CHECKPOINTS;
  const sharesByTurn = useMemo(
    () => new Map(aldoSharesByTurn(props.workLogEntries)),
    [props.workLogEntries],
  );
  const recorded = [...sharesByTurn.values()].reduce((sum, list) => sum + list.length, 0);
  // A turn that ends, or a share made, is worth reading Aldo's list again.
  const { shares, status, refresh, removed } = useAldoShares(`${checkpoints.length}:${recorded}`);
  const library = useMemo(
    () =>
      aldoThreadLibrary({
        turns: checkpoints,
        sharesByTurn,
        workspaceRoot: props.workspaceRoot,
        shares: shares ?? null,
        environmentId: props.threadRef.environmentId,
      }),
    [checkpoints, sharesByTurn, props.workspaceRoot, shares, props.threadRef.environmentId],
  );
  const elsewhere = useMemo(
    () => library.elsewhere.slice(0, ELSEWHERE_SHOWN).map(aldoShareItem),
    [library.elsewhere],
  );
  const empty = library.items.length === 0 && elsewhere.length === 0;
  if (empty && status === "loading") {
    return (
      <div className="flex h-full items-center justify-center">
        <LoadingShares />
      </div>
    );
  }
  if (empty && status === "ready") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
        <LibraryBigIcon aria-hidden className="size-6 text-muted-foreground/60" />
        <p className="font-medium text-sm">Nothing yet</p>
        <p className="max-w-60 text-muted-foreground text-xs">
          What the agent makes and shares here shows up in this list: sheets, documents, decks,
          PDFs, images and pages.
        </p>
        {shares ? <AllSharedLink label="Everything your agents shared" /> : null}
      </div>
    );
  }
  return (
    <ScrollArea className="h-full min-h-0">
      <div className="flex flex-col gap-4 p-3">
        {status === "error" ? <ReloadShares refresh={refresh} /> : null}
        <LibraryGroups
          items={library.items}
          threadRef={props.threadRef}
          workspaceRoot={props.workspaceRoot}
          onStopped={removed}
        />
        {elsewhere.length > 0 ? (
          <section aria-label="Shared by your agents">
            <h3 className="mb-1.5 px-1 font-medium text-muted-foreground text-xs">
              Shared by your agents
            </h3>
            <ul className="flex flex-col gap-2">
              {elsewhere.map((item) => (
                <LibraryRow
                  key={item.key}
                  item={item}
                  threadRef={null}
                  workspaceRoot={undefined}
                  onStopped={removed}
                />
              ))}
            </ul>
          </section>
        ) : null}
        {shares ? <AllSharedLink label="Everything your agents shared" /> : null}
      </div>
    </ScrollArea>
  );
}

/** A thread's place in the directory, by its computer, to link to it. */
function useThreadOf(): (environmentId: string | undefined) => {
  readonly label: string;
  readonly threadRef: ScopedThreadRef;
} | null {
  const environments = useSyncExternalStore(
    subscribeAldoEnvironments,
    getAldoEnvironments,
    () => null,
  );
  return useCallback(
    (environmentId) => {
      const environment = environmentId
        ? environments?.find((entry) => entry.environmentId === environmentId)
        : undefined;
      return environment
        ? {
            label: environment.label,
            threadRef: {
              environmentId: environment.environmentId as EnvironmentId,
              threadId: environment.threadId as ThreadId,
            },
          }
        : null;
    },
    [environments],
  );
}

/** Everything the user's agents shared, by when, and where from where Aldo says. */
export function AldoSharedFiles() {
  const { shares, status, refresh, removed } = useAldoShares("");
  const threadOf = useThreadOf();
  const [project, setProject] = useState<string | null>(null);
  const projects = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const share of shares ?? []) {
      const place = aldoShareProject(share.repos);
      if (place && !byKey.has(place.key)) byKey.set(place.key, place.label);
    }
    return [...byKey].map(([key, label]) => ({ key, label }));
  }, [shares]);
  const filter = projects.length > 1 && projects.some((p) => p.key === project) ? project : null;
  const items = useMemo(
    () =>
      (shares ?? [])
        .filter((share) => filter === null || aldoShareProject(share.repos)?.key === filter)
        .map(aldoShareItem),
    [shares, filter],
  );
  const placeOf = useCallback(
    (item: AldoLibraryItem) => {
      const thread = threadOf(item.share?.environmentId);
      const where = aldoShareProject(item.share?.repos)?.label;
      const label = [...new Set([where, thread?.label].filter(Boolean))].join(" · ");
      return label ? { label, threadRef: thread?.threadRef ?? null } : null;
    },
    [threadOf],
  );
  return (
    <>
      {shares === null && status === "ready" ? (
        <p className="px-3 text-muted-foreground text-sm sm:px-4">
          This Aldo server doesn't list shared files yet.
        </p>
      ) : null}
      {status === "error" ? (
        <div className="px-3 sm:px-4">
          <ReloadShares refresh={refresh} />
        </div>
      ) : null}
      {status === "loading" && !shares?.length ? (
        <div className="px-3 sm:px-4">
          <LoadingShares />
        </div>
      ) : null}
      {status === "ready" && shares?.length === 0 ? (
        <p className="max-w-[64ch] px-3 text-pretty text-sm sm:px-4">
          <strong className="block font-semibold text-base">No shared files yet.</strong>
          Files and pages shared in chat will appear here.
        </p>
      ) : null}
      {projects.length > 1 ? (
        <div
          className="flex flex-wrap gap-1.5 px-3 sm:px-4"
          role="group"
          aria-label="Where it came from"
        >
          {[{ key: null, label: "All" }, ...projects].map((entry) => (
            <Button
              key={entry.key ?? "all"}
              size="xs"
              variant={filter === entry.key ? "outline" : "ghost-muted"}
              aria-pressed={filter === entry.key}
              onClick={() => setProject(entry.key)}
            >
              {entry.label}
            </Button>
          ))}
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className="flex flex-col gap-4 px-3 pt-1 sm:px-4">
          <LibraryGroups
            items={items}
            threadRef={null}
            workspaceRoot={undefined}
            placeOf={placeOf}
            onStopped={removed}
          />
          {shares && shares.length >= MOST_LISTED ? (
            <p className="px-1 text-muted-foreground text-xs">The {MOST_LISTED} most recent.</p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
