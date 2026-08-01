import { TRAKCARE_CONTRACT_SET } from "./trakcare-contracts.js";
import { currentContractGoal } from "./goal-engine.js";
import { selectAnaesthesiaClearanceRow } from "./anaesthesia-clearance.js";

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

// These destinations are exposed inside chart menus. Their labels can appear
// in visible body text while the destination is still closed, so only a
// destination heading may establish their page identity.
const HEADING_IDENTITY_CONTRACT_IDS = Object.freeze([
  "active_problems",
  "operative_forms",
]);
const HEADING_IDENTITY_CONFIDENCE = 1;

function scopedChunkMatches(entries, page) {
  const scopedContracts = new Map(entries.filter(([id]) =>
    HEADING_IDENTITY_CONTRACT_IDS.includes(id)
  ));
  const matches = [];
  for (const [chunkIndex, chunk] of (page?.chunks || []).entries()) {
    const heading = chunk?.heading;
    if (!heading) continue;
    for (const [id, contract] of scopedContracts) {
      if (contractMatchesText(contract, heading)) {
        matches.push({ id, chunkIndex });
      }
    }
  }
  return matches;
}

function controlPageText(page) {
  return [
    ...(page?.elements || []).filter(element => element?.visible !== false).flatMap(element => [
      element?.text,
      element?.label,
      element?.ariaLabel,
      element?.valueText,
      element?.name,
    ]),
    ...(page?.formValues || []).flatMap(field => [field?.label, field?.ariaLabel, field?.name]),
  ].filter(Boolean).join(" ");
}

function contractMatchesControlSignature(contract, value) {
  const text = normalized(value);
  const required = contract?.controlIncludesAll || [];
  return required.length > 0 && required.every(term => text.includes(normalized(term)));
}

