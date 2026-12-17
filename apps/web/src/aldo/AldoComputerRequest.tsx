import { AldoApiError } from "./api";
import { plainCardText } from "./plainCardText";
// Home offers the same computer request as its thread, at the time it arrived.
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { answerAldoComputer } from "./workspaceApi";
import { holdAldoAnswer, keepAldoAnswer, refreshAldoHome } from "./homeFeed";
import { isTurnAsk } from "./home.logic";
import { requestAldoDirectoryRefresh } from "./directory";
import { addAldoReceipt } from "./receipts";
import type { ComputerRequest } from "./needsYou.logic";
import { aldoComputerAskDescription } from "./computer.logic";
import { formatAllowanceCredits } from "./creditAllowance";
import { DecisionChoices } from "./AldoApprovalChoices";
import { SURFACE } from "./surface";

export function AldoComputerRequest({ request }: { readonly request: ComputerRequest }) {
  const sending = useRef(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = async (approve: boolean, index: number) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(index);
    setError(null);
    try {
      await answerAldoComputer(
        request.conversation.thread.environmentId,
        approve,
        request.computer.computer,
        request.conversation.thread.threadId,
        request.computer.decisionKey,
      );
      if (isTurnAsk(request.conversation.pending)) {
        const ask = holdAldoAnswer(request.conversation);
        if (ask !== null) keepAldoAnswer(request.conversation, ask);
      }
      addAldoReceipt({
        key: request.key,
        at: request.at,
        text: approve ? `${request.title}: approved` : `${request.title}: declined`,
        thread: request.conversation.thread,
      });
      requestAldoDirectoryRefresh();
      void refreshAldoHome();
    } catch (cause) {
      if (
        cause instanceof AldoApiError &&
        (cause.body as { decisionChanged?: boolean })?.decisionChanged
      ) {
        await refreshAldoHome();
        sending.current = false;
        setBusy(null);
        return;
      }
      setError(cause instanceof Error ? cause.message : "Couldn't answer your agent. Try again.");
      sending.current = false;
      setBusy(null);
      void refreshAldoHome();
    }
  };
  return (
    <article
      data-aldo-computer-request={request.key}
      tabIndex={-1}
      aria-label={request.title}
      className={cn(SURFACE, "flex min-w-0 flex-col gap-3 p-4 [overflow-wrap:anywhere]")}
    >
      <p className="text-xs text-muted-foreground">{request.conversation.title}</p>
      <h3 className="font-semibold text-[15px] leading-5">{request.title}</h3>
      <p className="break-words text-[13px] leading-[19px] text-muted-foreground">
        {aldoComputerAskDescription({
          why: request.computer.why ? plainCardText(request.computer.why) : null,
          creditsPerHour: request.computer.creditsPerHour,
          disposable: request.computer.disposable,
          concurrentLimit: request.computer.concurrentLimit,
          extraHourlyUsd: request.computer.extraHourlyUsd,
          ...(request.computer.forAccount ? { forAccount: true } : {}),
        })}
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <DecisionChoices
        choices={[
          {
            key: "start",
            label: `Start · ${formatAllowanceCredits(request.computer.creditsPerHour)} credits/hour`,
            primary: true,
            dataChoice: "approve",
          },
          {
            key: "decline",
            label: "Decline",
            dataChoice: "discard",
          },
        ]}
        busy={busy}
        disabled={false}
        onChoose={(choice, index) => void answer(choice.key === "start", index)}
      />
    </article>
  );
}
