// The colors a chart (AldoChart.tsx) and a seats chart (AldoParliament.tsx) draw with, in one place.

import type { AldoChartArtifact } from "./artifacts.logic";

/**
 * A chart's default colors, in order: Aldo Blue first, then hues spaced round
 * the wheel and told apart with any color vision, at middling lightness so
 * they hold on the card in light and dark. A chart without colors of its own
 * (a series' `color`, a pie's `colors`) takes these, so no series or slice
 * shares one (a chart has 6 series at most; a pie folds past these).
 */
export const SERIES = [
  "var(--primary)",
  "#e8743b",
  "#20a39e",
  "#d6336c",
  "#e0a100",
  "#7b5cd6",
  "#3f9f4a",
  "#da291c",
  "#3aa0e0",
  "#946c4a",
  "#94b520",
];

/** What a pie or a seats chart folds past its colors into. */
export const OTHER = "var(--muted-foreground)";

/** A series' color: the one it was given, else its place in the defaults. */
export const seriesColor = (chart: AldoChartArtifact, j: number) =>
  chart.series[j]?.color ?? SERIES[j % SERIES.length]!;

/**
 * The color of one category's mark in a chart of a single series (bars,
 * columns): the one it was given, else the series'. With several series each
 * is one color, and a category's mark is that series'.
 */
export const categoryColor = (chart: AldoChartArtifact, j: number, i: number) =>
  (chart.series.length === 1 ? chart.series[0]!.colors?.[i] : undefined) || seriesColor(chart, j);
