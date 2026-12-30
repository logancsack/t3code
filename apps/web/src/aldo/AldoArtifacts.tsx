// What a message of Aldo's shows under its words (artifacts.logic.ts): one
// thing in place (the charts, a recording, a table, the pictures, a page or a
// sound; `arrange`), then the rest in one list, with the links a thread's
// result ends with. Each is the width of the conversation at most, so a phone
// never scrolls sideways. A tap opens it whole: a file in Aldo's viewer
// (AldoShareViewer.tsx), a chart (AldoChart.tsx) or a table in a sheet with
// its data to save.
// A page runs only sandboxed, on an origin of its own: in place it's a
// picture of itself that takes no taps, and it runs for the user in the viewer.
// Loaded once a message has one (AldoAssistant.tsx), off the first screen.

import {
  ArrowUpRightIcon,
  AudioLinesIcon,
  CalendarIcon,
  ChartLineIcon,
  CheckIcon,
  CreditCardIcon,
  DownloadIcon,
  FileArchiveIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FileXIcon,
  GithubIcon,
  GlobeIcon,
  ImageIcon,
  LinkIcon,
  LoaderCircleIcon,
  MailIcon,
  MessageSquareIcon,
  Maximize2Icon,
  PresentationIcon,
  TableIcon,
  VideoIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { MediaVideoPlayer } from "../components/media/MediaVideoPlayer";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { Button } from "../components/ui/button";
import { Sheet, SheetPopup, SheetTitle } from "../components/ui/sheet";
import { cn } from "../lib/utils";
import { ChartBody, PREVIEW_BARS } from "./AldoChart";
import {
  arrange,
  chartTable,
  csvOf,
  downloadHref,
  fileNameOf,
  fileShape,
  inlineSrc,
  matchedChoice,
  type AldoArtifact,
  type AldoChartArtifact,
  type AldoChoiceOption,
  type AldoChoicesArtifact,
  type AldoFileArtifact,
  type AldoLinkKind,
  type AldoLinkRow,
  type AldoTableArtifact,
  type AldoTableCellLink,
  type AldoWebImageArtifact,
} from "./artifacts.logic";
import { sendText, useAldoAssistant } from "./assistantSession";
import { drawnAsRows } from "./chart.logic";
import { chatVideoWidth, videoAspectRatio } from "./chatVideo.logic";
import { aldoShareKind, aldoShareViewable } from "./library.logic";
import type { AldoMadeKind } from "./made.logic";
import { useShareStorageName } from "./shareStorage";
import { openAldoShare } from "./shareViewer";
import { FOCUS, ICON_BUTTON, SURFACE } from "./surface";
import { isNumberCell, numericColumns } from "./tableNumbers.logic";
import { SourcesCard, StatCard, TimelineCard } from "./AldoVisualCards";

/** What a table shows in place before its sheet: the rest is a tap away. */
const PREVIEW = { rows: 8, columns: 6 } as const;
/** The tallest a picture shows in place, in rem. */
const TALLEST = 28;

type Deliverable = Exclude<AldoArtifact, AldoChoicesArtifact | AldoWebImageArtifact>;

const FILE_ICON: Record<AldoMadeKind, LucideIcon> = {
  sheet: FileSpreadsheetIcon,
  document: FileTextIcon,
  pdf: FileTextIcon,
  deck: PresentationIcon,
  page: GlobeIcon,
  archive: FileArchiveIcon,
  image: ImageIcon,
  video: VideoIcon,
  audio: AudioLinesIcon,
};

const TYPE_WORD: Partial<Record<AldoMadeKind, string>> = {
  sheet: "Spreadsheet",
  document: "Document",
  pdf: "PDF",
  deck: "Slides",
  page: "Page",
  archive: "Archive",
  audio: "Audio",
  image: "Picture",
  video: "Video",
};

const shareIdOf = (url: string) => /^\/s\/([A-Za-z0-9_-]+)$/.exec(url)?.[1] ?? null;
const origin = () => (typeof window === "undefined" ? "" : window.location.origin);

/** Opens a file in Aldo's viewer: the share's own link, so opening it there counts. */
function openFile(file: AldoFileArtifact): void {
  openAldoShare({
    id: shareIdOf(file.url),
    url: file.url,
    title: file.title,
    contentType: file.contentType,
    share: null,
    ...(file.bytes !== undefined ? { bytes: file.bytes } : {}),
  });
}

/** Saves words as a file, made here. */
function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AldoArtifacts(props: {
  readonly artifacts: ReadonlyArray<AldoArtifact>;
  readonly links?: ReadonlyArray<AldoLinkRow>;
  /** Text of the user's next message after this reply, when one exists (collapses choices). */
  readonly answeredWith?: string | undefined;
}) {
  const choices = props.artifacts.filter((a): a is AldoChoicesArtifact => a.kind === "choices");
  const webImages = props.artifacts.filter((a) => a.kind === "web_image");
  const deliverables = props.artifacts.filter(
    (a) => a.kind !== "choices" && a.kind !== "web_image",
  );
  const { lead, rest } = arrange(deliverables);
  const links = props.links ?? [];
  // Keep pull requests, live previews (/p/... or /preview/...), and internal shares in deliverable rows; show web citations as compact source chips.
  const isDeliverableLink = (link: AldoLinkRow) =>
    link.kind !== undefined ||
    link.type === "Pull request" ||
    link.type === "Preview" ||
    link.type === "" ||
    /\/s\/[A-Za-z0-9_-]{16,32}(?:$|\?)|\/preview\/|\/p\/[a-z0-9]+\//i.test(link.url);
  const deliverableLinks = links.filter(isDeliverableLink);
  const sourceLinks = links.filter((link) => !isDeliverableLink(link));
  // Separate raster photos from editable SVGs when multiple images appear together so the
  // primary 16:9 image renders uncropped with a visible label and SVG fallbacks sit cleanly as rows.
  const allLeadPictures = lead.filter(
    (a): a is AldoFileArtifact => a.kind === "file" && fileShape(a.contentType) === "image",
  );
  const isSvgFile = (file: AldoFileArtifact) =>
    file.contentType.split(";")[0]!.trim().toLowerCase() === "image/svg+xml";
  const rasterPictures = allLeadPictures.filter((f) => !isSvgFile(f));
  const demotedSvgs = rasterPictures.length > 0 ? allLeadPictures.filter(isSvgFile) : [];
  const pictures = rasterPictures.length > 0 ? rasterPictures : allLeadPictures;
  const effectiveRest = demotedSvgs.length > 0 ? [...rest, ...demotedSvgs] : rest;
  const hasDeliverables = effectiveRest.length + deliverableLinks.length > 0;
  // When a live preview link accompanies screenshots (e.g. an offline web app + running preview + screenshots),
  // place deliverable launch rows above the thumbnails so the primary action is immediately visible.
  const hasPreviewLink = deliverableLinks.some(
    (link) => link.type === "Preview" || /\/preview\/|\/p\/[a-z0-9]+\//i.test(link.url),
  );
  const rowsAboveMedia = hasPreviewLink && pictures.length > 0;
  const mediaBlock =
    pictures.length > 1 ? (
      <div className="grid w-full min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        {pictures.map((file) => (
          <Picture key={file.url} file={file} gallery />
        ))}
      </div>
    ) : demotedSvgs.length > 0 && pictures.length === 1 ? (
      <Picture file={pictures[0]!} gallery />
    ) : (
      lead.map((artifact, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- A message's artifacts never change once it's said.
        <Lead key={index} artifact={artifact} />
      ))
    );
  return (
    <div data-aldo-artifacts="" className="flex w-full min-w-0 max-w-full flex-col gap-2">
      {webImages.map((image) => (
        <WebImage key={image.url} image={image} />
      ))}
      {rowsAboveMedia && hasDeliverables ? (
        <Rows items={effectiveRest} links={deliverableLinks} />
      ) : null}
      {mediaBlock}
      {!rowsAboveMedia && hasDeliverables ? (
        <Rows items={effectiveRest} links={deliverableLinks} />
      ) : null}
      {sourceLinks.length > 0 ? <SourceChips links={sourceLinks} /> : null}
      {choices.map((card, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- A message's artifacts never change once it's said.
        <ChoicesCard key={index} choices={card} answeredWith={props.answeredWith} />
      ))}
    </div>
  );
}

