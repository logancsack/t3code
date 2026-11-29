import JSZip from "jszip";
import { describe, expect, it } from "vite-plus/test";
import type { SlideDisplayList } from "@betteroffice/pptx";
import {
  applyChartAxisScales,
  extractSlideAxisScales,
  parseAxisScale,
  scaleUnscaledAxisTick,
} from "./slide-chart-scale";

function tickBox(text: string, x: number, width: number, baseline: number) {
  return {
    kind: "textBox",
    x,
    y: baseline - 14,
    w: width,
    h: 20,
    overflow: false,
    storyId: "s1",
    lines: [
      {
        x,
        y: baseline - 14,
        width,
        height: 20,
        baseline,
        start: 0,
        end: text.length,
        caretStops: [],
        runs: [
          {
            text,
            x,
            width,
            fontSizePx: 14,
            fontFamily: "Carlito",
            color: "#333",
            bold: false,
            italic: false,
            underline: false,
            start: 0,
            end: text.length,
            glyphs: [{ cluster: 0, x, advance: 9 }],
          },
        ],
      },
    ],
  };
}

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

  it("rewrites only aligned value-axis ticks and leaves already-scaled >=1,000k data labels untouched", () => {
    const list = {
      width: 960,
      height: 540,
      primitives: [
        {
          kind: "chart",
          x: 0,
          y: 0,
          w: 600,
          h: 350,
          primitives: [
            // Aligned left Y-axis ticks sharing rightEdge = 196
            tickBox("$300,000k", 112, 84, 120),
            tickBox("$150,000k", 112, 84, 210),
            tickBox("$0k", 167, 29, 300),
            // Already-scaled data labels sitting over bars (different X/Y)
            tickBox("$1,200k", 280, 62, 160),
            tickBox("$194.7k", 380, 62, 230),
          ],
        },
      ],
    } as unknown as SlideDisplayList;

    const scaled = applyChartAxisScales(list, [{ divisor: 1000, decimals: 0 }], () => 42);
    const chart = scaled.primitives[0] as unknown as {
      kind: "chart";
      primitives: Array<{
        lines: [{ runs: [{ text: string; x: number; width: number; glyphs: unknown[] }] }];
      }>;
    };
    const texts = chart.primitives.map((tb) => tb.lines[0].runs[0].text);
    expect(texts).toEqual(["$300k", "$150k", "$0k", "$1,200k", "$194.7k"]);
    expect(chart.primitives[0]!.lines[0].runs[0].glyphs).toEqual([]);
    expect(chart.primitives[0]!.lines[0].runs[0].x).toBe(154); // right-aligned to 112 + 84 - 42
    // Data label `$1,200k` kept intact with its original glyphs.
    expect(chart.primitives[3]!.lines[0].runs[0].glyphs).toHaveLength(1);
  });

  it("resolves slide indexes from presentation.xml order rather than slideN.xml numbering", async () => {
    const zip = new JSZip();
    zip.file(
      "ppt/presentation.xml",
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId7"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Target="slides/slide7.xml"/><Relationship Id="rId1" Target="slides/slide1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/slides/_rels/slide7.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="../charts/chart1.xml"/></Relationships>`,
    );
    // Orphaned deleted slide2.xml must not collide with presentation index 1
    zip.file(
      "ppt/slides/_rels/slide2.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="../charts/chart1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/charts/chart1.xml",
      `<c:chartSpace><c:chart><c:plotArea><c:valAx><c:numFmt formatCode="$0,&quot;k&quot;"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`,
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const scales = await extractSlideAxisScales(bytes);
    expect(scales.get(0)).toEqual([{ divisor: 1000, decimals: 0 }]);
    expect(scales.get(1)).toBeUndefined();
    expect(scales.get(6)).toBeUndefined();
  });

  it("drops spurious duplicate top category-axis titles while keeping distinct chart titles intact", () => {
    const list = {
      width: 960,
      height: 540,
      primitives: [
        {
          kind: "chart",
          x: 0,
          y: 0,
          w: 600,
          h: 350,
          primitives: [
            tickBox("Month (2026)", 240, 100, 32),
            tickBox("Month (2026)", 240, 100, 320),
            tickBox("Revenue ($k)", 20, 90, 180),
          ],
        },
      ],
    } as unknown as SlideDisplayList;

    const cleaned = applyChartAxisScales(list, undefined);
    const chart = cleaned.primitives[0] as unknown as {
      primitives: Array<{ lines: [{ baseline: number; runs: [{ text: string }] }] }>;
    };
    expect(chart.primitives.map((tb) => [tb.lines[0].runs[0].text, tb.lines[0].baseline])).toEqual([
      ["Month (2026)", 320],
      ["Revenue ($k)", 180],
    ]);
  });
});
