import JSZip from "jszip";

export type WordReaderRun = {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
};

export type WordReaderListInfo = {
  readonly level: number;
  readonly marker: string;
};

export type WordReaderCell = {
  readonly text: string;
  readonly colSpan?: number;
  readonly rowSpan?: number;
};

export type WordReaderBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2; readonly text: string }
  | {
      readonly kind: "paragraph";
      readonly runs: readonly WordReaderRun[];
      readonly list?: WordReaderListInfo;
    }
  | { readonly kind: "table"; readonly rows: readonly (readonly WordReaderCell[])[] };

const XML_ENTITY: Record<string, string> = {
  "&quot;": '"',
  "&apos;": "'",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
};

function decodeXml(value: string): string {
  return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|quot|apos|amp|lt|gt);/gi, (match, hex, dec) => {
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
    if (dec) return String.fromCodePoint(Number.parseInt(dec, 10));
    return XML_ENTITY[match.toLowerCase()] ?? match;
  });
}

function isEnabledToggle(rPr: string, tag: string): boolean {
  const match = new RegExp(`<w:${tag}\\b([^>]*)\\/?>`, "i").exec(rPr);
  if (!match) return false;
  const val = /\bw:val="([^"]+)"/i.exec(match[1] ?? "")?.[1];
  return val === undefined || (val !== "0" && val.toLowerCase() !== "false");
}

function extractRunText(runBody: string): string {
  let out = "";
  const tokens = runBody.matchAll(
    /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/?>|<w:(?:br|cr)\b[^>]*\/?>/gi,
  );
  for (const m of tokens) {
    if (m[1] !== undefined) out += decodeXml(m[1]);
    else if (/^<w:tab/i.test(m[0])) out += " ";
    else out += "\n";
  }
  return out;
}

type LevelDef = {
  readonly start: number;
  readonly fmt: string;
  readonly text: string;
};

type NumberingState = {
  readonly defs: ReadonlyMap<string, ReadonlyMap<number, LevelDef>>;
  readonly counters: Map<string, number[]>;
};

function formatCounter(value: number, fmt: string): string {
  switch (fmt) {
    case "lowerLetter":
    case "upperLetter": {
      let rem = Math.max(1, value);
      let out = "";
      while (rem > 0) {
        rem--;
        out = String.fromCharCode((fmt === "upperLetter" ? 65 : 97) + (rem % 26)) + out;
        rem = Math.floor(rem / 26);
      }
      return out;
    }
    case "lowerRoman":
    case "upperRoman": {
      const pairs: readonly (readonly [number, string])[] = [
        [1000, "M"],
        [900, "CM"],
        [500, "D"],
        [400, "CD"],
        [100, "C"],
        [90, "XC"],
        [50, "L"],
        [40, "XL"],
        [10, "X"],
        [9, "IX"],
        [5, "V"],
        [4, "IV"],
        [1, "I"],
      ];
      let rem = Math.max(1, value);
      let out = "";
      for (const [num, sym] of pairs) {
        while (rem >= num) {
          out += sym;
          rem -= num;
        }
      }
      return fmt === "lowerRoman" ? out.toLowerCase() : out;
    }
    default:
      return String(Math.max(0, Math.trunc(value)));
  }
}

