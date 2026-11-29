import JSZip from "jszip";
import { describe, expect, it } from "vite-plus/test";
import { extractWordReaderBlocks } from "./word-reader";

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

describe("extractWordReaderBlocks", () => {
  it("extracts headings, bold/italic paragraph runs, and tables in document order", async () => {
    const zip = new JSZip();
    zip.file(
      "word/document.xml",
      `<w:document ${NS}><w:body>
        <w:p><w:r><w:rPr><w:sz w:val="32"/></w:rPr><w:t>Cedar Services | CFO memo</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Three findings</w:t></w:r></w:p>
        <w:p>
          <w:r><w:rPr><w:b/></w:rPr><w:t>1. EBITDA: </w:t></w:r>
          <w:r><w:t>$327,560 actual versus $352,660 budget.</w:t></w:r>
        </w:p>
        <w:tbl>
          <w:tr><w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Actual</w:t></w:r></w:p></w:tc></w:tr>
          <w:tr><w:tc><w:p><w:r><w:t>EBITDA</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>$327,560</w:t></w:r></w:p></w:tc></w:tr>
        </w:tbl>
      </w:body></w:document>`,
    );
    const bytes = await zip.generateAsync({ type: "uint8array" });
    const blocks = await extractWordReaderBlocks(bytes);
    expect(blocks).toEqual([
      { kind: "heading", level: 1, text: "Cedar Services | CFO memo" },
      { kind: "heading", level: 2, text: "Three findings" },
      {
        kind: "paragraph",
        runs: [
          { text: "1. EBITDA: ", bold: true },
          { text: "$327,560 actual versus $352,660 budget." },
        ],
      },
      {
        kind: "table",
        rows: [
          ["Metric", "Actual"],
          ["EBITDA", "$327,560"],
        ],
      },
    ]);
  });
});
