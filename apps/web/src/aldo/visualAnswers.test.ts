import { afterEach, expect, it, vi } from "vite-plus/test";

import { aldoAssistant } from "./assistantApi";
import { arrange, artifactsOf, chartTable, type AldoChartArtifact } from "./artifacts.logic";
import { drawnAsRows, isTimeLabels, labelEvery, seatArc, seatLine } from "./chart.logic";
import { categoryColor } from "./chart.colors";
import { FIXTURE_REPLIES } from "./homeVisual.test-fixtures";

afterEach(() => {
  vi.unstubAllGlobals();
});

const web = `/api/assistant/web-image/${"a".repeat(240)}.${"b".repeat(43)}`;

it("advertises visual answers beside the cards the page already shows, in a chat turn", async () => {
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ sessionId: "s1", accepted: true })),
  );
  vi.stubGlobal("fetch", fetchMock);
  await aldoAssistant.send("m1", "s1", "hello");
  const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  const { cards } = JSON.parse(String(init.body)) as { cards: string[] };
  expect(cards).toEqual(
    expect.arrayContaining(["artifacts", "charts", "choices", "visual_answers", "web_image"]),
  );
});

it("reads a stat, a timeline with photos, and sources, and nothing unsafe", () => {
  const [stat, timeline, sources] = artifactsOf([
    { kind: "stat", title: "Majority", value: "326", detail: "of 650" },
    {
      kind: "timeline",
      title: "Day",
      items: [
        {
          title: "Bakery",
          when: "8:30",
          rating: "4.7",
          hours: "Opens 8",
          mapUrl: "https://maps.example/x",
          photo: {
            kind: "web_image",
            title: "Tarts",
            url: web,
            sourceUrl: "https://example.org/a",
          },
        },
        {
          title: "Unsafe",
          mapUrl: "javascript:alert(1)",
          photo: {
            kind: "web_image",
            title: "x",
            url: "https://evil.example/a.png",
            sourceUrl: "https://example.org",
          },
        },
        { title: "" },
      ],
    },
    {
      kind: "sources",
      title: "Sources",
      links: [
        { label: "Fine", url: "https://example.org/a" },
        { label: "Script", url: "javascript:alert(1)" },
        { url: "https://example.com/b" },
      ],
    },
  ]);
  expect(stat).toEqual({ kind: "stat", title: "Majority", value: "326", detail: "of 650" });
  expect(timeline).toMatchObject({ kind: "timeline" });
  const items = (timeline as unknown as { items: Array<Record<string, unknown>> }).items;
  expect(items).toHaveLength(2);
  expect(items[0]).toMatchObject({ mapUrl: "https://maps.example/x", photo: { url: web } });
  // A mapUrl that isn't http(s), and a photo that isn't one of Aldo's web images, are dropped.
  expect(items[1]).toEqual({ title: "Unsafe" });
  expect((sources as unknown as { links: unknown[] }).links).toEqual([
    { label: "Fine", url: "https://example.org/a" },
    { label: "example.com", url: "https://example.com/b" },
  ]);
  // Without a title or value, or any items or links, there's nothing to show.
  expect(
    artifactsOf([
      { kind: "stat", title: "x", value: "" },
      { kind: "timeline", title: "x", items: [] },
      { kind: "sources", links: [] },
    ]),
  ).toEqual([]);
});

