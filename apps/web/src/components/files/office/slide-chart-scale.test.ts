import JSZip from "jszip";
import { describe, expect, it } from "vite-plus/test";
import type { SlideDisplayList } from "@betteroffice/pptx";
import {
  applyChartAxisScales,
  extractSlideAxisScales,
  extractSlideChartMetadata,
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

  it("drops only confirmed duplicate category-axis titles from un-titled charts and keeps titled chart/legend pairs intact", async () => {
    const zip = new JSZip();
    zip.file(
      "ppt/presentation.xml",
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>`,
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/slides/_rels/slide1.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="../charts/chart1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/slides/_rels/slide2.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="../charts/chart2.xml"/></Relationships>`,
    );
    // Slide 1 chart has NO explicit chart <c:title> and DOES have <c:catAx><c:title> with numeric entity
    zip.file(
      "ppt/charts/chart1.xml",
      `<c:chartSpace><c:chart><c:plotArea><c:catAx><c:title><c:tx><c:rich><a:p><a:r><a:t>R&#38;D Month (2026)</a:t></a:r></a:p></c:rich></c:tx></c:title></c:catAx></c:plotArea></c:chart></c:chartSpace>`,
    );
    // Slide 2 chart HAS an explicit chart <c:title> ("Revenue") and a matching bottom legend ("Revenue")
    zip.file(
      "ppt/charts/chart2.xml",
      `<c:chartSpace><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Revenue</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:catAx/></c:plotArea></c:chart></c:chartSpace>`,
    );

    const bytes = await zip.generateAsync({ type: "uint8array" });
    const meta = await extractSlideChartMetadata(bytes);
    expect(meta.duplicateAxisTitles.get(0)).toEqual(["R&D Month (2026)"]);
    expect(meta.duplicateAxisTitles.get(1)).toBeUndefined();

    const makeList = (topText: string, bottomText: string) =>
      ({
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
              tickBox(topText, 240, 100, 32),
              tickBox(bottomText, 240, 100, 320),
              tickBox("Revenue ($k)", 20, 90, 180),
            ],
          },
        ],
      }) as unknown as SlideDisplayList;

    // Slide 1: confirmed un-titled category-axis duplicate IS dropped
    const cleaned1 = applyChartAxisScales(
      makeList("R&D Month (2026)", "R&D Month (2026)"),
      undefined,
      undefined,
      meta.duplicateAxisTitles.get(0),
    );
    const chart1 = cleaned1.primitives[0] as unknown as {
      primitives: Array<{ lines: [{ baseline: number; runs: [{ text: string }] }] }>;
    };
    expect(chart1.primitives.map((tb) => [tb.lines[0].runs[0].text, tb.lines[0].baseline])).toEqual(
      [
        ["R&D Month (2026)", 320],
        ["Revenue ($k)", 180],
      ],
    );

    // Slide 2: legitimate chart title "Revenue" + legend "Revenue" are BOTH preserved
    const cleaned2 = applyChartAxisScales(
      makeList("Revenue", "Revenue"),
      undefined,
      undefined,
      meta.duplicateAxisTitles.get(1),
    );
    const chart2 = cleaned2.primitives[0] as unknown as {
      primitives: Array<{ lines: [{ baseline: number; runs: [{ text: string }] }] }>;
    };
    expect(chart2.primitives.map((tb) => [tb.lines[0].runs[0].text, tb.lines[0].baseline])).toEqual(
      [
        ["Revenue", 32],
        ["Revenue", 320],
        ["Revenue ($k)", 180],
      ],
    );
  });

  it("strips <a:noFill/> waterfall base bars and 1px zero-value slivers while preserving real bars and legend swatches", async () => {
    const zip = new JSZip();
    zip.file(
      "ppt/presentation.xml",
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/slides/slide1.xml",
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart r:id="rId1"/></p:sld>`,
    );
    zip.file(
      "ppt/slides/_rels/slide1.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="../charts/chart1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/charts/chart1.xml",
      `<c:chartSpace><c:chart><c:plotArea><c:barChart><c:barDir val="col"/>
        <c:ser><c:idx val="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>0</c:v></c:pt><c:pt idx="1"><c:v>241.01</c:v></c:pt>
            <c:pt idx="2"><c:v>241.01</c:v></c:pt><c:pt idx="3"><c:v>0</c:v></c:pt>
          </c:numCache></c:numRef></c:val></c:ser>
        <c:ser><c:idx val="1"/><c:spPr><a:solidFill><a:srgbClr val="193547"/></a:solidFill></c:spPr>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>244.34</c:v></c:pt><c:pt idx="1"><c:v>0</c:v></c:pt>
            <c:pt idx="2"><c:v>0</c:v></c:pt><c:pt idx="3"><c:v>245.27</c:v></c:pt>
          </c:numCache></c:numRef></c:val></c:ser>
        <c:ser><c:idx val="2"/><c:spPr><a:solidFill><a:srgbClr val="A64C42"/></a:solidFill></c:spPr>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>0</c:v></c:pt><c:pt idx="1"><c:v>3.33</c:v></c:pt>
            <c:pt idx="2"><c:v>0</c:v></c:pt><c:pt idx="3"><c:v>0</c:v></c:pt>
          </c:numCache></c:numRef></c:val></c:ser>
        <c:ser><c:idx val="3"/><c:spPr><a:solidFill><a:srgbClr val="24766D"/></a:solidFill></c:spPr>
          <c:val><c:numRef><c:numCache><c:ptCount val="4"/>
            <c:pt idx="0"><c:v>0</c:v></c:pt><c:pt idx="1"><c:v>0</c:v></c:pt>
            <c:pt idx="2"><c:v>4.26</c:v></c:pt><c:pt idx="3"><c:v>0</c:v></c:pt>
          </c:numCache></c:numRef></c:val></c:ser>
      </c:barChart></c:plotArea></c:chart></c:chartSpace>`,
    );

    const meta = await extractSlideChartMetadata(await zip.generateAsync({ type: "uint8array" }));
    const bar = (x: number, y: number, h: number, color: string) => ({
      kind: "shape" as const,
      geometry: "rect",
      x,
      y,
      w: 83.2,
      h,
      fill: { kind: "solid", color },
    });
    const list = {
      width: 960,
      height: 540,
      primitives: [
        {
          kind: "chart",
          x: 61,
          y: 273,
          w: 624,
          h: 336,
          primitives: [
            // Category 0: Budget (only Series 1 real)
            bar(149, 567, 1, "#4F81BD"),
            bar(149, 391, 176.1, "#193547"),
            bar(149, 391, 1, "#A64C42"),
            bar(149, 391, 1, "#24766D"),
            // Category 1: Volume (Series 0 is <a:noFill/> spacer painted blue; Series 2 real)
            bar(286, 483, 83.6, "#4F81BD"),
            bar(286, 483, 1, "#193547"),
            bar(286, 391, 92.5, "#A64C42"),
            bar(286, 391, 1, "#24766D"),
            // Category 2: Price (Series 0 is <a:noFill/> spacer painted blue; Series 3 real)
            bar(423, 483, 83.6, "#4F81BD"),
            bar(423, 483, 1, "#193547"),
            bar(423, 483, 1, "#A64C42"),
            bar(423, 365, 118.3, "#24766D"),
            // Category 3: Actual (only Series 1 real)
            bar(561, 567, 1, "#4F81BD"),
            bar(561, 365, 201.9, "#193547"),
            bar(561, 365, 1, "#A64C42"),
            bar(561, 365, 1, "#24766D"),
            // Trailing legend swatch preserved
            {
              kind: "shape",
              geometry: "rect",
              x: 600,
              y: 10,
              w: 8.5,
              h: 8.5,
              fill: { kind: "solid", color: "#193547" },
            },
          ],
        },
      ],
    } as unknown as SlideDisplayList;

    const cleaned = applyChartAxisScales(
      list,
      undefined,
      undefined,
      undefined,
      meta.barCharts.get(0),
    );
    const shapes = (
      cleaned.primitives[0] as unknown as {
        primitives: Array<{ w: number; h: number; fill?: { color: string } }>;
      }
    ).primitives;
    expect(shapes.map((s) => [s.fill?.color, s.h])).toEqual([
      ["#193547", 176.1],
      ["#A64C42", 92.5],
      ["#24766D", 118.3],
      ["#193547", 201.9],
      ["#193547", 8.5],
    ]);
  });

  it("honors point-level <c:dPt> fill and line overrides before applying series-level noFill defaults", async () => {
    const zip = new JSZip();
    zip.file(
      "ppt/presentation.xml",
      `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
    );
    zip.file(
      "ppt/_rels/presentation.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/slides/slide1.xml",
      `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart r:id="rId1"/></p:sld>`,
    );
    zip.file(
      "ppt/slides/_rels/slide1.xml.rels",
      `<Relationships><Relationship Id="rId1" Target="../charts/chart1.xml"/></Relationships>`,
    );
    zip.file(
      "ppt/charts/chart1.xml",
      `<c:chartSpace><c:chart><c:plotArea><c:barChart><c:barDir val="col"/>
        <c:ser>
          <c:idx val="0"/>
          <c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>
          <c:dPt><c:idx val="0"/><c:spPr><a:solidFill><a:srgbClr val="CC0000"/></a:solidFill></c:spPr></c:dPt>
          <c:dPt><c:idx val="1"/><c:spPr><a:ln w="12700"><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:ln></c:spPr></c:dPt>
          <c:val><c:numRef><c:numCache><c:ptCount val="3"/>
            <c:pt idx="0"><c:v>42</c:v></c:pt>
            <c:pt idx="1"><c:v>28</c:v></c:pt>
            <c:pt idx="2"><c:v>15</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
        <c:ser>
          <c:idx val="1"/>
          <c:spPr><a:solidFill><a:srgbClr val="193547"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></c:spPr>
          <c:dPt><c:idx val="0"/><c:spPr><a:noFill/></c:spPr></c:dPt>
          <c:dPt><c:idx val="1"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:dPt>
          <c:val><c:numRef><c:numCache><c:ptCount val="3"/>
            <c:pt idx="0"><c:v>30</c:v></c:pt>
            <c:pt idx="1"><c:v>20</c:v></c:pt>
            <c:pt idx="2"><c:v>10</c:v></c:pt>
          </c:numCache></c:numRef></c:val>
        </c:ser>
      </c:barChart></c:plotArea></c:chart></c:chartSpace>`,
    );

    const meta = await extractSlideChartMetadata(await zip.generateAsync({ type: "uint8array" }));
    const bar = (
      x: number,
      h: number,
      color: string,
      stroke?: { color: string; width: number },
    ) => ({
      kind: "shape" as const,
      geometry: "rect",
      x,
      y: 300 - h,
      w: 50,
      h,
      fill: { kind: "solid", color },
      ...(stroke ? { stroke } : {}),
    });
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
            // Category 0: s0 has explicit solid red override (KEEP fill); s1 has point noFill only (CLEAR fill, KEEP inherited stroke)
            bar(100, 120, "#CC0000"),
            bar(100, 90, "#193547", { color: "#000000", width: 1 }),
            // Category 1: s0 has explicit outline override (CLEAR fill, KEEP stroke); s1 has point noFill + noLine (DROP)
            bar(200, 80, "#4F81BD", { color: "#112233", width: 1 }),
            bar(200, 60, "#193547", { color: "#000000", width: 1 }),
            // Category 2: s0 inherits series noFill + noLine (DROP); s1 inherits series fill + stroke (KEEP both)
            bar(300, 45, "#4F81BD"),
            bar(300, 30, "#193547", { color: "#000000", width: 1 }),
          ],
        },
      ],
    } as unknown as SlideDisplayList;

    const cleaned = applyChartAxisScales(
      list,
      undefined,
      undefined,
      undefined,
      meta.barCharts.get(0),
    );
    const shapes = (
      cleaned.primitives[0] as unknown as {
        primitives: Array<{
          x: number;
          h: number;
          fill?: { color: string };
          stroke?: { color: string; width: number };
        }>;
      }
    ).primitives;
    expect(shapes.map((s) => [s.x, s.h, s.fill?.color ?? null, s.stroke?.color ?? null])).toEqual([
      [100, 120, "#CC0000", null],
      [100, 90, null, "#000000"],
      [200, 80, null, "#112233"],
      [300, 30, "#193547", "#000000"],
    ]);
  });
});
