import { CheckIcon, ChevronDownIcon, ChevronRightIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { ThreadLink } from "./AldoHomeInbox";
import { AgentMarkdown } from "./AldoQuoted";
import type { AldoHomeConversation } from "./homeApi";
import { sourceTaskLabel, type AldoHomeUpdate } from "./homeUpdate.logic";
import { FOCUS } from "./surface";
import { linkRuns } from "./assistant.logic";

function sourceDotClass(state: AldoHomeUpdate["state"] | AldoHomeConversation["state"]): string {
  switch (state) {
    case "working":
    case "starting":
    case "retrying":
      return "bg-primary";
    case "done":
      return "bg-success";
    case "needs-you":
    case "waiting":
    case "paused":
    case "unfinished":
      return "bg-warning";
    case "failed":
      return "bg-destructive";
    default:
      return "bg-muted-foreground/60";
  }
}

/** One task outcome as a short, plain Aldo reply; longer answers stay tucked behind one quiet toggle. */
export function AldoUpdateCard({
  update,
  title,
  liveState,
}: {
  readonly update: AldoHomeUpdate;
  readonly title?: string | undefined;
  readonly liveState?: AldoHomeConversation["state"] | undefined;
  readonly following?: string | undefined;
  readonly at?: string | undefined;
}) {
  const [answerShown, setAnswerShown] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const answer =
    update.answer && update.answer.trim() !== update.summary.trim() ? update.answer : undefined;
  const copyText = answer ? `${update.summary}\n\n${answer}` : update.summary;
  const rawTitle = (title ?? update.title ?? "").trim();
  const hasSourceHeader =
    update.thread !== null || (rawTitle.length > 0 && rawTitle !== "Work update");
  const sourceLabel = hasSourceHeader ? sourceTaskLabel(rawTitle) : null;
  const dotClass = sourceDotClass(liveState ?? update.state);
  const copyButton = (
    <button
      type="button"
      data-aldo-copy-reply=""
      aria-label={isCopied ? "Copied reply" : "Copy reply"}
      onClick={() => copyToClipboard(copyText)}
      className={cn(
        FOCUS,
        "-ms-1 inline-flex min-h-9 shrink-0 items-center gap-1 rounded-sm px-1 text-[13px] text-muted-foreground opacity-80 transition-opacity hover:text-foreground hover:opacity-100 pointer-coarse:min-h-11 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover/update:opacity-100",
      )}
    >
      {isCopied ? (
        <>
          <CheckIcon aria-hidden className="size-3.5 text-foreground" />
          Copied
        </>
      ) : (
        <>
          <CopyIcon aria-hidden className="size-3.5" />
          Copy
        </>
      )}
    </button>
  );
  return (
    <article
      data-aldo-update={update.id}
      className="group/update max-w-[92%] self-start overflow-hidden rounded-[20px] border border-foreground/[0.07] bg-card text-[16px] leading-6 sm:max-w-[85%] sm:text-[15px] dark:border-white/[0.08] dark:bg-white/[0.045]"
    >
      {sourceLabel ? (
        update.thread ? (
          <ThreadLink
            target={update.thread}
            className={cn(
              FOCUS,
              "flex min-h-10 w-full items-center justify-between gap-2 border-b border-foreground/[0.07] bg-foreground/[0.035] px-3.5 py-1.5 text-[12.5px] font-medium leading-4 text-primary no-underline transition-colors hover:bg-foreground/[0.06] pointer-coarse:min-h-11 dark:border-white/[0.08] dark:bg-white/[0.045] dark:text-[#51a2ff] dark:hover:bg-white/[0.08]",
            )}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
              <span data-aldo-update-title="" className="truncate">
                {sourceLabel}
              </span>
            </span>
            <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" strokeWidth={2} />
          </ThreadLink>
        ) : (
          <div className="flex min-h-10 w-full items-center gap-1.5 border-b border-foreground/[0.07] bg-foreground/[0.035] px-3.5 py-1.5 text-[12.5px] font-medium leading-4 text-muted-foreground dark:border-white/[0.08] dark:bg-white/[0.045]">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
            <span data-aldo-update-title="" className="min-w-0 truncate">
              {sourceLabel}
            </span>
          </div>
        )
      ) : null}
      <div className="px-4 py-2.5">
        <p className="whitespace-pre-wrap wrap-anywhere">
          {(() => {
            const runs = linkRuns(update.summary);
            return runs.map((run, idx) => {
              if (!run.href) return run.text;
              const prev = idx > 0 && !runs[idx - 1]?.href ? runs[idx - 1]!.text : "";
              const next = idx + 1 < runs.length && !runs[idx + 1]?.href ? runs[idx + 1]!.text : "";
              const inParens = prev.endsWith("(") && next.startsWith(")");
              const joinLeft = /[(["“‘]$/.test(prev);
              const joinRight = /^[.,;:!?)\]"”’]/.test(next);
              return (
                <span key={run.at}>
                  {joinLeft ? "\u2060" : null}
                  <a
                    href={run.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      "inline rounded-[5px] bg-foreground/[0.06] py-px font-medium text-[12.5px] leading-5 text-foreground/85 no-underline transition-colors [box-decoration-break:clone] hover:bg-foreground/[0.12] hover:text-foreground dark:bg-white/[0.09] dark:hover:bg-white/[0.16]",
                      inParens ? "px-0.5" : "px-1",
                      run.text.length <= 24 && "whitespace-nowrap",
                    )}
                  >
                    {run.text}
                  </a>
                  {joinRight ? "\u2060" : null}
                </span>
              );
            });
          })()}
        </p>
        {update.partial ? (
          <p className="mt-1.5 text-[13px] leading-5 text-muted-foreground">
            Partial result — it stopped before finishing.
          </p>
        ) : null}
        {answer && answerShown ? (
          <section
            aria-label="Full answer"
            className="mt-3 border-t border-foreground/10 pt-3 text-[15px] leading-6"
          >
            <AgentMarkdown text={answer} className="text-[15px] leading-6" />
          </section>
        ) : null}
        <div className="mt-1.5 flex items-center gap-3">
          {answer ? (
            <button
              type="button"
              aria-expanded={answerShown}
              onClick={() => setAnswerShown((shown) => !shown)}
              className={cn(
                FOCUS,
                "-ms-1 inline-flex min-h-9 items-center gap-1 rounded-sm px-1 text-[13px] text-muted-foreground hover:text-foreground pointer-coarse:min-h-11",
              )}
            >
              {answerShown ? "Hide details" : "Read more"}
              <ChevronDownIcon
                aria-hidden
                className={cn("size-3.5 transition-transform", answerShown && "rotate-180")}
              />
            </button>
          ) : null}
          {copyButton}
        </div>
      </div>
    </article>
  );
}
