// Adapted from opencode (MIT). Copyright (c) 2025 opencode. See LICENSE.opencode.
import {
  paintDisplayList,
  type DisplayList,
  type GridMeta,
  type WorkbookHandle,
} from "@betteroffice/xlsx";
import type { CellRange } from "@betteroffice/xlsx/headless";
import { attempt } from "./sheet-cells";
import { frozenSize } from "./sheet-paint";
import type { SheetViewport } from "./sheet-protocol";

// The workbook worker's frames: the display lists of one viewport, split into tiles where the engine refuses it whole,
// and their painting.

/** The most tiles a side of a frame splits into before the frame gives up. */
const maxSplit = 8;

/**
 * How far a tile reaches past each of its seams, in CSS pixels. The engine draws pane dividers and cut tracks at a
 * frame's edges, which the next tile has to cover, and the seam falls inside a device pixel.
 */
const seamOverlap = 8;

/** Part of a frame: its display list, where its origin sits in the frame, and where it starts to show. */
type Tile = {
  readonly list: DisplayList;
  readonly x: number;
  readonly y: number;
  readonly clipX: number;
  readonly clipY: number;
};

/**
 * A frame of cells: the tiles that draw it, one display list for its grid and links, without draw commands, and the
 * viewport it shows.
 */
export type Frame = {
  readonly list: DisplayList;
  readonly tiles: readonly Tile[];
  readonly viewport: SheetViewport;
};

/**
 * The cells of one viewport, as the engine draws them; `undefined` when even its smallest tiles fail. A `wider`
 * viewport around it is drawn instead when the engine takes it whole.
 */
export function drawFrame(
  workbook: WorkbookHandle,
  viewport: SheetViewport,
  frozen: { readonly rows: number; readonly cols: number },
  wider?: SheetViewport,
): Frame | undefined {
  const around = wider && untruncated(workbook, wider);

  if (wider && around)
    return {
      list: around,
      tiles: [{ list: around, x: 0, y: 0, clipX: 0, clipY: 0 }],
      viewport: wider,
    };

  const whole = untruncated(workbook, viewport);

  if (whole)
    return { list: whole, tiles: [{ list: whole, x: 0, y: 0, clipX: 0, clipY: 0 }], viewport };

  // The engine refuses a viewport with too many cells, as a wide pane of narrow columns has. One row and one column of
  // the frame give its tracks, and so where its frozen panes end.
  const columns = untruncated(workbook, { ...viewport, height: 1 })?.grid;
  const rows = untruncated(workbook, { ...viewport, width: 1 })?.grid;

  if (!columns || !rows) return undefined;

  const grid = {
    startRow: rows.startRow,
    ...(rows.rowIndices ? { rowIndices: rows.rowIndices } : {}),
    rowOffsets: rows.rowOffsets,
    startCol: columns.startCol,
    ...(columns.colIndices ? { colIndices: columns.colIndices } : {}),
    colOffsets: columns.colOffsets,
  };

  return tiled(workbook, viewport, frozenSize(grid, frozen), grid, 2);
}

/** The engine's screen gridlines: one-pixel solid lines in its gridline grey, unlike any border it draws. */
const gridline = (command: DisplayList["commands"][number]) =>
  command.op === "line" && command.color === "#d4d4d4" && command.width === 1 && !command.style;

/** A frame without the gridlines the engine draws on every sheet, for a sheet whose view hides them. */
export function withoutGridlines(frame: Frame): Frame {
  return {
    ...frame,
    tiles: frame.tiles.map((tile) => ({
      ...tile,
      list: { ...tile.list, commands: tile.list.commands.filter((command) => !gridline(command)) },
    })),
  };
}

const EPS = 1.5;

function colAt(grid: GridMeta, pos: number): number {
  return grid.colIndices?.[pos] ?? grid.startCol + pos;
}

function rowAt(grid: GridMeta, pos: number): number {
  return grid.rowIndices?.[pos] ?? grid.startRow + pos;
}

/** A merged range enriched with its true workbook pixel span across all merged columns/rows. */
export type MeasuredMerge = CellRange & {
  readonly fullW?: number;
  readonly fullH?: number;
  /** Un-scrolled width of the merge's anchor column (`left`), used to compute remaining span when partially scrolled. */
  readonly anchorW?: number;
};

