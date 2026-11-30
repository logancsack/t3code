import { LoaderCircleIcon } from "lucide-react";
import { useId } from "react";
import { cn } from "~/lib/utils";
import type { ApprovalChoice } from "./approvals.logic";
import { FOCUS } from "./surface";

export interface DecisionChoiceItem {
  readonly key: string;
  readonly label: string;
  readonly detail?: string | null | undefined;
  readonly primary?: boolean | undefined;
  readonly badge?: string | null | undefined;
  readonly dataChoice?: string | undefined;
}

// Stacked decision answers: full-width rounded-xl rows with solid primary fill on the
// recommended/primary action and crisp hairline borders on alternatives. Used across every
// Home approval, question, plan and confirmation card so all decisions share one design.
export const CHOICE_ROW = `flex min-h-11 w-full min-w-0 flex-col items-start gap-0.5 rounded-xl px-4 py-2.5 text-left transition-[background-color,transform,opacity] duration-150 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100 ${FOCUS}`;

export const CHOICE_PRIMARY = "bg-foreground text-background hover:bg-foreground/88";

export const CHOICE_SECONDARY =
  "border border-foreground/[0.18] bg-foreground/[0.025] text-foreground hover:bg-foreground/[0.06] dark:border-white/[0.2] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]";

export function DecisionChoices(props: {
  readonly choices: ReadonlyArray<DecisionChoiceItem>;
  /** The choice being sent, by its place in `choices`. */
  readonly busy: number | null;
  readonly disabled: boolean;
  readonly ariaLabel?: string;
  readonly onChoose: (choice: DecisionChoiceItem, index: number) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-label={props.ariaLabel ?? "Your answer"} className="flex flex-col gap-2">
      {props.choices.map((choice, index) => {
        const hasSubline = Boolean(choice.badge || choice.detail);
        return (
          <button
            key={choice.key}
            type="button"
            data-aldo-choice-row=""
            {...(choice.dataChoice !== undefined ? { "data-aldo-choice": choice.dataChoice } : {})}
            disabled={props.disabled || props.busy !== null}
            aria-busy={props.busy === index || undefined}
            aria-labelledby={`${id}-${index}-label`}
            {...(hasSubline ? { "aria-describedby": `${id}-${index}-detail` } : {})}
            className={cn(CHOICE_ROW, choice.primary ? CHOICE_PRIMARY : CHOICE_SECONDARY)}
            onClick={() => props.onChoose(choice, index)}
          >
            <span className="flex w-full min-w-0 items-start justify-between gap-2 font-semibold text-[15px] leading-5">
              <span
                id={`${id}-${index}-label`}
                data-aldo-choice-label=""
                className="min-w-0 break-words"
              >
                {choice.label}
              </span>
              {props.busy === index ? (
                <LoaderCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0 animate-spin" />
              ) : null}
            </span>
            {hasSubline ? (
              <span
                id={`${id}-${index}-detail`}
                className={cn(
                  "flex min-w-0 flex-wrap items-center gap-x-1.5 text-[13px] leading-[18px]",
                  choice.primary ? "text-background/80" : "text-muted-foreground",
                )}
              >
                {choice.badge ? (
                  <span
                    data-aldo-choice-badge=""
                    className={cn(
                      "font-medium",
                      choice.primary ? "text-background/90" : "text-foreground/75",
                    )}
                  >
                    {choice.badge}
                  </span>
                ) : null}
                {choice.badge && choice.detail ? <span aria-hidden>·</span> : null}
                {choice.detail ? (
                  <span className="min-w-0 break-words">{choice.detail}</span>
                ) : null}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function ApprovalChoices(props: {
  readonly choices: ReadonlyArray<ApprovalChoice>;
  /** The choice being sent, by its place in `choices`. */
  readonly busy: number | null;
  readonly disabled: boolean;
  readonly onChoose: (choice: ApprovalChoice, index: number) => void;
}) {
  const items: DecisionChoiceItem[] = props.choices.map((choice) => ({
    key: choice.label,
    label: choice.label,
    detail: choice.detail,
    primary: choice.primary,
    dataChoice: choice.spendLimit !== undefined ? "always" : choice.decision,
  }));
  return (
    <DecisionChoices
      choices={items}
      busy={props.busy}
      disabled={props.disabled}
      onChoose={(_item, index) => {
        const chosen = props.choices[index];
        if (chosen) props.onChoose(chosen, index);
      }}
    />
  );
}
