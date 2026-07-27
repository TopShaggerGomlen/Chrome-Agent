import fs from "node:fs/promises";
import { FileBlob, SpreadsheetFile } from "@oai/artifact-tool";

const inputPath = "D:\\Program FIles\\Downloads\\Stone_Study_Data.xlsx";
const input = await FileBlob.load(inputPath);
const workbook = await SpreadsheetFile.importXlsx(input);

if (process.argv.includes("--instructions-only")) {
  const instructionsOnly = await workbook.inspect({
    kind: "table",
    range: "'Instructions'!A1:C39",
    include: "values,formulas",
    tableMaxRows: 39,
    tableMaxCols: 3,
    tableMaxCellChars: 1500,
    maxChars: 50000,
  });
  console.log(instructionsOnly.ndjson);
  process.exit(0);
}

if (process.argv.includes("--pending-summary")) {
  const dataSheetOnly = workbook.worksheets.getItem("Data Collection");
  for (let row = 4; row <= 61; row += 1) {
    const n = dataSheetOnly.getRange(`A${row}`).values?.[0]?.[0] ?? null;
    const mrn = dataSheetOnly.getRange(`F${row}`).values?.[0]?.[0] ?? null;
    const dm = dataSheetOnly.getRange(`K${row}`).values?.[0]?.[0] ?? null;
    const date = dataSheetOnly.getRange(`C${row}`).values?.[0]?.[0] ?? null;
    console.log(JSON.stringify({ row, patientNumber: n, mrn, surgeryDate: date, dm }));
  }
  process.exit(0);
}

const summary = await workbook.inspect({
  kind: "workbook,sheet,table",
  maxChars: 12000,
  tableMaxRows: 6,
  tableMaxCols: 110,
  tableMaxCellChars: 160,
});
console.log("SUMMARY");
console.log(summary.ndjson);

const headers = await workbook.inspect({
  kind: "table",
  range: "'Data Collection'!A1:CW8",
  include: "values,formulas",
  tableMaxRows: 8,
  tableMaxCols: 110,
  tableMaxCellChars: 300,
  maxChars: 50000,
});
console.log("HEADERS_AND_SAMPLE");
console.log(headers.ndjson);

const formulas = await workbook.inspect({
  kind: "formula",
  sheetId: "Data Collection",
  maxResults: 300,
  maxChars: 30000,
});
console.log("FORMULAS");
console.log(formulas.ndjson);

const errors = await workbook.inspect({
  kind: "match",
  searchTerm: "#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A",
  options: { useRegex: true, maxResults: 100 },
  summary: "formula error scan",
});
console.log("ERRORS");
console.log(errors.ndjson);

const instructions = await workbook.inspect({
  kind: "table",
  range: "'Instructions'!A1:C39",
  include: "values,formulas",
  tableMaxRows: 39,
  tableMaxCols: 3,
  tableMaxCellChars: 1000,
  maxChars: 30000,
});
console.log("INSTRUCTIONS");
console.log(instructions.ndjson);

const targets = [
  ["A", "#"],
  ["C", "Date of Surgery"],
  ["F", "Patient MRN"],
  ["K", "DM"],
  ["L", "HgbA1c"],
  ["M", "HTN"],
  ["N", "CVD"],
  ["P", "Recurrent UTI"],
  ["Q", "Recent Abx"],
  ["R", "Indwelling Catheter"],
  ["S", "Previous Stone Surg."],
  ["T", "Date of Prev. Surgery"],
  ["V", "BPH"],
  ["W", "Prostatic Medications"],
  ["X", "Prostatic Surgery"],
  ["Y", "ASA Score"],
  ["Z", "Pre-op Creatinine"],
  ["AA", "Date of Creatinine Test"],
  ["AB", "UA Nitrite"],
  ["AC", "UA Pyuria"],
  ["AD", "Urine pH"],
  ["AE", "Urine Specific Gravity"],
  ["AF", "Preop Urine Culture"],
  ["AG", "Treated with Antibiotic"],
  ["AH", "Repeat Urine Culture"],
  ["AI", "Date of Urine Culture"],
  ["AL", "Date of CT Pre-op"],
  ["BF", "Perinephric Stranding"],
  ["BG", "Anatomical Anomaly"],
  ["BH", "Specify Anomaly"],
  ["BO", "Prophylactic Abx"],
  ["BP", "UAS Used"],
  ["CE", "Est. Blood Loss"],
  ["CN", "Discharge on Abx"],
  ["CO", "Discharge Abx"],
  ["CS", "Post-op 1st Image Type"],
  ["CT", "Date of 1st Post-op Image"],
  ["CU", "Residual Stone"],
  ["CV", "Residual Stone Size"],
  ["CW", "Post-op Hydronephrosis"],
];
const dataSheet = workbook.worksheets.getItem("Data Collection");
const targetRows = [];
for (let row = 4; row <= 61; row += 1) {
  const record = { row };
  for (const [column, label] of targets) {
    record[label] = dataSheet.getRange(`${column}${row}`).values?.[0]?.[0] ?? null;
  }
  targetRows.push(record);
}
console.log("TARGET_ROWS");
console.log(JSON.stringify(targetRows));

const preview = await workbook.render({
  sheetName: "Data Collection",
  range: "A1:CW8",
  scale: 1,
  format: "png",
});
await fs.writeFile(
  "C:\\Users\\abduw\\OneDrive\\Documents\\Chrome Agent\\.codex-tmp\\stone-study\\data-collection.png",
  new Uint8Array(await preview.arrayBuffer()),
);
