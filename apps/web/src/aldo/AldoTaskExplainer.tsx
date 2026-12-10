import { XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { FOCUS } from "./surface";
import { aldoWho } from "./who";

function explainerKey(): string {
  return `aldo:task-explainer-dismissed:${aldoWho() ?? "device"}`;
}

function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

/**
 * Shown once per account the first time someone opens a task, reminding them
 * that each task keeps its own workspace and reports back to Chat.
 */
export function AldoTaskExplainer() {
  const key = explainerKey();
  const [dismissed, setDismissed] = useState(() => readDismissed(key));

  if (dismissed) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Private mode: stays hidden for this visit.
    }
  };

  return (
    <div
      data-aldo-task-explainer=""
      role="note"
      className="flex shrink-0 items-start gap-2 border-b border-border bg-muted/40 px-3 py-2 text-[12.5px] leading-[17px] text-muted-foreground sm:px-5"
    >
      <p className="min-w-0 flex-1">
        This task has its own files and history. Updates come back to your chat.
      </p>
      <button
        type="button"
        aria-label="Dismiss task explainer"
        onClick={dismiss}
        className={cn(
          FOCUS,
          "relative -my-1 -mr-1 flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors after:absolute after:-inset-2 hover:bg-foreground/[0.06] hover:text-foreground",
        )}
      >
        <XIcon aria-hidden className="size-3.5" strokeWidth={2} />
      </button>
    </div>
  );
}
