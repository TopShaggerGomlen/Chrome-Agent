import assert from "node:assert/strict";
import test from "node:test";
import ExcelJS from "exceljs";
import { strToU8, zipSync } from "fflate";
import { inspectUploadedFile, updateWorkbookBuffer } from "./file-utils.js";

async function templateWorkbookBuffer() {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Results");
  worksheet.getCell("A1").value = "Lead export template";
  worksheet.mergeCells("A1:D1");
  worksheet.getRow(2).values = ["Name", "URL", "Status", "Computed"];
  worksheet.getRow(2).font = { bold: true, color: { argb: "FFFFFFFF" } };
  worksheet.getRow(2).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF2457D6" } };
  worksheet.getCell("A3").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF0FF" } };
  worksheet.getCell("D3").value = { formula: 'A3&"-"&C3', result: "" };
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

async function widePatientWorkbookBuffer() {
  const workbook = new ExcelJS.Workbook();
  const worksheet = workbook.addWorksheet("Data Collection");
  worksheet.getRow(1).values = ["Study title"];
  worksheet.getRow(2).values = ["Section"];
  worksheet.getRow(3).values = [
    "#",
    "Center Code",
    "Date of Surgery",
    "Surgeon ID",
    "Surgery Type",
    "Patient MRN",
    ...Array.from({ length: 96 }, (_, index) => `Field ${index + 7}`)
  ];
  for (let patientNumber = 1; patientNumber <= 30; patientNumber += 1) {
    worksheet.getRow(patientNumber + 3).values = [
      patientNumber,
      "KAMC",
      new Date(2024, 0, patientNumber),
      "N/A",
      "FURS",
      `MRN-${patientNumber}`,
      ...Array.from({ length: 96 }, () => "sample")
    ];
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function simpleDocxBuffer() {
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?>
      <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
      </Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
      </Relationships>`),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body><w:p><w:r><w:t>Hello from the attached document.</w:t></w:r></w:p></w:body>
      </w:document>`)
  }));
}

test("inspects an xlsx template and infers its header row", async () => {
  const inspection = await inspectUploadedFile({
    name: "template.xlsx",
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await templateWorkbookBuffer()
  });

  assert.equal(inspection.kind, "workbook");
  assert.equal(inspection.sheets[0].name, "Results");
  assert.equal(inspection.sheets[0].inferredHeaderRow, 2);
  assert.deepEqual(inspection.sheets[0].headers.slice(0, 4), ["Name", "URL", "Status", "Computed"]);
});

test("includes later patient identifiers in compact workbook context", async () => {
  const inspection = await inspectUploadedFile({
    name: "patients.xlsx",
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: await widePatientWorkbookBuffer()
  });

  const rowIndex = inspection.sheets[0].rowIndex;
  assert.deepEqual(rowIndex.headers, ["Excel row", "#", "Date of Surgery", "Patient MRN"]);
  assert.ok(rowIndex.rows.some(row =>
    row[0] === 28 && row.includes("2024-01-25") && row.includes("MRN-25")
  ));
  assert.ok(inspection.context.slice(0, 12000).includes("MRN-25"));
});

test("writes records into the original workbook and carries template formatting and formulas forward", async () => {
  const result = await updateWorkbookBuffer(await templateWorkbookBuffer(), {
    sheet: "Results",
    headerRow: 2,
    columnMap: { name: "Name", url: "URL", status: "Status" },
    records: [
      { name: "First", url: "https://example.com/1", status: "Ready" },
      { name: "Second", url: "https://example.com/2", status: "Review" }
    ]
  });

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(result.buffer);
  const worksheet = workbook.getWorksheet("Results");

  assert.equal(worksheet.getCell("A1").value, "Lead export template");
  assert.equal(worksheet.getCell("A3").value, "First");
  assert.equal(worksheet.getCell("A4").value, "Second");
  assert.equal(worksheet.getCell("D3").formula, 'A3&"-"&C3');
  assert.equal(worksheet.getCell("D4").formula, 'A4&"-"&C4');
  assert.equal(worksheet.getCell("A4").fill.fgColor.argb, "FFEAF0FF");
});

test("asks for clarification when record fields do not match workbook headers", async () => {
  await assert.rejects(
    updateWorkbookBuffer(await templateWorkbookBuffer(), {
      sheet: "Results",
      records: [{ unknownField: "value" }]
    }),
    error => error.code === "NEEDS_INPUT" && /unknownField/.test(error.message)
  );
});

test("rejects macro-enabled workbooks", async () => {
  await assert.rejects(
    inspectUploadedFile({
      name: "unsafe.xlsm",
      type: "application/vnd.ms-excel.sheet.macroEnabled.12",
      buffer: Buffer.from("not a workbook")
    }),
    /Only \.xlsx/
  );
});

test("extracts text context from a docx attachment", async () => {
  const inspection = await inspectUploadedFile({
    name: "brief.docx",
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: simpleDocxBuffer()
  });

  assert.equal(inspection.kind, "document");
  assert.match(inspection.context, /Hello from the attached document/);
});