function parseNumberingXml(xml: string): ReadonlyMap<string, ReadonlyMap<number, LevelDef>> {
  const abstracts = new Map<string, Map<number, LevelDef>>();
  for (const absMatch of xml.matchAll(
    /<w:abstractNum\b[^>]*\bw:abstractNumId="([^"]+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/gi,
  )) {
    const absId = absMatch[1]!;
    const levels = new Map<number, LevelDef>();
    for (const lvlMatch of (absMatch[2] ?? "").matchAll(
      /<w:lvl\b[^>]*\bw:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/gi,
    )) {
      const ilvl = Number(lvlMatch[1]);
      const body = lvlMatch[2] ?? "";
      const start = Number(/<w:start\b[^>]*\bw:val="(-?\d+)"/i.exec(body)?.[1] ?? 1);
      const fmt = /<w:numFmt\b[^>]*\bw:val="([^"]+)"/i.exec(body)?.[1] ?? "decimal";
      const text = decodeXml(
        /<w:lvlText\b[^>]*\bw:val="([^"]*)"/i.exec(body)?.[1] ?? `%${ilvl + 1}.`,
      );
      levels.set(ilvl, { start: Number.isFinite(start) ? start : 1, fmt, text });
    }
    abstracts.set(absId, levels);
  }

  const numDefs = new Map<string, Map<number, LevelDef>>();
  for (const numMatch of xml.matchAll(
    /<w:num\b[^>]*\bw:numId="([^"]+)"[^>]*>([\s\S]*?)<\/w:num>/gi,
  )) {
    const numId = numMatch[1]!;
    const body = numMatch[2] ?? "";
    const absId = /<w:abstractNumId\b[^>]*\bw:val="([^"]+)"/i.exec(body)?.[1];
    const base = absId ? abstracts.get(absId) : undefined;
    const levels = new Map<number, LevelDef>(base ? [...base.entries()] : []);
    for (const ovMatch of body.matchAll(
      /<w:lvlOverride\b[^>]*\bw:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvlOverride>/gi,
    )) {
      const ilvl = Number(ovMatch[1]);
      const ovBody = ovMatch[2] ?? "";
      const startOv = /<w:startOverride\b[^>]*\bw:val="(-?\d+)"/i.exec(ovBody)?.[1];
      if (startOv !== undefined) {
        const cur = levels.get(ilvl) ?? { start: 1, fmt: "decimal", text: `%${ilvl + 1}.` };
        levels.set(ilvl, { ...cur, start: Number(startOv) });
      }
    }
    numDefs.set(numId, levels);
  }
  return numDefs;
}

function nextListMarker(
  numbering: NumberingState | undefined,
  numId: string,
  ilvl: number,
): WordReaderListInfo {
  const levels = numbering?.defs.get(numId);
  const def = levels?.get(ilvl);
  if (!numbering || !def) {
    return { level: ilvl, marker: "•" };
  }
  const counts = numbering.counters.get(numId) ?? [];
  counts.length = Math.max(counts.length, ilvl + 1);
  // Advance this level (starting at def.start) and reset deeper nested levels.
  counts[ilvl] = counts[ilvl] === undefined ? def.start : counts[ilvl]! + 1;
  for (let d = ilvl + 1; d < counts.length; d++) counts[d] = undefined as unknown as number;
  numbering.counters.set(numId, counts);

  if (def.fmt === "bullet") {
    return { level: ilvl, marker: "•" };
  }
  if (def.fmt === "none") {
    return { level: ilvl, marker: "" };
  }
  const rendered = def.text.replace(/%(\d+)/g, (_m, idxText: string) => {
    const targetLevel = Number(idxText) - 1;
    const targetDef = levels?.get(targetLevel);
    const val = counts[targetLevel] ?? targetDef?.start ?? 1;
    return formatCounter(val, targetDef?.fmt ?? def.fmt);
  });
  return { level: ilvl, marker: rendered.trim() || `${counts[ilvl]}.` };
}

