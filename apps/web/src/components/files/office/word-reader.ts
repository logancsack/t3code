import JSZip from "jszip";

export type WordReaderRun = {
  readonly text: string;
  readonly bold?: boolean;
  readonly italic?: boolean;
};

export type WordReaderBlock =
  | { readonly kind: "heading"; readonly level: 1 | 2; readonly text: string }
  | { readonly kind: "paragraph"; readonly runs: readonly WordReaderRun[] }
  | { readonly kind: "table"; readonly rows: readonly (readonly string[])[] };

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

function parseParagraphXml(pXml: string): WordReaderBlock | null {
  const pPr = /<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/i.exec(pXml)?.[1] ?? "";
  const styleVal = (/<w:pStyle\b[^>]*\bw:val="([^"]+)"/i.exec(pPr)?.[1] ?? "").toLowerCase();
  const runs: WordReaderRun[] = [];
  let maxHalfPt = 0;

  // Strip nested tables/drawings/alternate fallback text if any, then scan runs in document order.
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

function parseTableXml(tblXml: string): WordReaderBlock | null {
  const rows: string[][] = [];
  for (const trMatch of tblXml.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi)) {
    const cells: string[] = [];
    for (const tcMatch of (trMatch[1] ?? "").matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi)) {
      const cellText = [...(tcMatch[1] ?? "").matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi)]
        .map((pMatch) => {
          const parsed = parseParagraphXml(pMatch[0]);
          if (!parsed) return "";
          return parsed.kind === "heading"
            ? parsed.text
            : parsed.kind === "paragraph"
              ? parsed.runs.map((r) => r.text).join("")
              : "";
        })
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      cells.push(cellText);
    }
    if (cells.some(Boolean)) rows.push(cells);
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
    let scan = openEnd + 1;
    const matcher = new RegExp(`<(\\/)?w:${tag}(?=[\\s/>])`, "gi");
    matcher.lastIndex = scan;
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

/** Parses `word/document.xml` from a `.docx` archive into reflowable headings, paragraphs, and tables. */
export async function extractWordReaderBlocks(
  bytes: ArrayBuffer | Uint8Array,
): Promise<readonly WordReaderBlock[]> {
  let xml = "";
  try {
    const zip = await JSZip.loadAsync(bytes);
    xml = (await zip.file(/^word\/document\.xml$/i)[0]?.async("string")) ?? "";
  } catch {
    return [];
  }
  const body = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i.exec(xml)?.[1];
  if (!body) return [];

  const blocks: WordReaderBlock[] = [];
  for (const item of topLevelBodyElements(body)) {
    const parsed = item.tag === "p" ? parseParagraphXml(item.xml) : parseTableXml(item.xml);
    if (parsed) blocks.push(parsed);
  }
  return blocks;
}
