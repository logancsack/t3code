// Active events interleaved in Aldo's conversation: live working thread cards,
// proposed/started plans, payments, and this visit's decision receipts.
// Finished, shipped and scheduled digests stay off Home chat so a completed
// conversation shows only the user's messages and Aldo's short replies.

import { CheckIcon } from "lucide-react";
import { useContext, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { AldoOpenContext, AldoThreadCard } from "./AldoLiveCard";
import { AldoPaymentLine } from "./AldoPaymentCard";
import { AldoPlanCard } from "./AldoPlanCard";
import { useAldoArrive } from "./arrive";
import { aldoCanMorph } from "./morph";
import { ACTION_LABELS } from "./assistant.logic";
import { FOCUS } from "./surface";
import { isQuietEvent, type AldoFeedEvent } from "./feed.logic";

export function AldoFeedRun(props: { readonly events: ReadonlyArray<AldoFeedEvent> }) {
  const visible = props.events.filter(
    (
      event,
    ): event is Exclude<AldoFeedEvent, { readonly kind: "finished" | "shipped" | "scheduled" }> =>
      !isQuietEvent(event) &&
      (event.kind !== "action" || (event.live && event.action.thread !== null)),
  );
  if (visible.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {visible.map((event) => (
        <EventLine key={event.key} event={event} />
      ))}
    </div>
  );
}

/** A line on Aldo's side: what it's about at the start, then what happened. */
function Line(props: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  /** Opens what it's about, growing out of the line. */
  readonly onClick?: ((from: HTMLElement) => void) | undefined;
  readonly receipt?: string;
}) {
  const arrived = useAldoArrive();
  // A receipt grows out of the card it was (AldoUpNext.tsx), where the browser can morph.
  const arrive = props.receipt && aldoCanMorph() ? {} : arrived;
  const body = (
    <>
      <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center">
        {props.icon}
      </span>
      <span className="min-w-0 flex-1">
        {/* What was decided says all of what happened; the rest are a line each. */}
        <span className={props.receipt ? "block break-words" : "block truncate"}>
          {props.children}
        </span>
      </span>
    </>
  );
  const className =
    "flex w-full max-w-[94%] items-start gap-2.5 self-start text-left text-[14px] text-muted-foreground leading-5";
  return props.onClick ? (
    <button
      type="button"
      {...arrive}
      className={cn(className, FOCUS, "group rounded-md")}
      onClick={(event) => props.onClick?.(event.currentTarget)}
      {...(props.receipt ? { "data-aldo-receipt": props.receipt } : {})}
    >
      {body}
    </button>
  ) : (
    <div
      {...arrive}
      className={className}
      {...(props.receipt ? { "data-aldo-receipt": props.receipt } : {})}
    >
      {body}
    </div>
  );
}

function EventLine(props: {
  readonly event: Exclude<AldoFeedEvent, { readonly kind: "finished" | "shipped" | "scheduled" }>;
}) {
  const open = useContext(AldoOpenContext);
  const { event } = props;
  switch (event.kind) {
    case "thread":
      return <AldoThreadCard target={event.conversation.thread} label="Thread" fallback={null} />;
    case "plan":
      return <AldoPlanCard plan={event.plan} still={event.plan.status === "started"} />;
    case "payment":
      return <AldoPaymentLine payment={event.payment} />;
    case "decided": {
      // What was decided opens the thread it was decided for.
      const thread = event.thread;
      return (
        <Line
          icon={
            <span className="flex size-4 items-center justify-center rounded-full bg-foreground text-background">
              <CheckIcon className="size-2.5" strokeWidth={3} />
            </span>
          }
          receipt={event.key.slice("decided:".length)}
          onClick={thread && open ? (from) => open(thread, from) : undefined}
        >
          <span className="text-foreground/85">{event.text}</span>
        </Line>
      );
    }
    case "action": {
      const a = event.action;
      const label = ACTION_LABELS[a.tool] ?? a.tool.replace(/_/g, " ");
      const thread = a.thread;
      return event.live && thread ? (
        <AldoThreadCard target={thread} label={label} fallback={null} />
      ) : null;
    }
  }
}