/**
 * Expands anchor-cell backgrounds and text clips across merged ranges (`A1:E1`, `A2:E2`, etc.)
 * and hides internal gridlines inside merged areas so titles and wrapped notes don't clip at
 * column or frozen-pane edges. Uses true workbook merge widths (`fullW`/`fullH`) for text wrap
 * so narrow phone viewports don't force single-line merged notes into clipped multi-line wraps.
 */
export function expandMergedCells(
  frame: Frame,
  merges: readonly MeasuredMerge[],
  frozen?: { readonly rows: number; readonly cols: number },
): Frame {
  if (merges.length === 0) return frame;
  const multi = merges.filter((m) => m.right > m.left || m.bottom > m.top);
  if (multi.length === 0) return frame;
  const frozenCols = frozen?.cols ?? 0;

  return {
    ...frame,
    tiles: frame.tiles.map((tile): Tile => {
      const grid = tile.list.grid;
      if (!grid) return tile;
      const colCount = Math.max(0, grid.colOffsets.length - 1);
      const rowCount = Math.max(0, grid.rowOffsets.length - 1);
      if (colCount === 0 || rowCount === 0) return tile;

      const frozenPaneX =
        frozenCols > 0 && frozenCols <= colCount ? (grid.colOffsets[frozenCols] ?? 0) : 0;

      type ResolvedMerge = {
        left: number;
        right: number;
        x0: number;
        y0: number;
        w0: number;
        h0: number;
        mw: number;
        mh: number;
        fullW: number;
        fullH: number;
        anchorW?: number | undefined;
      };
      const resolved: ResolvedMerge[] = [];
      for (const m of multi) {
        let p0 = -1;
        let p1 = -1;
        for (let p = 0; p < colCount; p++) {
          const c = colAt(grid, p);
          if (c === m.left && p0 === -1) p0 = p;
          if (c >= m.left && c <= m.right) p1 = p;
        }
        let q0 = -1;
        let q1 = -1;
        for (let q = 0; q < rowCount; q++) {
          const r = rowAt(grid, q);
          if (r === m.top && q0 === -1) q0 = q;
          if (r >= m.top && r <= m.bottom) q1 = q;
        }
        if (p0 === -1 || q0 === -1) continue;
        const x0 = grid.colOffsets[p0]!;
        const y0 = grid.rowOffsets[q0]!;
        const w0 = grid.colOffsets[p0 + 1]! - x0;
        const h0 = grid.rowOffsets[q0 + 1]! - y0;
        const mw = grid.colOffsets[p1 + 1]! - x0;
        const mh = grid.rowOffsets[q1 + 1]! - y0;
        const fullW = Math.max(mw, m.fullW ?? 0);
        const fullH = Math.max(mh, m.fullH ?? 0);
        if (fullW > w0 + EPS || fullH > h0 + EPS) {
          resolved.push({
            left: m.left,
            right: m.right,
            x0,
            y0,
            w0,
            h0,
            mw,
            mh,
            fullW,
            fullH,
            anchorW: m.anchorW,
          });
        }
      }
      if (resolved.length === 0) return tile;

      const crossesVerticalFreeze = (m: ResolvedMerge) =>
        frozenCols > 0 && m.left < frozenCols && m.right >= frozenCols;

      const visibleMergeWidth = (m: ResolvedMerge) =>
        frame.viewport.x > 0 && crossesVerticalFreeze(m)
          ? Math.max(0, m.fullW - frame.viewport.x)
          : m.mw;

      // Match anchor commands by top-left corner and size within [single-cell, full-merge].
      // With 2+ frozen columns (`freeze_panes = 'C5'`), `@betteroffice/xlsx` pre-expands anchor
      // fills and text clips across the frozen-left pane (`w = w(A) + w(B)`), which is wider
      // than `w0` yet narrower than the full merged span (`mw` / `fullW`).
      const matchAnchor = (x: number, y: number, w: number, h: number) =>
        resolved.find(
          (m) =>
            Math.abs(x - m.x0) < EPS &&
            Math.abs(y - m.y0) < EPS &&
            w >= m.w0 - EPS &&
            w <= m.fullW + EPS &&
            h >= m.h0 - EPS &&
            h <= m.fullH + EPS,
        );

      const insideMergeNonAnchor = (x: number, y: number, w: number, h: number) =>
        resolved.some(
          (m) =>
            x >= m.x0 - EPS &&
            y >= m.y0 - EPS &&
            x + w <= m.x0 + Math.min(m.mw, visibleMergeWidth(m)) + EPS &&
            y + h <= m.y0 + m.mh + EPS &&
            !(Math.abs(x - m.x0) < EPS && Math.abs(y - m.y0) < EPS),
        );

      type DrawCommand = DisplayList["commands"][number];
      const commands: DrawCommand[] = tile.list.commands.flatMap((command): DrawCommand[] => {
        if (command.op === "fillRect") {
          // Never treat the full-tile canvas background clear as a merged cell anchor.
          const isCanvasClear =
            command.x === 0 &&
            command.y === 0 &&
            Math.abs(command.w - tile.list.width) < EPS &&
            Math.abs(command.h - tile.list.height) < EPS;
          const anchor = isCanvasClear
            ? undefined
            : matchAnchor(command.x, command.y, command.w, command.h);
          if (anchor) {
            if (frame.viewport.x > 0 && crossesVerticalFreeze(anchor)) {
              const visibleSpan = Math.max(0, anchor.fullW - frame.viewport.x);
              if (visibleSpan <= 0) return [];
              return [
                {
                  ...command,
                  w: Math.min(Math.max(command.w, anchor.mw), visibleSpan),
                  h: Math.max(command.h, anchor.mh),
                },
              ];
            }
            return [
              {
                ...command,
                w: Math.max(command.w, anchor.mw),
                h: Math.max(command.h, anchor.mh),
              },
            ];
          }
          // Avoid painting empty white non-anchor cells over an expanded merged fill.
          if (
            (command.color === "#ffffff" || command.color === "#fff") &&
            insideMergeNonAnchor(command.x, command.y, command.w, command.h)
          ) {
            return [];
          }
          return [command];
        }
        if (command.op === "line") {
          const xMin = Math.min(command.x1, command.x2);
          const xMax = Math.max(command.x1, command.x2);
          const yMin = Math.min(command.y1, command.y2);
          const yMax = Math.max(command.y1, command.y2);
          const vertical = Math.abs(xMax - xMin) < EPS;
          const horizontal = Math.abs(yMax - yMin) < EPS;

          if (gridline(command)) {
            const strictlyInside = resolved.some((m) => {
              const mergeW = Math.min(m.mw, visibleMergeWidth(m));
              if (vertical) {
                return (
                  xMin > m.x0 + EPS &&
                  xMax < m.x0 + mergeW - EPS &&
                  yMin >= m.y0 - EPS &&
                  yMax <= m.y0 + m.mh + EPS
                );
              }
              if (horizontal) {
                return (
                  yMin > m.y0 + EPS &&
                  yMax < m.y0 + m.mh - EPS &&
                  xMin >= m.x0 - EPS &&
                  xMax <= m.x0 + mergeW + EPS
                );
              }
              return false;
            });
            if (strictlyInside) return [];
            return [command];
          }

          // Split long vertical frozen-pane dividers around cross-freeze merged banner ranges so
          // titles, warnings, and reading notes stay continuous while non-merged data rows keep
          // their frozen-pane divider intact both before and after horizontal scrolling.
          if (vertical && yMax - yMin > 10) {
            const cuts = resolved
              .filter((m) => xMin > m.x0 + EPS && xMax < m.x0 + visibleMergeWidth(m) - EPS)
              .map((m) => [Math.max(yMin, m.y0), Math.min(yMax, m.y0 + m.mh)] as const)
              .filter(([a, b]) => b > a + EPS)
              .sort((a, b) => a[0] - b[0]);
            if (cuts.length > 0) {
              const segments: DrawCommand[] = [];
              let cursor = yMin;
              for (const [start, end] of cuts) {
                if (start > cursor + EPS) {
                  segments.push({ ...command, y1: cursor, y2: start });
                }
                cursor = Math.max(cursor, end);
              }
              if (yMax > cursor + EPS) {
                segments.push({ ...command, y1: cursor, y2: yMax });
              }
              return segments;
            }
          }
          return [command];
        }
        if (command.op === "text" && command.clip) {
          const anchor = matchAnchor(
            command.clip.x,
            command.clip.y,
            command.clip.w,
            command.clip.h,
          );
          if (anchor) {
            const wrap = command.wrap
              ? {
                  ...command.wrap,
                  width: Math.max(command.wrap.width, anchor.fullW - 4),
                }
              : undefined;
            // For merged banners/warnings that cross the vertical freeze boundary, scroll the
            // merged text once continuously across the visible merge width instead of splicing a
            // frozen left slice onto a scrolled right slice at the divider.
            if (
              frame.viewport.x > 0 &&
              frozenPaneX > command.clip.x + EPS &&
              crossesVerticalFreeze(anchor)
            ) {
              const visibleSpan = anchor.fullW - frame.viewport.x;
              if (visibleSpan <= 0) return [];
              return [
                {
                  ...command,
                  x: command.x - frame.viewport.x,
                  clip: {
                    x: anchor.x0,
                    y: command.clip.y,
                    w: visibleSpan,
                    h: Math.max(command.clip.h, anchor.fullH),
                  },
                  ...(wrap ? { wrap } : {}),
                },
              ];
            }
            // Compute remaining true merge width across tiles after horizontal scroll so tiled
            // frames preserve cross-tile text compositing without letting partially scrolled
            // non-frozen merges bleed past their true right edge.
            const scrolledOffLeft =
              anchor.left >= frozenCols && frame.viewport.x > 0
                ? anchor.anchorW !== undefined
                  ? Math.max(0, anchor.anchorW - anchor.w0)
                  : command.align !== "center" &&
                      command.align !== "right" &&
                      command.x < command.clip.x - EPS
                    ? Math.max(0, command.clip.x + 2 - command.x)
                    : 0
                : 0;
            const remainingFullW = Math.max(anchor.mw, anchor.fullW - scrolledOffLeft);
            const clipW = Math.max(command.clip.w, remainingFullW);
            return [
              {
                ...command,
                clip: {
                  ...command.clip,
                  w: clipW,
                  h: Math.max(command.clip.h, anchor.fullH),
                },
                ...(wrap ? { wrap } : {}),
              },
            ];
          }
        }
        return [command];
      });

      return { ...tile, list: { ...tile.list, commands } };
    }),
  };
}

