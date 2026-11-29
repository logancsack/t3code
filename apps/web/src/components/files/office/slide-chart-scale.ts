import JSZip from "jszip";
import type { SlideDisplayList, SlidePrimitive } from "@betteroffice/pptx";

export type AxisScaleSpec = {
  readonly divisor: number;
  readonly decimals: number;
};

const XML_ENTITY: Record<string, string> = {
  "&quot;": '"',
  "&apos;": "'",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
};

function decodeXml(value: string): string {
  return value.replace(/&(?:quot|apos|amp|lt|gt);/g, (entity) => XML_ENTITY[entity] ?? entity);
}

/**
 * Parses an OOXML chart value-axis formatCode (e.g. `$0,"k"`, `$0.0,"k"`, `#,##0,,"M"`)
 * for trailing-comma scaling (each comma past the last digit divides displayed values by 1,000).
 */
export function parseAxisScale(formatCode: string): AxisScaleSpec | null {
  const positive = decodeXml(formatCode).split(";")[0] ?? "";
  // Strip quoted literal text only AFTER checking trailing commas before literals or suffixes.
  const match = /[0#](?:\.([0#]+))?(,+)(?=(?:\s*"[^"]*"|\s*[kKmMbB%$€£¥]|\s*$))/.exec(positive);
  if (!match) return null;
  const decimals = match[1]?.length ?? 0;
  const commas = match[2]?.length ?? 0;
  if (commas < 1 || commas > 3) return null;
  return { divisor: 1000 ** commas, decimals };
}

/**
 * Reads chart value-axis scaling rules per slide index (0-based) from a PPTX archive.
 * Used to correct `@betteroffice/pptx` axis ticks where trailing-comma formats (`$0,"k"`)
 * emit unscaled values with the suffix (`$300,000k` instead of `$300k`).
 */
export async function extractSlideAxisScales(
  bytes: Uint8Array,
): Promise<ReadonlyMap<number, readonly AxisScaleSpec[]>> {
  const result = new Map<number, AxisScaleSpec[]>();
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    return result;
  }

  const chartScales = new Map<string, AxisScaleSpec>();
  const chartNames = Object.keys(zip.files).filter((name) =>
    /^ppt\/charts\/chart\d+\.xml$/i.test(name),
  );
  for (const name of chartNames) {
    const file = zip.file(name);
    if (!file) continue;
    const xml = await file.async("string").catch(() => "");
    const valAxes = xml.match(/<c:valAx\b[\s\S]*?<\/c:valAx>/g) ?? [];
    for (const axis of valAxes) {
      const fmt = /<c:numFmt\b[^>]*\bformatCode="([^"]+)"/.exec(axis)?.[1];
      if (!fmt) continue;
      const spec = parseAxisScale(fmt);
      if (spec) {
        chartScales.set(name.toLowerCase(), spec);
        break;
      }
    }
  }
  if (chartScales.size === 0) return result;

  const relNames = Object.keys(zip.files).filter((name) =>
    /^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/i.test(name),
  );
  for (const relName of relNames) {
    const slideMatch = /slide(\d+)\.xml\.rels$/i.exec(relName);
    if (!slideMatch) continue;
    const slideIndex = Number(slideMatch[1]) - 1;
    const relFile = zip.file(relName);
    if (!relFile) continue;
    const xml = await relFile.async("string").catch(() => "");
    const specs: AxisScaleSpec[] = [];
    for (const targetMatch of xml.matchAll(/\bTarget="([^"]*charts\/chart\d+\.xml)"/gi)) {
      const resolved = `ppt/${targetMatch[1]!.replace(/^(\.\.\/)+/, "")}`.toLowerCase();
      const spec = chartScales.get(resolved);
      if (spec) specs.push(spec);
    }
    if (specs.length > 0) result.set(slideIndex, specs);
  }

  return result;
}

const UNSCALED_TICK = /^([+-]?\s*[$€£¥]?)\s*(\d{1,3}(?:,\d{3})+|\d{4,})(?:\.(\d+))?\s*([kKmMbB])$/;

function formatScaledValue(value: number, decimals: number): string {
  const fixed =
    decimals > 0
      ? value.toFixed(decimals)
      : Number.isInteger(value)
        ? String(value)
        : value.toFixed(1).replace(/\.0$/, "");
  const [whole, frac] = fixed.split(".");
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

export function scaleUnscaledAxisTick(text: string, spec: AxisScaleSpec): string | null {
  const match = UNSCALED_TICK.exec(text.trim());
  if (!match) return null;
  const [, prefix, intPart, fracPart, suffix] = match;
  const numeric = Number(`${intPart!.replaceAll(",", "")}${fracPart ? `.${fracPart}` : ""}`);
  if (!Number.isFinite(numeric) || Math.abs(numeric) < spec.divisor) return null;
  const scaled = numeric / spec.divisor;
  return `${prefix ?? ""}${formatScaledValue(scaled, spec.decimals)}${suffix ?? ""}`;
}

/**
 * Rewrites unscaled chart axis ticks (`$300,000k` -> `$300k`) in a slide's display list
 * when the slide's chart XML specifies trailing-comma scaling (`$0,"k"`).
 */
export function applyChartAxisScales(
  list: SlideDisplayList,
  specs: readonly AxisScaleSpec[] | undefined,
  measure?: (text: string, font: string) => number,
): SlideDisplayList {
  if (!specs || specs.length === 0) return list;
  let chartIdx = 0;

  const rewrite = (primitive: SlidePrimitive): SlidePrimitive => {
    if (primitive.kind === "table") {
      return { ...primitive, primitives: primitive.primitives.map(rewrite) };
    }
    if (primitive.kind !== "chart") return primitive;
    const spec = specs[chartIdx] ?? specs[0];
    chartIdx++;
    if (!spec) return primitive;

    return {
      ...primitive,
      primitives: primitive.primitives.map((child) => {
        if (child.kind !== "textBox" || child.lines.length !== 1) return child;
        const line = child.lines[0]!;
        if (line.runs.length !== 1) return child;
        const run = line.runs[0]!;
        const nextText = scaleUnscaledAxisTick(run.text, spec);
        if (!nextText) return child;
        const italic = run.italic ? "italic " : "";
        const bold = run.bold ? "bold " : "";
        const family = run.fontFamily.includes(" ")
          ? JSON.stringify(run.fontFamily)
          : run.fontFamily;
        const measured = measure?.(nextText, `${italic}${bold}${run.fontSizePx}px ${family}`);
        const nextWidth =
          measured && Number.isFinite(measured) && measured > 0
            ? measured
            : run.width * (nextText.length / Math.max(1, run.text.length));
        const rightEdge = run.x + run.width;
        const nextX = Math.max(run.x, rightEdge - nextWidth);
        return {
          ...child,
          lines: [
            {
              ...line,
              runs: [
                {
                  ...run,
                  text: nextText,
                  x: nextX,
                  width: nextWidth,
                  glyphs: [],
                },
              ],
            },
          ],
        };
      }),
    };
  };

  return { ...list, primitives: list.primitives.map(rewrite) };
}
