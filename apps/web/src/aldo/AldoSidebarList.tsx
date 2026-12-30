// What Aldo adds around the sidebar's thread list: rows standing in while its
// directory hasn't listed the threads yet, and the way to archived ones.

import { Link, useLocation } from "@tanstack/react-router";
import { ArchiveIcon } from "lucide-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { Skeleton } from "../components/ui/skeleton";
import { useSidebar } from "../components/ui/sidebar";
import { cn } from "~/lib/utils";
import { AldoMark } from "./AldoMark";
import { isAldoCloud } from "./api";
import { getAldoEnvironments, subscribeAldoEnvironments } from "./directory";
import { aldoThreadsSynced, subscribeAldoThreadsSynced } from "./shells";

/** No rows yet is loading, not "No threads yet", until the directory and this page's copies are current. */
export function useAldoThreadsLoading(): boolean {
  const listed = useSyncExternalStore(
    subscribeAldoEnvironments,
    () => {
      const environments = getAldoEnvironments();
      return environments === null ? null : environments.length > 0;
    },
    () => null,
  );
  const synced = useSyncExternalStore(subscribeAldoThreadsSynced, aldoThreadsSynced, () => false);
  return isAldoCloud && (listed === null || (listed && !synced));
}

export function AldoSidebarThreadsSkeleton() {
  return (
    <ul role="status" aria-label="Loading tasks">
      <SkeletonRow title={<Skeleton className="h-3 w-4/5" />} />
      <SkeletonRow title={<Skeleton className="h-3 w-3/5" />} />
      <SkeletonRow title={<Skeleton className="h-3 w-2/3" />} />
    </ul>
  );
}

function SkeletonRow(props: { title: ReactNode }) {
  return (
    <li className="flex h-[4.875rem] flex-col justify-center gap-3 px-2.5">
      <Skeleton className="h-2.5 w-2/5" />
      {props.title}
    </li>
  );
}

export function AldoSidebarChatLink() {
  const { isMobile, setOpenMobile } = useSidebar();
  const active = useLocation({ select: (location) => location.pathname === "/" });
  return (
    <Link
      to="/"
      aria-current={active ? "page" : undefined}
      onClick={() => {
        if (isMobile) setOpenMobile(false);
      }}
      className={cn(
        "mb-1.5 flex min-h-10 items-center gap-2.5 rounded-[10px] px-2.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring md:hidden",
        active
          ? "border border-foreground/[0.09] bg-sidebar-row-active text-sidebar-foreground dark:border-white/[0.10]"
          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
      )}
    >
      <AldoMark className="h-3 w-auto shrink-0" />
      <span>Chat</span>
    </Link>
  );
}

export function AldoSidebarTasksHeading(props: { readonly count: number }) {
  return (
    <div className="flex items-center justify-between px-2 pt-1 pb-1 text-[11.5px] font-semibold text-sidebar-muted-foreground">
      <span>Tasks</span>
      {props.count > 0 ? <span className="tabular-nums">{props.count}</span> : null}
    </div>
  );
}

export function AldoArchivedThreadsLink() {
  return (
    <Link
      to="/settings/archived"
      className="mt-1 flex h-9 pointer-coarse:h-11 items-center gap-2.5 rounded-md px-2.5 text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ArchiveIcon aria-hidden className="size-3.5 shrink-0" />
      Archived tasks
    </Link>
  );
}