export function classifyTrakCarePage(page) {
  const entries = Object.entries(TRAKCARE_CONTRACT_SET.pages);
  const controls = controlPageText(page);
  const signatureMatches = entries.filter(([, contract]) =>
    contractMatchesControlSignature(contract, controls)
  );
  if (signatureMatches.length) {
    return { id: signatureMatches[0][0], confidence: 1, matchedBy: "control_signature" };
  }

  const scopedMatches = scopedChunkMatches(entries, page);
  if (scopedMatches.length) {
    if (scopedMatches.length !== 1) return null;
    return {
      id: scopedMatches[0].id,
      confidence: HEADING_IDENTITY_CONFIDENCE,
      matchedBy: "structure",
    };
  }

  const titleMatches = entries
    .filter(([, contract]) => contractMatchesText(contract, page?.title))
    .sort((left, right) =>
      JSON.stringify(right[1]).length - JSON.stringify(left[1]).length);
  if (titleMatches.length) {
    return { id: titleMatches[0][0], confidence: 1, matchedBy: "title" };
  }

  const structure = structuralPageText(page);
  const structuralMatches = entries
    .filter(([id, contract]) =>
      !HEADING_IDENTITY_CONTRACT_IDS.includes(id) && contractMatchesText(contract, structure)
    )
    .sort((left, right) =>
      JSON.stringify(right[1]).length - JSON.stringify(left[1]).length);
  if (structuralMatches.length) {
    return { id: structuralMatches[0][0], confidence: 0.75, matchedBy: "structure" };
  }

  const controlMatches = entries
    .filter(([id, contract]) =>
      !HEADING_IDENTITY_CONTRACT_IDS.includes(id) && contractMatchesText(contract, controls)
    )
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

function semanticControlValues(element) {
  return [...new Set([
    element?.ariaLabel,
    element?.label,
    element?.text,
    element?.valueText,
    element?.name,
  ].map(normalized).filter(Boolean))];
}

function episodeRowNumber(element) {
  const match = semanticControlValues(element)
    .map(value => value.match(/\brow\s+(\d+)\s*$/i))
    .find(Boolean);
  if (!match) return null;
  const rowNumber = Number(match[1]);
  return Number.isSafeInteger(rowNumber) && rowNumber >= 0 ? rowNumber : null;
}

function topEpisodeTarget(elements) {
  const rowElements = (elements || [])
    .map(element => ({ element, rowNumber: episodeRowNumber(element) }))
    .filter(candidate => candidate.rowNumber !== null);
  if (!rowElements.length) {
    return { reasonCode: "trakcare_top_episode_row_not_observed", menu: null };
  }

  const frameIds = [...new Set(rowElements.map(candidate =>
    Number(candidate.element?.frameId || 0)
  ))];
  if (frameIds.length !== 1) {
    return { reasonCode: "trakcare_top_episode_menu_unscoped", menu: null };
  }

  const frameId = frameIds[0];
  const rowNumber = Math.min(...rowElements.map(candidate => candidate.rowNumber));
  const expected = normalized(`Episode List Action Menu Row ${rowNumber}`);
  const menus = rowElements
    .filter(candidate =>
      Number(candidate.element?.frameId || 0) === frameId &&
      semanticControlValues(candidate.element).includes(expected)
    )
    .map(candidate => candidate.element);
  if (!menus.length || menus.every(menu => menu?.disabled)) {
    return { reasonCode: "trakcare_top_episode_menu_not_observed", menu: null };
  }
  if (menus.length !== 1) {
    return { reasonCode: "trakcare_top_episode_menu_unscoped", menu: null };
  }
  return { reasonCode: "", menu: menus[0] };
}

function eprMenuItems(elements) {
  return (elements || []).filter(element => {
    const role = normalized(element?.role);
    const tag = normalized(element?.tag);
    const supportedControl = ["button", "link", "menuitem"].includes(role) ||
      ["a", "button", "input"].includes(tag);
    return supportedControl &&
      semanticControlValues(element).some(value =>
        /^epr(?:\s+link)?(?:[.\s]|$)/i.test(value)
      );
  });
}

function eprAction(element) {
  return {
    kind: "action",
    planningMode: "deterministic",
    goal: "chartbook.open_epr",
    action: collectionAction(
      "click",
      element,
      "",
      "Open EPR from the top displayed episode's observed action menu."
    ),
    postcondition: {
      kind: "page_matches_contract",
      contractId: "active_problems",
      failureReasonCode: "trakcare_active_problems_not_opened",
    },
    reasonCode: "trakcare_top_episode_epr_observed",
    allowVisualFallback: false,
  };
}

const OPERATIONS_ACCESSIBLE_NAME = "operations has data. press enter to expand sub menus";
const OPERATIVE_FORMS_READY_ACCESSIBLE_NAMES = Object.freeze([
  "operative forms has data",
  "operative forms selected has data"
]);
const OPERATIVE_FORMS_LOADING_ACCESSIBLE_NAME = "operative forms has data loading";

const EPR_BACK_ACCESSIBLE_NAME = "back to: epr";
const CHART_MENU_ROUTES = Object.freeze({
  "laboratory.a1c": {
    group: "laboratory",
    target: "lab results - all episode",
    destinationContracts: ["laboratory_results", "test_set_results"],
  },
  "laboratory.urine_cultures": {
    group: "laboratory",
    target: "lab results - all episode",
    destinationContracts: ["laboratory_results", "test_set_results"],
  },
  "laboratory.urine_examination": {
    group: "laboratory",
    target: "lab results - all episode",
    destinationContracts: ["laboratory_results", "test_set_results"],
  },
  "laboratory.creatinine": {
    group: "laboratory",
    target: "lab results - all episode",
    destinationContracts: ["laboratory_results", "test_set_results"],
  },
  "radiology.preop_ct": {
    group: "radiology",
    target: "radiology results",
    destinationContracts: ["radiology_results", "results_detail"],
  },
  "radiology.postop_ct": {
    group: "radiology",
    target: "radiology results",
    destinationContracts: ["radiology_results", "results_detail"],
  },
  "operations.previous_surgery": {
    group: "operations",
    target: "anaesthetic and operation - all episode",
    destinationContracts: ["operation_all_episodes", "operation_record"],
  },
  "operations.index_operation": {
    group: "operations",
    target: "current operation",
    destinationContracts: ["current_operation", "operation_record"],
  },
  "medications.prophylactic_antibiotic": {
    group: "medication summary",
    target: "all meds",
    destinationContracts: ["all_meds"],
  },
  "medications.discharge_antibiotic": {
    group: "medication summary",
    target: "all meds",
    destinationContracts: ["all_meds"],
  },
});

function semanticValueStartsWith(element, expected) {
  const prefix = normalized(expected);
  return semanticControlValues(element).some(value => value === prefix ||
    value.startsWith(`${prefix} has data`) ||
    value.startsWith(`${prefix} selected`) ||
    value.startsWith(`${prefix} loading`) ||
    value.startsWith(`${prefix}.`));
}

function controlIsLoading(element) {
  return semanticControlValues(element).some(value => /\bloading\b/.test(value));
}

function controlIsExpanded(element) {
  return semanticControlValues(element).some(value =>
    value.includes("press enter to collapse sub menus")
  );
}

function chartMenuControls(elements, accessibleName) {
  return (elements || []).filter(element =>
    element?.visible !== false && element?.enabled !== false && !element?.disabled &&
    semanticValueStartsWith(element, accessibleName)
  );
}

function titleTermsForContract(contractId) {
  const contract = TRAKCARE_CONTRACT_SET.pages?.[contractId];
  return [
    ...(contract?.titleIncludes || []),
    ...(contract?.titleIncludesAny || []),
  ].map(normalized).filter(Boolean);
}

function chartMenuDestinationPostcondition(route) {
  const titleTerms = route.destinationContracts
    .map(titleTermsForContract)
    .filter(terms => terms.length);
  return {
    kind: "page_matches_any_contract",
    contractIds: route.destinationContracts,
    titleTerms,
    failureReasonCode: "trakcare_chart_menu_destination_not_observed",
    workflowDestinationNotOpened: true,
  };
}

function chartMenuAction(goal, element, route, stage, reasonCode, description) {
  return {
    kind: "action",
    planningMode: "deterministic",
    goal: goal.id,
    action: collectionAction("click", element, "", description),
    postcondition: stage === "target"
      ? chartMenuDestinationPostcondition(route)
      : {
          kind: "trakcare_chart_submenu_observed",
          group: route.group,
          target: route.target,
        },
    reasonCode,
    completesGoal: false,
    allowVisualFallback: false,
  };
}

function chartMenuWaitAction(goal, element, route) {
  return {
    kind: "action",
    planningMode: "deterministic",
    goal: goal.id,
    action: collectionAction("wait", element, "", `Wait for the ${route.group} chart menu to finish loading.`),
    postcondition: {
      kind: "trakcare_chart_submenu_observed",
      group: route.group,
      target: route.target,
    },
    reasonCode: "trakcare_chart_menu_loading",
    completesGoal: false,
    allowVisualFallback: false,
  };
}

function planChartMenuNavigation(record, page, pageStateId) {
  const goal = currentContractGoal(record);
  const route = CHART_MENU_ROUTES[goal?.id];
  if (!route || route.destinationContracts.some(contractId => pageStateId === contractId)) return null;

  const groups = chartMenuControls(page?.elements, route.group);
  if (groups.length > 1) return blocked(goal.id, "trakcare_chart_menu_group_unscoped", false);

  if (!groups.length) {
    const backControls = exactVisibleAccessibleControls(page?.elements, EPR_BACK_ACCESSIBLE_NAME);
    if (backControls.length > 1) return blocked(goal.id, "trakcare_epr_back_unscoped", false);
    if (backControls.length === 1) {
      return {
        kind: "action",
        planningMode: "deterministic",
        goal: goal.id,
        action: collectionAction("click", backControls[0], "", "Return to EPR before opening the next chart menu."),
        postcondition: {
          kind: "trakcare_chart_menu_group_observed",
          group: route.group,
        },
        reasonCode: "trakcare_epr_back_observed",
        completesGoal: false,
        allowVisualFallback: false,
      };
    }
    return blocked(goal.id, "trakcare_chart_menu_group_not_observed", false);
  }

  const group = groups[0];
  const targets = chartMenuControls(page?.elements, route.target);
  if (targets.length > 1) return blocked(goal.id, "trakcare_chart_menu_target_unscoped", false);
  if (targets.length === 1) {
    if (controlIsLoading(targets[0])) return chartMenuWaitAction(goal, targets[0], route);
    return chartMenuAction(goal, targets[0], route, "target", "trakcare_chart_menu_target_observed", `Open ${route.target}.`);
  }
  if (controlIsLoading(group) || controlIsExpanded(group)) return chartMenuWaitAction(goal, group, route);
  return chartMenuAction(goal, group, route, "group", "trakcare_chart_menu_group_observed", `Expand the ${route.group} chart menu.`);
}

function patientSummaryObserved(page) {
  return /\bpatient\s+summary\b/.test(normalized([page?.title, page?.text].join(" ")));
}

function exactVisibleAccessibleControls(elements, accessibleNames) {
  const expectedNames = new Set(
    (Array.isArray(accessibleNames) ? accessibleNames : [accessibleNames]).map(normalized)
  );
  return (elements || []).filter(element => {
    const accessibleValues = [
      element?.ariaLabel,
      element?.label,
      element?.text,
      element?.valueText,
    ].map(normalized);
    return element?.visible !== false && element?.enabled !== false && !element?.disabled &&
      accessibleValues.some(value => expectedNames.has(value));
  });
}

function operativeFormsState(record) {
  const goal = currentContractGoal(record);
  if (goal?.id !== "comorbidities.anaesthesia_comments") return null;
  goal.exploration = goal.exploration && typeof goal.exploration === "object" ? goal.exploration : {};
  const current = goal.exploration.operativeForms;
  const suppliedFrameId = Number(current?.operationsFrameId);
  goal.exploration.operativeForms = {
    operationsExpanded: Boolean(current?.operationsExpanded),
    operationsFrameId: Number.isSafeInteger(suppliedFrameId) && suppliedFrameId >= 0
      ? suppliedFrameId
      : null
  };
  return { goal, state: goal.exploration.operativeForms };
}

function operativeFormsAction(goal, element) {
  return {
    kind: "action",
    planningMode: "deterministic",
    goal: goal.id,
    action: collectionAction(
      "click",
      element,
      "",
      "Open the exact observed Operative Forms control from Operations."
    ),
    postcondition: {
      kind: "page_matches_contract",
      contractId: "operative_forms",
      failureReasonCode: "trakcare_operative_forms_not_observed",
    },
    reasonCode: "trakcare_operative_forms_observed",
    completesGoal: false,
    allowVisualFallback: false,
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
  const pageStateId = classifyTrakCarePage(page)?.id || "";
  const operativeForms = operativeFormsState(record);
  const canRouteOperativeForms = operativeForms && (
    (pageStateId === "active_problems" && patientSummaryObserved(page)) ||
    ((pageStateId === "current_operation" || pageStateId === "operation_all_episodes") &&
      operativeForms.state.operationsExpanded)
  );
  if (canRouteOperativeForms) {
    const { goal, state } = operativeForms;
    const observedOperativeFormsControls = exactVisibleAccessibleControls(
      page?.elements,
      OPERATIVE_FORMS_READY_ACCESSIBLE_NAMES
    );
    const operativeFormsInExpandedFrame = !state.operationsExpanded || (
      state.operationsFrameId !== null &&
      Number(observedOperativeFormsControls[0]?.frameId || 0) === state.operationsFrameId
    );
    if (observedOperativeFormsControls.length === 1 && operativeFormsInExpandedFrame) {
      return operativeFormsAction(goal, observedOperativeFormsControls[0]);
    }
    if (state.operationsExpanded) {
      const loadingControls = exactVisibleAccessibleControls(page?.elements, OPERATIVE_FORMS_LOADING_ACCESSIBLE_NAME);
      const loadingInExpandedFrame = loadingControls.length === 1 && state.operationsFrameId !== null &&
        Number(loadingControls[0]?.frameId || 0) === state.operationsFrameId;
      if (loadingInExpandedFrame) {
        return {
          kind: "action",
          planningMode: "deterministic",
          goal: goal.id,
          action: collectionAction("wait", loadingControls[0], "", "Wait for Operative Forms to finish loading."),
          postcondition: { kind: "trakcare_operative_forms_control_observed", frameId: state.operationsFrameId },
          reasonCode: "trakcare_operative_forms_loading",
          completesGoal: false,
          allowVisualFallback: false
        };
      }
      return blocked(goal.id, "trakcare_operative_forms_not_observed", false);
    }

    const operationsControls = exactVisibleAccessibleControls(
      page?.elements,
      OPERATIONS_ACCESSIBLE_NAME
    );
    if (operationsControls.length !== 1) {
      return blocked(goal.id, "trakcare_operations_menu_not_observed", false);
    }
    const operations = operationsControls[0];
    return {
      kind: "action",
      planningMode: "deterministic",
      goal: goal.id,
      action: collectionAction(
        "click",
        operations,
        "",
        "Expand the exact observed Operations menu."
      ),
      postcondition: {
        kind: "trakcare_operative_forms_control_observed",
        frameId: Number(operations.frameId || 0),
      },
      reasonCode: "trakcare_operations_menu_observed",
      completesGoal: false,
      allowVisualFallback: false,
    };
  }

  if (pageStateId === "operative_forms" && operativeForms) {
    const selection = selectAnaesthesiaClearanceRow(page, {
      surgeryDate: record?.surgeryDate
    });
    if (selection.status !== "selected") {
      return blocked(operativeForms.goal.id, selection.reasonCode, false);
    }
    const dateDescription = selection.createDate ? ` created ${selection.createDate}` : "";
    return {
      kind: "action",
      planningMode: "deterministic",
      goal: operativeForms.goal.id,
      action: collectionAction(
        "click",
        selection.element,
        "",
        `Open the closest observed Anaesthesia Clearance row${dateDescription}.`
      ),
      postcondition: { kind: "page_matches_contract", contractId: "anaesthesia_clearance", failureReasonCode: "trakcare_anaesthesia_clearance_not_observed" },
      reasonCode: "trakcare_anaesthesia_clearance_row_observed",
      completesGoal: false,
      allowVisualFallback: false
    };
  }

  const chartMenuDecision = planChartMenuNavigation(record, page, pageStateId);
  if (chartMenuDecision) return chartMenuDecision;

  if (pageStateId === "episode_list") {
    const goal = currentContractGoal(record);
    if (!["chartbook.open_top_episode_menu", "chartbook.open_epr"].includes(goal?.id)) {
      return null;
    }

    const eprItems = eprMenuItems(page?.elements);
    if (goal.id === "chartbook.open_top_episode_menu" && eprItems.length) {
      return blocked(goal.id, "trakcare_top_episode_epr_unscoped", false);
    }

    const target = topEpisodeTarget(page?.elements);
    if (!target.menu) {
      return blocked(goal.id, target.reasonCode, false);
    }
    const menu = target.menu;
    if (goal.id === "chartbook.open_epr") {
      if (!eprItems.length) {
        return blocked(goal.id, "trakcare_top_episode_epr_not_observed", false);
      }
      const menuFrameId = Number(menu.frameId || 0);
      if (eprItems.length !== 1 ||
          Number(eprItems[0].frameId || 0) !== menuFrameId) {
        return blocked(goal.id, "trakcare_top_episode_epr_unscoped", false);
      }
      if (eprItems[0].disabled) {
        return blocked(goal.id, "trakcare_top_episode_epr_disabled", false);
      }
      return eprAction(eprItems[0]);
    }
    return {
      kind: "action",
      planningMode: "deterministic",
      goal: goal.id,
      action: collectionAction(
        "click",
        menu,
        "",
        "Open the action menu for the top displayed episode."
      ),
      postcondition: {
        kind: "trakcare_epr_menu_observed",
        frameId: Number(menu.frameId || 0),
      },
      reasonCode: "trakcare_top_episode_menu_observed",
      allowVisualFallback: false,
    };
  }

  if (!["queued", "patient_search"].includes(String(record?.phase || "")) ||
      pageStateId !== "patient_episode_search") return null;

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
