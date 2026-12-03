// A seats chart under a message of Aldo's: parties' seats as a half-donut, left to right in the
// order given, with the majority a line across it, and beside it each party's seats and share,
// written, so no color has to be matched by eye. Its figures are in the table behind the card.

import { formatValue, type AldoChartArtifact } from "./artifacts.logic";
import { OTHER, SERIES } from "./chart.colors";
import { pieSlices, seatArc, seatLine } from "./chart.logic";

/** How thick the ring is: the inner radius, of 1. */
const INNER = 0.6;

export function Parliament(props: {
  readonly chart: AldoChartArtifact;
  readonly all?: boolean | undefined;
}) {
  const { chart } = props;
  const values = chart.series[0]!.values;
  // A majority line is measured across the original seat order. Combining
  // smaller parties at the end would move seats across that line.
  const slices = pieSlices(chart.labels, values, chart.labels.length);
  const own = chart.series[0]!.colors;
  const total = values.reduce((sum, v) => sum + v, 0);
  const colorOf = (slice: (typeof slices)[number]) =>
    slice.color === null ? OTHER : own?.[slice.index] || SERIES[slice.color % SERIES.length]!;
  const reference = chart.reference && chart.reference.value <= total ? chart.reference : null;
  const line = reference ? seatLine(reference.value / total, INNER) : null;
  const threshold = reference ? formatValue(reference.value, chart.unit) : "";
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {reference ? (
        <p className="break-words text-center font-medium text-[13px] text-foreground leading-4">
          {reference.label.includes(threshold)
            ? reference.label
            : `${reference.label} · ${threshold}`}
        </p>
      ) : null}
      <div className="relative mx-auto w-full max-w-[360px]">
        <svg viewBox="-1.25 -1.3 2.5 1.45" aria-hidden className="block w-full overflow-visible">
          {slices.map((slice, i) => (
            <path
              // oxlint-disable-next-line react/no-array-index-key -- Fixed once said.
              key={i}
              d={seatArc(slice.from, slice.to, INNER)}
              fill={colorOf(slice)}
              strokeWidth={slices.length > 1 ? 2 : 0}
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
              className="stroke-card"
            />
          ))}
          {line ? (
            <line
              x1={line.x1}
              y1={line.y1}
              x2={line.x2}
              y2={line.y2}
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className="text-foreground"
            />
          ) : null}
        </svg>
        <span className="absolute inset-x-0 bottom-0 flex flex-col items-center">
          <span className="font-semibold text-[28px] text-foreground tabular-nums leading-8">
            {formatValue(total)}
          </span>
          <span className="text-[12px] text-muted-foreground">
            {chart.series[0]!.name || "Seats"}
          </span>
        </span>
      </div>
      <ul className="flex min-w-0 flex-col gap-1.5 text-[13px]">
        {slices.map((slice, i) => (
          // oxlint-disable-next-line react/no-array-index-key -- Fixed once said, and may repeat.
          <li key={i} className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden
              className="h-2 w-3 shrink-0 rounded-full"
              style={{ background: colorOf(slice) }}
            />
            <span className="min-w-0 flex-1 break-words text-muted-foreground leading-4">
              {slice.label}
            </span>
            <span className="shrink-0 text-foreground tabular-nums">
              {formatValue(slice.value)}
            </span>
            <span className="w-[5ch] shrink-0 text-right text-muted-foreground tabular-nums">
              {formatValue(Math.round(slice.share * 1000) / 10)}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
