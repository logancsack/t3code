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
});
