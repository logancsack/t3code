import { CheckIcon, CopyIcon } from "lucide-react";
import { lazy, Suspense } from "react";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { AldoUpdateCard } from "./AldoUpdateCard";
import { Quoted } from "./AldoQuoted";
import {
  currentDecisionReport,
  legacyHomeUpdate,
  technicalUpdateLink,
  type AldoHomeUpdate,
} from "./homeUpdate.logic";
import { artifactShows, linkRows, withoutShownLinks, type AldoArtifact } from "./artifacts.logic";
import { linkRuns, type AldoOpenTarget } from "./assistant.logic";
import { useAldoAssistant } from "./assistantSession";
import { sameTarget } from "./home.logic";
import { useAldoHomeFeed } from "./homeFeed";
import { FOCUS } from "./surface";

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
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const artifacts = props.artifacts ?? [];
  const update = props.update ?? legacyHomeUpdate(props.text);
  const target = update?.thread;
  const about = useAldoHomeFeed((s) =>
    target ? s.home?.conversations.find((c) => sameTarget(c.thread, target)) : undefined,
  );
  const kept = withoutShownLinks(update?.summary ?? props.text, artifacts);
  const { text } = update ? linkRows(kept) : { text: kept };
  const links = update?.thread
    ? update.links
        .filter((l) => !technicalUpdateLink(l.url) && !artifactShows(l.url, artifacts))
        .map((l) => {
          const isInternalShare =
            l.url.startsWith("/s/") || /^https?:\/\/[^/]*aldo\.computer\/s\//i.test(l.url);
          const isLivePreview =
            /^\/p\/[a-z0-9]+\//i.test(l.url) ||
            /^https?:\/\/[^/]*aldo\.computer\/p\/[a-z0-9]+\//i.test(l.url);
          return {
            url: l.url,
            title: l.label,
            type: isLivePreview
              ? "Preview"
              : isInternalShare
                ? ""
                : l.url.startsWith("/")
                  ? ""
                  : new URL(l.url).host.replace(/^www\./, ""),
          };
        })
    : [];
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
      ) : text ? (
        <div className="group/reply flex max-w-[92%] flex-col items-start gap-1 self-start sm:max-w-[85%]">
          {(() => {
            const runs = linkRuns(text).map((run) =>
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
            const clampForFiles =
              text.length > 420 && artifacts.some((artifact) => artifact.kind === "file");
            return clampForFiles ? (
              <div className="w-full rounded-[20px] border border-foreground/[0.07] bg-card px-4 py-2 text-[16px] leading-6 sm:text-[15px] dark:border-white/[0.08] dark:bg-white/[0.045]">
                <Quoted lines={6} className="w-full whitespace-pre-wrap wrap-anywhere">
                  {runs}
                </Quoted>
              </div>
            ) : (
              <p className="w-full whitespace-pre-wrap wrap-anywhere rounded-[20px] border border-foreground/[0.07] bg-card px-4 py-2 text-[16px] leading-6 sm:text-[15px] dark:border-white/[0.08] dark:bg-white/[0.045]">
                {runs}
              </p>
            );
          })()}
          {text.length >= 40 ? (
            <button
              type="button"
              data-aldo-copy-reply=""
              aria-label={isCopied ? "Copied reply" : "Copy reply"}
              onClick={() => copyToClipboard(text)}
              className={cn(
                FOCUS,
                "ms-1 inline-flex min-h-8 items-center gap-1 rounded-md px-1.5 text-[12px] text-muted-foreground opacity-80 transition-opacity hover:text-foreground hover:opacity-100 pointer-coarse:min-h-10 sm:opacity-0 sm:focus-visible:opacity-100 sm:group-hover/reply:opacity-100",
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
          ) : null}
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
