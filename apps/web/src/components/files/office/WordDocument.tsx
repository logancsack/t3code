/* oxlint-disable react/no-array-index-key -- Text spans retain their order within an immutable page. */
/* oxlint-disable react/no-unstable-nested-components -- These callbacks return overlays, and are invoked as render functions. */
import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { msg, useGT } from "gt-react";
import { MinusIcon, PlusIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { m } from "~/i18n/messages";
import {
  FileSurfaceAction,
  FileSurfaceLoading,
  FILE_SURFACE_SUBHEADER_CLASS,
} from "../fileSurfaceChrome";
import { OfficePages, type PaintPage } from "./OfficePages";
import { rasterize } from "./vector-pictures";
import { extractWordReaderBlocks, type WordReaderBlock } from "./word-reader";
import { createWorkerClient } from "./worker-rpc";
import {
  layerFont,
  lineHeight,
  type WordMethods,
  type WordPageSize,
  type WordSpan,
  type WordLink,
} from "./word-protocol";

type Opened = {
  pages: readonly WordPageSize[];
  paint: PaintPage;
  engine: ReturnType<typeof createWorkerClient<WordMethods>>;
};

export default function WordDocument(props: {
  bytes: ArrayBuffer;
  onDetails: (text: string) => void;
  onError: (cause: unknown) => void;
}) {
  const { onError, bytes, onDetails } = props;
  const gt = useGT();
  const [opened, setOpened] = useState<Opened>();
  const [zoom, setZoom] = useState(1);
  const [mode, setMode] = useState<"page" | "text">(() =>
    typeof window !== "undefined" && window.innerWidth < 640 ? "text" : "page",
  );
  const scroll = useRef<((index: number, y?: number) => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Own the document worker and cancel its layout and painting requests when the document changes or unmounts.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL("./document.worker.ts", import.meta.url), { type: "module" });
    const engine = createWorkerClient<WordMethods>(worker);
    const fail = (error: unknown) => {
      if (!controller.signal.aborted) onError(error);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    const buffer = bytes.slice(0);
    const paint = async (
      index: number,
      canvas: HTMLCanvasElement,
      scale: number,
      signal: AbortSignal,
      again = false,
    ): Promise<void> => {
      const painted = await engine.call(
        "paint",
        { index, scale, ratio: window.devicePixelRatio || 1 },
        { key: `paint:${index}`, signal },
      );
      void engine
        .call("build", { index: index + 1 }, { key: "build", signal })
        .catch(() => undefined);
      if (!painted) return;
      const context = canvas.getContext("bitmaprenderer");
      if (!context || signal.aborted) {
        painted.bitmap.close();
        return;
      }
      canvas.width = painted.bitmap.width;
      canvas.height = painted.bitmap.height;
      context.transferFromImageBitmap(painted.bitmap);
      if (again || !painted.vectors.length) return;
      const bitmaps = await Promise.all(painted.vectors.map(rasterize));
      if (signal.aborted) {
        bitmaps.forEach((value) => value.bitmap?.close());
        return;
      }
      await engine.call("vectors", bitmaps, {
        transfer: bitmaps.flatMap((value) => (value.bitmap ? [value.bitmap] : [])),
        signal,
      });
      if (!signal.aborted) await paint(index, canvas, scale, signal, true);
    };
    void engine
      .call("open", { bytes: buffer }, { transfer: [buffer], signal: controller.signal })
      .then(async (first) => {
        if (controller.signal.aborted) return;
        setOpened({ pages: first.pages, paint, engine });
        onDetails(
          first.loading
            ? m(msg("{count}+ pages", { count: String(first.pages.length) }))
            : m(
                msg("{count, plural, one {{count} page} other {{count} pages}}", {
                  count: first.pages.length,
                }),
              ),
        );
        if (!first.loading) return;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        while (!controller.signal.aborted) {
          const step = await engine.call("layout", undefined, { signal: controller.signal });
          if (!step.done) continue;
          if (step.pages.length > 1000) throw new Error(m(msg("Preview limited to 1,000 pages.")));
          setOpened({ pages: step.pages, paint, engine });
          onDetails(
            m(
              msg("{count, plural, one {{count} page} other {{count} pages}}", {
                count: step.pages.length,
              }),
            ),
          );
          break;
        }
      })
      .catch(fail);
    return () => {
      controller.abort();
      engine.close();
    };
  }, [bytes, onDetails, onError]);
  if (!opened) return <FileSurfaceLoading />;
  const follow = (link: WordLink) => {
    if (link.kind === "external") {
      window.open(link.url, "_blank", "noopener,noreferrer");
      return;
    }
    void opened.engine
      .call("bookmark", { name: link.bookmark })
      .then((target) => {
        if (target) scroll.current?.(target.index, target.y);
      })
      .catch(onError);
  };
  const zoomSteps = [1, 1.4, 1.8, 2.25] as const;
  const stepZoom = (delta: 1 | -1) =>
    setZoom((current) => {
      const idx = zoomSteps.findIndex((s) => Math.abs(s - current) < 0.05);
      const nextIdx = Math.min(zoomSteps.length - 1, Math.max(0, (idx === -1 ? 0 : idx) + delta));
      return zoomSteps[nextIdx]!;
    });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <div
          role="group"
          aria-label={gt("View mode")}
          className="inline-flex items-center rounded-md border border-foreground/[0.08] bg-muted/40 p-0.5 text-xs dark:border-white/[0.1]"
        >
          <button
            type="button"
            aria-pressed={mode === "page"}
            onClick={() => setMode("page")}
            className={
              mode === "page"
                ? "rounded px-2 py-0.5 font-medium bg-background text-foreground shadow-2xs"
                : "rounded px-2 py-0.5 text-muted-foreground hover:text-foreground"
            }
          >
            {gt("Page")}
          </button>
          <button
            type="button"
            aria-pressed={mode === "text"}
            onClick={() => setMode("text")}
            className={
              mode === "text"
                ? "rounded px-2 py-0.5 font-medium bg-background text-foreground shadow-2xs"
                : "rounded px-2 py-0.5 text-muted-foreground hover:text-foreground"
            }
          >
            {gt("Text")}
          </button>
        </div>
        <span className="flex-1" />
        {mode === "page" ? (
          <div className="flex items-center gap-0.5" data-office-zoom-controls="">
            <FileSurfaceAction
              label={gt("Zoom out")}
              disabled={zoom <= 1}
              onPress={() => stepZoom(-1)}
            >
              <MinusIcon className="size-3.5" />
            </FileSurfaceAction>
            <button
              type="button"
              onClick={() => setZoom((z) => (z > 1 ? 1 : 1.8))}
              className="min-w-11 rounded px-1.5 py-0.5 text-center text-xs tabular-nums text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              aria-label={zoom === 1 ? gt("Zoom in for reading") : gt("Reset zoom to fit")}
            >
              {zoom === 1 ? gt("Fit") : `${Math.round(zoom * 100)}%`}
            </button>
            <FileSurfaceAction
              label={gt("Zoom in")}
              disabled={zoom >= 2.25}
              onPress={() => stepZoom(1)}
            >
              <PlusIcon className="size-3.5" />
            </FileSurfaceAction>
          </div>
        ) : null}
      </div>
      {mode === "text" ? (
        <WordReaderView bytes={bytes} engine={opened.engine} pages={opened.pages} />
      ) : (
        <OfficePages
          pages={opened.pages}
          paint={opened.paint}
          kind="page"
          zoom={zoom}
          onToggleZoom={() => setZoom((z) => (z > 1 ? 1 : 1.8))}
          scrollRef={scroll}
          onError={onError}
          overlay={(index) => (
            <WordTextLayer
              engine={opened.engine}
              index={index}
              page={opened.pages[index]}
              follow={follow}
            />
          )}
        />
      )}
    </div>
  );
}

