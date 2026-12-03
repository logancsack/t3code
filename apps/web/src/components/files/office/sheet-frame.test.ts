import { describe, expect, it } from "vite-plus/test";
import { expandMergedCells, type Frame } from "./sheet-frame";

describe("expandMergedCells", () => {
  it("expands anchor fillRect and text clip/wrap across merged columns and drops internal gridlines", () => {
    const frame: Frame = {
      viewport: { x: 0, y: 0, width: 700, height: 100 },
      list: {
        width: 700,
        height: 100,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colOffsets: [0, 173, 311, 449, 587, 732],
          rowOffsets: [0, 30, 64],
        },
      },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 700,
            height: 100,
            grid: {
              startRow: 0,
              startCol: 0,
              colOffsets: [0, 173, 311, 449, 587, 732],
              rowOffsets: [0, 30, 64],
            },
            commands: [
              { op: "fillRect", x: 0, y: 0, w: 173, h: 30, color: "#17354a" },
              { op: "fillRect", x: 173, y: 0, w: 138, h: 30, color: "#ffffff" },
              { op: "line", x1: 173, y1: 0, x2: 173, y2: 30, color: "#d4d4d4", width: 1 },
              {
                op: "text",
                x: 2,
                y: 18,
                text: "CEDAR SERVICES | H1 2026",
                fontSize: 12,
                color: "#ffffff",
                clip: { x: 0, y: 0, w: 173, h: 30 },
              },
              {
                op: "text",
                x: 2,
                y: 48,
                text: "CONSOLIDATED P&L | January–June | Fictional services business",
                fontSize: 10,
                color: "#64748b",
                clip: { x: 0, y: 30, w: 173, h: 34 },
                wrap: { width: 169, lineHeight: 16, valign: "center" },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    };

    const expanded = expandMergedCells(frame, [
      { top: 0, left: 0, bottom: 0, right: 4 },
      { top: 1, left: 0, bottom: 1, right: 4 },
    ]);
    const cmds = expanded.tiles[0]!.list.commands;
    const fill = cmds.find((c) => c.op === "fillRect") as { w: number; h: number };
    expect(fill.w).toBe(732);
    expect(cmds.filter((c) => c.op === "fillRect")).toHaveLength(1);
    expect(cmds.filter((c) => c.op === "line")).toHaveLength(0);
    const texts = cmds.filter((c) => c.op === "text") as Array<{
      clip: { w: number };
      wrap?: { width: number };
    }>;
    expect(texts[0]!.clip.w).toBe(732);
    expect(texts[1]!.clip.w).toBe(732);
    expect(texts[1]!.wrap?.width).toBe(728);
  });

  it("splits long vertical frozen-pane dividers around merged banner ranges that cross them", () => {
    const frame: Frame = {
      viewport: { x: 0, y: 0, width: 700, height: 220 },
      list: {
        width: 700,
        height: 220,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colOffsets: [0, 173, 311, 449],
          rowOffsets: [0, 30, 64, 96, 128],
        },
      },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 700,
            height: 220,
            grid: {
              startRow: 0,
              startCol: 0,
              colOffsets: [0, 173, 311, 449],
              rowOffsets: [0, 30, 64, 96, 128],
            },
            commands: [
              // Frozen column-A divider running the full sheet height through merged rows 0..1
              { op: "line", x1: 173, y1: 0, x2: 173, y2: 220, color: "#999999", width: 1.5 },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    };

    const expanded = expandMergedCells(frame, [
      { top: 0, left: 0, bottom: 0, right: 2 },
      { top: 1, left: 0, bottom: 1, right: 2 },
    ]);
    const lines = expanded.tiles[0]!.list.commands.filter((c) => c.op === "line") as Array<{
      y1: number;
      y2: number;
    }>;
    expect(lines).toHaveLength(1);
    expect(lines[0]!.y1).toBe(64);
    expect(lines[0]!.y2).toBe(220);
  });

  it("uses true fullW on narrow phone viewports so merged notes don't force clipped multi-line wraps, and splits cleanly across frozen columns when scrolled", () => {
    const baseFrame = (scrollX: number): Frame => ({
      viewport: { x: scrollX, y: 0, width: 390, height: 120 },
      list: {
        width: 390,
        height: 120,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colIndices: scrollX > 0 ? [0, 2, 3] : [0, 1],
          colOffsets: scrollX > 0 ? [0, 220, 340, 460] : [0, 220, 390],
          rowOffsets: [0, 30],
        },
      },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 390,
            height: 120,
            grid: {
              startRow: 0,
              startCol: 0,
              colIndices: scrollX > 0 ? [0, 2, 3] : [0, 1],
              colOffsets: scrollX > 0 ? [0, 220, 340, 460] : [0, 220, 390],
              rowOffsets: [0, 30],
            },
            commands: [
              { op: "fillRect", x: 0, y: 0, w: 220, h: 30, color: "#f8fafc" },
              {
                op: "text",
                x: 2,
                y: 22,
                text: "All H1 figures reconcile across Summary, Monthly P&L, and Segment P&L.",
                fontSize: 10,
                color: "#334155",
                clip: { x: 0, y: 0, w: 220, h: 30 },
                wrap: { width: 216, lineHeight: 15, valign: "bottom" },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    });

    // Unscrolled 390px viewport: visible tile only spans 390px, but full A:F merge is 809px.
    const unscrolled = expandMergedCells(
      baseFrame(0),
      [{ top: 0, left: 0, bottom: 0, right: 5, fullW: 809, fullH: 30 }],
      { rows: 0, cols: 1 },
    );
    const cmds0 = unscrolled.tiles[0]!.list.commands;
    const fill0 = cmds0.find((c) => c.op === "fillRect") as { w: number };
    expect(fill0.w).toBe(390);
    const text0 = cmds0.find((c) => c.op === "text") as {
      clip: { w: number };
      wrap: { width: number };
    };
    expect(text0.wrap.width).toBe(805);
    expect(text0.clip.w).toBe(809);

    // Horizontally scrolled past frozen col A: emits left frozen slice + shifted scrolled slice.
    const scrolled = expandMergedCells(
      baseFrame(160),
      [{ top: 0, left: 0, bottom: 0, right: 5, fullW: 809, fullH: 30 }],
      { rows: 0, cols: 1 },
    );
    const texts1 = scrolled.tiles[0]!.list.commands.filter((c) => c.op === "text") as Array<{
      x: number;
      clip: { x: number; w: number };
      wrap: { width: number };
    }>;
    expect(texts1).toHaveLength(2);
    expect(texts1[0]!.x).toBe(2);
    expect(texts1[0]!.clip).toEqual({ x: 0, y: 0, w: 220, h: 30 });
    expect(texts1[1]!.x).toBe(-158);
    expect(texts1[1]!.clip.x).toBe(220);
    expect(texts1[1]!.wrap.width).toBe(805);
  });
});
