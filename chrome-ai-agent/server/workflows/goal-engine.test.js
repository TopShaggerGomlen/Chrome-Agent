import assert from "node:assert/strict";
import test from "node:test";

import * as workflows from "./index.js";
import * as trakCare from "./trakcare-adapter.js";

test("contract goal state starts first and later records at the correct Patient Search boundary", () => {
  const first = { id: "first", mrn: "SYN-1001", surgeryDate: "2026-01-15", queueIndex: 0, phase: "patient_search" };
  const later = { id: "later", mrn: "SYN-1002", surgeryDate: "2026-01-16", queueIndex: 1, phase: "patient_search" };

  workflows.ensureContractGoalState(first);
  workflows.ensureContractGoalState(later);

  assert.equal(first.goalState.version, 8);
  assert.equal(workflows.currentContractGoal(first).id, "patient_search.enter_urn");
  assert.equal(workflows.currentContractGoal(later).id, "patient_search.return_to_search");
  assert.match(workflows.currentContractGoal(later).instruction, /Care Provider Review/i);
  assert.ok(first.goalState.goals.some(goal => goal.id === "medications.discharge_antibiotic"));
  assert.ok(first.goalState.goals.some(goal => goal.id === "review.prepare"));
  assert.ok(first.goalState.goals.some(goal => goal.id === "chartbook.open_top_episode_menu"));
  assert.ok(!first.goalState.goals.some(goal => goal.id === "chartbook.open_episode"));
  assert.ok(!first.goalState.goals.some(goal => goal.id === "chartbook.open_encounter_record"));
});

test("contract-v5 goal state requires an explicit workflow restart", () => {
  const record = {
    id: "legacy",
    goalState: {
      version: 5,
      currentGoalId: "chartbook.open_episode",
      goals: [{ id: "chartbook.open_episode", status: "active" }]
    }
  };

  assert.throws(
    () => workflows.ensureContractGoalState(record),
    error => error?.code === "WORKFLOW_RESTART_REQUIRED" &&
      /restart/i.test(error.message)
  );
  assert.equal(record.goalState.version, 5);
});

test("completing a contract goal advances once and survives rehydration", () => {
  const record = { id: "first", mrn: "SYN-1001", surgeryDate: "2026-01-15", queueIndex: 0, phase: "patient_search" };
  workflows.ensureContractGoalState(record);

  workflows.completeContractGoal(record, "patient_search.enter_urn", {
    pageStateId: "patient_episode_search",
    postcondition: "field_value_equals_queued_urn",
  });
  workflows.ensureContractGoalState(record);

  assert.equal(record.goalState.goals[0].status, "complete");
  assert.equal(record.goalState.goals[0].completion.pageStateId, "patient_episode_search");
  assert.equal(workflows.currentContractGoal(record).id, "patient_search.find");
  assert.equal(record.phase, "patient_search");
});

test("contract goal outcomes persist failed attempts and advance only after verification", () => {
  const record = { id: "first", mrn: "SYN-1001", surgeryDate: "2026-01-15", queueIndex: 0, phase: "patient_search" };
  workflows.ensureContractGoalState(record);

  workflows.recordContractGoalOutcome(record, "patient_search.enter_urn", {
    status: "failed",
    method: "dom",
    reasonCode: "trakcare_urn_value_not_applied",
    correlationId: "123e4567-e89b-42d3-a456-426614174000",
    discoveredFrameCount: 9,
    accessibleFrameCount: 8,
    observedElementCount: 44,
    observedFormValueCount: 12
  });
  assert.equal(workflows.currentContractGoal(record).id, "patient_search.enter_urn");
  assert.equal(workflows.currentContractGoal(record).attempts.dom, 1);
  assert.equal(record.workflowFailures.length, 1);
  assert.equal(record.workflowFailures[0].goalId, "patient_search.enter_urn");
  assert.equal(record.workflowFailures[0].reasonCode, "trakcare_urn_value_not_applied");
  assert.match(record.workflowFailures[0].message, /URN value/i);
  assert.equal(record.workflowFailures[0].correlationId, "123e4567-e89b-42d3-a456-426614174000");
  assert.equal(record.workflowFailures[0].discoveredFrameCount, 9);
  assert.equal(workflows.currentContractGoal(record).failureIds.length, 1);

  workflows.recordContractGoalOutcome(record, "patient_search.enter_urn", {
    status: "verified",
    method: "dom",
    pageStateId: "patient_episode_search",
    postcondition: "field_value_equals_queued_urn",
  });
  assert.equal(workflows.currentContractGoal(record).id, "patient_search.find");
  assert.throws(() => workflows.recordContractGoalOutcome(record, "patient_search.enter_urn", {
    status: "failed",
    method: "dom",
    reasonCode: "workflow_observation_unchanged"
  }), /not active/i);
});