/**
 * A frame whose chart text names real fonts. The engine leaves the theme's `+mj-lt` and `+mn-lt` in chart text and the
 * painter sets chart families as CSS as they are, so an unresolved or missing family would keep the previous font.
 */
export function chartFonts(
  frame: Frame,
  theme: { readonly major: string; readonly minor: string },
): Frame {
  const family = (name: string) => {
    const resolved = name.startsWith("+mj-")
      ? theme.major
      : name.startsWith("+mn-")
        ? theme.minor
        : name;
    return `"${resolved.replaceAll('"', "")}", sans-serif`;
  };

  return {
    ...frame,
    tiles: frame.tiles.map((tile) => ({
      ...tile,
      list: {
        ...tile.list,
        commands: tile.list.commands.map((command) =>
          command.op === "text" && command.chart
            ? { ...command, fontFamily: family(command.fontFamily ?? theme.minor) }
            : command,
        ),
      },
    })),
  };
}

/**
 * Draws a frame's tiles with the cells' top-left corner at `origin`, in device pixels, each tile from its seam on, so a
 * tile covers the panes it repeats.
 */
export function paintFrame(
  context: OffscreenCanvasRenderingContext2D,
  frame: Frame,
  input: { readonly ratio: number; readonly origin: { readonly x: number; readonly y: number } },
) {
  const ratio = input.ratio;
  const origin = input.origin;
  // SAFETY: the painter draws through the members a worker's 2D context shares with the window's. Only the window's
  // context type is declared, and it has focus and attribute members the worker's lacks, hence the double cast.
  const painter = context as unknown as CanvasRenderingContext2D;
  const tiled = frame.tiles.length > 1;
  const text = tiled ? new OffscreenCanvas(context.canvas.width, context.canvas.height) : undefined;
  const textContext = text?.getContext("2d");

  frame.tiles.forEach((tile) => {
    const at = { x: origin.x + tile.x * ratio, y: origin.y + tile.y * ratio };
    const list = tiled
      ? { ...tile.list, commands: tile.list.commands.filter((command) => command.op !== "text") }
      : tile.list;

    if (tile.clipX === 0 && tile.clipY === 0) return paintDisplayList(painter, list, ratio, at);

    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.beginPath();
    context.rect(
      Math.round(origin.x + tile.clipX * ratio),
      Math.round(origin.y + tile.clipY * ratio),
      context.canvas.width,
      context.canvas.height,
    );
    context.clip();
    paintDisplayList(painter, list, ratio, at);
    context.restore();
  });
  // Text clips can span a merged range beyond its tile. Composite it after all tile clears and backgrounds.
  if (text && textContext)
    frame.tiles.forEach((tile) => {
      textContext.reset();
      paintDisplayList(
        textContext as unknown as CanvasRenderingContext2D,
        {
          ...tile.list,
          width: frame.viewport.width - tile.x,
          height: frame.viewport.height - tile.y,
          commands: tile.list.commands.filter((command) => command.op === "text"),
        },
        ratio,
        { x: origin.x + tile.x * ratio, y: origin.y + tile.y * ratio },
      );
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.beginPath();
      context.rect(
        Math.round(origin.x + tile.clipX * ratio),
        Math.round(origin.y + tile.clipY * ratio),
        context.canvas.width,
        context.canvas.height,
      );
      context.clip();
      context.drawImage(text, 0, 0);
      context.restore();
    });
}

