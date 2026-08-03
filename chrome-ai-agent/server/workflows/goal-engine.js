import { randomUUID } from "node:crypto";

export const CONTRACT_GOAL_VERSION = 9;

const GOAL_INSTRUCTIONS = Object.freeze({
  "patient_search.return_to_search": "Use the top-left main menu and the semantic Care Provider Review control to return to Patient Episode Search. If the URL changes but the pane is stale, request a same-URL repaint.",
  "patient_search.enter_urn": "Locate the semantic URN input, never MRN, and type the literal {{URN}} token.",
  "patient_search.find": "Activate the semantic Find button and wait for Patient List.",
  "patient_search.open_patient": "Open the patient result by its observed URN/link control and wait for Episode List.",
  "chartbook.open_top_episode_menu": "From Episode List, open the action menu for the top displayed episode only. Pause if that row or its menu cannot be identified safely.",
  "chartbook.open_epr": "Choose the visible enabled EPR control from the top episode's open action menu and wait for Active Problems.",
  "comorbidities.active_problems": "Open and read Active Problems, combining only direct diagnosis evidence.",
  "comorbidities.anaesthesia_comments": "Navigate to Operative Forms and the closest on/before-surgery Anaesthesia Clearance; read comments and the numeric ASA Classification without updating the form. If ASA is empty, inspect the previous clearance.",
  "laboratory.a1c": "Open Laboratory Results - All Episodes, use the tabular search for A1c, and inspect results around the surgery date.",
  "laboratory.urine_cultures": "Search laboratory results for urine cultures and inspect enough dated rows to apply closest-before, repeat-within-7-days, and recurrent-UTI rules.",
  "laboratory.urine_examination": "Search for URINE EXAMINATION and inspect the latest result before surgery, including form/table values.",
  "laboratory.creatinine": "Search for Creatinine, Blood and fall back to Renal Profile only when creatinine is absent.",
  "radiology.preop_ct": "Open Radiology Results, select the CT KUB closest before surgery, and use the guarded viewer flow for its report.",
  "operations.previous_surgery": "Open Anaesthetic and Operation - All Episode and inspect dated PCNL/URS and prostate-related history.",
  "operations.index_operation": "Open the operation matching the surgery date, then its OR-number Operation Record; read input values and notes without saving.",
  "radiology.postop_ct": "Find the first CT KUB after surgery within 30 days; do not substitute ultrasound.",
  "medications.prophylactic_antibiotic": "Open All Meds and inspect medications around the surgery date for a pre-op prophylactic antibiotic.",
  "medications.discharge_antibiotic": "Remain in All Meds and use the Priority column to identify discharge-classified medications for the index admission through surgery date +5 days.",
  "validation.apply_rules": "Apply only deterministic cross-field and N/A rules to collected evidence.",
  "review.prepare": "Prepare the complete row for review and preserve explicit unresolved reasons."
});