/** Tappable options for a direct Home decision: one tap sends the answer; answered cards collapse cleanly. */
function ChoicesCard(props: {
  readonly choices: AldoChoicesArtifact;
  readonly answeredWith?: string | undefined;
}) {
  const { choices, answeredWith } = props;
  const id = useId();
  const replying = useAldoAssistant((s) => s.replying);
  const [picked, setPicked] = useState<string | null>(null);
  const answered = answeredWith !== undefined;
  const selected = answered ? matchedChoice(choices, answeredWith) : null;

  if (answered) {
    if (!selected) return null;
    return (
      <div
        data-aldo-choices-receipt=""
        className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 self-start rounded-2xl border border-foreground/[0.08] bg-card px-3 py-1.5 text-[13px] leading-5 text-muted-foreground dark:border-white/[0.1] dark:bg-white/[0.04]"
      >
        <CheckIcon aria-hidden className="size-3.5 shrink-0 text-foreground" />
        {choices.title ? (
          <>
            <span className="min-w-0 break-words">{choices.title}</span>
            <span aria-hidden className="text-muted-foreground/60">
              ·
            </span>
          </>
        ) : null}
        <span className="font-medium text-foreground">{selected.label}</span>
      </div>
    );
  }

  const choose = (option: AldoChoiceOption) => {
    if (picked !== null || replying) return;
    setPicked(option.label);
    sendText(option.reply ?? option.label);
  };

  return (
    <section
      data-aldo-choices=""
      className={cn(
        SURFACE,
        "flex w-full min-w-0 max-w-full flex-col gap-2.5 p-3.5 sm:max-w-[85%]",
      )}
    >
      {choices.title ? (
        <h3 className="px-0.5 font-semibold text-[15px] text-foreground leading-5">
          {choices.title}
        </h3>
      ) : null}
      <div
        role="group"
        aria-label={choices.title || "Choose an option"}
        className="flex flex-col gap-2"
      >
        {choices.options.map((option, index) => {
          const busy = picked === option.label;
          const letter = String.fromCharCode(65 + index);
          const primary = option.recommended === true;
          return (
            <button
              key={option.label}
              type="button"
              data-aldo-direct-choice={letter}
              disabled={picked !== null || replying}
              aria-busy={busy || undefined}
              aria-labelledby={`${id}-${index}-label`}
              {...(option.detail ? { "aria-describedby": `${id}-${index}-detail` } : {})}
              onClick={() => choose(option)}
              className={cn(
                "flex min-h-11 w-full min-w-0 items-start gap-3 rounded-xl px-3.5 py-2.5 text-left transition-[background-color,transform,opacity] duration-150 active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100",
                FOCUS,
                primary
                  ? "bg-foreground text-background hover:bg-foreground/88"
                  : "border border-foreground/[0.1] text-foreground hover:bg-foreground/[0.04] dark:border-white/[0.12] dark:hover:bg-white/[0.05]",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md font-mono font-semibold text-[11px]",
                  primary
                    ? "bg-background/15 text-background"
                    : "bg-foreground/[0.06] text-muted-foreground dark:bg-white/[0.08]",
                )}
              >
                {letter}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex w-full min-w-0 items-center justify-between gap-2 font-semibold text-[15px] leading-5">
                  <span id={`${id}-${index}-label`} className="min-w-0 break-words">
                    {option.label}
                  </span>
                  {busy ? (
                    <LoaderCircleIcon aria-hidden className="size-4 shrink-0 animate-spin" />
                  ) : primary ? (
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-background/15 px-2 py-0.5 font-medium text-[11px] leading-4 text-background">
                      Recommended
                    </span>
                  ) : null}
                </span>
                {option.detail ? (
                  <span
                    id={`${id}-${index}-detail`}
                    className={cn(
                      "min-w-0 break-words text-[13px] leading-[18px]",
                      primary ? "text-background/75" : "text-muted-foreground",
                    )}
                  >
                    {option.detail}
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** What a reply shows in place (one of its charts, when it leads with several). */
function Lead(props: { readonly artifact: Deliverable }) {
  const { artifact } = props;
  if (artifact.kind === "chart") return <Chart chart={artifact} />;
  if (artifact.kind === "table") return <Table table={artifact} />;
  if (artifact.kind === "stat") return <StatCard stat={artifact} />;
  if (artifact.kind === "timeline") return <TimelineCard timeline={artifact} />;
  if (artifact.kind === "sources") return <SourcesCard sources={artifact} />;
  const shape = fileShape(artifact.contentType);
  if (shape === "image") return <Picture file={artifact} />;
  if (shape === "video") return <Video file={artifact} />;
  if (shape === "audio") return <Audio file={artifact} />;
  return <PageCard file={artifact} />;
}

function WebImage({ image }: { readonly image: AldoWebImageArtifact }) {
  const [failed, setFailed] = useState(false);
  const host = new URL(image.sourceUrl).hostname.replace(/^www\./, "");
  return (
    <figure className="w-full min-w-0 max-w-lg">
      {failed ? (
        <p role="status" className={cn(SURFACE, "p-3 text-sm text-muted-foreground")}>
          Photo couldn’t load.
        </p>
      ) : (
        <img
          src={image.url}
          alt={image.title}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="block max-h-88 max-w-full rounded-lg"
        />
      )}
      <figcaption>
        <a
          href={image.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            FOCUS,
            "inline-flex min-h-8 max-w-full items-center rounded-sm text-sm text-muted-foreground underline decoration-current/40 underline-offset-4 wrap-anywhere hover:text-foreground active:text-foreground pointer-coarse:min-h-11",
          )}
        >
          Photo source · {host}
        </a>
      </figcaption>
    </figure>
  );
}

/**
 * What's said in place of a file that won't load: unshared, its thread
 * deleted, or Aldo out of reach for a moment. A file never waits on its
 * thread's machine, so it doesn't say that.
 */
function Unavailable(props: { readonly file: AldoFileArtifact; readonly onRetry: () => void }) {
  const { word } = kindOf(props.file.contentType);
  return (
    <div role="status" className={cn(SURFACE, "flex min-w-0 items-center gap-3 p-3")}>
      <Glyph icon={FileXIcon} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="line-clamp-2 break-words text-[15px] text-foreground leading-5">
          {props.file.title}
        </span>
        <span className="text-[13px] text-muted-foreground">{word} · Unavailable right now</span>
      </span>
      <Button size="sm" variant="outline" onClick={props.onRetry}>
        Retry
      </Button>
    </div>
  );
}

/** Strips stray Markdown image prefix (`![`) from older stored titles as defense in depth. */
function cleanArtifactTitle(title: string): string {
  return title.replace(/^!+\s*\[?\s*/, "").trim() || title;
}

/** A picture: preserves composition (never square-crops 16:9 art) and labels gallery variants cleanly. */
function Picture(props: { readonly file: AldoFileArtifact; readonly gallery?: boolean }) {
  const { file, gallery } = props;
  const label = cleanArtifactTitle(file.title);
  const [ratio, setRatio] = useState<number | null>(
    file.width && file.height ? file.width / file.height : null,
  );
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0) {
      setLoaded(true);
      if (img.naturalHeight > 0) setRatio(img.naturalWidth / img.naturalHeight);
    }
  }, [file.url]);
  if (failed) return <Unavailable file={file} onRetry={() => setFailed(false)} />;
  const shape = gallery ? 16 / 9 : Math.min(2.4, Math.max(0.5, ratio ?? 4 / 3));
  const size: CSSProperties = gallery
    ? { aspectRatio: "16 / 9" }
    : {
        aspectRatio: String(shape),
        width: `min(100%, ${Math.round(TALLEST * shape * 100) / 100}rem)`,
      };
  const ext = file.contentType.split("/")[1]?.split("+")[0]?.toUpperCase() ?? "IMG";
  return (
    <button
      type="button"
      onClick={() => openFile(file)}
      aria-label={`Open ${label}`}
      className={cn(
        "flex min-w-0 max-w-full flex-col overflow-hidden rounded-[16px] border border-foreground/[0.08] bg-card text-left dark:border-white/[0.1] dark:bg-white/[0.04]",
        FOCUS,
      )}
    >
      <span
        className="relative block w-full overflow-hidden bg-foreground/[0.04] dark:bg-white/[0.05]"
        style={size}
      >
        {!loaded ? (
          <span
            aria-hidden
            data-aldo-image-placeholder=""
            className="absolute inset-0 animate-pulse bg-foreground/[0.06] motion-reduce:animate-none dark:bg-white/[0.07]"
          />
        ) : null}
        <img
          ref={imgRef}
          src={inlineSrc(file)}
          alt={label}
          loading={gallery ? "eager" : "lazy"}
          decoding="async"
          draggable={false}
          className={cn(
            "size-full object-contain transition-opacity duration-200 motion-reduce:transition-none",
            loaded ? "opacity-100" : "opacity-0",
          )}
          onLoad={(event) => {
            setLoaded(true);
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) setRatio(naturalWidth / naturalHeight);
          }}
          onError={() => setFailed(true)}
        />
      </span>
      {gallery ? (
        <span className="flex w-full min-w-0 items-center justify-between gap-2 border-foreground/[0.06] border-t px-3 py-2 text-[13px] leading-4 dark:border-white/[0.08]">
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{label}</span>
          <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground dark:bg-white/[0.08]">
            {ext}
          </span>
        </span>
      ) : null}
    </button>
  );
}

/** A file's title, and saving it, under what shows it. */
function Caption(props: { readonly file: AldoFileArtifact; readonly children?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-1 ps-1 text-[13px] text-muted-foreground">
      <span className="min-w-0 flex-1 truncate">{props.file.title}</span>
      {props.children}
      <a
        href={downloadHref(props.file.url, origin(), props.file.contentType)}
        // Named as /s/ names it, with its type's extension.
        download=""
        aria-label={`Save ${props.file.title}`}
        className={ICON_BUTTON}
      >
        <DownloadIcon className="size-4" />
      </a>
    </div>
  );
}

function Audio(props: { readonly file: AldoFileArtifact }) {
  const { file } = props;
  const [failed, setFailed] = useState(false);
  if (failed) return <Unavailable file={file} onRetry={() => setFailed(false)} />;
  return (
    <div className={cn(SURFACE, "flex min-w-0 flex-col gap-2 p-3")}>
      <Caption file={file} />
      <audio
        src={inlineSrc(file)}
        controls
        preload="metadata"
        className="w-full min-w-0"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

/** A recording, played in place at its own shape. */
function Video(props: { readonly file: AldoFileArtifact }) {
  const { file } = props;
  const [ratio, setRatio] = useState(16 / 9);
  const figure = useRef<HTMLElement>(null);
  // The player owns its <video>, and loadedmetadata doesn't bubble: catch it on the way down.
  useEffect(() => {
    const element = figure.current;
    if (!element) return;
    const measure = (event: Event) => {
      const found = event.target instanceof HTMLVideoElement && videoAspectRatio(event.target);
      if (found) setRatio(found);
    };
    element.addEventListener("loadedmetadata", measure, true);
    return () => element.removeEventListener("loadedmetadata", measure, true);
  }, []);
  const width = chatVideoWidth(ratio);
  return (
    <figure ref={figure} className="flex min-w-0 max-w-full flex-col gap-1">
      <MediaVideoPlayer
        src={inlineSrc(file)}
        label={file.title}
        style={{ width, "--aldo-video-aspect": String(ratio) } as CSSProperties}
        className="block max-w-full"
        videoClassName="block aspect-(--aldo-video-aspect) max-w-full rounded-[16px] border border-foreground/[0.07] bg-black dark:border-white/[0.08]"
        stateClassName="rounded-[16px]"
      />
      <figcaption className="min-w-0 max-w-full" style={{ width }}>
        <Caption file={file} />
      </figcaption>
    </figure>
  );
}

/** A file's kind in a word, and its icon. */
function kindOf(contentType: string): { readonly word: string; readonly Icon: LucideIcon } {
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime === "text/calendar") return { word: "Calendar", Icon: CalendarIcon };
  const kind = aldoShareKind(contentType);
  return {
    word: (kind && TYPE_WORD[kind]) || "File",
    Icon: kind ? FILE_ICON[kind] : FileIcon,
  };
}

/** An icon in a rounded square, the size of a row's picture. */
function Glyph(props: { readonly icon: LucideIcon }) {
  const { icon: Icon } = props;
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-foreground/[0.05] text-muted-foreground dark:bg-white/[0.06]">
      <Icon aria-hidden className="size-5" strokeWidth={1.75} />
    </span>
  );
}

/**
 * A page, as a picture of its top over its title: it loads lazily,
 * sandboxed (an origin of its own, scripts and nothing else: no forms, popups
 * or the page's navigation, no referrer), and takes no taps. A tap opens it
 * for the user in the viewer, sandboxed as its link serves it.
 */
function PageCard(props: { readonly file: AldoFileArtifact }) {
  const { file } = props;
  const { word, Icon } = kindOf(file.contentType);
  const htmlShareId =
    file.contentType.split(";")[0]?.trim().toLowerCase() === "text/html"
      ? shareIdOf(file.url)
      : null;
  const storageName = useShareStorageName(htmlShareId);
  return (
    <button
      type="button"
      onClick={() => openFile(file)}
      aria-label={`Open ${file.title}`}
      className={cn(
        SURFACE,
        FOCUS,
        "flex w-full min-w-0 max-w-full flex-col overflow-hidden text-left transition-colors hover:bg-foreground/[0.02] active:bg-foreground/[0.04] dark:hover:bg-white/[0.06]",
      )}
    >
      <span className="relative block aspect-[16/10] w-full overflow-hidden border-foreground/[0.06] border-b bg-white bg-clip-padding dark:border-white/[0.06] dark:bg-[#09090b]">
        <iframe
          key={storageName ?? ""}
          src={inlineSrc(file)}
          {...(storageName ? { name: storageName } : {})}
          title={file.title}
          loading="lazy"
          tabIndex={-1}
          aria-hidden
          sandbox="allow-scripts"
          // It takes no taps, so it shows no scrollbar either.
          scrolling="no"
          referrerPolicy="no-referrer"
          className="pointer-events-none absolute inset-0 size-full border-0 bg-white dark:bg-[#09090b]"
        />
      </span>
      <span className="flex min-h-14 w-full min-w-0 items-center gap-3 px-3 py-2">
        <Glyph icon={Icon} />
        <span className="line-clamp-2 min-w-0 flex-1 text-[15px] text-foreground leading-5">
          {file.title}
        </span>
        <span className="shrink-0 text-[13px] text-muted-foreground">{word}</span>
        <Maximize2Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </span>
    </button>
  );
}

/** A row's look: the whole row takes the tap, and shows it. */
const ROW =
  "flex min-h-14 w-full min-w-0 items-center gap-3 px-3 py-2 text-left outline-none transition-colors hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.04] active:bg-foreground/[0.06] dark:active:bg-white/[0.08] dark:hover:bg-white/[0.04]";

/** What a row says: its picture or icon, its title (two lines at most) and what it is. */
function RowBody(props: {
  readonly icon: ReactNode;
  readonly title: string;
  readonly word: string;
  readonly end?: ReactNode;
}) {
  return (
    <>
      {props.icon}
      <span className="line-clamp-2 min-w-0 flex-1 text-[15px] text-foreground leading-5">
        {props.title}
      </span>
      <span className="max-w-[40%] shrink-0 truncate text-[13px] text-muted-foreground">
        {props.word}
      </span>
      {props.end}
    </>
  );
}

const LINK_ICON: Record<AldoLinkKind, LucideIcon> = {
  thread: MessageSquareIcon,
  github: GithubIcon,
  web: GlobeIcon,
  email: MailIcon,
  file: FileIcon,
  payment: CreditCardIcon,
};

/**
 * The rest of what a reply has, and the links a thread's result lists, in one
 * list: live preview links first, then files in order, then pull requests and other links.
 */
function Rows(props: {
  readonly items: ReadonlyArray<Deliverable>;
  readonly links: ReadonlyArray<AldoLinkRow>;
}) {
  const edge = "border-foreground/[0.06] border-t first:border-t-0 dark:border-white/[0.06]";
  const isPreview = (link: AldoLinkRow) =>
    link.type === "Preview" || /\/preview\/|\/p\/[a-z0-9]+\//i.test(link.url);
  const previewLinks = props.links.filter(isPreview);
  const otherLinks = props.links.filter((link) => !isPreview(link));
  const renderLink = (link: AldoLinkRow) => {
    const Icon = link.kind && LINK_ICON[link.kind];
    return (
      <li key={link.url} className={edge}>
        <a
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            ROW,
            Icon &&
              "min-h-11 gap-2.5 py-1.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          )}
        >
          {Icon ? (
            <>
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="wrap-anywhere text-[14px] leading-[18px] font-medium">
                  {link.title}
                </span>
                <span className="truncate text-[12px] leading-4 text-muted-foreground">
                  {link.type}
                </span>
              </span>
              <ArrowUpRightIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            </>
          ) : (
            <RowBody
              icon={
                <Glyph
                  icon={link.type === "Pull request" ? PullRequestGlyph.pullRequest : LinkIcon}
                />
              }
              title={cleanArtifactTitle(link.title)}
              word={link.type}
            />
          )}
        </a>
      </li>
    );
  };
  return (
    <ul
      aria-label={props.links.some((link) => link.kind) ? "Links" : undefined}
      className={cn(SURFACE, "flex w-full min-w-0 max-w-full flex-col overflow-hidden")}
    >
      {previewLinks.map(renderLink)}
      {props.items.map((item, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- A message's artifacts never change once it's said.
        <li key={index} className={edge}>
          {item.kind === "file" ? (
            <FileRow file={item} />
          ) : item.kind === "chart" || item.kind === "table" ? (
            <DataRow data={item} />
          ) : null}
        </li>
      ))}
      {otherLinks.map(renderLink)}
    </ul>
  );
}

/** Compact, scannable web citation chips so sources sit calmly beside results without stacking giant rows. */
function SourceChips(props: { readonly links: ReadonlyArray<AldoLinkRow> }) {
  return (
    <ul
      data-aldo-sources=""
      aria-label="Sources"
      className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-1.5"
    >
      {props.links.map((link) => {
        const showHost =
          Boolean(link.type) &&
          link.type !== "Link" &&
          link.title.trim().toLowerCase() !== link.type.trim().toLowerCase();
        return (
          <li key={link.url} className="max-w-full">
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                FOCUS,
                "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-foreground/[0.08] bg-card px-3 py-1 text-[13px] text-foreground/85 leading-4 transition-colors hover:bg-foreground/[0.04] hover:text-foreground dark:border-white/[0.1] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]",
              )}
            >
              <GlobeIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="truncate font-medium">{link.title}</span>
              {showHost ? (
                <span className="shrink-0 truncate text-[12px] text-muted-foreground">
                  {link.type}
                </span>
              ) : null}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** A picture's own, small, or its icon when it won't load. */
function Thumbnail(props: { readonly file: AldoFileArtifact }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Glyph icon={ImageIcon} />;
  return (
    <img
      src={inlineSrc(props.file)}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      // An edge of its own, so a white picture doesn't fade into the card.
      className="size-10 shrink-0 rounded-xl bg-muted object-cover outline-1 outline-foreground/[0.08] -outline-offset-1 dark:outline-white/[0.08]"
      onError={() => setFailed(true)}
    />
  );
}

/** A file in the list: a tap opens it in the viewer, or saves what a browser can't show. */
function FileRow(props: { readonly file: AldoFileArtifact }) {
  const { file } = props;
  const isSvg = file.contentType.split(";")[0]!.trim().toLowerCase() === "image/svg+xml";
  const { word, Icon } = kindOf(file.contentType);
  const displayWord = isSvg ? "Vector" : word;
  const displayTitle = cleanArtifactTitle(file.title);
  const icon =
    fileShape(file.contentType) === "image" && !isSvg ? (
      <Thumbnail file={file} />
    ) : (
      <Glyph icon={Icon} />
    );
  return aldoShareViewable(file.contentType) ? (
    <button type="button" onClick={() => openFile(file)} className={ROW}>
      <RowBody icon={icon} title={displayTitle} word={displayWord} />
    </button>
  ) : (
    <a href={downloadHref(file.url, origin(), file.contentType)} download="" className={ROW}>
      <RowBody
        icon={icon}
        title={displayTitle}
        word={displayWord}
        end={<DownloadIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
      />
    </a>
  );
}

/** A table or chart in the list: a tap opens it whole in its sheet. */
function DataRow(props: { readonly data: AldoChartArtifact | AldoTableArtifact }) {
  const { data } = props;
  const [open, setOpen] = useState(false);
  const table = data.kind === "table";
  const title = data.title || (table ? data.columns.filter(Boolean).join(", ") : "") || "Chart";
  const rows = table ? data.rows.length : 0;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={ROW}>
        <RowBody
          icon={<Glyph icon={table ? TableIcon : ChartLineIcon} />}
          title={title}
          word={table ? `Table · ${rows} ${rows === 1 ? "row" : "rows"}` : "Chart"}
        />
      </button>
      {open ? (
        <DataSheet title={title} onClose={() => setOpen(false)}>
          <AldoArtifactDetail artifact={data} />
        </DataSheet>
      ) : null}
    </>
  );
}

/** A chart or table's card: its title and a way to open it whole; a tap anywhere opens it too. */
function DataCard(props: {
  readonly title: string;
  readonly kind: "chart" | "table";
  readonly footer?: string | null;
  readonly sheet: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const expand = (
    <button
      type="button"
      aria-label={`Open ${props.title || `the ${props.kind}`} full screen`}
      className={cn(ICON_BUTTON, "-my-1.5 -me-1.5")}
      onClick={(event) => {
        event.stopPropagation();
        setOpen(true);
      }}
    >
      <Maximize2Icon className="size-4" />
    </button>
  );
  // The sheet is the card's sibling: a tap in it (its backdrop too) never reaches the card to open it again.
  return (
    <>
      <section
        className={cn(SURFACE, "flex w-full min-w-0 max-w-full cursor-pointer flex-col gap-3 p-4")}
        onClick={() => setOpen(true)}
      >
        {props.title ? (
          <header className="flex min-w-0 items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate font-medium text-[15px] text-foreground">
              {props.title}
            </h3>
            {expand}
          </header>
        ) : null}
        {props.children}
        {/* Untitled, its way to open it whole goes under it, by what's left out. */}
        {props.footer || !props.title ? (
          <footer className="flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground">
            <p className="min-w-0 flex-1 truncate">{props.footer}</p>
            {props.title ? null : expand}
          </footer>
        ) : null}
      </section>
      {open ? (
        <DataSheet
          title={props.title || (props.kind === "chart" ? "Chart" : "Table")}
          onClose={() => setOpen(false)}
        >
          {props.sheet}
        </DataSheet>
      ) : null}
    </>
  );
}

/** A chart's or table's whole data, full screen on a phone and beside the conversation on a wide screen. */
function DataSheet(props: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <SheetPopup
        side="right"
        showCloseButton={false}
        className="w-full max-w-3xl pt-safe pb-safe max-sm:border-s-0"
      >
        {/* On a phone the sidebar's toggle floats over the sheet's corner: its title starts past it. */}
        <div className="flex items-center gap-2 border-border/60 border-b px-4 py-2 max-sm:ps-14">
          <SheetTitle className="min-w-0 flex-1 truncate font-semibold text-base">
            {props.title}
          </SheetTitle>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={props.onClose}>
            <XIcon />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">{props.children}</div>
      </SheetPopup>
    </Sheet>
  );
}

const CELL_MD_LINK = /\[([^\]\n]+)\]\(((?:https?:\/\/|\/s\/)[^\s)]+)\)/g;

/** Renders plain table cell text with clickable links from `cellLinks` (or inline Markdown fallback), and optional compact clamp for long caveats. */
function TableCellValue(props: {
  readonly text: string;
  readonly links?: ReadonlyArray<AldoTableCellLink> | undefined;
  readonly compact?: boolean | number | undefined;
}) {
  const { text, links, compact } = props;
  const [expanded, setExpanded] = useState(false);

  const renderLink = (label: string, url: string, key: string) => (
    <a
      key={key}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => event.stopPropagation()}
      className="font-medium text-foreground underline decoration-foreground/30 underline-offset-3 hover:decoration-foreground"
    >
      {label}
    </a>
  );

  const nodes: ReactNode[] = [];
  if (links && links.length > 0) {
    let cursor = 0;
    const unmatched: AldoTableCellLink[] = [];
    for (let i = 0; i < links.length; i++) {
      const link = links[i]!;
      const at = text.indexOf(link.label, cursor);
      if (at >= 0) {
        if (at > cursor) nodes.push(text.slice(cursor, at));
        nodes.push(renderLink(link.label, link.url, `cl-${i}-${at}`));
        cursor = at + link.label.length;
      } else {
        unmatched.push(link);
      }
    }
    if (cursor < text.length) nodes.push(text.slice(cursor));
    if (unmatched.length > 0) {
      for (let i = 0; i < unmatched.length; i++) {
        const link = unmatched[i]!;
        nodes.push(nodes.length > 0 ? " · " : "");
        nodes.push(renderLink(link.label, link.url, `cl-tail-${i}`));
      }
    }
  } else if (text.includes("](")) {
    let cursor = 0;
    for (const match of text.matchAll(CELL_MD_LINK)) {
      const at = match.index ?? 0;
      if (at > cursor) nodes.push(text.slice(cursor, at));
      nodes.push(renderLink(match[1]!, match[2]!, `md-${at}`));
      cursor = at + match[0].length;
    }
    if (cursor < text.length) nodes.push(text.slice(cursor));
  } else {
    nodes.push(text);
  }

  const plainLength = text.replace(CELL_MD_LINK, "$1").length;
  const clampAfter = typeof compact === "number" ? compact : compact ? 140 : 0;
  const clampable = clampAfter > 0 && plainLength > clampAfter;
  if (!clampable) return <>{nodes}</>;

  return (
    <div className="min-w-0">
      <div className={cn(!expanded && "line-clamp-3")}>{nodes}</div>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          setExpanded((open) => !open);
        }}
        className={cn(
          FOCUS,
          "mt-0.5 inline-flex items-center rounded-sm text-[12px] font-medium text-muted-foreground hover:text-foreground",
        )}
      >
        {expanded ? "Less" : "More"}
      </button>
    </div>
  );
}

const FIRST_DATA_ROW = "bg-blue-50 font-semibold dark:bg-blue-950";

/** A whole table in the sheet: only it scrolls, its header and first column stay put, and it saves as CSV. */
function FullTable(
  props: Omit<AldoTableArtifact, "kind"> & { readonly chart?: AldoChartArtifact },
) {
  // A chart's saves its figures as they were sent, not as written here.
  const data = props.chart ? chartTable(props.chart, true) : props;
  const numeric = numericColumns(props.rows);
  return (
    <div className="flex flex-col gap-3 p-4">
      {props.chart ? <ChartBody chart={props.chart} all /> : null}
      <div className="flex justify-end">
        <Button
          size="lg"
          variant="outline"
          className="max-w-full"
          onClick={() =>
            saveText(
              fileNameOf(props.title ?? "", "csv"),
              csvOf(data.columns, data.rows),
              "text/csv",
            )
          }
        >
          <DownloadIcon />
          <span className="min-w-0 truncate font-semibold text-primary dark:text-blue-300">
            {props.title?.trim() ? `Download ${props.title.trim()} as CSV` : "Download CSV"}
          </span>
        </Button>
      </div>
      <div className="max-h-[calc(100dvh-9rem)] overflow-auto rounded-xl border border-border/60">
        <table className="min-w-full border-separate border-spacing-0 text-[15px]">
          <thead>
            <tr>
              {props.columns.map((column, i) => (
                <th
                  // oxlint-disable-next-line react/no-array-index-key -- Columns are fixed once said, and may repeat.
                  key={i}
                  scope="col"
                  className={cn(
                    "sticky top-0 z-10 whitespace-nowrap border-border/60 border-b bg-muted px-3.5 py-[13px] text-left font-medium dark:bg-card",
                    i === 0 && "left-0 z-20",
                    numeric[i] && "text-right",
                  )}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.rows.map((row, r) => (
              // oxlint-disable-next-line react/no-array-index-key -- Rows are fixed once said, and may repeat.
              <tr key={r}>
                {row.map((cell, c) => (
                  <td
                    // oxlint-disable-next-line react/no-array-index-key -- As above.
                    key={c}
                    data-numeric={isNumberCell(cell) || undefined}
                    className={cn(
                      "max-w-80 border-border/40 border-b px-3.5 py-[13px] align-top tabular-nums",
                      c === 0 && "sticky left-0 bg-background font-medium",
                      r === 0 && !props.chart && FIRST_DATA_ROW,
                      numeric[c] && "whitespace-nowrap text-right",
                    )}
                  >
                    <TableCellValue text={cell} links={props.cellLinks?.[`${r}:${c}`]} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * A table in place: its first few columns and rows, the width of the
 * conversation, nothing cut. Words wrap; a column of numbers keeps each on one
 * line, to the right, its digits lined up. Only a table too wide even so
 * scrolls, within itself.
 */
function Table(props: { readonly table: AldoTableArtifact }) {
  const { table } = props;
  const columns = table.columns.slice(0, PREVIEW.columns);
  const rows = table.rows.slice(0, PREVIEW.rows);
  const numeric = numericColumns(table.rows);
  const maxRowChars = rows.reduce(
    (max, row) =>
      Math.max(
        max,
        row.reduce((sum, cell) => sum + cell.length, 0),
      ),
    0,
  );
  const stackOnMobile = columns.length >= 4 || (columns.length === 3 && maxRowChars > 55);
  const cut = [
    table.columns.length > columns.length ? `${table.columns.length} columns` : null,
    table.rows.length > rows.length ? `${table.rows.length} rows` : null,
  ].filter(Boolean);
  return (
    <DataCard
      title={table.title ?? ""}
      kind="table"
      footer={cut.length > 0 ? `All ${cut.join(" · ")}` : null}
      sheet={<FullTable {...table} />}
    >
      {stackOnMobile ? (
        <div
          data-aldo-table-mobile=""
          className="flex flex-col divide-y divide-border/50 sm:hidden"
        >
          {rows.map((row, r) => (
            <div
              // oxlint-disable-next-line react/no-array-index-key -- Rows are fixed once said.
              key={r}
              className={cn("flex flex-col gap-1.5 px-3 py-3 last:pb-1", r === 0 && FIRST_DATA_ROW)}
            >
              <div className="font-semibold text-[14px] leading-5 text-foreground break-words">
                <TableCellValue text={row[0] ?? ""} links={table.cellLinks?.[`${r}:0`]} compact />
              </div>
              <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1 text-[13px] leading-[18px]">
                {columns.slice(1).map((column, offset) => {
                  const colIndex = offset + 1;
                  const value = row[colIndex] ?? "";
                  return (
                    <div key={colIndex} className="contents">
                      <dt className="max-w-[9rem] text-muted-foreground break-normal">{column}</dt>
                      <dd
                        data-numeric={isNumberCell(value) || undefined}
                        className={cn(
                          "min-w-0 break-words text-left text-foreground",
                          numeric[colIndex] && "text-right tabular-nums",
                        )}
                      >
                        <TableCellValue
                          text={value}
                          links={table.cellLinks?.[`${r}:${colIndex}`]}
                          compact
                        />
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </div>
          ))}
        </div>
      ) : null}
      <div className={cn("min-w-0 overflow-x-auto", stackOnMobile && "hidden sm:block")}>
        <table className="w-full border-collapse text-[15px] leading-5">
          <thead>
            <tr>
              {columns.map((column, i) => (
                <th
                  // oxlint-disable-next-line react/no-array-index-key -- Columns are fixed once said, and may repeat.
                  key={i}
                  scope="col"
                  className={cn(
                    "border-border/60 border-b px-3.5 py-[13px] align-bottom font-medium text-muted-foreground",
                    column.length <= 14 ? "whitespace-nowrap" : "break-normal",
                    numeric[i] ? "text-right" : "text-left",
                  )}
                >
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              // oxlint-disable-next-line react/no-array-index-key -- Rows are fixed once said, and may repeat.
              <tr key={r}>
                {row.slice(0, PREVIEW.columns).map((cell, c) => (
                  <td
                    // oxlint-disable-next-line react/no-array-index-key -- As above.
                    key={c}
                    data-numeric={isNumberCell(cell) || undefined}
                    className={cn(
                      "border-border/40 border-b px-3.5 py-[13px] align-top",
                      r === 0 && FIRST_DATA_ROW,
                      numeric[c]
                        ? "whitespace-nowrap text-right tabular-nums"
                        : cell.length <= 14
                          ? "whitespace-nowrap"
                          : "break-words",
                    )}
                  >
                    <TableCellValue
                      text={cell}
                      links={table.cellLinks?.[`${r}:${c}`]}
                      compact={260}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </DataCard>
  );
}

function Chart(props: { readonly chart: AldoChartArtifact }) {
  const { chart } = props;
  const rows = chart.type === "bar" || drawnAsRows(chart.type, chart.labels);
  // Rows past the preview are in the sheet; a line's every figure is in its table, a tap away.
  const more =
    rows && chart.labels.length > PREVIEW_BARS
      ? `All ${chart.labels.length} in full screen`
      : !rows &&
          chart.type !== "pie" &&
          chart.type !== "donut" &&
          chart.type !== "parliament" &&
          chart.type !== "scatter"
        ? `Open for a table of all ${chart.labels.length} points`
        : null;
  return (
    <DataCard
      title={chart.title}
      kind="chart"
      footer={more}
      sheet={<FullTable {...chartTable(chart)} chart={chart} />}
    >
      <ChartBody chart={chart} />
    </DataCard>
  );
}

/** The full chart/table, without another modal over a connected call. */
export function AldoArtifactDetail(props: {
  readonly artifact: AldoChartArtifact | AldoTableArtifact;
}) {
  const a = props.artifact;
  return a.kind === "chart" ? <FullTable {...chartTable(a)} chart={a} /> : <FullTable {...a} />;
}
