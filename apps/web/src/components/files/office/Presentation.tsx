/* oxlint-disable react/no-unstable-nested-components -- These callbacks return overlays, and are invoked as render functions. */
import { msg, T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon } from "lucide-react";
import {
  FileSurfaceAction,
  FileSurfaceLoading,
  FILE_SURFACE_SUBHEADER_CLASS,
} from "../fileSurfaceChrome";
import { OfficePages, type PaintPage } from "./OfficePages";
import { createWorkerClient } from "./worker-rpc";
import type { SlideMethods, SlideSummary } from "./slide-protocol";
import { rasterize } from "./vector-pictures";
import { m } from "~/i18n/messages";

type Opened = { slides: readonly SlideSummary[]; paint: PaintPage };
export default function Presentation(props: {
  bytes: ArrayBuffer;
  onDetails: (text: string) => void;
  onError: (cause: unknown) => void;
}) {
  const { onError, bytes: source, onDetails } = props;
  const gt = useGT();
  const [opened, setOpened] = useState<Opened>();
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [showNotes, setShowNotes] = useState(false);
  const [failed, setFailed] = useState<Record<number, boolean>>({});
  const scroll = useRef<((index: number, y?: number) => void) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open and paint slides through a worker whose requests and lifetime belong to this presentation.
  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL("./presentation.worker.ts", import.meta.url), {
      type: "module",
    });
    const engine = createWorkerClient<SlideMethods>(worker);
    const fail = (cause: unknown) => {
      if (!controller.signal.aborted) onError(cause);
    };
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    const paint = async (
      index: number,
      canvas: HTMLCanvasElement,
      scale: number,
      signal: AbortSignal,
      again = false,
    ): Promise<void> => {
      const result = await engine.call(
        "paint",
        { index, density: (window.devicePixelRatio || 1) * scale },
        { key: `slide:${index}`, signal },
      );
      if (signal.aborted || result.kind === "cancelled") {
        if (result.kind === "painted") result.bitmap.close();
        return;
      }
      setFailed((previous) => ({ ...previous, [index]: result.kind === "failed" }));
      if (result.kind === "failed") return;
      const context = canvas.getContext("bitmaprenderer");
      if (!context) {
        result.bitmap.close();
        throw new Error(m(msg("This browser cannot draw slides.")));
      }
      canvas.width = result.bitmap.width;
      canvas.height = result.bitmap.height;
      context.transferFromImageBitmap(result.bitmap);
      if (again || !result.vectors.length) return;
      const bitmaps = await Promise.all(result.vectors.map(rasterize));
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
    const bytes = source.slice(0);
    void engine
      .call("open", { bytes }, { transfer: [bytes], signal: controller.signal })
      .then((slides) => {
        if (slides.length === 0 || slides.length > 500)
          throw new Error(m(msg("Preview limited to presentations with 1 to 500 slides.")));
        setOpened({ slides, paint });
        onDetails(
          m(
            msg("{count, plural, one {{count} slide} other {{count} slides}}", {
              count: slides.length,
            }),
          ),
        );
      })
      .catch(fail);
    return () => {
      controller.abort();
      engine.close();
    };
  }, [source, onDetails, onError]);
  if (!opened) return <FileSurfaceLoading />;
  const select = (index: number) => {
    setPage(index);
    scroll.current?.(index);
  };
  const zoomSteps = [1, 1.4, 1.8, 2.25] as const;
  const stepZoom = (delta: 1 | -1) =>
    setZoom((current) => {
      const idx = zoomSteps.findIndex((s) => Math.abs(s - current) < 0.05);
      const nextIdx = Math.min(zoomSteps.length - 1, Math.max(0, (idx === -1 ? 0 : idx) + delta));
      return zoomSteps[nextIdx]!;
    });
  const hasAnyNotes = opened.slides.some((slide) => Boolean(slide.notes));
  const activeNotes = opened.slides[page]?.notes;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={FILE_SURFACE_SUBHEADER_CLASS}>
        <FileSurfaceAction
          label={gt("Previous slide")}
          disabled={page === 0}
          onPress={() => select(page - 1)}
        >
          <ChevronLeftIcon className="size-3.5" />
        </FileSurfaceAction>
        <span className="flex-1 text-center text-xs tabular-nums" aria-live="polite">
          {gt("Slide {page} of {count}", {
            page: String(page + 1),
            count: String(opened.slides.length),
          })}
        </span>
        {hasAnyNotes ? (
          <button
            type="button"
            data-office-notes-toggle=""
            aria-pressed={showNotes}
            onClick={() => setShowNotes((open) => !open)}
            className={
              showNotes
                ? "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium bg-foreground/10 text-foreground"
                : "inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
            }
          >
            {gt("Notes")}
            {activeNotes && !showNotes ? (
              <span aria-hidden className="size-1.5 rounded-full bg-current opacity-65" />
            ) : null}
          </button>
        ) : null}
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
            className="min-w-10 rounded px-1 py-0.5 text-center text-xs tabular-nums text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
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
        <FileSurfaceAction
          label={gt("Next slide")}
          disabled={page + 1 === opened.slides.length}
          onPress={() => select(page + 1)}
        >
          <ChevronRightIcon className="size-3.5" />
        </FileSurfaceAction>
      </div>
      <OfficePages
        pages={opened.slides}
        paint={opened.paint}
        kind="slide"
        zoom={zoom}
        onToggleZoom={() => setZoom((z) => (z > 1 ? 1 : 1.8))}
        scrollRef={scroll}
        onPageChange={setPage}
        onError={onError}
        overlay={(index) => (
          <>
            {opened.slides[index]?.hidden ? (
              <div className="pointer-events-none absolute inset-0 bg-white/50" />
            ) : null}
            {failed[index] ? (
              <p
                role="status"
                className="absolute inset-0 flex items-center justify-center bg-background/80 p-4 text-xs text-foreground"
              >
                <T>This slide could not be drawn.</T>
              </p>
            ) : null}
          </>
        )}
        footer={(index) => {
          const slide = opened.slides[index];
          return slide?.hidden ? (
            <div className="text-xs text-muted-foreground">
              <p>
                <T>Hidden slide</T>
              </p>
            </div>
          ) : null;
        }}
      />
      {showNotes ? (
        <div
          data-office-notes-panel=""
          role="note"
          aria-label={gt("Speaker notes")}
          className="max-h-40 shrink-0 overflow-y-auto border-border/60 border-t bg-background px-4 py-2.5 text-xs leading-5 text-muted-foreground"
        >
          {activeNotes ? (
            <p className="select-text whitespace-pre-wrap break-words text-foreground/85">
              {activeNotes}
            </p>
          ) : (
            <p className="italic">
              <T>No speaker notes on this slide.</T>
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
