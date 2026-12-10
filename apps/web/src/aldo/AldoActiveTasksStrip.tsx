import { useMemo } from "react";

import { cn } from "~/lib/utils";
import { ThreadLink } from "./AldoHomeInbox";
import { activeTaskStripItems, type ActiveTaskTone } from "./activeTasksStrip.logic";
import type { AldoHome } from "./homeApi";
import { FOCUS } from "./surface";

const DOT_CLASS: Record<ActiveTaskTone, string> = {
  live: "bg-primary",
  warn: "bg-warning",
  done: "bg-success",
  bad: "bg-destructive",
  quiet: "bg-muted-foreground/60",
};

/**
 * Compact horizontal strip of active tasks under Chat's header so the user
 * can see what is working or waiting and jump straight to a task.
 */
export function AldoActiveTasksStrip(props: { readonly home: AldoHome; readonly now: number }) {
  const items = useMemo(() => activeTaskStripItems(props.home, props.now), [props.home, props.now]);
  if (items.length === 0) return null;

  return (
    <nav
      aria-label="Active tasks"
      data-aldo-active-tasks-strip=""
      className="shrink-0 border-b border-border bg-background"
    >
      <div className="mx-auto flex w-full max-w-[640px] items-center gap-1.5 overflow-x-auto px-3 pt-1.5 pb-2 [scrollbar-width:none] sm:px-6 xl:max-w-[720px] 2xl:max-w-[780px] [&::-webkit-scrollbar]:hidden">
        {items.map((item) => (
          <ThreadLink
            key={item.ref}
            target={item.thread}
            className={cn(
              FOCUS,
              "inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors sm:h-8",
              item.tone === "warn"
                ? "border-warning/45 bg-warning-surface text-foreground hover:bg-warning/15"
                : item.tone === "bad"
                  ? "border-destructive/35 bg-destructive/[0.06] text-foreground hover:bg-destructive/12"
                  : "border-border bg-card text-foreground hover:bg-muted/60",
            )}
          >
            <span
              aria-hidden
              className={cn("size-1.5 shrink-0 rounded-full", DOT_CLASS[item.tone])}
            />
            <span className="max-w-36 truncate">{item.title}</span>
            <span
              className={cn(
                "font-normal",
                item.tone === "warn"
                  ? "text-warning-foreground"
                  : item.tone === "bad"
                    ? "text-destructive-foreground"
                    : "text-muted-foreground",
              )}
            >
              {item.status}
            </span>
          </ThreadLink>
        ))}
      </div>
    </nav>
  );
}