test("deterministic page evidence reconciles only safe Patient Search goals", () => {
  const first = { id: "first", queueIndex: 0, phase: "queued" };
  workflows.ensureContractGoalState(first);

  const reconciled = workflows.reconcileContractGoalEvidence(first, {
    pageStateId: "patient_episode_search",
    decisionGoalId: "patient_search.find",
    reasonCode: "trakcare_urn_matches"
  });
  assert.equal(reconciled, true);
  assert.equal(workflows.currentContractGoal(first).id, "patient_search.find");
  assert.equal(first.goalState.goals[0].completion.method, "observation");

  const later = { id: "later", queueIndex: 1, phase: "queued" };
  workflows.ensureContractGoalState(later);
  assert.equal(workflows.currentContractGoal(later).id, "patient_search.return_to_search");
  assert.equal(workflows.reconcileContractGoalEvidence(later, {
    pageStateId: "patient_episode_search"
  }), true);
  assert.equal(workflows.currentContractGoal(later).id, "patient_search.enter_urn");

  assert.equal(workflows.reconcileContractGoalEvidence(later, {
    pageStateId: "patient_list",
    decisionGoalId: "patient_search.open_patient"
  }), false);
  assert.equal(workflows.currentContractGoal(later).id, "patient_search.enter_urn");
});

test("Active Problems evidence waits for exhausted traversal before completing", () => {
  const record = { id: "fields", queueIndex: 0, phase: "queued" };
  workflows.ensureContractGoalState(record);
  for (const goalId of [
    "patient_search.enter_urn",
    "patient_search.find",
    "patient_search.open_patient",
    "chartbook.open_top_episode_menu",
    "chartbook.open_epr"
  ]) {
    workflows.completeContractGoal(record, goalId, { method: "test" });
  }
  assert.equal(workflows.currentContractGoal(record).id, "comorbidities.active_problems");

  assert.equal(workflows.recordContractFieldEvidence(record, ["K", "M"], { traversalComplete: false }), false);
  assert.equal(workflows.currentContractGoal(record).id, "comorbidities.active_problems");
  assert.deepEqual(workflows.currentContractGoal(record).resolvedFieldIds, ["K", "M"]);

  assert.equal(workflows.recordContractFieldEvidence(record, ["N", "V", "W"], { traversalComplete: false }), false);
  assert.equal(workflows.currentContractGoal(record).id, "comorbidities.active_problems");
  assert.equal(workflows.recordContractFieldEvidence(record, [], { traversalComplete: true }), true);
  assert.equal(workflows.currentContractGoal(record).id, "comorbidities.anaesthesia_comments");
  assert.throws(() => workflows.recordContractFieldEvidence(record, ["AA"]), /not part of active goal/i);
});

test("verified Operative Forms navigation preserves Anaesthesia Comments until field evidence completes it", () => {
  const record = { id: "anaesthesia-navigation", queueIndex: 0, phase: "queued" };
  workflows.ensureContractGoalState(record);
  while (workflows.currentContractGoal(record)?.id !== "comorbidities.anaesthesia_comments") {
    workflows.completeContractGoal(record, workflows.currentContractGoal(record).id, { method: "test" });
  }
  assert.equal(
    workflows.currentContractGoal(record).exploration.operativeForms?.operationsExpanded,
    undefined
  );

  for (const [pageStateId, postcondition] of [
    ["active_problems", "trakcare_operative_forms_control_observed"],
    ["operative_forms", "page_matches_contract"]
  ]) {
    workflows.recordContractGoalOutcome(record, "comorbidities.anaesthesia_comments", {
      status: "verified",
      method: "dom",
      pageStateId,
      postcondition,
      frameId: 4
    });
    assert.equal(workflows.currentContractGoal(record).id, "comorbidities.anaesthesia_comments");
    assert.equal(workflows.currentContractGoal(record).lastOutcome.status, "verified");
    if (postcondition === "trakcare_operative_forms_control_observed") {
      assert.equal(
        workflows.currentContractGoal(record).exploration.operativeForms.operationsExpanded,
        true
      );
      assert.equal(
        workflows.currentContractGoal(record).exploration.operativeForms.operationsFrameId,
        4
      );
    }
  }

  assert.equal(workflows.recordContractFieldEvidence(record, ["K", "M"]), false);
  assert.equal(workflows.currentContractGoal(record).id, "comorbidities.anaesthesia_comments");
  assert.equal(workflows.recordContractFieldEvidence(record, ["N"]), false);
  record.fields = { Y: { status: "found", value: 3 } };
  assert.equal(workflows.recordContractFieldEvidence(record, ["Y"], {
    pageStateId: "anaesthesia_clearance"
  }), true);
  assert.equal(workflows.currentContractGoal(record).id, "laboratory.a1c");
});

