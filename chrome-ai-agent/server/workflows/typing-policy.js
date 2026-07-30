const SEARCH_TERMS = /\b(search|filter|query|find|lookup)\b/i;
const WRITE_TERMS = /\b(note|notes|comment|comments|diagnosis|assessment|plan|prescription|medication|order|result|clinical)\b/i;
const URN_TERMS = /^(urn|registration\s*no|registrationno)$/i;

function shadowKey(value) {
  return JSON.stringify(Array.isArray(value) ? value : []);
}

function observedTarget(action, page) {
  return (page?.elements || []).find(element =>
    Number(element?.frameId || 0) === Number(action?.frameId || 0) &&
    String(element?.selector || "") === String(action?.selector || "") &&
    shadowKey(element?.shadowPath) === shadowKey(action?.shadowPath));
}

function semanticText(element) {
  return [
    element?.label,
    element?.ariaLabel,
    element?.placeholder,
    element?.name,
    element?.text,
    element?.valueText
  ].filter(Boolean).join(" ").trim();
}

function isUrnControl(element) {
  return [element?.label, element?.ariaLabel, element?.name]
    .some(value => URN_TERMS.test(String(value || "").trim()));
}

export function validateTrakCareTypingTarget(action, page, options = {}) {
  const element = observedTarget(action, page);
  if (!element) return { allowed: false, purpose: "", reason: "Typing target was not observed." };
  const textInput = element.controlKind === "text-input" ||
    (["input", "textarea"].includes(String(element.tag || "").toLowerCase()) &&
      !["button", "submit", "reset", "checkbox", "radio", "hidden"].includes(String(element.type || "").toLowerCase()));
  if (!textInput || element.disabled || element.readOnly || element.sensitive) {
    return { allowed: false, purpose: "", reason: "Typing target is not an enabled, non-sensitive text input." };
  }

  const deterministicUrn = !options.providerPlanned &&
    options.goalId === "patient_search.enter_urn" &&
    isUrnControl(element);
  if (deterministicUrn) return { allowed: true, purpose: "urn", reason: "" };
  if (isUrnControl(element)) {
    return { allowed: false, purpose: "", reason: "URN typing is restricted to the deterministic Patient Search action." };
  }

  const semantics = semanticText(element);
  if (options.providerPlanned && SEARCH_TERMS.test(semantics) && !WRITE_TERMS.test(semantics)) {
    return { allowed: true, purpose: "search_filter", reason: "" };
  }
  return { allowed: false, purpose: "", reason: "Workflow typing is limited to observed read-only search or filter controls." };
}
