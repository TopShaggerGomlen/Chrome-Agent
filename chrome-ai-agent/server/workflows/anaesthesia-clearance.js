function normalized(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function isAsaField(field) {
  const semantic = [field?.label, field?.ariaLabel, field?.text].map(normalized);
  return semantic.some(value => value.toLowerCase() === "asa classification") ||
    normalized(field?.name).toLowerCase() === "q100a";
}

function asaNumber(value) {
  const text = normalized(value).toUpperCase();
  const match = text.match(/(?:^|\b)ASA\s*(I{1,3}|IV|V|[1-5])\b/) ||
    text.match(/^([1-5])\s+ASA\b/);
  if (!match) return null;
  const romans = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
  const number = romans[match[1]] || Number(match[1]);
  return Number.isInteger(number) && number >= 1 && number <= 5 ? number : null;
}

export function extractAnaesthesiaAsaEvidence(page, { pageStateId } = {}) {
  if (pageStateId !== "anaesthesia_clearance") return null;
  const candidates = (page?.formValues || []).filter(isAsaField).map(field => ({
    raw: normalized(field?.value),
    value: asaNumber(field?.value)
  })).filter(candidate => candidate.raw && candidate.value !== null);
  if (candidates.length !== 1) return null;
  const candidate = candidates[0];
  return {
    fieldId: "Y", status: "found", value: String(candidate.value),
    source: "Anaesthesia Clearance - ASA Classification", sourceDate: "",
    url: String(page?.url || ""), snippet: `ASA Classification: ${candidate.raw}`, note: ""
  };
}

export function filterAnaesthesiaProviderFields(fields, { pageStateId } = {}) {
  if (pageStateId !== "anaesthesia_clearance") return [];
  return (Array.isArray(fields) ? fields : []).filter(field =>
    ["K", "M", "N"].includes(String(field?.fieldId || "")) && field?.status === "found"
  );
}

export function isObservedAnaesthesiaClearanceRowAction(action, page) {
  if (action?.type !== "click") return false;
  const selector = String(action?.selector || "");
  const frameId = Number(action?.frameId || 0);
  const shadowPath = JSON.stringify(Array.isArray(action?.shadowPath) ? action.shadowPath : []);
  const target = (page?.elements || []).find(element =>
    String(element?.selector || "") === selector &&
    Number(element?.frameId || 0) === frameId &&
    JSON.stringify(Array.isArray(element?.shadowPath) ? element.shadowPath : []) === shadowPath
  );
  if (!target || target.visible === false || target.enabled === false || target.disabled) return false;
  return [target?.ariaLabel, target?.label, target?.text, target?.valueText, target?.name]
    .map(value => normalized(value).toLowerCase())
    .some(value => /^anaesthesia clearance row \d+$/.test(value));
}

function parseCalendarDate(value) {
  const text = normalized(value);
  const isoMatch = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  const dmyMatch = text.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
  const year = isoMatch ? Number(isoMatch[1]) : dmyMatch ? Number(dmyMatch[3]) : NaN;
  const month = isoMatch ? Number(isoMatch[2]) : dmyMatch ? Number(dmyMatch[2]) : NaN;
  const day = isoMatch ? Number(isoMatch[3]) : dmyMatch ? Number(dmyMatch[1]) : NaN;
  if (![year, month, day].every(Number.isInteger) || year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) {
    return "";
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return "";
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function clearanceRowIdentity(element) {
  return JSON.stringify({
    frameId: Number(element?.frameId || 0),
    selector: String(element?.selector || ""),
    shadowPath: Array.isArray(element?.shadowPath) ? element.shadowPath : []
  });
}

function clearanceRowCandidates(page) {
  const seen = new Set();
  return (page?.elements || []).flatMap(element => {
    if (element?.visible === false || element?.enabled === false || element?.disabled) return [];
    const semantic = [element?.ariaLabel, element?.label, element?.text, element?.valueText, element?.name]
      .map(normalized);
    const match = semantic.map(value => value.match(/^anaesthesia clearance row (\d+)$/i)).find(Boolean);
    if (!match || !String(element?.selector || "")) return [];
    const identity = clearanceRowIdentity(element);
    if (seen.has(identity)) return [];
    seen.add(identity);
    const rowNumber = Number(match[1]);
    return Number.isSafeInteger(rowNumber)
      ? [{
        element,
        rowNumber,
        createDate: parseCalendarDate(element?.rowCreateDate || element?.createDate)
      }]
      : [];
  });
}

export function selectAnaesthesiaClearanceRow(page, { surgeryDate } = {}) {
  const candidates = clearanceRowCandidates(page);
  const blocked = {
    status: "blocked",
    reasonCode: "trakcare_anaesthesia_clearance_row_not_resolved"
  };
  if (!candidates.length) return blocked;

  // Preserve the established direct-click behavior when the page exposes one
  // clearance and supplies no date metadata to compare.
  if (candidates.length === 1 && !candidates[0].createDate) {
    return {
      status: "selected",
      element: candidates[0].element,
      rowNumber: candidates[0].rowNumber,
      createDate: ""
    };
  }

  const surgery = parseCalendarDate(surgeryDate);
  const eligible = surgery
    ? candidates.filter(candidate => candidate.createDate && candidate.createDate <= surgery)
    : [];
  if (!eligible.length) return blocked;

  const latestDate = eligible.reduce((latest, candidate) =>
    candidate.createDate > latest ? candidate.createDate : latest, "");
  const latest = eligible.filter(candidate => candidate.createDate === latestDate);
  if (latest.length !== 1) return blocked;

  return {
    status: "selected",
    element: latest[0].element,
    rowNumber: latest[0].rowNumber,
    createDate: latest[0].createDate
  };
}