function parseParagraphXml(pXml: string, numbering?: NumberingState): WordReaderBlock | null {
  const pPr = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/i.exec(pXml)?.[1] ?? "";
  const styleVal = (/<w:pStyle\b[^>]*\bw:val="([^"]+)"/i.exec(pPr)?.[1] ?? "").toLowerCase();
  const numPr = /<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/i.exec(pPr)?.[1];
  const numId = numPr ? /<w:numId\b[^>]*\bw:val="([^"]+)"/i.exec(numPr)?.[1] : undefined;
  const ilvlRaw = numPr ? /<w:ilvl\b[^>]*\bw:val="(\d+)"/i.exec(numPr)?.[1] : undefined;
  const hasList = Boolean(numId && numId !== "0");
  const ilvl = Math.min(8, Math.max(0, Number(ilvlRaw ?? 0)));

  const runs: WordReaderRun[] = [];
  let maxHalfPt = 0;

  const cleaned = pXml
    .replace(/<mc:Fallback\b[\s\S]*?<\/mc:Fallback>/gi, "")
    .replace(/<w:del\b[\s\S]*?<\/w:del>/gi, "");

  for (const m of cleaned.matchAll(/<w:r\b[^>]*>([\s\S]*?)<\/w:r>/gi)) {
    const body = m[1] ?? "";
    const text = extractRunText(body);
    if (!text) continue;
    const rPr = /<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/i.exec(body)?.[1] ?? "";
    const bold = isEnabledToggle(rPr, "b");
    const italic = isEnabledToggle(rPr, "i");
    const sz = Number(/<w:sz\b[^>]*\bw:val="(\d+)"/i.exec(rPr)?.[1] ?? 0);
    if (Number.isFinite(sz) && sz > maxHalfPt) maxHalfPt = sz;
    const prev = runs.at(-1);
    if (prev && Boolean(prev.bold) === bold && Boolean(prev.italic) === italic) {
      runs[runs.length - 1] = {
        text: prev.text + text,
        ...(bold ? { bold: true } : {}),
        ...(italic ? { italic: true } : {}),
      };
    } else {
      runs.push({
        text,
        ...(bold ? { bold: true } : {}),
        ...(italic ? { italic: true } : {}),
      });
    }
  }

  const plain = runs
    .map((r) => r.text)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;

  if (hasList && numId) {
    return {
      kind: "paragraph",
      runs,
      list: nextListMarker(numbering, numId, ilvl),
    };
  }

  const nonWhitespaceRuns = runs.filter((r) => r.text.trim().length > 0);
  const allBold = nonWhitespaceRuns.length > 0 && nonWhitespaceRuns.every((r) => r.bold);
  const isTitleStyle = styleVal === "title" || styleVal === "heading1" || styleVal === "heading 1";
  const isSubheadStyle = styleVal.startsWith("heading") || styleVal === "subtitle";

  if (isTitleStyle || (maxHalfPt >= 28 && plain.length <= 120)) {
    return { kind: "heading", level: 1, text: plain };
  }
  if (isSubheadStyle || (allBold && plain.length <= 90 && !/[.;!?]$/.test(plain))) {
    return { kind: "heading", level: 2, text: plain };
  }
  return { kind: "paragraph", runs };
}

type MutableCell = {
  text: string;
  colSpan?: number;
  rowSpan?: number;
};

function parseTableXml(tblXml: string, numbering?: NumberingState): WordReaderBlock | null {
  const rows: MutableCell[][] = [];
  // Tracks active vertical-merge origin cells by starting grid column index.
  const activeVMerge = new Map<number, MutableCell>();

  for (const trMatch of tblXml.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi)) {
    const cells: MutableCell[] = [];
    let gridCol = 0;
    let hadVMergeContinue = false;

    for (const tcMatch of (trMatch[1] ?? "").matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi)) {
      const tcBody = tcMatch[1] ?? "";
      const tcPr = /<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/i.exec(tcBody)?.[1] ?? "";
      const gridSpanRaw = Number(/<w:gridSpan\b[^>]*\bw:val="(\d+)"/i.exec(tcPr)?.[1] ?? 1);
      const colSpan = Number.isFinite(gridSpanRaw) && gridSpanRaw > 1 ? gridSpanRaw : 1;
      const vMergeMatch = /<w:vMerge\b([^>]*)\/?>/i.exec(tcPr);
      const vMergeVal = vMergeMatch
        ? (/\bw:val="([^"]+)"/i.exec(vMergeMatch[1] ?? "")?.[1]?.toLowerCase() ?? "continue")
        : null;

      if (vMergeVal === "continue") {
        const origin = activeVMerge.get(gridCol);
        if (origin) {
          origin.rowSpan = (origin.rowSpan ?? 1) + 1;
          hadVMergeContinue = true;
          gridCol += colSpan;
          continue;
        }
      }

      const cellText = [...tcBody.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi)]
        .map((pMatch) => {
          const parsed = parseParagraphXml(pMatch[0], numbering);
          if (!parsed) return "";
          if (parsed.kind === "heading") return parsed.text;
          if (parsed.kind === "paragraph") {
            const body = parsed.runs.map((r) => r.text).join("");
            return parsed.list?.marker ? `${parsed.list.marker} ${body}` : body;
          }
          return "";
        })
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      const cell: MutableCell = {
        text: cellText,
        ...(colSpan > 1 ? { colSpan } : {}),
      };
      cells.push(cell);
      if (vMergeVal === "restart") {
        activeVMerge.set(gridCol, cell);
      } else {
        for (let k = 0; k < colSpan; k++) activeVMerge.delete(gridCol + k);
      }
      gridCol += colSpan;
    }

    if (hadVMergeContinue || cells.some((c) => c.text.length > 0)) {
      rows.push(cells);
    }
  }
  return rows.length > 0 ? { kind: "table", rows } : null;
}

