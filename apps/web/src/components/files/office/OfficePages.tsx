/* oxlint-disable react/no-array-index-key -- A page keeps its ordinal throughout incremental layout. */
import { useGT } from "gt-react";
import { observeResize } from "~/lib/observeResize";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";

export type PageSize = {
  readonly width: number;
  readonly height: number;
  readonly background?: string | undefined;
};
export type PaintPage = (
  index: number,
  canvas: HTMLCanvasElement,
  scale: number,
  signal: AbortSignal,
) => Promise<void>;

export function OfficePages(props: {
  pages: readonly PageSize[];
  paint: PaintPage;
  kind: "slide" | "page";
  /** User zoom multiplier over fit-to-width (1 = fit width). */
  zoom?: number;
  onToggleZoom?: () => void;
  overlay?: (index: number) => ReactNode;
  footer?: (index: number) => ReactNode;
  scrollRef?: RefObject<((index: number, y?: number) => void) | null>;
  onPageChange?: (index: number) => void;
  onError: (error: unknown) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<number, HTMLDivElement>());
  const pinnedScroll = useRef<number | null>(null);
  const { onPageChange } = props;
  const pageCount = props.pages.length;
  const [width, setWidth] = useState(0);
  const [settledWidth, setSettledWidth] = useState(0);
  const [mounted, setMounted] = useState(6);
  const zoom = Math.min(2.5, Math.max(1, props.zoom ?? 1));
  const gutter = width > 0 && width < 480 ? 24 : 48;
  const syncVisiblePage = () => {
    const root = scroller.current;
    if (!root || !onPageChange) return;
    const count = Math.min(mounted, pageCount);
    if (count <= 0) return;
    if (pinnedScroll.current !== null) {
      if (Math.abs(root.scrollTop - pinnedScroll.current) <= 2) return;
      pinnedScroll.current = null;
    }
    const maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
    if (maxScroll > 0 && root.scrollTop <= 2) {
      onPageChange(0);
      return;
    }
    if (maxScroll > 0 && root.scrollTop >= maxScroll - 2) {
      onPageChange(count - 1);
      return;
    }
    const viewTop = root.scrollTop;
    const viewBottom = viewTop + root.clientHeight;
    const progress = maxScroll > 0 ? Math.min(1, Math.max(0, viewTop / maxScroll)) : 0;
    const focusY = viewTop + progress * root.clientHeight;
    let bestIndex: number | null = null;
    let bestOverlap = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const [index, row] of [...rows.current].sort(([a], [b]) => a - b)) {
      if (index >= count) continue;
      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;
      const overlap = Math.max(0, Math.min(bottom, viewBottom) - Math.max(top, viewTop));
      const distance = Math.abs((top + bottom) / 2 - focusY);
      if (
        overlap > bestOverlap + 1 ||
        (Math.abs(overlap - bestOverlap) <= 1 && distance < bestDistance)
      ) {
        bestOverlap = overlap;
        bestDistance = distance;
        bestIndex = index;
      }
    }
    if (bestIndex !== null) onPageChange(bestIndex);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observe the scroll container width and debounce raster resizing, releasing the observer and timer on unmount.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    let timer: ReturnType<typeof setTimeout>;
    const unobserve = observeResize(root, ([entry]) => {
      if (!entry) return;
      const next = entry.contentRect.width;
      setWidth(next);
      clearTimeout(timer);
      timer = setTimeout(() => setSettledWidth(next), 150);
    });
    return () => {
      clearTimeout(timer);
      unobserve();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Yield between page mounting batches with a timer so large documents do not block the browser.
  useEffect(() => {
    if (mounted >= pageCount) return;
    const timer = setTimeout(() => setMounted((n) => Math.min(pageCount, n + 50)), 0);
    return () => clearTimeout(timer);
  }, [mounted, pageCount]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Re-read DOM scroll geometry on the next animation frame whenever layout width, zoom, or mounted pages change.
  useEffect(() => {
    if (width <= 0 || zoom <= 0) return;
    const raf = requestAnimationFrame(syncVisiblePage);
    return () => cancelAnimationFrame(raf);
  }, [syncVisiblePage, width, zoom]);
  useImperativeHandle(
    props.scrollRef,
    () =>
      (index: number, y = 0) => {
        const root = scroller.current;
        const row = rows.current.get(index);
        const page = props.pages[index];
        if (root && row && page) {
          const fit = Math.min(1, Math.max(0, width - gutter) / page.width);
          const maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
          const targetTop = Math.min(maxScroll, Math.max(0, row.offsetTop + y * fit * zoom - 24));
          pinnedScroll.current = targetTop;
          root.scrollTo({ top: targetTop });
        }
      },
    [props.pages, width, gutter, zoom],
  );
  return (
    <div
      ref={scroller}
      className="relative min-h-0 flex-1 overflow-auto bg-muted/60"
      data-office-pages
      onScroll={syncVisiblePage}
      onWheel={() => {
        pinnedScroll.current = null;
      }}
      onTouchStart={() => {
        pinnedScroll.current = null;
      }}
    >
      <div
        className={
          zoom > 1
            ? "flex min-w-fit flex-col items-start gap-4 px-3 py-6"
            : "flex flex-col items-center gap-4 py-6"
        }
      >
        {props.pages.slice(0, mounted).map((page, index) => {
          const fit = Math.min(1, Math.max(0, width - gutter) / page.width);
          const settledFit = Math.min(
            1,
            Math.max(0, (settledWidth || width) - gutter) / page.width,
          );
          return (
            <OfficePage
              key={index}
              page={page}
              index={index}
              root={scroller}
              register={(el) => {
                if (el) rows.current.set(index, el);
                else rows.current.delete(index);
              }}
              scale={fit * zoom}
              rasterScale={settledFit * zoom}
              {...props}
            />
          );
        })}
      </div>
    </div>
  );
}

function OfficePage(props: {
  page: PageSize;
  index: number;
  root: RefObject<HTMLDivElement | null>;
  register: (element: HTMLDivElement | null) => void;
  scale: number;
  rasterScale: number;
  paint: PaintPage;
  kind: "slide" | "page";
  onToggleZoom?: () => void;
  overlay?: (index: number) => ReactNode;
  footer?: (index: number) => ReactNode;
  onError: (error: unknown) => void;
}) {
  const { root, rasterScale, index, onError, page, paint, scale, register, kind, overlay, footer } =
    props;
  const gt = useGT();
  const row = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(window.devicePixelRatio || 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Observe the page's viewport proximity to limit painting and text layers to nearby pages.
  useEffect(() => {
    if (!row.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setNear(entry?.isIntersecting ?? false),
      { root: root.current, rootMargin: "100% 0px" },
    );
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [root]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to display density changes so canvas rasters match the current screen.
  useEffect(() => {
    const query = matchMedia(`(resolution: ${ratio}dppx)`);
    const change = () => setRatio(window.devicePixelRatio || 1);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, [ratio]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Paint the visible page canvas at the current raster scale and cancel obsolete paint requests.
  useEffect(() => {
    const target = canvas.current;
    if (!target || !page || !near || ratio <= 0 || rasterScale <= 0) return;
    const controller = new AbortController();
    void paint(index, target, rasterScale, controller.signal).catch((cause: unknown) => {
      if (!controller.signal.aborted) onError(cause);
    });
    return () => controller.abort();
  }, [near, index, page, paint, rasterScale, onError, ratio]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Release the canvas backing store when its page moves away from the viewport.
  useEffect(() => {
    const target = canvas.current;
    if (!near && target) {
      target.width = 0;
      target.height = 0;
    }
  }, [near]);
  return (
    <div className="flex shrink-0 flex-col gap-3" style={{ width: page.width * scale }}>
      <div
        ref={(el) => {
          row.current = el;
          register(el);
        }}
        role="group"
        aria-label={
          kind === "slide"
            ? gt("Slide {number}", { number: String(index + 1) })
            : gt("Page {number}", { number: String(index + 1) })
        }
        className="relative shrink-0 shadow-md"
        onDoubleClick={() => props.onToggleZoom?.()}
        style={{
          width: page.width * scale,
          height: page.height * scale,
          background: page.background ?? "#fff",
        }}
      >
        <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 block size-full" />
        {near ? overlay?.(index) : null}
      </div>
      {footer?.(index)}
    </div>
  );
}
