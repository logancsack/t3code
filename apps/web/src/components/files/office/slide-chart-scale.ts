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

function normalizePptTarget(target: string): string {
  const clean = target.replace(/^\/+/, "").replace(/^(\.\.\/)+/, "");
  return (clean.toLowerCase().startsWith("ppt/") ? clean : `ppt/${clean}`).toLowerCase();
}

/**
 * Resolves ordered slide part paths (`ppt/slides/slide7.xml` -> presentation index 0)
 * from `ppt/presentation.xml` and `ppt/_rels/presentation.xml.rels`, falling back to
 * filename numbering when presentation metadata is absent.
 */
async function resolveSlideOrder(zip: JSZip): Promise<Map<string, number>> {
  const order = new Map<string, number>();
  const presXml = await zip
    .file(/^ppt\/presentation\.xml$/i)[0]
    ?.async("string")
    .catch(() => "");
  const presRels = await zip
    .file(/^ppt\/_rels\/presentation\.xml\.rels$/i)[0]
    ?.async("string")
    .catch(() => "");

  if (presXml && presRels) {
    const relTargets = new Map<string, string>();
    for (const rel of presRels.matchAll(/<Relationship\b[^>]*>/gi)) {
      const tag = rel[0];
      const id = /\bId="([^"]+)"/i.exec(tag)?.[1];
      const target = /\bTarget="([^"]+)"/i.exec(tag)?.[1];
      if (id && target) relTargets.set(id, normalizePptTarget(target));
    }
    const sldIdLst = /<p:sldIdLst\b[\s\S]*?<\/p:sldIdLst>/i.exec(presXml)?.[0] ?? presXml;
    let index = 0;
    for (const sld of sldIdLst.matchAll(/<p:sldId\b[^>]*>/gi)) {
      const rId = /\br:id="([^"]+)"/i.exec(sld[0])?.[1];
      const target = rId ? relTargets.get(rId) : undefined;
      if (target) {
        order.set(target, index);
        index++;
      }
    }
  }

  if (order.size > 0) return order;

  // Fallback for minimal archives without presentation.xml
  for (const name of Object.keys(zip.files)) {
    const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name);
    if (match) order.set(name.toLowerCase(), Number(match[1]) - 1);
  }
  return order;
}

/**
 * Reads chart value-axis scaling rules per presentation slide index (0-based) from a PPTX archive.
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

  const slideOrder = await resolveSlideOrder(zip);
  const relNames = Object.keys(zip.files).filter((name) =>
    /^ppt\/slides\/_rels\/([^/]+\.xml)\.rels$/i.test(name),
  );
  for (const relName of relNames) {
    const slideFileMatch = /^ppt\/slides\/_rels\/([^/]+\.xml)\.rels$/i.exec(relName);
    if (!slideFileMatch) continue;
    const slidePart = `ppt/slides/${slideFileMatch[1]!.toLowerCase()}`;
    const slideIndex = slideOrder.get(slidePart);
    if (slideIndex === undefined) continue;
    const relFile = zip.file(relName);
    if (!relFile) continue;
    const xml = await relFile.async("string").catch(() => "");
    const specs: AxisScaleSpec[] = [];
    for (const targetMatch of xml.matchAll(/\bTarget="([^"]*charts\/chart\d+\.xml)"/gi)) {
      const resolved = normalizePptTarget(targetMatch[1]!);
      const spec = chartScales.get(resolved);
      if (spec) specs.push(spec);
    }
    if (specs.length > 0) result.set(slideIndex, specs);
  }

  return result;
}

const SUFFIXED_NUMBER = /^([+-]?\s*[$€£¥]?)\s*(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d+))?\s*([kKmMbB])$/;
const UNSCALED_TICK = /^([+-]?\s*[$€£¥]?)\s*(\d{1,3}(?:,\d{3})+|\d{4,})(?:\.(\d+))?\s*([kKmMbB])$/;

function parseSuffixedValue(text: string): { value: number; suffix: string } | null {
  const match = SUFFIXED_NUMBER.exec(text.trim());
  if (!match) return null;
  const [, prefix, intPart, fracPart, suffix] = match;
  const raw = Number(`${intPart!.replaceAll(",", "")}${fracPart ? `.${fracPart}` : ""}`);
  if (!Number.isFinite(raw)) return null;
  const negative = (prefix ?? "").trim().startsWith("-");
  return { value: negative ? -raw : raw, suffix: suffix!.toLowerCase() };
}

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

type TickCandidate = {
  readonly childIndex: number;
  readonly value: number;
  readonly suffix: string;
  readonly x: number;
  readonly right: number;
  readonly baselineY: number;
};

/**
 * Identifies chart textBoxes forming an aligned, uniformly stepped value-axis tick series
 * so already-scaled data labels (such as `$1,200k`) are never rewritten.
 */
