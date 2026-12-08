// A shared page or file opened in Aldo itself (shareViewer.ts): beside the
// conversation on a wide screen, the whole screen on a phone. It's the share's
// own link (/s/<id>), so a page that stays current shows its latest version,
// says when that was, and can be pinned first in the Library. A page runs
// sandboxed, as its link serves it; "Open in a new tab" leaves Aldo for it,
// and "Copy link" takes its link to send.

import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  ArrowUpIcon,
  CheckIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  GlobeIcon,
  LinkIcon,
  PinIcon,
  PinOffIcon,
  PresentationIcon,
  XIcon,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";

import { canShowPdfInFrame } from "../components/files/filePreviewMode";
import { OfficeFilePreview } from "../components/files/OfficeFilePreview";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { useAldoAssistantAvailable } from "./AldoAssistant";
import { sendText, useAldoAssistant } from "./assistantSession";
import { Sheet, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { downloadHref } from "./artifacts.logic";
import { askAboutFilePrompt, sameOriginShareSrc } from "./csvViewer.logic";
import { aldoShareUpdated } from "./library.logic";
import {
  notifyShareStorageChanged,
  readShareStorageName,
  validShareStorageId,
  viewerPageSrc,
  writeShareStorageFromMessage,
} from "./shareStorage";
import {
  aldoShareChanged,
  closeAldoShare,
  useAldoOpenShare,
  type AldoOpenShare,
} from "./shareViewer";
import { setAldoSimplePlace } from "./simpleMode";
import { FOCUS } from "./surface";
import { pinAldoShare } from "./workspaceApi";

const AldoCsvViewer = lazy(() => import("./AldoCsvViewer"));
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** Mounted once (routes/__root.tsx): the viewer, while a share is open in it. */
export function AldoShareViewerHost() {
  const open = useAldoOpenShare();
  return open ? <AldoShareViewer key={open.url} open={open} /> : null;
}

function IconButton(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly href?: string;
  /** Saves what `href` goes to, named so, rather than opening it. */
  readonly download?: string;
  readonly disabled?: boolean;
  readonly pressed?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={props.label}
            {...(props.pressed === undefined ? {} : { "aria-pressed": props.pressed })}
            {...(props.disabled ? { disabled: true } : {})}
            {...(props.onClick ? { onClick: props.onClick } : {})}
            {...(props.href
              ? {
                  render:
                    props.download === undefined ? (
                      <a href={props.href} target="_blank" rel="noopener noreferrer" />
                    ) : (
                      <a href={props.href} download={props.download} />
                    ),
                }
              : {})}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

function AldoShareViewer(props: { readonly open: AldoOpenShare }) {
  const { open } = props;
  const listed = open.share;
  const type = open.contentType.split(";")[0]!.trim().toLowerCase();
  const csv = type === "text/csv";
  const officeKind: "xlsx" | "docx" | "pptx" | null =
    type === XLSX_TYPE ? "xlsx" : type === DOCX_TYPE ? "docx" : type === PPTX_TYPE ? "pptx" : null;
  const selfLoading = csv || officeKind !== null;
  // Chrome on Android has no PDF viewer for a frame: the PDF opens in a new tab instead.
  const pdfOutside =
    type === "application/pdf" &&
    !canShowPdfInFrame(typeof navigator === "undefined" ? undefined : navigator);
  // Players and Aldo's own spreadsheet/Office viewers draw their own loading state.
  const [loaded, setLoaded] = useState(type.startsWith("audio/") || pdfOutside || selfLoading);
  const [pinning, setPinning] = useState(false);
  const [question, setQuestion] = useState("");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const storageDirtyRef = useRef(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const assistantAvailable = useAldoAssistantAvailable();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  // What /s/ serves as a page (Markdown too, as one to read): sandboxed here as well.
  const page = type === "text/html" || type === "image/svg+xml" || type === "text/markdown";
  const htmlShareId = type === "text/html" ? validShareStorageId(open.id) : null;
  const [storageName] = useState<string | undefined>(() => readShareStorageName(htmlShareId));
  const frameSrc = viewerPageSrc(open.url, open.id, type);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const shareSrc = sameOriginShareSrc(open.url, open.id, origin);
  useEffect(() => {
    if (!htmlShareId) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== "null" || event.source !== iframeRef.current?.contentWindow) return;
      if (writeShareStorageFromMessage(htmlShareId, event.data)) {
        storageDirtyRef.current = true;
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (storageDirtyRef.current) notifyShareStorageChanged();
    };
  }, [htmlShareId]);
  const sizeBytes = listed?.bytes ?? open.bytes;
  const updated = listed ? aldoShareUpdated(listed, new Date()) : null;
  const pin = () => {
    if (!open.id || listed?.pinned === undefined) return;
    setPinning(true);
    pinAldoShare(open.id, !listed.pinned)
      .then(aldoShareChanged)
      .catch((cause: unknown) =>
        toastManager.add({
          type: "error",
          title: listed.pinned ? "Couldn't unpin it" : "Couldn't pin it",
          description: messageOf(cause),
        }),
      )
      .finally(() => setPinning(false));
  };
  const askAboutFile = () => {
    const trimmed = question.trim();
    if (!trimmed) return;
    sendText(askAboutFilePrompt(open.title, trimmed));
    setQuestion("");
    closeAldoShare();
    setAldoSimplePlace("aldo");
    if (pathname !== "/") void navigate({ to: "/" });
  };
  const liveCall = useAldoAssistant((s) => s.phase !== "idle" && s.phase !== "error");
  const Icon =
    csv || officeKind === "xlsx"
      ? FileSpreadsheetIcon
      : officeKind === "docx"
        ? FileTextIcon
        : officeKind === "pptx"
          ? PresentationIcon
          : page
            ? GlobeIcon
            : FileIcon;
  return (
    <Sheet
      modal={!liveCall}
      open
      onOpenChange={(next) => {
        if (!next) closeAldoShare();
      }}
    >
      {/* Full width on a phone, clear of the notch and the home indicator. */}
      <SheetPopup
        side="right"
        showCloseButton={false}
        initialFocus={titleRef}
        className={cn(
          "w-full max-w-3xl pt-safe pb-safe max-sm:border-s-0",
          open.fullScreen && "max-w-none",
          liveCall && "pb-24",
        )}
      >
        {/* On a phone the sidebar's toggle floats over the sheet's corner: its title starts past it. */}
        <div className="flex items-center gap-2 border-border/60 border-b px-4 py-2 max-sm:ps-14">
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <SheetTitle
              ref={titleRef}
              tabIndex={-1}
              className="truncate font-semibold text-base outline-none"
            >
              {open.title}
            </SheetTitle>
            {updated ? <p className="truncate text-muted-foreground text-xs">{updated}</p> : null}
          </div>
          <span className="ms-auto flex shrink-0 items-center gap-1">
            {open.id && listed?.pinned !== undefined ? (
              <IconButton
                label={listed.pinned ? "Unpin from the Library" : "Pin first in the Library"}
                pressed={listed.pinned}
                disabled={pinning}
                onClick={pin}
              >
                {listed.pinned ? <PinOffIcon /> : <PinIcon />}
              </IconButton>
            ) : null}
            <IconButton
              label={isCopied ? "Copied" : "Copy link"}
              onClick={() => copyToClipboard(new URL(open.url, window.location.origin).href)}
            >
              {isCopied ? <CheckIcon /> : <LinkIcon />}
            </IconButton>
            <IconButton
              label="Download"
              href={downloadHref(open.url, window.location.origin, type)}
              // Named as /s/ names it, with its type's extension.
              download=""
            >
              <DownloadIcon />
            </IconButton>
            <IconButton label="Open in a new tab" href={open.url}>
              <ExternalLinkIcon />
            </IconButton>
            <IconButton label="Close" onClick={closeAldoShare}>
              <XIcon />
            </IconButton>
          </span>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col bg-muted/40">
          {!loaded ? (
            <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
              <Spinner />
            </div>
          ) : null}
          {csv ? (
            <Suspense
              fallback={
                <div className="flex size-full items-center justify-center text-muted-foreground">
                  <Spinner />
                </div>
              }
            >
              <AldoCsvViewer src={shareSrc} name={open.title} sizeBytes={sizeBytes} />
            </Suspense>
          ) : officeKind !== null ? (
            <OfficeFilePreview
              src={shareSrc}
              name={open.title}
              kind={officeKind}
              {...(sizeBytes === undefined ? {} : { sizeBytes })}
            />
          ) : type.startsWith("image/") && !page ? (
            <img
              src={open.url}
              alt={open.title}
              className="size-full object-contain"
              onLoad={() => setLoaded(true)}
              onError={() => setLoaded(true)}
            />
          ) : type.startsWith("video/") ? (
            <video
              src={open.url}
              controls
              playsInline
              className="size-full bg-black object-contain"
              onLoadedData={() => setLoaded(true)}
              onError={() => setLoaded(true)}
            />
          ) : type.startsWith("audio/") ? (
            <div className="flex size-full items-center justify-center p-6">
              <audio src={open.url} controls className="w-full max-w-md" />
            </div>
          ) : pdfOutside ? (
            <div className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-muted-foreground text-sm">This browser can’t show the PDF here.</p>
              <Button
                variant="outline"
                size="sm"
                render={<a href={open.url} target="_blank" rel="noopener noreferrer" />}
              >
                <ExternalLinkIcon />
                Open the PDF
              </Button>
            </div>
          ) : (
            // A PDF doesn't show in a sandboxed frame; it, text and data run nothing.
            // oxlint-disable-next-line react/iframe-missing-sandbox
            <iframe
              ref={iframeRef}
              src={frameSrc}
              {...(storageName ? { name: storageName } : {})}
              title={open.title}
              className={
                page
                  ? type === "image/svg+xml"
                    ? "size-full border-0 bg-white"
                    : "size-full border-0 bg-white dark:bg-[#09090b]"
                  : "size-full border-0"
              }
              // As its link serves a page: its own origin, never Aldo's.
              {...(page
                ? {
                    sandbox:
                      "allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads",
                  }
                : {})}
              onLoad={() => setLoaded(true)}
            />
          )}
        </div>
        {assistantAvailable === true ? (
          <form
            data-aldo-share-ask=""
            onSubmit={(event) => {
              event.preventDefault();
              askAboutFile();
            }}
            className="flex shrink-0 items-center gap-2 border-border/60 border-t bg-background px-3 py-2.5 sm:px-4"
          >
            <input
              type="text"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder={
                open.title.length > 26
                  ? "Ask Aldo about this file…"
                  : `Ask Aldo about ${open.title}…`
              }
              aria-label={`Ask Aldo about ${open.title}`}
              className="h-10 min-w-0 flex-1 rounded-full border border-foreground/[0.10] bg-card px-4 text-[16px] text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-foreground/25 sm:text-[15px] dark:border-white/[0.12] dark:bg-white/[0.06] dark:focus:border-white/25"
            />
            <button
              type="submit"
              disabled={!question.trim()}
              aria-label="Send question to Aldo"
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-[background-color,transform,opacity] duration-100 hover:bg-foreground/88 active:scale-95 disabled:opacity-35 pointer-coarse:size-11",
                FOCUS,
              )}
            >
              <ArrowUpIcon className="size-4" strokeWidth={2.25} />
            </button>
          </form>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
