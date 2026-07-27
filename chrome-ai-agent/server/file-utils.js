import ExcelJS from "exceljs";
import { OfficeParser } from "officeparser";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_TEXT_CHARS = 120000;
const MAX_SAMPLE_ROWS = 20;
const MAX_ROW_INDEX_ROWS = 2000;
const MAX_ROW_INDEX_CHARS = 30000;

function extensionFor(name) {
  const match = String(name || "").toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] || "";
}

function cellText(cell) {
  if (!cell) return "";
  if (cell.formula) return `=${cell.formula}`;
  if (cell.text) return String(cell.text).trim();
  if (cell.value === null || cell.value === undefined) return "";
  return String(cell.value).trim();
}

function indexCellText(cell) {
  if (cell?.value instanceof Date && !Number.isNaN(cell.value.getTime())) {
    const year = cell.value.getFullYear();
    const month = String(cell.value.getMonth() + 1).padStart(2, "0");
    const day = String(cell.value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return cellText(cell);
}

function normalizedKey(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function rowValues(row, columnCount) {
  return Array.from({ length: columnCount }, (_, index) => cellText(row.getCell(index + 1)));
}

function identifierColumnScore(header) {
  const raw = String(header || "").trim();
  const key = normalizedKey(raw);
  if (raw === "#") return 100;
  if (/\b(?:mrn|urn)\b/.test(key)) return 95;
  if (/\b(?:date of surgery|surgery date|procedure date)\b/.test(key)) return 90;
  if (/\b(?:patient|record|medical record) (?:number|no|id)\b/.test(key)) return 85;
  if (key === "id" || key.endsWith(" id")) return 60;
  return 0;
}

function workbookRowIndex(worksheet, headerRow, headers) {
  const candidates = headers
    .map((header, index) => ({
      columnNumber: index + 1,
      header,
      score: identifierColumnScore(header)
    }))
    .filter(column => column.score > 0)
    .sort((left, right) => right.score - left.score || left.columnNumber - right.columnNumber);
  const strongCandidates = candidates.filter(column => column.score >= 80);
  const columns = (strongCandidates.length ? strongCandidates : candidates)
    .slice(0, 6)
    .sort((left, right) => left.columnNumber - right.columnNumber);

  if (!columns.length) return null;

  const rows = [];
  let characterCount = 0;
  const lastRow = Math.min(worksheet.rowCount, headerRow + MAX_ROW_INDEX_ROWS);
  let truncated = lastRow < worksheet.rowCount;

  for (let rowNumber = headerRow + 1; rowNumber <= lastRow; rowNumber += 1) {
    const values = columns.map(column => indexCellText(
      worksheet.getRow(rowNumber).getCell(column.columnNumber)
    ));
    if (!values.some(Boolean)) continue;
    const indexedRow = [rowNumber, ...values];
    const rowCharacters = JSON.stringify(indexedRow).length;
    if (characterCount + rowCharacters > MAX_ROW_INDEX_CHARS) {
      truncated = true;
      break;
    }
    rows.push(indexedRow);
    characterCount += rowCharacters;
  }

  return {
    headers: ["Excel row", ...columns.map(column => column.header)],
    rows,
    truncated
  };
}

function inferHeaderRow(worksheet) {
  let best = { rowNumber: 1, score: -1 };
  const limit = Math.min(Math.max(worksheet.rowCount, 1), 20);

  for (let rowNumber = 1; rowNumber <= limit; rowNumber += 1) {
    const values = rowValues(worksheet.getRow(rowNumber), Math.max(worksheet.columnCount, 1));
    const nonEmpty = values.filter(Boolean);
    const unique = new Set(nonEmpty.map(normalizedKey)).size;
    const textLike = nonEmpty.filter(value => Number.isNaN(Number(value)) && !value.startsWith("=")).length;
    const score = nonEmpty.length >= 2 ? (nonEmpty.length * 2) + unique + textLike : nonEmpty.length;
    if (score > best.score) best = { rowNumber, score };
  }

  return best.rowNumber;
}

function workbookSheetSummary(worksheet) {
  const headerRow = inferHeaderRow(worksheet);
  const columnCount = Math.min(Math.max(worksheet.columnCount, 1), 120);
  const headers = rowValues(worksheet.getRow(headerRow), columnCount);
  const rowIndex = workbookRowIndex(worksheet, headerRow, headers);
  const sampleRows = [];
  const lastSampleRow = Math.min(worksheet.rowCount, headerRow + MAX_SAMPLE_ROWS);

  for (let rowNumber = headerRow + 1; rowNumber <= lastSampleRow; rowNumber += 1) {
    const values = rowValues(worksheet.getRow(rowNumber), columnCount);
    if (values.some(Boolean)) sampleRows.push({ rowNumber, values });
  }

  return {
    name: worksheet.name,
    rowCount: worksheet.rowCount,
    columnCount: worksheet.columnCount,
    inferredHeaderRow: headerRow,
    rowIndex,
    headers,
    sampleRows,
    tables: Array.from(worksheet.tables?.values?.() || []).map(table => ({
      name: table.name,
      ref: table.table?.ref || ""
    }))
  };
}

export function decodeFilePayload(dataBase64) {
  if (typeof dataBase64 !== "string" || !dataBase64) {
    throw new Error("Missing file data.");
  }
  const buffer = Buffer.from(dataBase64, "base64");
  if (!buffer.length) throw new Error("The uploaded file is empty.");
  if (buffer.length > MAX_FILE_BYTES) throw new Error("Files are limited to 10 MB.");
  return buffer;
}

export async function inspectUploadedFile({ name, type, buffer }) {
  const extension = extensionFor(name);

  if (["xls", "xlsm"].includes(extension)) {
    throw new Error("Only .xlsx workbooks are supported. .xls and .xlsm files are not accepted.");
  }

  if (extension === "xlsx") {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheets = workbook.worksheets.map(workbookSheetSummary);
    return {
      kind: "workbook",
      name,
      type,
      sheets,
      context: JSON.stringify({
        workbook: name,
        sheets
      }, null, 2)
    };
  }

  if (!["docx", "pptx", "pdf"].includes(extension)) {
    throw new Error("Unsupported document type. Attach text, images, .xlsx, .docx, .pptx, or .pdf files.");
  }

  const ast = await OfficeParser.parseOffice(buffer);
  const extracted = typeof ast.toText === "function" ? ast.toText() : "";
  const text = String(extracted || "").replace(/\u0000/g, "").trim();

  return {
    kind: "document",
    name,
    type,
    context: text.slice(0, MAX_DOCUMENT_TEXT_CHARS),
    truncated: text.length > MAX_DOCUMENT_TEXT_CHARS
  };
}

function cloneStyle(style) {
  if (!style || typeof style !== "object") return {};
  return structuredClone(style);
}

function translateFormula(formula, sourceRow, targetRow) {
  const offset = targetRow - sourceRow;
  return String(formula || "").replace(/(\$?[A-Z]{1,3})(\$?)(\d+)/g, (match, column, rowAbsolute, rowNumber) => {
    if (rowAbsolute) return match;
    return `${column}${Math.max(1, Number(rowNumber) + offset)}`;
  });
}

function findDataEndRow(worksheet, headerRow, mappedColumns) {
  for (let rowNumber = worksheet.rowCount; rowNumber > headerRow; rowNumber -= 1) {
    if (mappedColumns.some(columnNumber => cellText(worksheet.getRow(rowNumber).getCell(columnNumber)))) {
      return rowNumber;
    }
  }
  return headerRow;
}

function resolveColumnMap(worksheet, headerRow, records, requestedMap = {}) {
  const headers = rowValues(worksheet.getRow(headerRow), Math.max(worksheet.columnCount, 1));
  const byHeader = new Map();
  headers.forEach((header, index) => {
    const key = normalizedKey(header);
    if (key && !byHeader.has(key)) byHeader.set(key, index + 1);
  });

  const recordKeys = Array.from(new Set(records.flatMap(record => Object.keys(record || {}))));
  const columns = {};
  const unresolved = [];

  for (const key of recordKeys) {
    const requested = requestedMap[key];
    let columnNumber = Number.isInteger(requested) ? requested : 0;
    if (!columnNumber && requested) columnNumber = byHeader.get(normalizedKey(requested)) || 0;
    if (!columnNumber) columnNumber = byHeader.get(normalizedKey(key)) || 0;
    if (!columnNumber) unresolved.push(key);
    else columns[key] = columnNumber;
  }

  if (unresolved.length) {
    const error = new Error(
      `I could not match these fields to workbook columns: ${unresolved.join(", ")}. Available headers: ${headers.filter(Boolean).join(", ")}.`
    );
    error.code = "NEEDS_INPUT";
    error.details = { unresolved, headers };
    throw error;
  }

  return columns;
}

function copyTemplateRow(worksheet, sourceRowNumber, targetRowNumber) {
  if (sourceRowNumber <= 0 || sourceRowNumber === targetRowNumber) return;
  const sourceRow = worksheet.getRow(sourceRowNumber);
  const targetRow = worksheet.getRow(targetRowNumber);
  targetRow.height = sourceRow.height;
  targetRow.hidden = sourceRow.hidden;
  targetRow.outlineLevel = sourceRow.outlineLevel;

  for (let columnNumber = 1; columnNumber <= Math.max(worksheet.columnCount, sourceRow.cellCount); columnNumber += 1) {
    const sourceCell = sourceRow.getCell(columnNumber);
    const targetCell = targetRow.getCell(columnNumber);
    targetCell.style = cloneStyle(sourceCell.style);
    if (sourceCell.formula) {
      targetCell.value = {
        formula: translateFormula(sourceCell.formula, sourceRowNumber, targetRowNumber),
        result: sourceCell.result
      };
    }
  }
}

export async function updateWorkbookBuffer(buffer, plan) {
  const records = Array.isArray(plan?.records) ? plan.records.filter(record => record && typeof record === "object") : [];
  if (!records.length) throw new Error("No workbook rows were supplied.");

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const worksheet = plan.sheet
    ? workbook.getWorksheet(plan.sheet)
    : workbook.worksheets.length === 1
      ? workbook.worksheets[0]
      : null;

  if (!worksheet) {
    const error = new Error(`Choose a worksheet: ${workbook.worksheets.map(sheet => sheet.name).join(", ")}.`);
    error.code = "NEEDS_INPUT";
    throw error;
  }

  const headerRow = Number.isInteger(plan.headerRow) && plan.headerRow > 0
    ? plan.headerRow
    : inferHeaderRow(worksheet);
  const columnMap = resolveColumnMap(worksheet, headerRow, records, plan.columnMap);
  const mappedColumns = Object.values(columnMap);
  const dataEndRow = findDataEndRow(worksheet, headerRow, mappedColumns);
  const explicitStartRow = Number.isInteger(plan.startRow) && plan.startRow > headerRow ? plan.startRow : 0;
  const startRow = explicitStartRow || dataEndRow + 1;
  const existingTemplateRow = startRow <= worksheet.rowCount && mappedColumns.every(column => !cellText(worksheet.getRow(startRow).getCell(column)));
  const templateRow = existingTemplateRow ? startRow : Math.max(headerRow + 1, dataEndRow);

  records.forEach((record, index) => {
    const rowNumber = startRow + index;
    if (rowNumber > worksheet.rowCount || (index > 0 && rowNumber !== templateRow)) {
      copyTemplateRow(worksheet, templateRow, rowNumber);
    }
    const row = worksheet.getRow(rowNumber);
    for (const [key, columnNumber] of Object.entries(columnMap)) {
      row.getCell(columnNumber).value = record[key] ?? "";
    }
  });

  const output = await workbook.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(output),
    sheet: worksheet.name,
    startRow,
    rowCount: records.length
  };
}
