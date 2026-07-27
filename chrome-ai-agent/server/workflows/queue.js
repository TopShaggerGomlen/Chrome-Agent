import { createHash } from "node:crypto";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value) {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function patientRecordId({ mrn, surgeryDate, externalId }) {
  if (externalId) return externalId;
  const digest = createHash("sha256").update(`${mrn}\u0000${surgeryDate}`).digest("hex").slice(0, 16);
  return `patient_${digest}`;
}

/**
 * Parse a deliberately small queue format: URN,YYYY-MM-DD[,externalId].
 * CSV quoting is intentionally unsupported so a pasted queue cannot silently
 * change how patients are identified.
 */
export function parsePatientQueue(input) {
  const records = [];
  const errors = [];
  const urnAndDate = new Set();
  const externalIds = new Set();
  const lines = String(input ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index].trim();
    if (!line || line.startsWith("#")) continue;

    const cells = line.split(",").map((cell) => cell.trim());
    if (cells.length < 2 || cells.length > 3) {
      errors.push({ line: lineNumber, message: "Expected URN,YYYY-MM-DD[,externalId]." });
      continue;
    }

    const [urn, surgeryDate, externalId = ""] = cells;
    if (!urn) {
      errors.push({ line: lineNumber, message: "URN is required." });
      continue;
    }
    if (!isCalendarDate(surgeryDate)) {
      errors.push({ line: lineNumber, message: "Surgery date must be a real YYYY-MM-DD date." });
      continue;
    }

    const pair = `${urn}\u0000${surgeryDate}`;
    if (urnAndDate.has(pair)) {
      errors.push({ line: lineNumber, message: "URN and surgery date duplicate an earlier queue record." });
      continue;
    }
    if (externalId && externalIds.has(externalId)) {
      errors.push({ line: lineNumber, message: "External ID duplicates an earlier queue record." });
      continue;
    }

    urnAndDate.add(pair);
    if (externalId) externalIds.add(externalId);
    records.push({
      id: patientRecordId({ mrn: urn, surgeryDate, externalId }),
      // Keep the persisted key for compatibility with existing saved runs.
      mrn: urn,
      surgeryDate,
      ...(externalId ? { externalId } : {}),
      queueIndex: records.length,
    });
  }

  return { records, errors };
}

export function assertValidPatientQueue(input) {
  const parsed = parsePatientQueue(input);
  if (parsed.errors.length) {
    const details = parsed.errors.map((error) => `line ${error.line}: ${error.message}`).join(" ");
    throw new Error(`Invalid patient queue: ${details}`);
  }
  if (!parsed.records.length) throw new Error("Patient queue contains no records.");
  return parsed.records;
}

export { isCalendarDate };