/** Reflowable reading mode parsed from OOXML paragraphs/tables so narrow phones read cleanly without panning. */
function WordReaderView(props: {
  bytes: ArrayBuffer;
  engine: Opened["engine"];
  pages: readonly WordPageSize[];
}) {
  const { bytes, engine, pages } = props;
  const [blocks, setBlocks] = useState<readonly WordReaderBlock[] | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Parse OOXML reader blocks asynchronously and cancel if unmounted.
  useEffect(() => {
    const controller = new AbortController();
    void extractWordReaderBlocks(bytes).then(async (parsed) => {
      if (controller.signal.aborted) return;
      if (parsed.length > 0) {
        setBlocks(parsed);
        return;
      }
      const all = await Promise.all(
        pages.map((_, index) =>
          engine
            .call("text", { index }, { signal: controller.signal })
            .catch(() => [] as readonly WordSpan[]),
        ),
      );
      if (controller.signal.aborted) return;
      const fallback: WordReaderBlock[] = [];
      for (const spans of all) {
        const text = spans
          .map((s) => s.text)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (text) fallback.push({ kind: "paragraph", runs: [{ text }] });
      }
      setBlocks(fallback);
    });
    return () => controller.abort();
  }, [bytes, engine, pages]);

  if (!blocks) return <FileSurfaceLoading />;
  return (
    <div
      data-word-reader-view=""
      className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto bg-background px-5 py-5 text-sm leading-relaxed text-foreground sm:text-base"
    >
      <div className="mx-auto flex max-w-2xl flex-col gap-3">
        {blocks.map((block, index) => {
          if (block.kind === "heading") {
            return block.level === 1 ? (
              <h1
                key={index}
                className="border-b border-border/60 pb-2 font-semibold text-lg leading-snug tracking-tight sm:text-xl"
              >
                {block.text}
              </h1>
            ) : (
              <h2
                key={index}
                className="pt-1 font-semibold text-sm leading-snug text-foreground sm:text-base"
              >
                {block.text}
              </h2>
            );
          }
          if (block.kind === "table") {
            return (
              <div key={index} className="overflow-x-auto rounded-lg border border-border/60">
                <table className="w-full border-collapse text-xs sm:text-sm">
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr
                        key={r}
                        className={
                          r === 0 ? "bg-muted/40 font-medium" : "border-t border-border/40"
                        }
                      >
                        {row.map((cell, c) => (
                          <td
                            key={c}
                            colSpan={cell.colSpan}
                            rowSpan={cell.rowSpan}
                            className="border-r border-border/30 px-2.5 py-1.5 align-top last:border-r-0"
                          >
                            {cell.text}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          const runContent = block.runs.map((run, r) =>
            run.bold && run.italic ? (
              <strong key={r}>
                <em>{run.text}</em>
              </strong>
            ) : run.bold ? (
              <strong key={r} className="font-semibold">
                {run.text}
              </strong>
            ) : run.italic ? (
              <em key={r}>{run.text}</em>
            ) : (
              <Fragment key={r}>{run.text}</Fragment>
            ),
          );
          if (block.list) {
            return (
              <div
                key={index}
                className="flex items-start gap-2"
                style={
                  block.list.level > 0
                    ? { paddingLeft: `${block.list.level * 1.25}rem` }
                    : undefined
                }
              >
                {block.list.marker ? (
                  <span className="shrink-0 select-none font-medium tabular-nums text-muted-foreground">
                    {block.list.marker}
                  </span>
                ) : null}
                <p className="min-w-0 flex-1 break-words whitespace-pre-line">{runContent}</p>
              </div>
            );
          }
          return (
            <p key={index} className="break-words whitespace-pre-line">
              {runContent}
            </p>
          );
        })}
      </div>
    </div>
  );
}

function WordTextLayer(props: {
  engine: Opened["engine"];
  index: number;
  page: WordPageSize | undefined;
  follow: (link: WordLink) => void;
}) {
  const { engine, index, page, follow } = props;
  const [spans, setSpans] = useState<readonly WordSpan[]>([]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Request selectable text from the document worker and cancel the request when its page leaves the viewport.
  useEffect(() => {
    if (!page) return;
    const controller = new AbortController();
    void engine
      .call("text", { index: index }, { signal: controller.signal })
      .then(setSpans)
      .catch(() => undefined);
    return () => controller.abort();
  }, [engine, index, page]);
  return (
    <div
      className="absolute inset-0 select-text overflow-hidden whitespace-pre text-transparent selection:bg-primary/30 selection:text-transparent"
      style={{ containerType: "inline-size", fontFamily: layerFont, fontSize: 0, lineHeight }}
    >
      {spans.map((span, index) => {
        const text = (
          <span
            dir={span.dir}
            role={span.link ? "link" : undefined}
            tabIndex={span.link ? 0 : undefined}
            aria-label={span.title}
            className="absolute origin-top-left"
            style={{
              left: `${span.left * 100}%`,
              top: `${span.top * 100}%`,
              fontSize: `${span.size * 100}cqw`,
              transform: span.transform,
              cursor: span.link ? "pointer" : "text",
            }}
            onClick={(event) => {
              if (span.link && event.button === 0 && (getSelection()?.isCollapsed ?? true))
                follow(span.link);
            }}
            onKeyDown={(event) => {
              if (span.link && event.key === "Enter") {
                event.preventDefault();
                follow(span.link);
              }
            }}
          >
            {span.text}
          </span>
        );
        return (
          <Fragment key={index}>
            {span.title ? (
              <Tooltip>
                <TooltipTrigger render={text} />
                <TooltipPopup>{span.title}</TooltipPopup>
              </Tooltip>
            ) : (
              text
            )}
            {span.after === "br" ? <br /> : span.after === "tab" ? "\t" : null}
          </Fragment>
        );
      })}
    </div>
  );
}