/** Extracts top-level `<w:p>` and `<w:tbl>` elements from `<w:body>` in document order without nesting drift. */
function topLevelBodyElements(bodyXml: string): Array<{ tag: "p" | "tbl"; xml: string }> {
  const items: Array<{ tag: "p" | "tbl"; xml: string }> = [];
  let cursor = 0;
  while (cursor < bodyXml.length) {
    const rest = bodyXml.slice(cursor);
    const next = /<w:(p|tbl)(?=[\s/>])/i.exec(rest);
    if (!next || next.index === undefined) break;
    const tag = next[1]!.toLowerCase() as "p" | "tbl";
    const start = cursor + next.index;
    const openEnd = bodyXml.indexOf(">", start);
    if (openEnd === -1) break;
    if (bodyXml[openEnd - 1] === "/") {
      cursor = openEnd + 1;
      continue;
    }
    let depth = 1;
    const matcher = new RegExp(`<(\\/)?w:${tag}(?=[\\s/>])`, "gi");
    matcher.lastIndex = openEnd + 1;
    let end = -1;
    for (let m = matcher.exec(bodyXml); m; m = matcher.exec(bodyXml)) {
      const tagEnd = bodyXml.indexOf(">", m.index);
      if (tagEnd === -1) break;
      const isClose = Boolean(m[1]);
      const isSelfClose = !isClose && bodyXml[tagEnd - 1] === "/";
      if (isClose) depth--;
      else if (!isSelfClose) depth++;
      matcher.lastIndex = tagEnd + 1;
      if (depth === 0) {
        end = tagEnd + 1;
        break;
      }
    }
    if (end === -1) break;
    items.push({ tag, xml: bodyXml.slice(start, end) });
    cursor = end;
  }
  return items;
}

/** Parses `word/document.xml` (and `word/numbering.xml`) from a `.docx` archive into reflowable blocks. */
export async function extractWordReaderBlocks(
  bytes: ArrayBuffer | Uint8Array,
): Promise<readonly WordReaderBlock[]> {
  let xml = "";
  let numberingXml = "";
  try {
    const zip = await JSZip.loadAsync(bytes);
    xml = (await zip.file(/^word\/document\.xml$/i)[0]?.async("string")) ?? "";
    numberingXml = (await zip.file(/^word\/numbering\.xml$/i)[0]?.async("string")) ?? "";
  } catch {
    return [];
  }
  const body = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(xml)?.[1];
  if (!body) return [];

  const numbering: NumberingState = {
    defs: numberingXml ? parseNumberingXml(numberingXml) : new Map(),
    counters: new Map(),
  };

  const blocks: WordReaderBlock[] = [];
  for (const item of topLevelBodyElements(body)) {
    const parsed =
      item.tag === "p"
        ? parseParagraphXml(item.xml, numbering)
        : parseTableXml(item.xml, numbering);
    if (parsed) blocks.push(parsed);
  }
  return blocks;
}