it("reads a seats chart, a reference, and colors for each category of one series", () => {
  const [seats, bars, pie] = artifactsOf([
    {
      kind: "chart",
      type: "parliament",
      title: "Seats",
      labels: ["A", "B"],
      series: [{ name: "Seats", values: [3, 2], colors: ["#ff0000", "nope"] }],
      reference: { value: 3, label: "Majority" },
    },
    {
      kind: "chart",
      type: "bar",
      title: "Bars",
      labels: ["A", "B"],
      series: [{ name: "n", values: [3, 2], colors: ["#00ff00", ""] }],
      reference: { value: 2.5, label: "Budget" },
    },
    {
      kind: "chart",
      type: "pie",
      title: "Pie",
      labels: ["A", "B"],
      series: [{ name: "n", values: [3, 2] }],
      reference: { value: 1, label: "ignored" },
    },
  ]) as AldoChartArtifact[];
  expect(seats).toMatchObject({
    type: "parliament",
    reference: { value: 3, label: "Majority" },
    series: [{ colors: ["#ff0000", ""] }],
  });
  expect(bars!.reference).toEqual({ value: 2.5, label: "Budget" });
  expect(categoryColor(bars!, 0, 0)).toBe("#00ff00");
  // A category without a color takes its series'.
  expect(categoryColor(bars!, 0, 1)).toBe("var(--primary)");
  expect(pie!.reference).toBeUndefined();
  // Seats are parts of a whole: none negative, some positive, one series.
  expect(
    artifactsOf([
      {
        kind: "chart",
        type: "parliament",
        title: "x",
        labels: ["A"],
        series: [{ name: "s", values: [-1] }],
      },
    ]),
  ).toEqual([]);
  expect(chartTable(seats!).columns).toEqual(["", "Seats", "Share"]);
});

it("keeps every several series' bars one color each, however many colors one series was given", () => {
  const [chart] = artifactsOf([
    {
      kind: "chart",
      type: "column",
      title: "x",
      labels: ["A", "B"],
      series: [
        { name: "one", values: [1, 2], colors: ["#111111", "#222222"] },
        { name: "two", values: [1, 2] },
      ],
    },
  ]) as AldoChartArtifact[];
  expect(categoryColor(chart!, 0, 1)).toBe("var(--primary)");
});

it("leads with what's drawn in the order said, and closes with sources, never as a row", () => {
  const items = artifactsOf(FIXTURE_REPLIES[0]!.artifacts);
  const { lead, rest } = arrange(items);
  expect(lead.map((a) => a.kind)).toEqual(["stat", "chart", "sources"]);
  expect(rest).toEqual([]);
  const withTable = arrange(
    artifactsOf([
      { kind: "table", columns: ["a"], rows: [["1"]] },
      { kind: "sources", links: [{ label: "x", url: "https://example.org" }] },
    ]),
  );
  expect(withTable.lead.map((a) => a.kind)).toEqual(["table", "sources"]);
});

it("keeps every name's label on a chart of columns by drawing it as rows, and writes only every few moments", () => {
  const teams = ["Platform", "Growth", "Design", "Data", "Support", "Security"];
  expect(drawnAsRows("column", teams)).toBe(true);
  expect(drawnAsRows("column", ["Yes", "No", "Maybe"])).toBe(false);
  expect(drawnAsRows("column", ["Customer support", "Legal"])).toBe(true);
  expect(drawnAsRows("bar", teams)).toBe(false);
  expect(
    drawnAsRows(
      "column",
      Array.from({ length: 30 }, (_, i) => `${i + 1} Mar`),
    ),
  ).toBe(false);
  expect(isTimeLabels(["Q1", "Q2", "Q3"])).toBe(true);
  expect(isTimeLabels(["Mon", "Tue"])).toBe(true);
  expect(isTimeLabels(teams)).toBe(false);
  // Labels that don't all fit skip evenly, never run into each other.
  expect(labelEvery(30, 300, 54)).toBe(6);
  expect(labelEvery(5, 300, 54)).toBe(1);
});

it("draws seats as a half ring, left to right, with the majority across it", () => {
  // Every seat: from the left end over the top to the right, the outer arc then the inner back.
  expect(seatArc(0, 1, 0.5)).toBe("M -1 0 A 1 1 0 0 1 1 0 L 0.5 0 A 0.5 0.5 0 0 0 -0.5 0 Z");
  // Half the seats is straight up, past the ring's outer edge.
  const half = seatLine(0.5, 0.6);
  expect(half.x1).toBeCloseTo(0, 5);
  expect(half.y1).toBeCloseTo(-0.56, 2);
  expect(half.y2).toBeCloseTo(-1.1, 2);
  expect(half.ly).toBeLessThan(half.y2);
});
