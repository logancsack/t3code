// A thread's step waiting for approval, in plain words on Home: why the agent
// asks, whether it can change anything, and (on the buttons) which answer Aldo
// recommends. What the agent literally sent (a command, a tool's name and its
// input) is behind "Details", never the headline.

import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { Quoted } from "./AldoQuoted";
import { SAFETY_LABEL } from "./approvalWords";
import type { AldoApprovalExplain } from "./homeApi";
import { FOCUS } from "./surface";

export function ApprovalWords(props: {
  readonly explain: AldoApprovalExplain;
  /** What the agent sent, exactly: a command, or a tool's name with its input. */
  readonly detail: string | undefined;
  readonly kind: string | undefined;
}) {
  const { explain: e, detail } = props;
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-1.5 text-[14px] leading-5">
      <p className="text-muted-foreground dark:text-foreground/70">
        <span
          className={cn(
            "font-medium",
            e.safety.level === "risky" ? "text-destructive" : "text-foreground/85",
          )}
        >
          {SAFETY_LABEL[e.safety.level]}.
        </span>{" "}
        {e.safety.level === "risky" ? e.safety.text : e.why || e.safety.text}
      </p>
      {detail ? (
        <div className="flex flex-col gap-1.5 pb-1">
          <button
            type="button"
            aria-expanded={open}
            className={cn(
              FOCUS,
              "-mx-2 inline-flex min-h-10 sm:min-h-8 pointer-coarse:min-h-11 w-fit items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-foreground/75 transition-colors hover:bg-foreground/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]",
            )}
            onClick={() => setOpen((on) => !on)}
          >
            Details
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3.5 transition-transform", open && "rotate-180")}
              strokeWidth={1.75}
            />
          </button>
          {open ? (
            <div className="flex flex-col gap-1.5 rounded-xl bg-foreground/[0.04] p-3">
              <Quoted
                lines={6}
                className="whitespace-pre-wrap break-words font-mono text-[12.5px] leading-5"
              >
                {detail}
              </Quoted>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
