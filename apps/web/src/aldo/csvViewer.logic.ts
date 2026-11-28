// Pure logic for Aldo's in-app CSV viewer and contextual "Ask about this file"
// composer in AldoShareViewer.tsx. Uses t3code's shared delimited parser so
// commas, semicolons, tabs, quoted multiline cells and UTF-8 BOMs parse cleanly.

import { csvPreviewDelimiter, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";

/** CSVs up to this size load into the searchable/sortable table; larger files stream via LargeTextViewer. */
export const CSV_INLINE_MAX_BYTES = 5 * 1024 * 1024;
export const CSV_MAX_ROWS = 2_000;
export const CSV_MAX_COLUMNS = 100;

export interface ParsedCsvTable {
  readonly columns: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<ReadonlyArray<string>>;
  readonly truncated: boolean;
}

export interface CsvSort {
  readonly column: number;
  readonly direction: "asc" | "desc";
}

/** Parses CSV/TSV text into a header row and normalized data rows, capped cleanly for responsive viewing. */
export function parseCsvTable(text: string): ParsedCsvTable {
  const clean = text.startsWith("\uFEFF") ? text.slice(1) : text;
  if (!clean.trim()) return { columns: [], rows: [], truncated: false };
  const delimiter = csvPreviewDelimiter(clean.slice(0, 64 * 1024));
  const parsed = parseDelimitedPreview(clean, delimiter, {
    maxRows: CSV_MAX_ROWS + 1,
    maxColumns: CSV_MAX_COLUMNS,
    maxCellLength: 32 * 1024,
    detectCsv: false,
  });
  if (parsed.rows.length === 0) return { columns: [], rows: [], truncated: false };
  const [rawHeader, ...rawBody] = parsed.rows;
  const width = Math.max(rawHeader?.length ?? 0, ...rawBody.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, i) => {
    const label = rawHeader?.[i]?.trim();
    return label || `Column ${i + 1}`;
  });
  const rows = rawBody.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));
  return {
    columns,
    rows,
    truncated: parsed.truncated,
  };
}

/** Parses currency/percent/accounting cells (e.g. "$1,234.50", "(450)", "12.5%") into numbers for sorting. */
function sortableNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const accounting = /^\((.+)\)$/.exec(trimmed);
  const inner = accounting ? accounting[1]!.trim() : trimmed;
  const normalized = inner
    .replace(/^[$€£¥+\s]+/, "")
    .replace(/[%x,\s]+$/g, "")
    .replace(/,/g, "");
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return accounting ? -Math.abs(parsed) : parsed;
}

/** Filters CSV rows by case-insensitive substring match and sorts numerically when both cells parse as numbers. */
export function filterAndSortCsvRows(
  rows: ReadonlyArray<ReadonlyArray<string>>,
  query: string,
  sort: CsvSort | null,
): ReadonlyArray<ReadonlyArray<string>> {
  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(needle)))
    : rows;
  if (!sort) return filtered;
  const factor = sort.direction === "asc" ? 1 : -1;
  return filtered.toSorted((a, b) => {
    const av = (a[sort.column] ?? "").trim();
    const bv = (b[sort.column] ?? "").trim();
    if (!av && !bv) return 0;
    if (!av) return 1;
    if (!bv) return -1;
    const an = sortableNumber(av);
    const bn = sortableNumber(bv);
    if (an !== null && bn !== null) return (an - bn) * factor;
    return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * factor;
  });
}

/** Resolves a share URL onto the current page's origin so cookies and Web Workers always stay same-origin. */
export function sameOriginShareSrc(url: string, id: string | null, origin: string): string {
  if (id && /^[A-Za-z0-9_-]{16,32}$/.test(id)) {
    return origin ? new URL(`/s/${id}`, origin).href : `/s/${id}`;
  }
  try {
    return origin ? new URL(url, origin).href : url;
  } catch {
    return url;
  }
}

/** Builds a clean, plain-language Home follow-up message anchored to the opened file's title. */
export function askAboutFilePrompt(title: string, question: string): string {
  const cleanTitle =
    title
      .replace(/[\r\n]+/g, " ")
      .replace(/"/g, "'")
      .trim() || "this file";
  const cleanQuestion = question.trim();
  return `About "${cleanTitle}": ${cleanQuestion}`;
}