const GOAL_DEFINITIONS = Object.freeze([
  { id: "patient_search.return_to_search", phase: "patient_search", pageStates: ["patient_episode_search"], subsequentOnly: true },
  { id: "patient_search.enter_urn", phase: "patient_search", pageStates: ["patient_episode_search"] },
  { id: "patient_search.find", phase: "patient_search", pageStates: ["patient_episode_search", "patient_list"], completionPageStates: ["patient_list"] },
  { id: "patient_search.open_patient", phase: "patient_search", pageStates: ["patient_list", "episode_list"], completionPageStates: ["episode_list"], completionControlTerms: ["patient", "urn"] },
  { id: "chartbook.open_top_episode_menu", phase: "chartbook", pageStates: ["episode_list"] },
  { id: "chartbook.open_epr", phase: "chartbook", pageStates: ["episode_list", "active_problems"], completionPageStates: ["active_problems"], completionControlTerms: ["epr", "chartbook"] },
  { id: "comorbidities.active_problems", phase: "comorbidities", pageStates: ["active_problems"], fieldIds: ["K", "M", "N", "V", "W"] },
  { id: "comorbidities.anaesthesia_comments", phase: "comorbidities", pageStates: ["operative_forms", "anaesthesia_clearance"], fieldIds: ["K", "M", "N", "Y"] },
  { id: "laboratory.a1c", phase: "laboratory", pageStates: ["laboratory_results", "test_set_results"], fieldIds: ["L"] },
  { id: "laboratory.urine_cultures", phase: "laboratory", pageStates: ["laboratory_results", "test_set_results"], fieldIds: ["AF", "AI", "AH", "AG", "P", "Q"] },
  { id: "laboratory.urine_examination", phase: "laboratory", pageStates: ["laboratory_results", "test_set_results"], fieldIds: ["AD", "AE", "AC", "AB"] },
  { id: "laboratory.creatinine", phase: "laboratory", pageStates: ["laboratory_results", "test_set_results"], fieldIds: ["AA"] },
  { id: "radiology.preop_ct", phase: "radiology", pageStates: ["radiology_results", "results_detail"], fieldIds: ["BF", "BG", "BH", "AL"] },
  { id: "operations.previous_surgery", phase: "operations", pageStates: ["operation_all_episodes", "operation_record"], fieldIds: ["S", "T", "X"] },
  { id: "operations.index_operation", phase: "operations", pageStates: ["current_operation", "operation_record"], fieldIds: ["R", "CE", "BP"] },
  { id: "radiology.postop_ct", phase: "radiology", pageStates: ["radiology_results", "results_detail"], fieldIds: ["CS", "CT", "CU", "CV", "CW"] },
  { id: "medications.prophylactic_antibiotic", phase: "medications", pageStates: ["all_meds"], fieldIds: ["BO"] },
  { id: "medications.discharge_antibiotic", phase: "medications", pageStates: ["all_meds"], fieldIds: ["CN", "CO"] },
  { id: "validation.apply_rules", phase: "validation", pageStates: [], fieldIds: [] },
  { id: "review.prepare", phase: "review", pageStates: [], fieldIds: [] },
]);

function nowIso() {
  return new Date().toISOString();
}

const FAILURE_MESSAGES = Object.freeze({
  trakcare_urn_value_not_applied: "The URN value was not observable after input.",
  trakcare_patient_list_not_opened: "Find did not open the Patient List.",
  trakcare_top_episode_row_not_observed: "The top displayed Episode List row could not be identified.",
  trakcare_top_episode_menu_not_observed: "The action menu for the top displayed episode was not observable.",
  trakcare_top_episode_menu_unscoped: "The top episode row and action menu could not be associated with one unique frame and control.",
  trakcare_top_episode_menu_not_opened: "The top episode action menu did not expose EPR.",
  trakcare_top_episode_epr_not_observed: "EPR was not present in the opened top episode menu.",
  trakcare_top_episode_epr_disabled: "EPR in the opened top episode menu was disabled.",
  trakcare_top_episode_epr_unscoped: "EPR could not be associated uniquely with the top episode menu.",
  trakcare_active_problems_not_opened: "Selecting EPR did not open Active Problems.",
  trakcare_operative_forms_submenu_load_timeout: "Operations expanded, but Operative Forms did not finish loading within 10 seconds.",
  trakcare_anaesthesia_clearance_not_observed: "The selected Anaesthesia Clearance page was not observed.",
  trakcare_anaesthesia_clearance_row_not_resolved: "No unique Anaesthesia Clearance row on or before surgery could be selected safely.",
  trakcare_asa_not_found_after_clearance_review: "ASA Classification was not found after reviewing Anaesthesia Clearance.",
  trakcare_epr_back_unscoped: "Back to EPR was not uniquely observable before opening the next chart menu.",
  trakcare_chart_menu_group_not_observed: "The required chart-menu group was not uniquely observable.",
  trakcare_chart_menu_group_unscoped: "The required chart-menu group was ambiguous.",
  trakcare_chart_menu_target_not_observed: "The required chart-menu destination was not uniquely observable.",
  trakcare_chart_menu_target_unscoped: "The required chart-menu destination was ambiguous.",
  trakcare_chart_menu_destination_not_observed: "The chart-menu destination did not produce a fresh matching page.",
  trakcare_chart_menu_load_timeout: "The chart-menu destination did not finish loading within 10 seconds.",
  workflow_asa_navigation_required: "ASA evidence advanced the workflow, but the required EPR navigation step was not available.",
  workflow_goal_page_mismatch: "The current page does not match the active goal.",
  workflow_goal_page_not_observed: "The current page could not be classified for the active goal.",
  workflow_restart_required: "The run uses an older navigation contract and must be restarted.",
  workflow_scroll_position_unchanged: "The selected scroll region did not move.",
  workflow_field_value_unchanged: "Typing did not apply a new value to the intended field.",
  workflow_destination_not_opened: "The expected destination page did not open.",
  workflow_observation_unchanged: "The action produced no observable page change.",
  workflow_cdp_fallback_failed: "DOM execution failed its postcondition and the guarded CDP fallback also failed.",
  workflow_execution_error: "The workflow step encountered an execution or observation error.",
  workflow_action_stale_context: "The page changed while the action was being applied.",
  workflow_action_stale_target: "The action target changed before it could be applied.",
  workflow_action_frame_inaccessible: "The planned frame was no longer accessible.",
  workflow_action_blocked: "The action target was blocked or disabled.",
  workflow_no_safe_progress: "No safe action, field evidence, or unexplored scroll region remained."
});

