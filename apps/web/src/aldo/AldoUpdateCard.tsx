import { CheckIcon, ChevronDownIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { cn } from "~/lib/utils";
import { AgentMarkdown } from "./AldoQuoted";
import { type AldoHomeUpdate } from "./homeUpdate.logic";
import { FOCUS } from "./surface";
import { linkRuns } from "./assistant.logic";

/** One task outcome as a short, plain Aldo reply; longer answers stay tucked behind one quiet toggle. */
export function AldoUpdateCard({
  update,
}: {
  readonly update: AldoHomeUpdate;
  readonly title?: string | undefined;
  readonly following?: string | undefined;
  readonly at?: string | undefined;
}) {
  const [answerShown, setAnswerShown] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const answer =
    update.answer && update.answer.trim() !== update.summary.trim() ? update.answer : undefined;
  const copyText = answer ? `${update.summary}\n\n${answer}` : update.summary;
  return (
    <article
      data-aldo-update={update.id}
      className="group/update max-w-[92%] self-start rounded-[20px] border border-foreground/[0.07] bg-card px-4 py-2.5 text-[16px] leading-6 sm:max-w-[85%] sm:text-[15px] dark:border-white/[0.08] dark:bg-white/[0.045]"
    >
      <p className="whitespace-pre-wrap wrap-anywhere">
        {linkRuns(update.summary).map((run) =>
          run.href ? (
            <a
              key={run.at}
              href={run.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-foreground/25 underline-offset-4 hover:decoration-foreground"
            >
              {run.text}
            </a>
          ) : (
            run.text
          ),
        )}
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
        <button
          type="button"
          data-aldo-copy-reply=""
          aria-label={isCopied ? "Copied reply" : "Copy reply"}
          onClick={() => copyToClipboard(copyText)}
          className={cn(
            FOCUS,
            "inline-flex min-h-9 items-center gap-1 rounded-sm px-1 text-[13px] text-muted-foreground opacity-80 transition-opacity hover:text-foreground hover:opacity-100 pointer-coarse:min-h-11 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover/update:opacity-100",
            !answer && "-ms-1",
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
      </div>
    </article>
  );
}
