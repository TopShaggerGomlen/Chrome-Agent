import { TRAKCARE_CONTRACT_SET } from "./trakcare-contracts.js";

function normalized(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function contractMatchesText(contract, value) {
  const text = normalized(value);
  const all = contract?.titleIncludes || [];
  const any = contract?.titleIncludesAny || [];
  return Boolean(
    (all.length && all.every(term => text.includes(normalized(term)))) ||
    (any.length && any.some(term => text.includes(normalized(term))))
  );
}

function structuralPageText(page) {
  return [
    page?.text,
    ...(page?.chunks || []).map(chunk => chunk?.text),
  ].filter(Boolean).join(" ");
}

function controlPageText(page) {
  return [
    ...(page?.elements || []).flatMap(element => [
      element?.text,
      element?.label,
      element?.ariaLabel,
      element?.valueText,
      element?.name,
    ]),
  ].filter(Boolean).join(" ");
}

export function classifyTrakCarePage(page) {
  const entries = Object.entries(TRAKCARE_CONTRACT_SET.pages);
  const titleMatches = entries
    .filter(([, contract]) => contractMatchesText(contract, page?.title))
    .sort((left, right) =>
      JSON.stringify(right[1]).length - JSON.stringify(left[1]).length);
  if (titleMatches.length) {
    return { id: titleMatches[0][0], confidence: 1, matchedBy: "title" };
  }

  const structure = structuralPageText(page);
  const structuralMatches = entries
    .filter(([, contract]) => contractMatchesText(contract, structure))
    .sort((left, right) =>
      JSON.stringify(right[1]).length - JSON.stringify(left[1]).length);
  if (structuralMatches.length) {
    return { id: structuralMatches[0][0], confidence: 0.75, matchedBy: "structure" };
  }

  const controls = controlPageText(page);
  const controlMatches = entries
    .filter(([, contract]) => contractMatchesText(contract, controls))
    .sort((left, right) =>
      JSON.stringify(right[1]).length - JSON.stringify(left[1]).length);
  return controlMatches.length
    ? { id: controlMatches[0][0], confidence: 0.6, matchedBy: "controls" }
    : null;
}

function pageMatches(page, contractId) {
  return classifyTrakCarePage(page)?.id === contractId;
}

function includesNormalized(values, value) {
  const candidate = normalized(value);
  return values.some(entry => normalized(entry) === candidate);
}

function prefixScore(prefixes, value) {
  return prefixes.some(prefix => String(value || "").startsWith(prefix)) ? 1 : 0;
}

function urnScore(element) {
  const contract = TRAKCARE_CONTRACT_SET.targets.urn;
  if (element?.disabled) return -1;
  if (!includesNormalized(contract.tags, element?.tag)) return -1;
  if (!includesNormalized(contract.types, element?.type)) return -1;
  if (!includesNormalized(contract.roles, element?.role)) return -1;
  const label = [element?.label, element?.ariaLabel, element?.text].find(value =>
    includesNormalized(contract.labels, value));
  const name = includesNormalized(contract.names, element?.name);
  if (!label && !name) return -1;
  return (label ? 8 : 0) + (name ? 12 : 0) + prefixScore(contract.idPrefixes, element?.selector);
}

function findScore(element) {
  const contract = TRAKCARE_CONTRACT_SET.targets.find;
  if (element?.disabled) return -1;
  if (!includesNormalized(contract.tags, element?.tag)) return -1;
  if (!includesNormalized(contract.types, element?.type)) return -1;
  const named = [element?.ariaLabel, element?.text, element?.label].some(value =>
    includesNormalized(contract.accessibleNames, value));
  if (!named) return -1;
  const role = includesNormalized(contract.roles, element?.role);
  return 10 + (role ? 6 : 0) + prefixScore(contract.idPrefixes, element?.selector);
}

function bestElement(elements, score) {
  return (elements || [])
    .map((element, index) => ({ element, index, score: score(element) }))
    .filter(candidate => candidate.score >= 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)[0]?.element || null;
}

function sameShadowPath(left, right) {
  const leftPath = Array.isArray(left) ? left : [];
  const rightPath = Array.isArray(right) ? right : [];
  return leftPath.length === rightPath.length &&
    leftPath.every((entry, index) => String(entry) === String(rightPath[index]));
}

function formValueFor(page, element) {
  return (page?.formValues || []).find(value =>
    Number(value?.frameId || 0) === Number(element?.frameId || 0) &&
    String(value?.selector || "") === String(element?.selector || "") &&
    sameShadowPath(value?.shadowPath, element?.shadowPath));
}

function collectionAction(type, element, text, description) {
  return {
    type,
    selector: element.selector,
    text,
    direction: "",
    pixels: 0,
    ms: 0,
    name: "",
    url: "",
    description,
    frameId: Number(element.frameId || 0),
    shadowPath: Array.isArray(element.shadowPath) ? [...element.shadowPath] : [],
  };
}

function blocked(goal, reasonCode, allowVisualFallback) {
  return {
    kind: "blocked",
    planningMode: "deterministic",
    goal,
    action: null,
    postcondition: null,
    reasonCode,
    allowVisualFallback,
  };
}

export function planTrakCareNavigation({ record, page } = {}) {
  if (!["queued", "patient_search"].includes(String(record?.phase || "")) ||
      !pageMatches(page, "patient_episode_search")) return null;

  const urn = bestElement(page?.elements, urnScore);
  if (!urn) return blocked("patient_search.enter_urn", "trakcare_search_controls_not_observed", true);

  const formValue = formValueFor(page, urn);
  if (!formValue) return blocked("patient_search.enter_urn", "trakcare_urn_state_unobserved", true);

  const actual = String(formValue.value || "").trim();
  const expected = String(record.mrn || "").trim();
  if (actual && actual !== expected) {
    return blocked("patient_search.enter_urn", "trakcare_urn_mismatch", false);
  }

  if (!actual) {
    return {
      kind: "action",
      planningMode: "deterministic",
      goal: "patient_search.enter_urn",
      action: collectionAction("type", urn, "{{URN}}", "Enter the queued URN in Patient Episode Search."),
      postcondition: {
        kind: "field_value_equals_queued_urn",
        frameId: Number(urn.frameId || 0),
        selector: urn.selector,
        shadowPath: Array.isArray(urn.shadowPath) ? [...urn.shadowPath] : [],
      },
      reasonCode: "trakcare_urn_empty",
      allowVisualFallback: false,
    };
  }

  const find = bestElement(page?.elements, findScore);
  if (!find) return blocked("patient_search.find", "trakcare_find_control_not_observed", true);

  return {
    kind: "action",
    planningMode: "deterministic",
    goal: "patient_search.find",
    action: collectionAction("click", find, "", "Find the queued patient."),
    postcondition: {
      kind: "page_matches_contract",
      contractId: "patient_list",
    },
    reasonCode: "trakcare_urn_matches",
    allowVisualFallback: false,
  };
}

export function matchesTrakCarePageContract(page, contractId) {
  return pageMatches(page, contractId);
}
