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
