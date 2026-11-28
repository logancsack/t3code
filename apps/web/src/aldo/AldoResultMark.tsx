// How a finished result's standing looks (finished.logic.ts), wherever it's
// shown: the Finished group (AldoFinished.tsx). Amber with an alert for what
// failed, a green check only for what shipped, quiet for the rest.

import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { cn } from "~/lib/utils";
import { type AldoResultState } from "./finished.logic";

/** Its color: amber for what failed, green only for what shipped, quiet for the rest. */
function toneClass(state: AldoResultState): string {
  if (state.tone === "failing") return "text-warning-foreground";
  if (state.tone === "shipped") return "text-success-foreground";
  return "text-muted-foreground";
}

/** What it is: a pull request (a draft's own glyph), at its color. */
export function ResultGlyph(props: {
  readonly state: AldoResultState;
  readonly className?: string;
}) {
  const Icon =
    props.state.tone === "draft"
      ? PullRequestGlyph.draft
      : props.state.tone === "shipped"
        ? PullRequestGlyph.merged
        : PullRequestGlyph.pullRequest;
  return (
    <Icon
      aria-hidden
      className={cn("size-4 shrink-0", toneClass(props.state), props.className)}
      strokeWidth={1.75}
    />
  );
}
