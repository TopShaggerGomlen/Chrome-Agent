import assert from "node:assert/strict";
import test from "node:test";

import {
  planWorkflowPostcondition,
  workflowObservationFingerprint
} from "./postconditions.js";

const page = {
  url: "https://fixture.invalid/chartbook",
  title: "Laboratory Results",
  chunks: [{ chunkId: "one", frameId: 2, text: "Result rows" }],
  elements: [{ frameId: 2, selector: "#search", text: "Search" }],
  formValues: [{ frameId: 2, selector: "#search", value: "" }],
  scroll: { scrollTop: 0 }
};

test("provider navigation gets a destination contract postcondition", () => {
  const postcondition = planWorkflowPostcondition({
    type: "click",
    selector: "#patient",
    frameId: 2,
    description: "Open the patient URN result"
  }, page, {
    id: "patient_search.open_patient",
    completionPageStates: ["episode_list"],
    completionControlTerms: ["patient", "urn"]
  });
  assert.equal(postcondition.kind, "page_matches_any_contract");
  assert.deepEqual(postcondition.contractIds, ["episode_list"]);
  assert.deepEqual(postcondition.titleTerms, [["Episode List"]]);

  const menu = planWorkflowPostcondition({
    type: "click",
    selector: "#episode-menu",
    frameId: 2,
    description: "Open the action menu for the top displayed episode"
  }, page, {
    id: "chartbook.open_top_episode_menu",
    completionPageStates: []
  });
  assert.deepEqual(menu, {
    kind: "trakcare_epr_menu_observed",
    frameId: 2
  });

  const epr = planWorkflowPostcondition({
    type: "visualClick",
    description: "EPR in the opened top episode menu"
  }, page, {
    id: "chartbook.open_epr",
    completionPageStates: ["active_problems"]
  });
  assert.deepEqual(epr, {
    kind: "page_matches_any_contract",
    contractIds: ["active_problems"],
    titleTerms: [["Active Problems"]],
    failureReasonCode: "trakcare_active_problems_not_opened"
  });
});

test("provider typing and ordinary clicks require observable effects", () => {
  assert.deepEqual(planWorkflowPostcondition({
    type: "type",
    selector: "#search",
    frameId: 2,
    shadowPath: [],
    text: "creatinine"
  }, page, { id: "laboratory.creatinine", completionPageStates: [] }), {
    kind: "field_value_applied",
    selector: "#search",
    frameId: 2,
    shadowPath: [],
    expectedValue: "creatinine",
    previousValue: ""
  });

  const click = planWorkflowPostcondition({
    type: "click",
    selector: "#result",
    frameId: 2
  }, page, { id: "laboratory.creatinine", completionPageStates: [] });
  assert.equal(click.kind, "observation_changed");
  assert.equal(click.previousFingerprint, workflowObservationFingerprint(page));
  assert.deepEqual(planWorkflowPostcondition({
    type: "visualType",
    text: "{{URN}}"
  }, page, { id: "patient_search.enter_urn" }), {
    kind: "semantic_urn_value_applied"
  });
});

test("Operations expansion requires the exact Operative Forms control in the same frame", () => {
  const postcondition = planWorkflowPostcondition({
    type: "click",
    selector: "#generated-operations-842",
    frameId: 4,
    description: "Expand the exact observed Operations menu"
  }, page, {
    id: "comorbidities.anaesthesia_comments",
    exploration: { operativeForms: { operationsExpanded: false } }
  });

  assert.deepEqual(postcondition, {
    kind: "trakcare_operative_forms_control_observed",
    frameId: 4
  });
});

test("Operative Forms navigation requires its page contract with a specific failure reason", () => {
  const postcondition = planWorkflowPostcondition({
    type: "click",
    selector: "#generated-operative-101",
    frameId: 4,
    description: "Open the exact observed Operative Forms control from Operations"
  }, page, {
    id: "comorbidities.anaesthesia_comments",
    exploration: { operativeForms: { operationsExpanded: true } }
  });

  assert.deepEqual(postcondition, {
    kind: "page_matches_any_contract",
    contractIds: ["operative_forms"],
    titleTerms: [["Operative Forms"]],
    failureReasonCode: "trakcare_operative_forms_not_observed"
  });
});

test("an unrelated Anaesthesia Comments click is not mislabeled as Operations expansion", () => {
  const currentOperationPage = {
    ...page,
    title: "Current Operation"
  };
  const postcondition = planWorkflowPostcondition({
    type: "click",
    selector: "#current-operation-row",
    frameId: 4,
    description: "Open the current operation record"
  }, currentOperationPage, {
    id: "comorbidities.anaesthesia_comments",
    exploration: { operativeForms: { operationsExpanded: false } }
  });

  assert.equal(postcondition.kind, "observation_changed");
  assert.equal(
    postcondition.previousFingerprint,
    workflowObservationFingerprint(currentOperationPage)
  );
});


test("Anaesthesia Clearance row clicks require the clearance contract", () => {
  const postcondition = planWorkflowPostcondition({
    type: "click", selector: "#clearance-row-3", frameId: 0,
    description: "Open the selected form"
  }, {
    ...page,
    elements: [{ selector: "#clearance-row-3", frameId: 0, ariaLabel: "Anaesthesia Clearance Row 3" }]
  }, {
    id: "comorbidities.anaesthesia_comments",
    exploration: { operativeForms: { operationsExpanded: true } }
  });
  assert.deepEqual(postcondition, {
    kind: "page_matches_any_contract",
    contractIds: ["anaesthesia_clearance"],
    titleTerms: [["Anaesthesia Clearance"]],
    failureReasonCode: "trakcare_anaesthesia_clearance_not_observed"
  });
});