test("field evidence is rejected when the observed page is outside the active goal contract", () => {
  const record = { id: "page-state-guard", queueIndex: 0, phase: "queued" };
  workflows.ensureContractGoalState(record);
  while (workflows.currentContractGoal(record)?.id !== "laboratory.a1c") {
    workflows.completeContractGoal(record, workflows.currentContractGoal(record).id, { method: "test" });
  }
  const goal = workflows.currentContractGoal(record);
  assert.equal(workflows.goalPageStateMatches(goal, "laboratory_results"), true);
  assert.equal(workflows.goalPageStateMatches(goal, "anaesthesia_clearance"), false);
  assert.equal(workflows.recordContractFieldEvidence(record, ["L"], {
    pageStateId: "anaesthesia_clearance"
  }), false);
  assert.deepEqual(workflows.currentContractGoal(record).resolvedFieldIds || [], []);
  assert.equal(workflows.currentContractGoal(record).id, "laboratory.a1c");
});

test("the first Anaesthesia Clearance goal owns ASA and no later duplicate visit exists", () => {
  const definitions = workflows.contractGoalDefinitions();
  const clearanceGoal = definitions.find(goal => goal.id === "comorbidities.anaesthesia_comments");

  assert.deepEqual(clearanceGoal.fieldIds, ["K", "M", "N", "Y"]);
  assert.equal(
    definitions.some(goal => goal.id === "operations.anaesthesia_clearance"),
    false
  );
});

test("Anaesthesia Clearance reuses resolved comorbidities but requires ASA from this visit", () => {
  const record = {
    id: "anaesthesia-asa",
    queueIndex: 0,
    phase: "queued",
    fields: {
      K: { status: "found", value: 1 },
      M: { status: "found", value: 0 },
      N: { status: "not_applicable", value: "N/A" }
    }
  };
  workflows.ensureContractGoalState(record);
  while (workflows.currentContractGoal(record)?.id !== "comorbidities.anaesthesia_comments") {
    workflows.completeContractGoal(record, workflows.currentContractGoal(record).id, { method: "test" });
  }

  assert.equal(
    workflows.recordContractFieldEvidence(record, [], { pageStateId: "anaesthesia_clearance" }),
    false
  );
  assert.equal(workflows.currentContractGoal(record).id, "comorbidities.anaesthesia_comments");

  record.fields.Y = { status: "found", value: 3 };
  assert.equal(
    workflows.recordContractFieldEvidence(record, ["Y"], { pageStateId: "anaesthesia_clearance" }),
    true
  );
  assert.equal(workflows.currentContractGoal(record).id, "laboratory.a1c");
});

test("Anaesthesia evidence cannot complete from Operative Forms or unresolved ASA", () => {
  const record = {
    id: "anaesthesia-gated",
    queueIndex: 0,
    phase: "queued",
    fields: {
      K: { status: "found", value: 1 },
      M: { status: "found", value: 0 },
      N: { status: "found", value: 0 },
      Y: { status: "unresolved", note: "Not visible on the list." }
    }
  };
  workflows.ensureContractGoalState(record);
  while (workflows.currentContractGoal(record)?.id !== "comorbidities.anaesthesia_comments") {
    workflows.completeContractGoal(record, workflows.currentContractGoal(record).id, { method: "test" });
  }

  assert.equal(workflows.recordContractFieldEvidence(record, ["Y"], {
    pageStateId: "operative_forms"
  }), false);
  assert.deepEqual(workflows.currentContractGoal(record).resolvedFieldIds, ["K", "M", "N"]);
  assert.equal(workflows.recordContractFieldEvidence(record, ["Y"], {
    pageStateId: "anaesthesia_clearance"
  }), false);

  record.fields.Y = { status: "found", value: 3 };
  assert.equal(workflows.recordContractFieldEvidence(record, ["Y"], {
    pageStateId: "anaesthesia_clearance"
  }), true);
  assert.equal(workflows.currentContractGoal(record).id, "laboratory.a1c");
});