function findValueAxisTickIndexes(
  primitives: readonly SlidePrimitive[],
  spec: AxisScaleSpec,
): Set<number> {
  const candidates: TickCandidate[] = [];
  for (let i = 0; i < primitives.length; i++) {
    const child = primitives[i];
    if (!child || child.kind !== "textBox" || child.lines.length !== 1) continue;
    const line = child.lines[0]!;
    if (line.runs.length !== 1) continue;
    const run = line.runs[0]!;
    const parsed = parseSuffixedValue(run.text);
    if (!parsed) continue;
    candidates.push({
      childIndex: i,
      value: parsed.value,
      suffix: parsed.suffix,
      x: run.x,
      right: run.x + run.width,
      baselineY: line.baseline,
    });
  }

  const axisIndexes = new Set<number>();
  const AXIS_TOLERANCE = 2.5;

  const collectAlignedGroups = (coord: (c: TickCandidate) => number) => {
    const groups: TickCandidate[][] = [];
    for (const cand of candidates) {
      const existing = groups.find(
        (g) =>
          g[0]!.suffix === cand.suffix && Math.abs(coord(g[0]!) - coord(cand)) <= AXIS_TOLERANCE,
      );
      if (existing) existing.push(cand);
      else groups.push([cand]);
    }
    for (const group of groups) {
      if (group.length < 2) continue;
      const sorted = [...group].sort((a, b) => a.value - b.value);
      const step = sorted[1]!.value - sorted[0]!.value;
      if (step <= 0) continue;
      let uniform = true;
      for (let k = 2; k < sorted.length; k++) {
        const diff = sorted[k]!.value - sorted[k - 1]!.value;
        if (Math.abs(diff - step) > Math.max(1, step * 0.02)) {
          uniform = false;
          break;
        }
      }
      if (!uniform) continue;
      if (!sorted.some((c) => Math.abs(c.value) >= spec.divisor)) continue;
      for (const c of sorted) axisIndexes.add(c.childIndex);
    }
  };

  collectAlignedGroups((c) => c.right);
  collectAlignedGroups((c) => c.x);
  collectAlignedGroups((c) => c.baselineY);

  return axisIndexes;
}

/**
 * Removes duplicated category-axis titles that `@betteroffice/pptx` paints twice
 * (once at the top as a fallback chart title and again under the x-axis).
 */
function dedupeChartAxisTitles(primitives: SlidePrimitive[]): SlidePrimitive[] {
  type LabelBox = { readonly idx: number; readonly text: string; readonly y: number };
  const boxes: LabelBox[] = [];
  for (let i = 0; i < primitives.length; i++) {
    const child = primitives[i];
    if (!child || child.kind !== "textBox" || child.lines.length !== 1) continue;
    const line = child.lines[0]!;
    if (line.runs.length !== 1) continue;
    const text = line.runs[0]!.text.trim();
    if (!text || text.length < 3 || /^[$€£¥+-]?\d/.test(text)) continue;
    boxes.push({ idx: i, text, y: line.baseline });
  }
  const drop = new Set<number>();
  const byText = new Map<string, LabelBox[]>();
  for (const box of boxes) {
    const list = byText.get(box.text) ?? [];
    list.push(box);
    byText.set(box.text, list);
  }
  for (const group of byText.values()) {
    if (group.length !== 2) continue;
    const [top, bottom] = [...group].sort((a, b) => a.y - b.y) as [LabelBox, LabelBox];
    // When the exact same non-numeric label appears once near the top of the chart and once far below it,
    // keep the lower axis title and drop the spurious top duplicate.
    if (bottom.y - top.y >= 40) drop.add(top.idx);
  }
  return drop.size === 0 ? primitives : primitives.filter((_, i) => !drop.has(i));
}

/**
 * Rewrites unscaled chart value-axis ticks (`$300,000k` -> `$300k`) in a slide's display list
 * when the slide's chart XML specifies trailing-comma scaling (`$0,"k"`), and drops duplicate chart titles.
 */
export function applyChartAxisScales(
  list: SlideDisplayList,
  specs: readonly AxisScaleSpec[] | undefined,
  measure?: (text: string, font: string) => number,
): SlideDisplayList {
  let chartIdx = 0;

  const rewrite = (primitive: SlidePrimitive): SlidePrimitive => {
    if (primitive.kind === "table") {
      return { ...primitive, primitives: primitive.primitives.map(rewrite) };
    }
    if (primitive.kind !== "chart") return primitive;
    const deduped = dedupeChartAxisTitles(primitive.primitives);
    const spec = specs && specs.length > 0 ? (specs[chartIdx] ?? specs[0]) : undefined;
    chartIdx++;
    if (!spec) {
      return deduped === primitive.primitives ? primitive : { ...primitive, primitives: deduped };
    }

    const axisTickIndexes = findValueAxisTickIndexes(deduped, spec);
    if (axisTickIndexes.size === 0) {
      return deduped === primitive.primitives ? primitive : { ...primitive, primitives: deduped };
    }

    return {
      ...primitive,
      primitives: deduped.map((child, childIndex) => {
        if (!axisTickIndexes.has(childIndex)) return child;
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