/**
 * A frame split into `split` tiles a side, each under the engine's cap. A tile past the first along an axis asks for
 * the frozen panes too, as every viewport has them, so the cells past them start just before its seam.
 */
function tiled(
  workbook: WorkbookHandle,
  viewport: SheetViewport,
  panes: { readonly width: number; readonly height: number },
  grid: GridMeta,
  split: number,
): Frame | undefined {
  const columns = segments(viewport.width, panes.width, split);
  const rows = segments(viewport.height, panes.height, split);
  const tiles: Tile[] = [];

  const complete = rows.every((row) =>
    columns.every((column) => {
      const x = column.start === 0 ? 0 : column.start - seamOverlap - panes.width;
      const y = row.start === 0 ? 0 : row.start - seamOverlap - panes.height;
      // A tile but the last along an axis reaches past its end, which the next tile paints over.
      const right = column.end === viewport.width ? column.end : column.end + seamOverlap;
      const bottom = row.end === viewport.height ? row.end : row.end + seamOverlap;

      const list = untruncated(workbook, {
        x: viewport.x + x,
        y: viewport.y + y,
        width: right - x,
        height: bottom - y,
      });

      if (list) tiles.push({ list, x, y, clipX: column.start, clipY: row.start });

      return !!list;
    }),
  );

  if (complete) {
    const hyperlinks = tiles.flatMap((tile) => tile.list.hyperlinks ?? []);

    return {
      list: { width: viewport.width, height: viewport.height, commands: [], grid, hyperlinks },
      tiles,
      viewport,
    };
  }

  if (split >= maxSplit) return undefined;

  return tiled(workbook, viewport, panes, grid, split + 1);
}

/** A viewport's display list, or undefined where the engine refuses it or cuts it short at its cell limit. */
function untruncated(workbook: WorkbookHandle, viewport: SheetViewport) {
  const list = attempt(() => workbook.displayList(viewport));

  return list?.truncated ? undefined : list;
}

/** Even spans of a side, the first holding the frozen panes whole; a seam inside them is dropped. */
function segments(size: number, panes: number, split: number) {
  const starts = Array.from({ length: split }, (_, part) =>
    Math.round((part * size) / split),
  ).filter((start, part) => part === 0 || (start >= panes + seamOverlap && start < size));

  return starts.map((start, part) => ({ start, end: starts[part + 1] ?? size }));
}
