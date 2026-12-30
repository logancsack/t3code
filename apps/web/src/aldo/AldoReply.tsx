import { CheckIcon, CopyIcon } from "lucide-react";
import { Fragment, lazy, Suspense } from "react";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { AldoUpdateCard } from "./AldoUpdateCard";
import { Quoted } from "./AldoQuoted";
import {
  currentDecisionReport,
  legacyHomeUpdate,
  updateLinkRows,
  type AldoHomeUpdate,
} from "./homeUpdate.logic";
import { replyBlocks, type AldoArtifact } from "./artifacts.logic";
import { linkRuns, type AldoOpenTarget } from "./assistant.logic";
import { useAldoAssistant } from "./assistantSession";
import { sameTarget } from "./home.logic";
import { useAldoHomeFeed } from "./homeFeed";
import { FOCUS, SURFACE } from "./surface";

/** What a reply shows under its words: loaded once one does, off the first screen. */
const AldoArtifacts = lazy(() => import("./AldoArtifacts"));

/** One logical reply, with task evidence and deliverables kept together. */
export function AldoReply(props: {
  readonly text: string;
  readonly at?: string | undefined;
  readonly update?: AldoHomeUpdate | undefined;
  readonly artifacts?: ReadonlyArray<AldoArtifact> | undefined;
  readonly decisionThreads?: ReadonlyArray<AldoOpenTarget> | undefined;
  readonly answeredWith?: string | undefined;
}) {
  const artifacts = props.artifacts ?? [];
  const update = props.update ?? legacyHomeUpdate(props.text);
  const target = update?.thread;
  const about = useAldoHomeFeed((s) =>
    target ? s.home?.conversations.find((c) => sameTarget(c.thread, target)) : undefined,
  );
  const blocks = update ? [] : replyBlocks(props.text, artifacts);
  const copy =
    blocks.length === 1 && blocks[0]?.code ? "" : blocks.map((block) => block.text).join("\n\n");
  const links = update ? updateLinkRows(update, artifacts) : [];
  // Home owns outstanding questions and their answer receipts. A task summary must not repeat them,
  // or revive an old “Needs you” label after the work has moved on.
  const failureId = useAldoAssistant((s) => {
    const report =
      about?.state === "failed" ? currentDecisionReport(s.entries, about, "failed") : undefined;
    return report?.kind === "message"
      ? (report.update ?? legacyHomeUpdate(report.text))?.id
      : undefined;
  });
  const hasDecision =
    about !== undefined &&
    (update?.state === "needs-you" ||
      (update?.state === "failed" &&
        about.state === "failed" &&
        failureId === update.id &&
        props.decisionThreads?.some((thread) => sameTarget(thread, about.thread))));
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {update ? (
        hasDecision ? null : (
          <AldoUpdateCard
            update={update}
            at={props.at}
            liveState={about?.state}
            title={update.title === "Work update" ? about?.title : update.title || about?.title}
          />
        )
      ) : blocks.length ? (
        <div className="group/reply flex min-w-0 max-w-[92%] flex-col items-start gap-1 self-start sm:max-w-[85%]">
          {blocks.map(({ text, at, code }) => {
            const bubble = cn(
              SURFACE,
              "w-full min-w-0 whitespace-pre-wrap wrap-anywhere px-4 py-2 leading-6",
            );
            if (code) {
              return (
                <Fragment key={at}>
                  <pre className={cn(bubble, "overflow-x-auto font-mono text-[13px]")}>
                    <code>{code}</code>
                  </pre>
                  <CopyReply text={code} code />
                </Fragment>
              );
            }
            const first = text.split(/\r?\n\s*\r?\n/, 1)[0]!;
            const emphasize =
              at === 0 &&
              first.length <= 120 &&
              !first.includes("\n") &&
              (first !== text || artifacts.some((artifact) => artifact.kind === "table"));
            const content = emphasize ? (
              <>
                <strong className="font-semibold text-base">{linkedText(first)}</strong>
                {linkedText(text.slice(first.length))}
              </>
            ) : (
              linkedText(text)
            );
            const clamp =
              text.length > 420 && artifacts.some((artifact) => artifact.kind === "file");
            const className = cn(bubble, "text-[16px] sm:text-[15px]");
            return clamp ? (
              <div key={at} className={className}>
                <Quoted lines={6} className="w-full">
                  {content}
                </Quoted>
              </div>
            ) : (
              <p key={at} className={className}>
                {content}
              </p>
            );
          })}
          {copy.length >= 40 ? <CopyReply text={copy} /> : null}
        </div>
      ) : null}
      {artifacts.length || links.length ? (
        <Suspense fallback={null}>
          <AldoArtifacts artifacts={artifacts} links={links} answeredWith={props.answeredWith} />
        </Suspense>
      ) : null}
    </div>
  );
}

function linkedText(text: string) {
  return linkRuns(text).map((run) =>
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
  );
}

function CopyReply({ text, code }: { readonly text: string; readonly code?: boolean }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <button
      type="button"
      data-aldo-copy-reply=""
      aria-label={`${isCopied ? "Copied" : "Copy"} ${code ? "code" : "reply"}`}
      onClick={() => copyToClipboard(text)}
      className={cn(
        FOCUS,
        "ms-1 inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground transition-opacity hover:text-foreground pointer-coarse:min-h-10",
        !code && "sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover/reply:opacity-100",
      )}
    >
      {isCopied ? (
        <CheckIcon aria-hidden className="size-3.5 text-foreground" />
      ) : (
        <CopyIcon aria-hidden className="size-3.5" />
      )}
      {isCopied ? "Copied" : code ? "Copy code" : "Copy"}
    </button>
  );
}
