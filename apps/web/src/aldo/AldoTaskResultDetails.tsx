import type { ScopedThreadRef } from "@t3tools/contracts";
import { CheckIcon, ChevronDownIcon, MinusIcon } from "lucide-react";
import { useId, useState } from "react";
import { cn } from "~/lib/utils";
import ChatMarkdown from "../components/ChatMarkdown";
import type { TaskResult } from "./taskResult.logic";

/** Evidence the agent reported, kept distinct from independently verified actions. */
export default function AldoTaskResultDetails(props: {
  readonly result: TaskResult;
  readonly cwd?: string | undefined;
  readonly threadRef?: ScopedThreadRef | undefined;
}) {
  const r = props.result;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const stateLabel =
    r.state === "finished"
      ? "Reported complete"
      : r.state === "blocked_on_user"
        ? "Needs you"
        : "Unfinished";
  const hasBody =
    Boolean(r.problem) ||
    r.doneWhen.length + r.checked.length + r.notChecked.length + r.decided.length > 0;

  return (
    <section
      aria-label="Task result"
      className="mt-2 flex min-w-0 flex-col gap-2 break-words text-[13px] leading-5 [overflow-wrap:anywhere]"
    >
      {hasBody ? (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? detailsId : undefined}
            data-scroll-anchor-ignore
            onClick={() => setOpen((wasOpen) => !wasOpen)}
            className="-ms-1 inline-flex min-h-11 w-fit cursor-pointer items-center gap-1.5 rounded-lg px-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 sm:min-h-8 pointer-coarse:min-h-11 dark:hover:bg-white/[0.06] motion-reduce:transition-none"
          >
            <span>{stateLabel}</span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-3.5 shrink-0 transition-transform motion-reduce:transition-none",
                open && "rotate-180",
              )}
              strokeWidth={1.75}
            />
          </button>
          {open ? (
            <div
              id={detailsId}
              className="flex min-w-0 flex-col gap-3 border-border/60 border-s-2 ps-3"
            >
              <p className="text-muted-foreground">Agent’s report</p>
              {r.problem ? (
                <p role="status" className="text-muted-foreground">
                  {r.problem}
                </p>
              ) : null}
              {r.doneWhen.length > 0 ? (
                <ul className="space-y-3">
                  {r.doneWhen.map((item, i) => (
                    // oxlint-disable-next-line react/no-array-index-key -- Lines are fixed once reported, and may repeat.
                    <li key={`${i}:${item.criterion}`} className="flex min-w-0 gap-2">
                      {item.met ? (
                        <CheckIcon
                          aria-hidden
                          className="mt-0.5 size-4 shrink-0 text-success-foreground"
                        />
                      ) : (
                        <MinusIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">
                          <span className="sr-only">{item.met ? "Met: " : "Not met: "}</span>
                          {item.criterion}
                        </p>
                        <div className="text-muted-foreground">
                          <ChatMarkdown
                            cwd={props.cwd}
                            threadRef={props.threadRef}
                            text={item.evidence}
                          />
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : null}
              {r.checked.length > 0 ? (
                <div>
                  <p className="font-medium">Checked</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {r.checked.map((line, i) => (
                      // oxlint-disable-next-line react/no-array-index-key -- Lines are fixed once reported, and may repeat.
                      <li key={`${i}:${line}`}>
                        <ChatMarkdown cwd={props.cwd} threadRef={props.threadRef} text={line} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {r.notChecked.length > 0 ? (
                <div>
                  <p className="font-medium">Not checked</p>
                  <ul className="space-y-1 text-muted-foreground">
                    {r.notChecked.map((line, i) => (
                      // oxlint-disable-next-line react/no-array-index-key -- Lines are fixed once reported, and may repeat.
                      <li key={`${i}:${line}`}>
                        <ChatMarkdown cwd={props.cwd} threadRef={props.threadRef} text={line} />
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {r.decided.length > 0 ? (
                <div>
                  <p className="font-medium">Decisions</p>
                  <ul className="space-y-2">
                    {r.decided.map((d, i) => (
                      // oxlint-disable-next-line react/no-array-index-key -- Lines are fixed once reported, and may repeat.
                      <li key={`${i}:${d.what}`} className="space-y-1">
                        <ChatMarkdown cwd={props.cwd} threadRef={props.threadRef} text={d.what} />
                        <p className="text-muted-foreground">{d.why}</p>
                        <p className="text-muted-foreground">Undo: {d.undo}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <p className="font-medium text-muted-foreground">{stateLabel}</p>
      )}
    </section>
  );
}
