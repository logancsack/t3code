import JSZip from "jszip";
import { describe, expect, it } from "vite-plus/test";
import { extractWordReaderBlocks } from "./word-reader";

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

describe("extractWordReaderBlocks", () => {
  it("extracts headings, bold/italic runs, automatic list markers, and merged-span tables", async () => {
    const zip = new JSZip();
    zip.file(
      "word/numbering.xml",
      `<w:numbering ${NS}>
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
          <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl>
        </w:abstractNum>
        <w:abstractNum w:abstractNumId="1">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val=""/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
        <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
      </w:numbering>`,
    );
    zip.file(
      "word/document.xml",
      `<w:document ${NS}><w:body>
        <w:p><w:r><w:rPr><w:sz w:val="32"/></w:rPr><w:t>Cedar Services | CFO memo</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Action steps</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Review North units</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Check June invoices</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Reconcile South COGS</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>No pricing changes yet</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc>
            <w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>Actual</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Budget</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
            <w:tc><w:p><w:r><w:t>North</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>South</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>Total</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body></w:document>`,
    );
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const blocks = await extractWordReaderBlocks(bytes);
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "Cedar Services | CFO memo" },
      { kind: "heading", level: 2, text: "Action steps" },
      {
        kind: "paragraph",
        runs: [{ text: "Review North units", bold: true }],
        list: { level: 0, marker: "1." },
      },
      {
        kind: "paragraph",
        runs: [{ text: "Check June invoices" }],
        list: { level: 1, marker: "a)" },
      },
      {
        kind: "paragraph",
        runs: [{ text: "Reconcile South COGS" }],
        list: { level: 0, marker: "2." },
      },
      {
        kind: "paragraph",
        runs: [{ text: "No pricing changes yet" }],
        list: { level: 0, marker: "•" },
      },
      {
        kind: "table",
        rows: [
          [{ text: "Metric", rowSpan: 2 }, { text: "Actual", colSpan: 2 }, { text: "Budget" }],
          [{ text: "North" }, { text: "South" }, { text: "Total" }],
        ],
      },
    ]);
  });

  it("preserves zero-started decimal lists and empty rows spanned by vertical merges", async () => {
    const zip = new JSZip();
    zip.file(
      "word/numbering.xml",
      `<w:numbering ${NS}>
        <w:abstractNum w:abstractNumId="0">
          <w:lvl w:ilvl="0"><w:start w:val="0"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
      </w:numbering>`,
    );
    zip.file(
      "word/document.xml",
      `<w:document ${NS}><w:body>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Baseline</w:t></w:r></w:p>
        <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Step one</w:t></w:r></w:p>
        <w:tbl>
          <w:tr>
            <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Group A</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>100</w:t></w:r></w:p></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>
            <w:tc><w:p/></w:tc>
          </w:tr>
          <w:tr>
            <w:tc><w:p><w:r><w:t>Group B</w:t></w:r></w:p></w:tc>
            <w:tc><w:p><w:r><w:t>200</w:t></w:r></w:p></w:tc>
          </w:tr>
        </w:tbl>
      </w:body></w:document>`,
    );
    const blocks = await extractWordReaderBlocks(await zip.generateAsync({ type: "uint8array" }));
    expect(blocks).toEqual([
      { kind: "paragraph", runs: [{ text: "Baseline" }], list: { level: 0, marker: "0." } },
      { kind: "paragraph", runs: [{ text: "Step one" }], list: { level: 0, marker: "1." } },
      {
        kind: "table",
        rows: [
          [{ text: "Group A", rowSpan: 2 }, { text: "100" }],
          [{ text: "" }],
          [{ text: "Group B" }, { text: "200" }],
        ],
      },
    ]);
  });
});