function failureMessage(reasonCode) {
  return FAILURE_MESSAGES[reasonCode] || "The workflow step failed its required postcondition.";
}

function safeCount(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100000, Math.floor(number))) : 0;
}

function goalForRecord(definition) {
  return {
    id: definition.id,
    instruction: GOAL_INSTRUCTIONS[definition.id] || "",
    phase: definition.phase,
    pageStates: [...definition.pageStates],
    completionPageStates: [...(definition.completionPageStates || [])],
    completionControlTerms: [...(definition.completionControlTerms || [])],
    completionOnActionEffect: Boolean(definition.completionOnActionEffect),
    fieldIds: [...(definition.fieldIds || [])],
    status: "pending",
    attempts: { observations: 0, dom: 0, cdp: 0, visual: 0 },
    exploration: {},
    failureIds: [],
  };
}

export function ensureContractGoalState(record) {
  if (!record || typeof record !== "object") throw new Error("Workflow record is required.");
  if (record.goalState && (
    record.goalState.version !== CONTRACT_GOAL_VERSION ||
    !Array.isArray(record.goalState.goals)
  )) {
    const error = new Error("This workflow uses an older navigation contract and must be restarted.");
    error.code = "WORKFLOW_RESTART_REQUIRED";
    throw error;
  }
  if (record.goalState?.version === CONTRACT_GOAL_VERSION) {
    for (const goal of record.goalState.goals) {
      const definition = GOAL_DEFINITIONS.find(candidate => candidate.id === goal.id);
      if (!definition) continue;
      goal.instruction = GOAL_INSTRUCTIONS[goal.id] || "";
      goal.completionPageStates = [...(definition.completionPageStates || [])];
      goal.completionControlTerms = [...(definition.completionControlTerms || [])];
      goal.completionOnActionEffect = Boolean(definition.completionOnActionEffect);
      goal.fieldIds = [...(definition.fieldIds || [])];
      goal.pageStates = [...definition.pageStates];
    }
    return record.goalState;
  }

  const subsequent = Number(record.queueIndex || 0) > 0;
  const goals = GOAL_DEFINITIONS
    .filter(definition => subsequent || !definition.subsequentOnly)
    .map(goalForRecord);
  if (goals[0]) goals[0].status = "active";
  record.goalState = {
    version: CONTRACT_GOAL_VERSION,
    currentGoalId: goals[0]?.id || "",
    goals,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  if (goals[0]) record.phase = goals[0].phase;
  return record.goalState;
}

export function currentContractGoal(record) {
  const state = ensureContractGoalState(record);
  return state.goals.find(goal => goal.id === state.currentGoalId && goal.status === "active") ||
    state.goals.find(goal => goal.status === "active") ||
    null;
}

export function goalPageStateStatus(goal, pageStateId) {
  const allowedPageStates = Array.isArray(goal?.pageStates) ? goal.pageStates : [];
  if (!allowedPageStates.length) return "allowed";
  const currentPageState = String(pageStateId || "");
  if (!currentPageState) return "unknown";
  return allowedPageStates.includes(currentPageState) ? "allowed" : "mismatch";
}

export function completeContractGoal(record, goalId, completion = {}) {
  const state = ensureContractGoalState(record);
  const goal = state.goals.find(candidate => candidate.id === String(goalId || ""));
  if (!goal) throw new Error(`Unknown workflow goal: ${goalId || "(empty)"}.`);
  if (goal.status === "complete") return currentContractGoal(record);
  if (goal.status !== "active") throw new Error(`Workflow goal is not active: ${goal.id}.`);

  goal.status = "complete";
  goal.completion = { ...completion, completedAt: nowIso() };
  const index = state.goals.indexOf(goal);
  const next = state.goals.slice(index + 1).find(candidate => candidate.status === "pending") || null;
  if (next) next.status = "active";
  state.currentGoalId = next?.id || "";
  state.updatedAt = nowIso();
  record.phase = next?.phase || "review";
  record.updatedAt = state.updatedAt;
  return next;
}

export function recordContractGoalOutcome(record, goalId, outcome = {}) {
  const state = ensureContractGoalState(record);
  const goal = state.goals.find(candidate => candidate.id === String(goalId || ""));
  if (!goal) throw new Error(`Unknown workflow goal: ${goalId || "(empty)"}.`);
  if (!["verified", "failed", "stopped"].includes(String(outcome.status || ""))) {
    throw new Error("Workflow goal outcome status must be verified, failed, or stopped.");
  }
  const method = String(outcome.method || "");
  const attemptField = method === "observation" ? "observations" : method;
  if (!["observations", "dom", "cdp", "visual"].includes(attemptField)) {
    throw new Error("Workflow goal outcome method is not allowed.");
  }
  const reasonCode = String(outcome.reasonCode || "");
  const pageStateId = String(outcome.pageStateId || "");
  const postcondition = String(outcome.postcondition || "");
  const suppliedFrameId = Number(outcome.frameId);
  const frameId = Number.isSafeInteger(suppliedFrameId) &&
    suppliedFrameId >= 0 &&
    suppliedFrameId <= 100000
    ? suppliedFrameId
    : 0;
  const actionType = String(outcome.actionType || "");
  const planningMode = String(outcome.planningMode || "");
  const correlationId = /^[0-9a-f-]{36}$/i.test(String(outcome.correlationId || ""))
    ? String(outcome.correlationId).toLowerCase()
    : "";
  for (const [label, value] of [
    ["reasonCode", reasonCode],
    ["pageStateId", pageStateId],
    ["postcondition", postcondition],
    ["actionType", actionType],
    ["planningMode", planningMode]
  ]) {
    if (value && !/^[a-z0-9_.-]{1,120}$/i.test(value)) throw new Error(`Workflow goal ${label} is invalid.`);
  }

  if (outcome.status === "verified") {
    const preservesActiveGoal =
      (goal.id === "comorbidities.active_problems" &&
        postcondition === "active_problems_page_advanced") ||
      goal.id === "comorbidities.anaesthesia_comments";
    if (preservesActiveGoal) {
      if (goal.status !== "active") throw new Error(`Workflow goal is not active: ${goal.id}.`);
      if (
        goal.id === "comorbidities.anaesthesia_comments" &&
        postcondition === "trakcare_operative_forms_control_observed"
      ) {
        goal.exploration = goal.exploration && typeof goal.exploration === "object"
          ? goal.exploration
          : {};
        goal.exploration.operativeForms = {
          ...goal.exploration.operativeForms,
          operationsExpanded: true,
          operationsFrameId: frameId
        };
      }
      goal.lastOutcome = { status: outcome.status, method, reasonCode, at: nowIso() };
      state.updatedAt = goal.lastOutcome.at;
      record.updatedAt = state.updatedAt;
      return goal;
    }
    return completeContractGoal(record, goal.id, {
      method,
      pageStateId,
      postcondition,
    });
  }
  if (goal.status !== "active") {
    throw new Error(`Workflow goal is not active: ${goal.id}.`);
  }

  goal.attempts[attemptField] = Number(goal.attempts[attemptField] || 0) + 1;
  goal.lastOutcome = {
    status: outcome.status,
    method,
    reasonCode,
    at: nowIso(),
  };
  if (outcome.status === "failed") {
    const failure = {
      id: randomUUID(),
      at: goal.lastOutcome.at,
      goalId: goal.id,
      phase: goal.phase,
      method,
      actionType,
      planningMode,
      reasonCode,
      pageStateId,
      postcondition,
      attempt: goal.attempts[attemptField],
      message: failureMessage(reasonCode),
      correlationId,
      discoveredFrameCount: safeCount(outcome.discoveredFrameCount),
      accessibleFrameCount: safeCount(outcome.accessibleFrameCount),
      observedElementCount: safeCount(outcome.observedElementCount),
      observedFormValueCount: safeCount(outcome.observedFormValueCount)
    };
    record.workflowFailures = [...(record.workflowFailures || []), failure].slice(-200);
    goal.failureIds = [...(goal.failureIds || []), failure.id].slice(-50);
  }
  state.updatedAt = goal.lastOutcome.at;
  record.updatedAt = state.updatedAt;
  return goal;
}

export function reconcileContractGoalEvidence(record, evidence = {}) {
  const goal = currentContractGoal(record);
  if (!goal) return false;

  const pageStateId = String(evidence.pageStateId || "");
  const decisionGoalId = String(evidence.decisionGoalId || "");
  const reasonCode = String(evidence.reasonCode || "");
  const observedReturnToSearch = goal.id === "patient_search.return_to_search" &&
    pageStateId === "patient_episode_search";
  const observedMatchingUrn = goal.id === "patient_search.enter_urn" &&
    pageStateId === "patient_episode_search" &&
    decisionGoalId === "patient_search.find" &&
    reasonCode === "trakcare_urn_matches";
  const observedNavigationDestination = (goal.completionPageStates || []).includes(pageStateId);
  if (!observedReturnToSearch &&
      !observedMatchingUrn &&
      !observedNavigationDestination) return false;

  completeContractGoal(record, goal.id, {
    method: "observation",
    pageStateId,
    postcondition: observedReturnToSearch || observedNavigationDestination
      ? "page_matches_contract"
      : "field_value_equals_queued_urn"
  });
  return true;
}

export function recordContractFieldEvidence(record, fieldIds = [], completion = {}) {
  const goal = currentContractGoal(record);
  if (!goal) return false;
  const allowed = new Set(goal.fieldIds || []);
  const supplied = [...new Set((fieldIds || []).map(String).filter(Boolean))];
  const invalid = supplied.find(fieldId => !allowed.has(fieldId));
  if (invalid) throw new Error(`${invalid} is not part of active goal ${goal.id}.`);
  if (goalPageStateStatus(goal, completion.pageStateId) !== "allowed") return false;
  const anaesthesiaGoal = goal.id === "comorbidities.anaesthesia_comments";
  const reusableFieldIds = anaesthesiaGoal
    ? ["K", "M", "N"].filter(fieldId =>
      ["found", "not_applicable", "unresolved"].includes(record.fields?.[fieldId]?.status)
    )
    : [];
  const acceptedSupplied = anaesthesiaGoal
    ? supplied.filter(fieldId => fieldId !== "Y" || (
      completion.pageStateId === "anaesthesia_clearance" && record.fields?.Y?.status === "found"
    ))
    : supplied;
  goal.resolvedFieldIds = [...new Set([
    ...(goal.resolvedFieldIds || []),
    ...reusableFieldIds,
    ...acceptedSupplied
  ])]
    .filter(fieldId => allowed.has(fieldId));
  if (!allowed.size || goal.resolvedFieldIds.length < allowed.size) return false;
  if (goal.id === "comorbidities.active_problems" && completion.traversalComplete !== true) return false;
  completeContractGoal(record, goal.id, {
    method: "field_evidence",
    pageStateId: String(completion.pageStateId || ""),
    postcondition: "all_goal_fields_resolved"
  });
  return true;
}

export function contractGoalDefinitions() {
  return GOAL_DEFINITIONS.map(definition => ({
    ...definition,
    instruction: GOAL_INSTRUCTIONS[definition.id] || "",
    pageStates: [...definition.pageStates],
    completionPageStates: [...(definition.completionPageStates || [])],
    completionControlTerms: [...(definition.completionControlTerms || [])],
    completionOnActionEffect: Boolean(definition.completionOnActionEffect),
    fieldIds: [...(definition.fieldIds || [])],
  }));
}
