// In-app CSV table viewer for AldoShareViewer.tsx: replaces the broken raw
// <iframe> fallback for text/csv shares (browsers download CSVs instead of
// rendering them in frames). Small files within the rendered-cell budget load
// into a searchable, sortable table; larger or wider files hand off to
// t3code's virtualized LargeTextViewer.

import { ArrowDownIcon, ArrowUpIcon, SearchIcon, XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";

import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { cn } from "../lib/utils";
import {
  CSV_INLINE_MAX_BYTES,
  exceedsInlineCsvBudget,
  filterAndSortCsvRows,
  parseCsvTable,
  type CsvSort,
  type ParsedCsvTable,
} from "./csvViewer.logic";
import { FOCUS } from "./surface";
import { isNumberCell, numericColumns } from "./tableNumbers.logic";

const LargeTextViewer = lazy(() => import("../components/files/LargeTextViewer"));

async function readBoundedText(src: string, signal: AbortSignal): Promise<string | "too-large"> {
  const response = await fetch(src, { cache: "no-store", signal });
  if (!response.ok) throw new Error("Couldn't load this spreadsheet. Close it and try again.");
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > CSV_INLINE_MAX_BYTES) return "too-large";
  const reader = response.body?.getReader();
  if (!reader) return await response.text();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > CSV_INLINE_MAX_BYTES) {
        await reader.cancel();
        return "too-large";
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder("utf-8").decode(await new Blob(chunks).arrayBuffer());
}

export default function AldoCsvViewer(props: {
  readonly src: string;
  readonly name: string;
  readonly sizeBytes?: number | undefined;
}) {
  const [attempt, setAttempt] = useState(0);
  const [streamLarge, setStreamLarge] = useState((props.sizeBytes ?? 0) > CSV_INLINE_MAX_BYTES);
  const [streamedText, setStreamedText] = useState<string | null>(null);
  const [table, setTable] = useState<ParsedCsvTable | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<CsvSort | null>(null);

  useEffect(() => {
    if ((props.sizeBytes ?? 0) > CSV_INLINE_MAX_BYTES) {
      setStreamLarge(true);
      setStreamedText(null);
      return;
    }
    setStreamLarge(false);
    setStreamedText(null);
    setTable(null);
    setError(null);
    setQuery("");
    setSort(null);
    const controller = new AbortController();
    void readBoundedText(props.src, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result === "too-large") {
          setStreamLarge(true);
          return;
        }
        const parsed = parseCsvTable(result);
        if (exceedsInlineCsvBudget(parsed)) {
          setStreamedText(result);
          setStreamLarge(true);
        } else {
          setTable(parsed);
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Couldn't read this CSV file.");
      });
    return () => controller.abort();
  }, [props.src, props.sizeBytes, attempt]);

  const numeric = useMemo(() => (table ? numericColumns(table.rows) : []), [table]);
  const visibleRows = useMemo(
    () => (table ? filterAndSortCsvRows(table.rows, query, sort) : []),
    [table, query, sort],
  );

  if (streamLarge) {
    return (
      <Suspense
        fallback={
          <div className="flex size-full items-center justify-center text-muted-foreground">
            <Spinner />
          </div>
        }
      >
        <LargeTextViewer
          name={props.name}
          delimiter=","
          {...(streamedText !== null ? { text: streamedText } : { src: props.src })}
          {...(props.sizeBytes === undefined ? {} : { sizeBytes: props.sizeBytes })}
        />
      </Suspense>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center"
      >
        <p className="font-medium text-sm">{error}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }

  if (!table) {
    return (
      <div className="flex size-full items-center justify-center text-muted-foreground">
        <Spinner />
      </div>
    );
  }

  if (table.columns.length === 0) {
    return (
      <div className="flex size-full items-center justify-center p-6 text-muted-foreground text-sm">
        This CSV file is empty.
      </div>
    );
  }

  const toggleSort = (column: number) => {
    setSort((current) => {
      if (!current || current.column !== column) return { column, direction: "asc" };
      if (current.direction === "asc") return { column, direction: "desc" };
      return null;
    });
  };

  const rowSummary = query.trim()
    ? `${visibleRows.length.toLocaleString()} of ${table.rows.length.toLocaleString()} ${table.rows.length === 1 ? "row" : "rows"}`
    : `${table.rows.length.toLocaleString()} ${table.rows.length === 1 ? "row" : "rows"} · ${table.columns.length.toLocaleString()} ${table.columns.length === 1 ? "column" : "columns"}`;

  return (
    <div data-aldo-csv-viewer="" className="flex size-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-border/60 border-b px-3 py-2 sm:px-4">
        <span role="status" className="text-muted-foreground text-xs tabular-nums">
          {rowSummary}
        </span>
        <div className="relative ms-auto flex min-w-0 flex-1 items-center sm:max-w-64">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute start-2.5 size-3.5 text-muted-foreground"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter rows…"
            aria-label="Filter rows"
            className="h-8 w-full min-w-0 rounded-full border border-foreground/[0.1] bg-muted/40 ps-8 pe-7 text-[16px] text-foreground placeholder:text-muted-foreground outline-none transition-colors focus:border-foreground/25 sm:text-[13px] dark:border-white/[0.12]"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setQuery("")}
              className="absolute end-1.5 flex size-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {visibleRows.length === 0 ? (
          <div className="flex h-full min-h-40 items-center justify-center p-6 text-muted-foreground text-sm">
            No rows match “{query.trim()}”.
          </div>
        ) : (
          <table className="min-w-full border-separate border-spacing-0 text-[13px] leading-5">
            <thead>
              <tr>
                {table.columns.map((column, colIndex) => {
                  const active = sort?.column === colIndex;
                  const dir = active ? sort.direction : null;
                  return (
                    <th
                      // oxlint-disable-next-line react/no-array-index-key -- CSV column order is fixed for the opened file.
                      key={colIndex}
                      scope="col"
                      aria-sort={
                        dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"
                      }
                      className={cn(
                        "sticky top-0 z-10 whitespace-nowrap border-border/60 border-b bg-muted px-3 py-2 font-medium text-foreground",
                        numeric[colIndex] ? "text-right" : "text-left",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(colIndex)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-sm hover:text-foreground/80",
                          numeric[colIndex] && "flex-row-reverse",
                          FOCUS,
                        )}
                      >
                        <span>{column}</span>
                        {dir === "asc" ? (
                          <ArrowUpIcon aria-hidden className="size-3 shrink-0" />
                        ) : dir === "desc" ? (
                          <ArrowDownIcon aria-hidden className="size-3 shrink-0" />
                        ) : null}
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row, rowIndex) => (
                <tr
                  // oxlint-disable-next-line react/no-array-index-key -- Filtered CSV rows are read-only snapshots.
                  key={rowIndex}
                  className="hover:bg-foreground/[0.025] dark:hover:bg-white/[0.03]"
                >
                  {row.map((cell, colIndex) => (
                    <td
                      // oxlint-disable-next-line react/no-array-index-key -- Cell positions match fixed columns.
                      key={colIndex}
                      data-numeric={isNumberCell(cell) || undefined}
                      className={cn(
                        "max-w-72 border-border/40 border-b px-3 py-2 align-top tabular-nums",
                        numeric[colIndex]
                          ? "whitespace-nowrap text-right"
                          : "break-words text-left",
                      )}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
