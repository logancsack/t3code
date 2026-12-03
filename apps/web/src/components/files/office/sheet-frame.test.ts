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
      clip: { x: number; y: number; w: number; h: number };
      wrap: { width: number };
    }>;
    // Cross-freeze merged text scrolls once continuously rather than splicing frozen and scrolled slices.
    expect(texts1).toHaveLength(1);
    expect(texts1[0]!.x).toBe(-158);
    expect(texts1[0]!.clip).toEqual({ x: 0, y: 0, w: 649, h: 30 });
    expect(texts1[0]!.wrap.width).toBe(805);
  });

  it("expands merged banners and wrapped notes across 2+ frozen columns (freeze='C5' / 'D5') without clobbering canvas clears or scrolled non-frozen merges", () => {
    // Mirrors real `@betteroffice/xlsx` output on a sheet with 2 frozen columns (A:B = 304px)
    // and merged ranges A1:F1 (926px) + A2:F2 (926px): the engine pre-expands anchor commands
    // to the frozen pane width (304px), wider than single-column w0 (131px).
    const twoFrozenDesktop: Frame = {
      viewport: { x: 0, y: 0, width: 1200, height: 700 },
      list: {
        width: 1200,
        height: 700,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colOffsets: [0, 131, 304, 463, 622, 781, 926, 990],
          rowOffsets: [0, 40, 78],
        },
      },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 1200,
            height: 700,
            grid: {
              startRow: 0,
              startCol: 0,
              colOffsets: [0, 131, 304, 463, 622, 781, 926, 990],
              rowOffsets: [0, 40, 78],
            },
            commands: [
              { op: "fillRect", x: 0, y: 0, w: 1200, h: 700, color: "#ffffff" },
              { op: "fillRect", x: 0, y: 0, w: 304, h: 40, color: "#17324d" },
              { op: "fillRect", x: 304, y: 0, w: 159, h: 40, color: "#ffffff" },
              { op: "line", x1: 304, y1: 0, x2: 304, y2: 700, color: "#8a8a8a", width: 2 },
              {
                op: "text",
                x: 2,
                y: 33,
                text: "Consolidated P&L | Cedar Services",
                fontSize: 16,
                color: "#ffffff",
                clip: { x: 0, y: 0, w: 304, h: 40 },
              },
              {
                op: "text",
                x: 2,
                y: 63,
                text: "Jan–Jun 2026 | Raw variance = actual − budget. Margin variances in percentage points.",
                fontSize: 10,
                color: "#475569",
                clip: { x: 0, y: 40, w: 304, h: 38 },
                wrap: { width: 300, lineHeight: 16, valign: "center" },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    };

    const expandedDesktop = expandMergedCells(
      twoFrozenDesktop,
      [
        { top: 0, left: 0, bottom: 0, right: 5, fullW: 926, fullH: 40 },
        { top: 1, left: 0, bottom: 1, right: 5, fullW: 926, fullH: 38 },
      ],
      { rows: 4, cols: 2 },
    );
    const cmdsD = expandedDesktop.tiles[0]!.list.commands;
    const fillsD = cmdsD.filter((c) => c.op === "fillRect") as Array<{
      w: number;
      h: number;
      color: string;
    }>;
    // Canvas clear remains 1200×700; navy banner widens to full A:F (926px); white C1 cell dropped.
    expect(fillsD).toEqual([
      { op: "fillRect", x: 0, y: 0, w: 1200, h: 700, color: "#ffffff" },
      { op: "fillRect", x: 0, y: 0, w: 926, h: 40, color: "#17324d" },
    ]);
    const textsD = cmdsD.filter((c) => c.op === "text") as Array<{
      clip: { w: number };
      wrap?: { width: number };
    }>;
    expect(textsD[0]!.clip.w).toBe(926);
    expect(textsD[1]!.clip.w).toBe(926);
    expect(textsD[1]!.wrap?.width).toBe(922);
    const dividerD = cmdsD.filter((c) => c.op === "line") as Array<{ y1: number; y2: number }>;
    expect(dividerD).toHaveLength(1);
    expect(dividerD[0]!.y1).toBe(78);

    // 390px phone scrolled horizontally by 160px with 2 frozen columns (A:B = 304px).
    const twoFrozenScrolled: Frame = {
      viewport: { x: 160, y: 0, width: 390, height: 120 },
      list: {
        width: 390,
        height: 120,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colIndices: [0, 1, 3],
          colOffsets: [0, 131, 304, 462],
          rowOffsets: [0, 40],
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
              colIndices: [0, 1, 3],
              colOffsets: [0, 131, 304, 462],
              rowOffsets: [0, 40],
            },
            commands: [
              { op: "fillRect", x: 0, y: 0, w: 304, h: 40, color: "#17324d" },
              { op: "line", x1: 304, y1: 0, x2: 304, y2: 120, color: "#8a8a8a", width: 2 },
              {
                op: "text",
                x: 2,
                y: 33,
                text: "Consolidated P&L | Cedar Services",
                fontSize: 16,
                color: "#ffffff",
                clip: { x: 0, y: 0, w: 304, h: 40 },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    };
    const expandedScrolled = expandMergedCells(
      twoFrozenScrolled,
      [{ top: 0, left: 0, bottom: 0, right: 5, fullW: 926, fullH: 40 }],
      { rows: 4, cols: 2 },
    );
    const fillS = expandedScrolled.tiles[0]!.list.commands.find((c) => c.op === "fillRect") as {
      w: number;
    };
    expect(fillS.w).toBe(462);
    // While horizontally scrolled, the vertical frozen-pane divider breaks cleanly around the
    // cross-freeze merged banner (y=0..40) and stays intact across all non-merged data rows (y=40..120).
    const dividerS = expandedScrolled.tiles[0]!.list.commands.filter(
      (c) => c.op === "line",
    ) as Array<{
      y1: number;
      y2: number;
    }>;
    expect(dividerS).toEqual([
      { op: "line", x1: 304, y1: 40, x2: 304, y2: 120, color: "#8a8a8a", width: 2 },
    ]);
    const textsS = expandedScrolled.tiles[0]!.list.commands.filter(
      (c) => c.op === "text",
    ) as Array<{
      x: number;
      clip: { x: number; y: number; w: number; h: number };
    }>;
    expect(textsS).toHaveLength(1);
    expect(textsS[0]!.x).toBe(-158);
    expect(textsS[0]!.clip).toEqual({ x: 0, y: 0, w: 766, h: 40 });

    // 3 frozen columns (freeze='D5'): engine pre-expands anchor to w(A)+w(B)+w(C) = 360px.
    const threeFrozen: Frame = {
      viewport: { x: 0, y: 0, width: 900, height: 100 },
      list: {
        width: 900,
        height: 100,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colOffsets: [0, 120, 240, 360, 500, 640],
          rowOffsets: [0, 36],
        },
      },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 900,
            height: 100,
            grid: {
              startRow: 0,
              startCol: 0,
              colOffsets: [0, 120, 240, 360, 500, 640],
              rowOffsets: [0, 36],
            },
            commands: [
              { op: "fillRect", x: 0, y: 0, w: 360, h: 36, color: "#17324d" },
              {
                op: "text",
                x: 2,
                y: 24,
                text: "Three Frozen Columns Banner",
                fontSize: 14,
                color: "#ffffff",
                clip: { x: 0, y: 0, w: 360, h: 36 },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    };
    const expandedThree = expandMergedCells(
      threeFrozen,
      [{ top: 0, left: 0, bottom: 0, right: 4, fullW: 640, fullH: 36 }],
      { rows: 1, cols: 3 },
    );
    const fill3 = expandedThree.tiles[0]!.list.commands.find((c) => c.op === "fillRect") as {
      w: number;
    };
    const text3 = expandedThree.tiles[0]!.list.commands.find((c) => c.op === "text") as {
      clip: { w: number };
    };
    expect(fill3.w).toBe(640);
    expect(text3.clip.w).toBe(640);

    // Non-frozen merge D5:I5 partially scrolled left keeps exact remaining clip width (813px, not 849px).
    const nonFrozenScrolled: Frame = {
      viewport: { x: 160, y: 0, width: 1200, height: 240 },
      list: {
        width: 1200,
        height: 240,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colIndices: [0, 1, 3, 4, 5, 6, 7, 8, 9],
          colOffsets: [0, 131, 262, 364, 509, 654, 799, 944, 1075, 1140],
          rowOffsets: [0, 40, 80, 110, 148, 177],
        },
      },
      tiles: [
        {
          x: 0,
          y: 0,
          clipX: 0,
          clipY: 0,
          list: {
            width: 1200,
            height: 240,
            grid: {
              startRow: 0,
              startCol: 0,
              colIndices: [0, 1, 3, 4, 5, 6, 7, 8, 9],
              colOffsets: [0, 131, 262, 364, 509, 654, 799, 944, 1075, 1140],
              rowOffsets: [0, 40, 80, 110, 148, 177],
            },
            commands: [
              { op: "fillRect", x: 262, y: 148, w: 813, h: 29, color: "#f1f5f8" },
              {
                op: "text",
                x: 228,
                y: 166,
                text: "Same case assumptions apply to North and South.",
                fontSize: 10,
                color: "#334155",
                clip: { x: 262, y: 148, w: 813, h: 29 },
                wrap: { width: 845, lineHeight: 18, valign: "center" },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    };
    const expandedNonFrozen = expandMergedCells(
      nonFrozenScrolled,
      [{ top: 4, left: 3, bottom: 4, right: 8, fullW: 849, fullH: 29, anchorW: 138 }],
      { rows: 4, cols: 2 },
    );
    const fillNF = expandedNonFrozen.tiles[0]!.list.commands.find((c) => c.op === "fillRect") as {
      w: number;
    };
    const textNF = expandedNonFrozen.tiles[0]!.list.commands.find((c) => c.op === "text") as {
      clip: { w: number };
    };
    expect(fillNF.w).toBe(813);
    expect(textNF.clip.w).toBe(813);

    // Tiled horizontally scrolled frame: non-frozen merge whose tile only represents 300px of a
    // 700px merge keeps its full remaining width for paintFrame cross-tile text compositing.
    const tiledScrolled = (anchorVisibleW: number, textX: number): Frame => ({
      viewport: { x: 200, y: 0, width: 1200, height: 240 },
      list: {
        width: 1200,
        height: 240,
        commands: [],
        grid: {
          startRow: 0,
          startCol: 0,
          colIndices: [0, 1, 3, 4, 5],
          colOffsets: [0, 100, 200, 200 + anchorVisibleW, 400, 500],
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
            width: 500,
            height: 240,
            grid: {
              startRow: 0,
              startCol: 0,
              colIndices: [0, 1, 3, 4, 5],
              colOffsets: [0, 100, 200, 200 + anchorVisibleW, 400, 500],
              rowOffsets: [0, 30],
            },
            commands: [
              {
                op: "text",
                x: textX,
                y: 20,
                text: "Cross-tile merged note spanning beyond the first tile boundary.",
                fontSize: 10,
                color: "#334155",
                clip: { x: 200, y: 0, w: anchorVisibleW, h: 30 },
              },
            ] as Frame["list"]["commands"],
          },
        },
      ],
    });

    // Anchor column fully visible (100px): preserves full 700px cross-tile clip (not truncated to tile's 300px mw).
    const tiledFull = expandMergedCells(
      tiledScrolled(100, 202),
      [{ top: 0, left: 3, bottom: 0, right: 9, fullW: 700, fullH: 30, anchorW: 100 }],
      { rows: 0, cols: 2 },
    );
    expect((tiledFull.tiles[0]!.list.commands[0] as { clip: { w: number } }).clip.w).toBe(700);

    // Anchor column scrolled off by 40px (60px visible): preserves exact 660px remaining cross-tile clip.
    const tiledPartial = expandMergedCells(
      tiledScrolled(60, 162),
      [{ top: 0, left: 3, bottom: 0, right: 9, fullW: 700, fullH: 30, anchorW: 100 }],
      { rows: 0, cols: 2 },
    );
    expect((tiledPartial.tiles[0]!.list.commands[0] as { clip: { w: number } }).clip.w).toBe(660);
  });
});
