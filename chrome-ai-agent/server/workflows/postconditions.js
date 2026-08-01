import { TRAKCARE_CONTRACT_SET } from "./trakcare-contracts.js";

function fingerprintValue(page) {
  return {
    url: String(page?.url || ""),
    title: String(page?.title || ""),
    chunks: (page?.chunks || []).map(chunk => [
      Number(chunk?.frameId || 0),
      String(chunk?.chunkId || ""),
      String(chunk?.text || "")
    ]),
    elements: (page?.elements || []).map(element => [
      Number(element?.frameId || 0),
      String(element?.selector || ""),
      String(element?.text || ""),
      String(element?.label || ""),
      String(element?.ariaLabel || "")
    ]),
    formValues: (page?.formValues || []).map(field => [
      Number(field?.frameId || 0),
      String(field?.selector || ""),
      String(field?.value || "")
    ]),
    scroll: page?.scroll || {},
    scrollableRegions: (page?.scrollableRegions || []).map(region => [
      Number(region?.frameId || 0),
      String(region?.selector || ""),
      Number(region?.scrollTop || 0)
    ])
  };
}

function fnv1a(value) {
  const text = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function workflowObservationFingerprint(page) {
  return fnv1a(fingerprintValue(page));
}

function titleTermsForContract(contractId) {
  const contract = TRAKCARE_CONTRACT_SET.pages[contractId] || {};
  if (contract.titleIncludes?.length) return [...contract.titleIncludes];
  if (contract.titleIncludesAny?.length) return [...contract.titleIncludesAny];
  return [];
}

function sameShadowPath(left, right) {
  return JSON.stringify(Array.isArray(left) ? left : []) ===
    JSON.stringify(Array.isArray(right) ? right : []);
}

export function planWorkflowPostcondition(action, page, goal) {
  if (!action) return null;
  if (action.type === "visualType") {
    return { kind: "semantic_urn_value_applied" };
  }
  const clickAction = ["click", "visualClick"].includes(action.type);
  if (clickAction && goal?.id === "chartbook.open_top_episode_menu") {
    return {
      kind: "trakcare_epr_menu_observed",
      frameId: Number(action.frameId || 0)
    };
  }
  if (clickAction && goal?.id === "chartbook.open_epr") {
    return {
      kind: "page_matches_any_contract",
      contractIds: ["active_problems"],
      titleTerms: [titleTermsForContract("active_problems")],
      failureReasonCode: "trakcare_active_problems_not_opened"
    };
  }
  if (clickAction && goal?.id === "comorbidities.anaesthesia_comments") {
    const observedTarget = (page?.elements || []).find(element =>
      String(element?.selector || "") === String(action?.selector || "") &&
      Number(element?.frameId || 0) === Number(action?.frameId || 0)
    );
    const actionText = [
      action?.description,
      action?.text,
      action?.ariaLabel,
      action?.label,
      observedTarget?.ariaLabel,
      observedTarget?.label,
      observedTarget?.text,
      observedTarget?.name
    ].join(" ").toLowerCase();
    const targetsOperationsExpansion =
      actionText.includes("operations") && actionText.includes("expand");
    const targetsOperativeForms = actionText.includes("operative forms");
    const targetsAnaesthesiaClearance = actionText.includes("anaesthesia clearance") &&
      (actionText.includes("row") || actionText.includes("open"));
    if (targetsAnaesthesiaClearance) {
      return {
        kind: "page_matches_any_contract",
        contractIds: ["anaesthesia_clearance"],
        titleTerms: [titleTermsForContract("anaesthesia_clearance")],
        failureReasonCode: "trakcare_anaesthesia_clearance_not_observed"
      };
    }
    if (goal?.exploration?.operativeForms?.operationsExpanded && targetsOperativeForms) {
      return {
        kind: "page_matches_any_contract",
        contractIds: ["operative_forms"],
        titleTerms: [titleTermsForContract("operative_forms")],
        failureReasonCode: "trakcare_operative_forms_not_observed"
      };
    }
    if (!goal?.exploration?.operativeForms?.operationsExpanded && targetsOperationsExpansion) return {
      kind: "trakcare_operative_forms_control_observed",
      frameId: Number(action.frameId || 0)
    };
  }
  const completionPageStates = Array.isArray(goal?.completionPageStates)
    ? goal.completionPageStates
    : [];
  if (clickAction && goal?.completionOnActionEffect) {
    return {
      kind: "observation_changed",
      previousFingerprint: workflowObservationFingerprint(page),
      completesGoal: true
    };
  }
  const completionControlTerms = Array.isArray(goal?.completionControlTerms)
    ? goal.completionControlTerms
    : [];
  const actionText = [
    action?.description,
    action?.text,
    action?.ariaLabel,
    action?.label
  ].join(" ").toLowerCase();
  const targetsDestination = !completionControlTerms.length ||
    completionControlTerms.some(term => actionText.includes(String(term).toLowerCase()));
  if (clickAction && completionPageStates.length && targetsDestination) {
    return {
      kind: "page_matches_any_contract",
      contractIds: [...completionPageStates],
      titleTerms: completionPageStates.map(titleTermsForContract)
    };
  }
  if (action.type === "type") {
    const frameId = Number(action.frameId || 0);
    const shadowPath = Array.isArray(action.shadowPath) ? [...action.shadowPath] : [];
    const previous = (page?.formValues || []).find(field =>
      Number(field?.frameId || 0) === frameId &&
      String(field?.selector || "") === String(action.selector || "") &&
      sameShadowPath(field?.shadowPath, shadowPath));
    return {
      kind: "field_value_applied",
      selector: String(action.selector || ""),
      frameId,
      shadowPath,
      expectedValue: String(action.text || ""),
      previousValue: String(previous?.value || "")
    };
  }
  return {
    kind: "observation_changed",
    previousFingerprint: workflowObservationFingerprint(page)
  };
}