test("recognized destination pages advance navigation goals without brittle selectors", () => {
  const record = { id: "navigation", queueIndex: 0, phase: "queued" };
  workflows.ensureContractGoalState(record);
  workflows.completeContractGoal(record, "patient_search.enter_urn", { method: "test" });
  workflows.completeContractGoal(record, "patient_search.find", { method: "test" });
  assert.equal(workflows.currentContractGoal(record).id, "patient_search.open_patient");
  assert.equal(workflows.reconcileContractGoalEvidence(record, {
    pageStateId: "episode_list"
  }), true);
  assert.equal(workflows.currentContractGoal(record).id, "chartbook.open_top_episode_menu");
});

test("EPR observation alone cannot advance the top-row menu goal", () => {
  const record = { id: "epr-menu", queueIndex: 0, phase: "queued" };
  workflows.ensureContractGoalState(record);
  for (const goalId of [
    "patient_search.enter_urn",
    "patient_search.find",
    "patient_search.open_patient",
  ]) {
    workflows.completeContractGoal(record, goalId, { method: "test" });
  }

  assert.equal(workflows.reconcileContractGoalEvidence(record, {
    pageStateId: "episode_list",
    decisionGoalId: "chartbook.open_epr",
    reasonCode: "trakcare_top_episode_epr_observed"
  }), false);
  assert.equal(workflows.currentContractGoal(record).id, "chartbook.open_top_episode_menu");
});

test("TrakCare page classification uses titles and structural evidence without generated ids", () => {
  assert.deepEqual(
    trakCare.classifyTrakCarePage({ title: "Laboratory Results (List) [All]: synthetic", chunks: [], elements: [] }),
    { id: "laboratory_results", confidence: 1, matchedBy: "title" },
  );
  assert.deepEqual(
    trakCare.classifyTrakCarePage({
      title: "TrakCare",
      chunks: [{ text: "Laboratory Results All Episodes" }],
      elements: [{ selector: "#generated-9842", text: "Anaesthesia Clearance", tag: "a" }],
    }),
    { id: "laboratory_results", confidence: 0.75, matchedBy: "structure" },
  );
  assert.equal(
    trakCare.classifyTrakCarePage({
      title: "",
      chunks: [],
      elements: [
        { ariaLabel: "Current Operation Has Data Loading", visible: false },
        { ariaLabel: "Active Problems Next Page", visible: true }
      ]
    }),
    null,
  );
  assert.equal(trakCare.classifyTrakCarePage({ title: "Unrelated", chunks: [], elements: [] }), null);
});

test("scoped Active Problems and Operative Forms chunks override stale titles", () => {
  assert.deepEqual(
    trakCare.classifyTrakCarePage({
      title: "Active Problems",
      chunks: [{ heading: "Operative Forms", text: "Anaesthesia Clearance" }],
      elements: []
    }),
    { id: "operative_forms", confidence: 1, matchedBy: "structure" }
  );
  assert.deepEqual(
    trakCare.classifyTrakCarePage({
      title: "Operative Forms",
      chunks: [{ heading: "Active Problems", text: "Hypertension" }],
      elements: []
    }),
    { id: "active_problems", confidence: 1, matchedBy: "structure" }
  );
});

test("scoped page matches fail closed when multiple chunks identify target pages", () => {
  assert.equal(trakCare.classifyTrakCarePage({
    title: "Active Problems",
    chunks: [
      { heading: "Active Problems", text: "Diabetes" },
      { heading: "Operative Forms", text: "Anaesthesia Clearance" }
    ],
    elements: []
  }), null);
  assert.equal(trakCare.classifyTrakCarePage({
    title: "Operative Forms",
    chunks: [
      { heading: "Active Problems", text: "Diabetes" },
      { heading: "Active Problems", text: "Hypertension" }
    ],
    elements: []
  }), null);
});

test("menu-only target text does not classify Active Problems or Operative Forms", () => {
  assert.equal(trakCare.classifyTrakCarePage({
    title: "TrakCare",
    chunks: [{
      heading: "Patient Summary",
      text: "Operations Has Data. Operative Forms Has Data"
    }],
    elements: [
      { ariaLabel: "Active Problems", visible: true },
      { ariaLabel: "Operative Forms Has Data", visible: true }
    ]
  }), null);
});

test("Current Operation identity is not overridden by an Operative Forms menu mention", () => {
  assert.deepEqual(
    trakCare.classifyTrakCarePage({
      title: "Current Operation: synthetic",
      chunks: [{
        heading: "Current Operation: synthetic",
        text: "Operations Has Data. Operative Forms Has Data"
      }],
      elements: []
    }),
    { id: "current_operation", confidence: 1, matchedBy: "title" }
  );
});
