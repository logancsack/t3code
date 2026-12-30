import { ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "~/lib/utils";
import { seedAldoComposer } from "./assistantSession";
import { useAldoInterests } from "./onboarding";
import { aldoStarterPage, aldoStartersFor } from "./starters.logic";
import { FOCUS } from "./surface";

const IDEAS = [
  {
    id: "shorten",
    title: "Make this reply shorter",
    words: "Make this reply shorter while keeping my meaning. Here’s the draft: ",
  },
  {
    id: "budget",
    title: "Check a budget for errors",
    words:
      "Check this budget for errors, explain what you find and flag anything you can’t verify. Here’s the file and what it’s for: ",
  },
  {
    id: "suppliers",
    title: "Research suppliers and build a comparison deck",
    words:
      "Research suppliers and build a comparison deck with sources, prices and tradeoffs. What I need, where and by when: ",
  },
];

export function AldoStarters(props: { readonly sourceReady: boolean }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<number | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const interests = useAldoInterests();
  const more = aldoStartersFor(interests ?? null).filter(
    (s) => props.sourceReady || s.needs !== "repository",
  );
  const ideas = page === null ? IDEAS : aldoStarterPage(more, page);
  const id = useId();
  const pick = (words: string) => {
    const field = document.querySelector<HTMLTextAreaElement>(
      '[data-aldo-composer="page"] textarea',
    );
    if (field?.value.trim()) setPending(words);
    else seedAldoComposer(words);
  };
  const action = cn(
    "rounded-sm text-left text-sm font-medium text-primary underline-offset-4 dark:text-blue-300 hover:underline",
    FOCUS,
  );
  return (
    <div className="w-full max-w-[94%]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        className={cn(action, "inline-flex min-h-11 items-center gap-2 font-semibold")}
        onClick={() => setOpen(!open)}
      >
        See examples
        <ChevronDownIcon aria-hidden className={cn("size-4", open && "rotate-180")} />
      </button>
      {open ? (
        <section
          id={id}
          aria-label="Optional ideas"
          className="mt-2 rounded-2xl border border-border bg-card p-4"
        >
          <h2 className="text-base font-semibold tracking-tight">Try a starting point</h2>
          <ul className="mt-2 divide-y divide-border">
            {ideas.map((idea) => (
              <li key={idea.id}>
                <button
                  type="button"
                  className={cn(action, "min-h-11 w-full py-3")}
                  onClick={() => pick(idea.words)}
                >
                  {idea.title}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">
            Edit before sending. Nothing starts until you send.
          </p>
          {pending ? (
            <div role="status" className="mt-3 border-t border-border pt-3 text-sm">
              <p>You already have a draft. Add this idea to it?</p>
              <div className="mt-2 flex gap-4">
                <button
                  type="button"
                  className={cn(action, "min-h-11")}
                  onClick={() => {
                    seedAldoComposer(pending, "append");
                    setPending(null);
                  }}
                >
                  Add to draft
                </button>
                <button
                  type="button"
                  className={cn(action, "min-h-11")}
                  onClick={() => setPending(null)}
                >
                  Keep my draft
                </button>
              </div>
            </div>
          ) : null}
          <button
            type="button"
            className={cn(action, "mt-3 min-h-11")}
            onClick={() => setPage((current) => (current === null ? 0 : current + 1))}
          >
            More ideas
          </button>
        </section>
      ) : null}
    </div>
  );
}
