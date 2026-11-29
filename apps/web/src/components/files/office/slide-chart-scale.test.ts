import { describe, expect, it } from "vite-plus/test";
import type { SlideDisplayList } from "@betteroffice/pptx";
import { applyChartAxisScales, parseAxisScale, scaleUnscaledAxisTick } from "./slide-chart-scale";

describe("slide-chart-scale", () => {
  it("parses Excel/OOXML trailing-comma thousands and millions format codes", () => {
    expect(parseAxisScale("$0,&quot;k&quot;")).toEqual({ divisor: 1000, decimals: 0 });
    expect(parseAxisScale('$0.0,"k"')).toEqual({ divisor: 1000, decimals: 1 });
    expect(parseAxisScale('#,##0,,"M"')).toEqual({ divisor: 1_000_000, decimals: 0 });
    expect(parseAxisScale("$#,##0")).toBeNull();
  });

  it("scales unscaled axis tick labels without double-scaling already scaled data labels", () => {
    const thousands = { divisor: 1000, decimals: 0 };
    expect(scaleUnscaledAxisTick("$300,000k", thousands)).toBe("$300k");
    expect(scaleUnscaledAxisTick("$75,000k", thousands)).toBe("$75k");
    expect(scaleUnscaledAxisTick("$80,000k", thousands)).toBe("$80k");
    expect(scaleUnscaledAxisTick("$0k", thousands)).toBeNull();
    expect(scaleUnscaledAxisTick("$194.7k", thousands)).toBeNull();
  });

  it("rewrites unscaled chart ticks in a slide display list and clears stale glyphs", () => {
    const list = {
      width: 960,
      height: 540,
      primitives: [
        {
          kind: "chart",
          x: 0,
          y: 0,
          w: 400,
          h: 300,
          primitives: [
            {
              kind: "textBox",
              x: 112,
              y: 352,
              w: 84,
              h: 20,
              overflow: false,
              storyId: "s1",
              lines: [
                {
                  y: 352,
                  height: 20,
                  baseline: 366,
                  caretStops: [],
                  runs: [
                    {
                      text: "$300,000k",
                      x: 112,
                      width: 84,
                      fontSizePx: 14,
                      fontFamily: "Carlito",
                      color: "#333",
                      bold: false,
                      italic: false,
                      underline: false,
                      start: 0,
                      end: 9,
                      glyphs: [{ cluster: 0, x: 112, advance: 9 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as SlideDisplayList;

    const scaled = applyChartAxisScales(list, [{ divisor: 1000, decimals: 0 }], () => 42);
    const chart = scaled.primitives[0] as { kind: "chart"; primitives: unknown[] };
    const tb = chart.primitives[0] as {
      lines: [{ runs: [{ text: string; x: number; width: number; glyphs: unknown[] }] }];
    };
    const run = tb.lines[0].runs[0];
    expect(run.text).toBe("$300k");
    expect(run.glyphs).toEqual([]);
    expect(run.x).toBe(154); // right-aligned to 112 + 84 - 42
  });
});
