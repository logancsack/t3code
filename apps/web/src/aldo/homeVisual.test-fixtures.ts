// Fixture replies for Home's visual answers, as Aldo's wire shape (unparsed): they stand in for a live
// answer where none can be had (screenshots, tests). Nothing here is real data.

const day = (i: number) =>
  new Date(Date.UTC(2026, 2, 1 + i)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export const FIXTURE_REPLIES: ReadonlyArray<{
  readonly text: string;
  readonly artifacts: ReadonlyArray<unknown>;
}> = [
  {
    text: "Fixture: the Greens and the Reds together reach 331 of 650 seats, five past the 326 needed.",
    artifacts: [
      { kind: "stat", title: "Seats needed for a majority", value: "326", detail: "of 650" },
      {
        kind: "chart",
        title: "Seats by party",
        type: "parliament",
        labels: ["Reds", "Blues", "Greens", "Yellows", "Others"],
        series: [
          {
            name: "Seats",
            values: [281, 214, 50, 62, 43],
            colors: ["#d6336c", "#3a6fd8", "#3f9f4a", "#e0a100", "#8a8a8a"],
          },
        ],
        reference: { value: 326, label: "Majority: 326" },
      },
      {
        kind: "sources",
        title: "Sources",
        links: [
          { label: "Fixture electoral commission", url: "https://example.org/results" },
          { label: "Fixture broadcaster", url: "https://example.com/live" },
        ],
      },
    ],
  },
  {
    text: "Fixture: a day in Lisbon, in the order that saves the most walking.",
    artifacts: [
      {
        kind: "timeline",
        title: "One day in Lisbon",
        items: [
          {
            title: "Pastéis at a corner bakery",
            when: "8:30",
            detail: "Get there before the tour groups; eat standing at the counter.",
            rating: "4.7 (12k)",
            hours: "Opens 8:00",
            mapUrl: "https://www.google.com/maps/search/?api=1&query=Lisbon+bakery",
            photo: {
              kind: "web_image",
              title: "Custard tarts on a plate",
              url: "/api/assistant/web-image/fixture-token-0001",
              sourceUrl: "https://example.org/tarts",
            },
          },
          {
            title: "Tram 28 up to the castle",
            when: "10:00",
            detail: "Board at the first stop to get a seat.",
            hours: "Runs until 21:00",
          },
          {
            title: "Lunch with a view",
            when: "13:00",
            rating: "4.5 (3.1k)",
            mapUrl: "https://www.google.com/maps/search/?api=1&query=Lisbon+viewpoint",
            photo: {
              kind: "web_image",
              title: "Rooftops and the river",
              url: "/api/assistant/web-image/fixture-token-0002",
              sourceUrl: "https://example.org/rooftops",
            },
          },
        ],
      },
    ],
  },
  {
    text: "Fixture: spend by team, and the last 30 days.",
    artifacts: [
      {
        kind: "chart",
        title: "Spend by team ($k)",
        type: "bar",
        labels: [
          "Platform infrastructure",
          "Growth",
          "Design systems",
          "Data science",
          "Customer support",
          "Security",
          "Mobile",
          "Finance operations",
          "Legal",
        ],
        series: [
          {
            name: "Spend",
            values: [182, 144, 96, 88, 75, 61, 52, 33, 21],
            colors: [
              "#3a6fd8",
              "#e8743b",
              "#20a39e",
              "#d6336c",
              "#e0a100",
              "#7b5cd6",
              "#3f9f4a",
              "#3aa0e0",
              "#946c4a",
            ],
          },
        ],
        unit: "$",
        reference: { value: 100, label: "Budget: 100" },
      },
      {
        kind: "chart",
        title: "Daily signups, last 30 days",
        type: "line",
        labels: Array.from({ length: 30 }, (_, i) => day(i)),
        series: [
          {
            name: "Signups",
            values: Array.from({ length: 30 }, (_, i) =>
              Math.round(120 + i * 3 + 18 * Math.sin(i / 2)),
            ),
          },
        ],
        reference: { value: 160, label: "Target: 160" },
      },
    ],
  },
];
