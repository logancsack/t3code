import { describe, expect, it } from "vite-plus/test";

import {
  askAboutFilePrompt,
  filterAndSortCsvRows,
  parseCsvTable,
  sameOriginShareSrc,
} from "./csvViewer.logic";

describe("parseCsvTable", () => {
  it("parses UTF-8 BOM, quoted commas, multiline fields, and normalizes jagged rows", () => {
    const csv =
      '\uFEFFDepartment,Amount,Notes\r\nSales,"$1,250.50","Line 1\nLine 2"\r\nFinance,($450.00)\r\n';
    const parsed = parseCsvTable(csv);
    expect(parsed.columns).toEqual(["Department", "Amount", "Notes"]);
    expect(parsed.rows).toEqual([
      ["Sales", "$1,250.50", "Line 1\nLine 2"],
      ["Finance", "($450.00)", ""],
    ]);
    expect(parsed.truncated).toBe(false);
  });

  it("handles semicolon-delimited CSV and empty inputs cleanly", () => {
    expect(parseCsvTable("   \n  ")).toEqual({ columns: [], rows: [], truncated: false });
    const semi = parseCsvTable("Name;Share\nNorth;42.5%\nSouth;57.5%\n");
    expect(semi.columns).toEqual(["Name", "Share"]);
    expect(semi.rows).toEqual([
      ["North", "42.5%"],
      ["South", "57.5%"],
    ]);
  });
});

describe("filterAndSortCsvRows", () => {
  const rows = [
    ["Sales", "$1,250.50", "12.5%"],
    ["Finance", "($450.00)", "-5%"],
    ["Engineering", "$300.00", ""],
    ["Ops", "$95.00", "2.1%"],
  ];

  it("filters case-insensitively across all cells", () => {
    expect(filterAndSortCsvRows(rows, "eng", null)).toEqual([["Engineering", "$300.00", ""]]);
    expect(filterAndSortCsvRows(rows, "450", null)).toEqual([["Finance", "($450.00)", "-5%"]]);
  });

  it("sorts currency, accounting negatives, percentages numerically and keeps blanks last", () => {
    expect(
      filterAndSortCsvRows(rows, "", { column: 1, direction: "asc" }).map((r) => r[0]),
    ).toEqual(["Finance", "Ops", "Engineering", "Sales"]);
    expect(
      filterAndSortCsvRows(rows, "", { column: 1, direction: "desc" }).map((r) => r[0]),
    ).toEqual(["Sales", "Engineering", "Ops", "Finance"]);
    expect(
      filterAndSortCsvRows(rows, "", { column: 2, direction: "desc" }).map((r) => r[0]),
    ).toEqual(["Sales", "Ops", "Finance", "Engineering"]);
  });
});

describe("sameOriginShareSrc and askAboutFilePrompt", () => {
  it("normalizes share links to the active origin using the share id", () => {
    expect(
      sameOriginShareSrc(
        "https://aldo.computer/s/w0q4HiVb3DSgQvlTiVxTrA",
        "w0q4HiVb3DSgQvlTiVxTrA",
        "http://localhost:3000",
      ),
    ).toBe("http://localhost:3000/s/w0q4HiVb3DSgQvlTiVxTrA");
    expect(sameOriginShareSrc("/s/w0q4HiVb3DSgQvlTiVxTrA", null, "https://aldo.computer")).toBe(
      "https://aldo.computer/s/w0q4HiVb3DSgQvlTiVxTrA",
    );
  });

  it("anchors follow-up questions to the sanitized file title", () => {
    expect(askAboutFilePrompt('Cedar "H1"\nModel.xlsx', "  Add a July scenario  ")).toBe(
      "About \"Cedar 'H1' Model.xlsx\": Add a July scenario",
    );
  });
});
