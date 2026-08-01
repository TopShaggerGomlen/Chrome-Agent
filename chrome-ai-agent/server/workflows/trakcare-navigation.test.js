import assert from "node:assert/strict";
import test from "node:test";

import * as navigation from "./trakcare-adapter.js";
import * as workflows from "./index.js";

test("TrakCare navigation exposes a deterministic planner", () => {
  assert.equal(typeof navigation.planTrakCareNavigation, "function");
});

function patientSearchPage(urnValue = "") {
  return {
    title: "Patient Episode Search: synthetic",
    elements: [
      {
        frameId: 0,
        selector: "#PAPerson_Find_0-item-RegistrationNo",
        shadowPath: [],
        tag: "input",
        role: "",
        type: "text",
        text: "URN",
        label: "URN",
        name: "RegistrationNo",
        ariaLabel: "",
        disabled: false,
      },
      {
        frameId: 0,
        selector: "#PAPerson_Find_0-item-MedicalRecordNo",
        shadowPath: [],
        tag: "input",
        role: "",
        type: "text",
        text: "MRN :",
        label: "MRN :",
        name: "MedicalRecordNo",
        ariaLabel: "",
        disabled: false,
      },
      {
        frameId: 0,
        selector: "#PAPerson_Find_0-button-find1",
        shadowPath: [],
        tag: "button",
        role: "button",
        type: "",
        text: "Find",
        label: "",
        name: "",
        ariaLabel: "Find",
        disabled: false,
      },
    ],
    formValues: [
      {
        frameId: 0,
        selector: "#PAPerson_Find_0-item-RegistrationNo",
        shadowPath: [],
        label: "URN",
        name: "RegistrationNo",
        value: urnValue,
      },
    ],
  };
}

const record = { phase: "patient_search", mrn: "SYN-1001" };

function episodeRecord({ eprGoal = false } = {}) {
  const workflowRecord = { id: "episode", phase: "queued", queueIndex: 0 };
  workflows.ensureContractGoalState(workflowRecord);
  for (const goalId of [
    "patient_search.enter_urn",
    "patient_search.find",
    "patient_search.open_patient",
  ]) {
    workflows.completeContractGoal(workflowRecord, goalId, { method: "test" });
  }
  if (eprGoal) {
    workflows.completeContractGoal(workflowRecord, "chartbook.open_top_episode_menu", {
      method: "test"
    });
  }
  return workflowRecord;
}

function episodeListPage(elements = []) {
  return {
    title: "Episode List: synthetic",
    text: "Episode List",
    chunks: [],
    formValues: [],
    elements
  };
}

function episodeControl(text, selector, extra = {}) {
  return {
    frameId: 0,
    selector,
    shadowPath: [],
    tag: "button",
    role: "button",
    type: "button",
    text,
    label: "",
    name: "",
    ariaLabel: text,
    disabled: false,
    ...extra
  };
}

const OPERATIONS_ACCESSIBLE_NAME = "Operations Has Data. Press Enter to Expand Sub Menus";
const OPERATIVE_FORMS_ACCESSIBLE_NAME = "Operative Forms Has Data Loading";
const OPERATIVE_FORMS_READY_ACCESSIBLE_NAME = "Operative Forms Has Data";
const OPERATIVE_FORMS_SELECTED_ACCESSIBLE_NAME = "Operative Forms Selected Has Data";
const CLINICAL_ASSESSMENT_ACCESSIBLE_NAME = "Clinical Assessment Has Data. Press Enter to Expand Sub Menus";

function anaesthesiaCommentsRecord() {
  const workflowRecord = { id: "anaesthesia-comments", phase: "queued", queueIndex: 0 };
  workflows.ensureContractGoalState(workflowRecord);
  while (workflows.currentContractGoal(workflowRecord)?.id !== "comorbidities.anaesthesia_comments") {
    workflows.completeContractGoal(workflowRecord, workflows.currentContractGoal(workflowRecord).id, {
      method: "test"
    });
  }
  return workflowRecord;
}

function recordAtGoal(goalId) {
  const workflowRecord = { id: `goal-${goalId}`, phase: "queued", queueIndex: 0 };
  workflows.ensureContractGoalState(workflowRecord);
  while (workflows.currentContractGoal(workflowRecord)?.id !== goalId) {
    const goal = workflows.currentContractGoal(workflowRecord);
    if (!goal) throw new Error(`Could not reach workflow goal ${goalId}.`);
    workflows.completeContractGoal(workflowRecord, goal.id, { method: "test" });
  }
  return workflowRecord;
}

function chartMenuPage(elements, title = "Active Problems") {
  return {
    title,
    text: title,
    chunks: [],
    formValues: [],
    elements
  };
}

function chartMenuControl(ariaLabel, selector, extra = {}) {
  return patientSummaryControl(ariaLabel, selector, {
    tag: "a",
    role: "treeitem",
    ...extra
  });
}

function patientSummaryPage(elements = []) {
  return {
    title: "Active Problems",
    text: "Patient Summary",
    chunks: [],
    formValues: [],
    elements
  };
}

function patientSummaryControl(ariaLabel, selector, extra = {}) {
  return {
    frameId: 0,
    selector,
    shadowPath: [],
    tag: "a",
    role: "treeitem",
    type: "",
    text: "",
    label: "",
    name: "",
    ariaLabel,
    visible: true,
    enabled: true,
    disabled: false,
    ...extra
  };
}

test("empty semantic URN field produces one tokenized type action", () => {
  const decision = navigation.planTrakCareNavigation({
    record,
    page: patientSearchPage(),
  });

  assert.ok(decision);
  assert.equal(decision.kind, "action");
  assert.equal(decision.planningMode, "deterministic");
  assert.equal(decision.goal, "patient_search.enter_urn");
  assert.equal(decision.action.type, "type");
  assert.equal(decision.action.text, "{{URN}}");
  assert.equal(decision.action.selector, "#PAPerson_Find_0-item-RegistrationNo");
  assert.deepEqual(decision.postcondition, {
    kind: "field_value_equals_queued_urn",
    frameId: 0,
    selector: "#PAPerson_Find_0-item-RegistrationNo",
    shadowPath: [],
  });
});

test("matching semantic URN field produces one Find click", () => {
  const decision = navigation.planTrakCareNavigation({
    record,
    page: patientSearchPage("SYN-1001"),
  });

  assert.ok(decision);
  assert.equal(decision.kind, "action");
  assert.equal(decision.goal, "patient_search.find");
  assert.equal(decision.action.type, "click");
  assert.equal(decision.action.selector, "#PAPerson_Find_0-button-find1");
  assert.deepEqual(decision.postcondition, {
    kind: "page_matches_contract",
    contractId: "patient_list",
  });
});

test("nonempty mismatched URN blocks without provider or visual fallback", () => {
  const decision = navigation.planTrakCareNavigation({
    record,
    page: patientSearchPage("SYN-9999"),
  });

  assert.deepEqual(decision, {
    kind: "blocked",
    planningMode: "deterministic",
    goal: "patient_search.enter_urn",
    action: null,
    postcondition: null,
    reasonCode: "trakcare_urn_mismatch",
    allowVisualFallback: false,
  });
});

test("unrecognized pages stay on the provider planning path", () => {
  assert.equal(navigation.planTrakCareNavigation({
    record,
    page: { title: "Unrelated page", elements: [], formValues: [] },
  }), null);
});

test("later workflow goals route back from Anaesthesia Clearance to the EPR chart menu", () => {
  const decision = navigation.planTrakCareNavigation({
    record: recordAtGoal("laboratory.a1c"),
    page: chartMenuPage([
      chartMenuControl("Back to: EPR", "#tc_Breadcrumbs-back")
    ], "Anaesthesia Clearance")
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.type, "click");
  assert.equal(decision.action.selector, "#tc_Breadcrumbs-back");
  assert.equal(decision.reasonCode, "trakcare_epr_back_observed");
  assert.deepEqual(decision.postcondition, {
    kind: "trakcare_chart_menu_group_observed",
    group: "laboratory"
  });
  assert.equal(decision.allowVisualFallback, false);
});

test("chart-menu routing expands a group, then opens the exact target", () => {
  const groupRecord = recordAtGoal("laboratory.a1c");
  const groupDecision = navigation.planTrakCareNavigation({
    record: groupRecord,
    page: chartMenuPage([
      chartMenuControl(
        "Laboratory Has Data. Press Enter to Expand Sub Menus",
        "#tc_Chart-menu-10"
      )
    ])
  });
  assert.equal(groupDecision.kind, "action");
  assert.equal(groupDecision.action.type, "click");
  assert.equal(groupDecision.action.selector, "#tc_Chart-menu-10");
  assert.equal(groupDecision.reasonCode, "trakcare_chart_menu_group_observed");
  assert.deepEqual(groupDecision.postcondition, {
    kind: "trakcare_chart_submenu_observed",
    group: "laboratory",
    target: "lab results - all episode"
  });
  assert.equal(groupDecision.allowVisualFallback, false);

  const targetDecision = navigation.planTrakCareNavigation({
    record: recordAtGoal("laboratory.a1c"),
    page: chartMenuPage([
      chartMenuControl(
        "Laboratory Has Data. Press Enter to Collapse Sub Menus",
        "#tc_Chart-menu-10"
      ),
      chartMenuControl("Lab Results - All Episode Has Data", "#tc_Chart-menu-10-item-2")
    ])
  });
  assert.equal(targetDecision.kind, "action");
  assert.equal(targetDecision.action.type, "click");
  assert.equal(targetDecision.action.selector, "#tc_Chart-menu-10-item-2");
  assert.equal(targetDecision.reasonCode, "trakcare_chart_menu_target_observed");
  assert.equal(targetDecision.postcondition.kind, "page_matches_any_contract");
  assert.deepEqual(targetDecision.postcondition.contractIds, ["laboratory_results", "test_set_results"]);
  assert.deepEqual(targetDecision.postcondition.titleTerms, [["laboratory results"], ["test set results"]]);
  assert.equal(targetDecision.allowVisualFallback, false);
});

for (const route of [
  ["laboratory.urine_cultures", "Laboratory", "Lab Results - All Episode", "#urine-cultures-lab"],
  ["laboratory.urine_examination", "Laboratory", "Lab Results - All Episode", "#urine-examination-lab"],
  ["laboratory.creatinine", "Laboratory", "Lab Results - All Episode", "#creatinine-lab"],
  ["radiology.preop_ct", "Radiology", "Radiology Results", "#radiology-results"],
  ["radiology.postop_ct", "Radiology", "Radiology Results", "#postop-radiology-results"],
  ["operations.previous_surgery", "Operations", "Anaesthetic and Operation - All Episode", "#operations-all"],
  ["operations.index_operation", "Operations", "Current Operation", "#current-operation"],
  ["medications.prophylactic_antibiotic", "Medication Summary", "All Meds", "#all-meds"],
  ["medications.discharge_antibiotic", "Medication Summary", "All Meds", "#discharge-all-meds"]
]) {
  test(`chart-menu routing opens ${route[0]} from its exact target`, () => {
    const [goalId, group, target, selector] = route;
    const decision = navigation.planTrakCareNavigation({
      record: recordAtGoal(goalId),
      page: chartMenuPage([
        chartMenuControl(`${group} Has Data. Press Enter to Collapse Sub Menus`, `#${goalId}-group`),
        chartMenuControl(`${target} Has Data`, selector)
      ])
    });
    assert.equal(decision.kind, "action");
    assert.equal(decision.action.type, "click");
    assert.equal(decision.action.selector, selector);
    assert.equal(decision.reasonCode, "trakcare_chart_menu_target_observed");
    assert.equal(decision.allowVisualFallback, false);
  });
}

test("chart-menu loading waits and duplicate controls pause deterministically", () => {
  const loading = navigation.planTrakCareNavigation({
    record: recordAtGoal("laboratory.a1c"),
    page: chartMenuPage([
      chartMenuControl("Laboratory Has Data Loading", "#laboratory-loading")
    ])
  });
  assert.equal(loading.kind, "action");
  assert.equal(loading.action.type, "wait");
  assert.equal(loading.reasonCode, "trakcare_chart_menu_loading");
  assert.equal(loading.allowVisualFallback, false);

  const duplicate = navigation.planTrakCareNavigation({
    record: recordAtGoal("laboratory.a1c"),
    page: chartMenuPage([
      chartMenuControl("Laboratory Has Data. Press Enter to Collapse Sub Menus", "#laboratory-one"),
      chartMenuControl("Laboratory Has Data. Press Enter to Collapse Sub Menus", "#laboratory-two")
    ])
  });
  assert.equal(duplicate.kind, "blocked");
  assert.equal(duplicate.reasonCode, "trakcare_chart_menu_group_unscoped");
  assert.equal(duplicate.allowVisualFallback, false);
});

test("semantic labels and names survive changed generated element ids", () => {
  const page = patientSearchPage();
  page.elements[0].selector = "#generated-urn-983";
  page.elements[2].selector = "#generated-find-442";
  page.formValues[0].selector = "#generated-urn-983";

  const typeDecision = navigation.planTrakCareNavigation({ record, page });
  assert.equal(typeDecision.action.selector, "#generated-urn-983");

  page.formValues[0].value = "SYN-1001";
  const findDecision = navigation.planTrakCareNavigation({ record, page });
  assert.equal(findDecision.action.selector, "#generated-find-442");
});

test("MRN is not selected when the semantic URN control is absent", () => {
  const page = patientSearchPage();
  page.elements = page.elements.filter(element => element.name !== "RegistrationNo");

  const decision = navigation.planTrakCareNavigation({ record, page });
  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "trakcare_search_controls_not_observed");
  assert.equal(decision.allowVisualFallback, true);
});

test("missing Find control permits one visual fallback after URN verification", () => {
  const page = patientSearchPage("SYN-1001");
  page.elements = page.elements.filter(element => element.text !== "Find");

  const decision = navigation.planTrakCareNavigation({ record, page });
  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "trakcare_find_control_not_observed");
  assert.equal(decision.allowVisualFallback, true);
});

test("URN form state is matched within the same shadow root", () => {
  const page = patientSearchPage();
  page.elements[0].shadowPath = ["#patient-search-host"];
  page.formValues = [
    {
      ...page.formValues[0],
      shadowPath: ["#other-host"],
      value: "SYN-9999",
    },
    {
      ...page.formValues[0],
      shadowPath: ["#patient-search-host"],
      value: "",
    },
  ];

  const decision = navigation.planTrakCareNavigation({ record, page });
  assert.equal(decision.kind, "action");
  assert.equal(decision.action.type, "type");
  assert.deepEqual(decision.action.shadowPath, ["#patient-search-host"]);
});

test("Anaesthesia Comments first expands the exact Operations control, never Clinical Assessment", () => {
  const record = anaesthesiaCommentsRecord();
  const decision = navigation.planTrakCareNavigation({
    record,
    page: patientSummaryPage([
      patientSummaryControl(CLINICAL_ASSESSMENT_ACCESSIBLE_NAME, "#generated-clinical-903"),
      patientSummaryControl(OPERATIONS_ACCESSIBLE_NAME, "#generated-operations-842"),
    ])
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.goal, "comorbidities.anaesthesia_comments");
  assert.equal(decision.action.type, "click");
  assert.equal(decision.action.selector, "#generated-operations-842");
  assert.deepEqual(decision.postcondition, {
    kind: "trakcare_operative_forms_control_observed",
    frameId: 0
  });
  assert.equal(decision.reasonCode, "trakcare_operations_menu_observed");
  assert.equal(decision.completesGoal, false);
  assert.equal(decision.allowVisualFallback, false);
  assert.equal(workflows.currentContractGoal(record).exploration.operativeForms.operationsExpanded, false);

  const retry = navigation.planTrakCareNavigation({
    record,
    page: patientSummaryPage([
      patientSummaryControl(OPERATIONS_ACCESSIBLE_NAME, "#generated-operations-842"),
    ])
  });
  assert.equal(retry.kind, "action");
  assert.equal(retry.action.selector, "#generated-operations-842");
});

test("Anaesthesia Comments continues to visible Operative Forms after Operations opens Current Operation", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Current Operation",
      text: "Patient Summary",
      chunks: [],
      elements: [
        patientSummaryControl(
          "Operations Has Data Loading. Press Enter to Collapse Sub Menus",
          "#generated-operations-842"
        ),
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#generated-operative-101"
        )
      ],
      formValues: []
    }
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.selector, "#generated-operative-101");
  assert.equal(decision.postcondition.contractId, "operative_forms");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_observed");
});

test("Anaesthesia Comments keeps Current Operation identity when its menu body mentions Operative Forms", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Current Operation: synthetic",
      text: "Patient Summary",
      chunks: [{
        frameId: 0,
        chunkId: "operations-menu",
        heading: "Operations",
        text: "Operations Has Data. Operative Forms Has Data"
      }],
      elements: [
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#tc_Chart-menu-16-item-5"
        )
      ],
      formValues: []
    }
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.type, "click");
  assert.equal(decision.action.selector, "#tc_Chart-menu-16-item-5");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_observed");
  assert.notEqual(decision.reasonCode, "trakcare_anaesthesia_clearance_row_not_resolved");
  assert.equal(decision.postcondition.contractId, "operative_forms");
});

test("Anaesthesia Comments continues to visible Operative Forms after Operations opens All Episode", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Anaesthetic and Operation - All Episode",
      text: "Anaesthetic and Operation - All Episode",
      chunks: [],
      elements: [
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#generated-operative-all-101"
        )
      ],
      formValues: []
    }
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.selector, "#generated-operative-all-101");
  assert.equal(decision.postcondition.contractId, "operative_forms");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_observed");
});

test("Anaesthesia Comments reuses frame-scoped loading and ambiguity guards on All Episode", () => {
  const pageFor = elements => ({
    title: "Anaesthetic and Operation - All Episode",
    text: "Anaesthetic and Operation - All Episode",
    chunks: [],
    elements,
    formValues: []
  });

  const loadingRecord = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(loadingRecord).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 4
  };
  const loading = navigation.planTrakCareNavigation({
    record: loadingRecord,
    page: pageFor([patientSummaryControl(
      OPERATIVE_FORMS_ACCESSIBLE_NAME,
      "#all-loading",
      { frameId: 4 }
    )])
  });
  assert.equal(loading.kind, "action");
  assert.equal(loading.action.type, "wait");
  assert.equal(loading.reasonCode, "trakcare_operative_forms_loading");
  assert.deepEqual(loading.postcondition, {
    kind: "trakcare_operative_forms_control_observed",
    frameId: 4
  });

  const missingRecord = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(missingRecord).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 4
  };
  const missing = navigation.planTrakCareNavigation({
    record: missingRecord,
    page: pageFor([])
  });
  assert.equal(missing.kind, "blocked");
  assert.equal(missing.reasonCode, "trakcare_operative_forms_not_observed");

  const duplicateRecord = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(duplicateRecord).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 4
  };
  const duplicate = navigation.planTrakCareNavigation({
    record: duplicateRecord,
    page: pageFor([
      patientSummaryControl(OPERATIVE_FORMS_READY_ACCESSIBLE_NAME, "#all-main", { frameId: 4 }),
      patientSummaryControl(OPERATIVE_FORMS_READY_ACCESSIBLE_NAME, "#all-other", { frameId: 9 })
    ])
  });
  assert.equal(duplicate.kind, "blocked");
  assert.equal(duplicate.reasonCode, "trakcare_operative_forms_not_observed");

  const crossFrameRecord = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(crossFrameRecord).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 4
  };
  const crossFrame = navigation.planTrakCareNavigation({
    record: crossFrameRecord,
    page: pageFor([
      patientSummaryControl(OPERATIVE_FORMS_READY_ACCESSIBLE_NAME, "#all-other", { frameId: 9 })
    ])
  });
  assert.equal(crossFrame.kind, "blocked");
  assert.equal(crossFrame.reasonCode, "trakcare_operative_forms_not_observed");
});

test("Anaesthesia Comments does not click the Anaesthetic and Operation chart target", () => {
  const decision = navigation.planTrakCareNavigation({
    record: anaesthesiaCommentsRecord(),
    page: patientSummaryPage([
      patientSummaryControl(OPERATIONS_ACCESSIBLE_NAME, "#generated-operations-842"),
      patientSummaryControl(
        "Anaesthetic and Operation - All Episode Has Data",
        "#generated-operations-target"
      )
    ])
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.selector, "#generated-operations-842");
  assert.equal(decision.reasonCode, "trakcare_operations_menu_observed");
});

test("Anaesthesia Comments rejects Current Operation Operative Forms outside the expanded Operations frame", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Current Operation",
      text: "Patient Summary",
      chunks: [],
      elements: [
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#generated-operative-frame",
          { frameId: 4 }
        )
      ],
      formValues: []
    }
  });

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_not_observed");
});

test("Anaesthesia Comments rejects Current Operation continuation without the expanded Operations frame", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true
  };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Current Operation",
      text: "Patient Summary",
      chunks: [],
      elements: [
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#generated-operative-main",
          { frameId: 0 }
        )
      ],
      formValues: []
    }
  });

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_not_observed");
});

test("Anaesthesia Comments rejects Current Operation Operative Forms duplicated across frames", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Current Operation",
      text: "Patient Summary",
      chunks: [],
      elements: [
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#generated-operative-main",
          { frameId: 0 }
        ),
        patientSummaryControl(
          OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
          "#generated-operative-frame",
          { frameId: 4 }
        )
      ],
      formValues: []
    }
  });

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_not_observed");
});

for (const accessibleName of [
  OPERATIVE_FORMS_READY_ACCESSIBLE_NAME,
  OPERATIVE_FORMS_SELECTED_ACCESSIBLE_NAME
]) {
  test(`Anaesthesia Comments clicks the visible ${accessibleName} control after Operations expands`, () => {
    const record = anaesthesiaCommentsRecord();
    workflows.currentContractGoal(record).exploration.operativeForms = {
      operationsExpanded: true,
      operationsFrameId: 0
    };

    const decision = navigation.planTrakCareNavigation({
      record,
      page: patientSummaryPage([
        patientSummaryControl(CLINICAL_ASSESSMENT_ACCESSIBLE_NAME, "#generated-clinical-903"),
        patientSummaryControl(accessibleName, "#generated-operative-101"),
      ])
    });

    assert.equal(decision.kind, "action");
    assert.equal(decision.action.selector, "#generated-operative-101");
    assert.deepEqual(decision.postcondition, {
      kind: "page_matches_contract",
      contractId: "operative_forms",
      failureReasonCode: "trakcare_operative_forms_not_observed"
    });
    assert.equal(decision.reasonCode, "trakcare_operative_forms_observed");
    assert.equal(decision.completesGoal, false);
    assert.equal(decision.allowVisualFallback, false);
  });
}

test("Anaesthesia Comments waits for loading Operative Forms instead of clicking it", () => {
  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = { operationsExpanded: true, operationsFrameId: 0 };
  const decision = navigation.planTrakCareNavigation({
    record,
    page: patientSummaryPage([patientSummaryControl(OPERATIVE_FORMS_ACCESSIBLE_NAME, "#loading-operative")])
  });
  assert.equal(decision.kind, "action");
  assert.equal(decision.action.type, "wait");
  assert.equal(decision.reasonCode, "trakcare_operative_forms_loading");
  assert.deepEqual(decision.postcondition, { kind: "trakcare_operative_forms_control_observed", frameId: 0 });
});

test("multiple Anaesthesia Clearance rows select the latest row on or before surgery", () => {
  const decision = navigation.planTrakCareNavigation({
    record: {
      ...anaesthesiaCommentsRecord(),
      surgeryDate: "2026-01-10"
    },
    page: {
      title: "Operative Forms", text: "Operative Forms", chunks: [], formValues: [],
      elements: [
        patientSummaryControl("Anaesthesia Clearance Row 8", "#clearance-row-8", { rowCreateDate: "2026-01-05" }),
        patientSummaryControl("Anaesthesia Clearance Row 14", "#clearance-row-14", { rowCreateDate: "09/01/2026" }),
        patientSummaryControl("Anaesthesia Clearance Row 18", "#clearance-row-18", { rowCreateDate: "2026-01-12" })
      ]
    }
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.selector, "#clearance-row-14");
  assert.match(decision.action.description, /2026-01-09/);
  assert.equal(decision.reasonCode, "trakcare_anaesthesia_clearance_row_observed");
  assert.equal(decision.allowVisualFallback, false);
});

test("multiple undated or tied Anaesthesia Clearance rows block without provider fallback", () => {
  const record = { ...anaesthesiaCommentsRecord(), surgeryDate: "2026-01-10" };
  const undated = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Operative Forms", text: "Operative Forms", chunks: [], formValues: [],
      elements: [
        patientSummaryControl("Anaesthesia Clearance Row 8", "#clearance-row-8"),
        patientSummaryControl("Anaesthesia Clearance Row 14", "#clearance-row-14")
      ]
    }
  });
  assert.equal(undated.kind, "blocked");
  assert.equal(undated.reasonCode, "trakcare_anaesthesia_clearance_row_not_resolved");
  assert.equal(undated.allowVisualFallback, false);
  assert.equal(undated.action, null);

  const tied = navigation.planTrakCareNavigation({
    record,
    page: {
      title: "Operative Forms", text: "Operative Forms", chunks: [], formValues: [],
      elements: [
        patientSummaryControl("Anaesthesia Clearance Row 8", "#clearance-row-8", { rowCreateDate: "2026-01-09" }),
        patientSummaryControl("Anaesthesia Clearance Row 14", "#clearance-row-14", { rowCreateDate: "2026-01-09" })
      ]
    }
  });
  assert.equal(tied.kind, "blocked");
  assert.equal(tied.reasonCode, "trakcare_anaesthesia_clearance_row_not_resolved");
});

test("a unique Anaesthesia Clearance row requires the clearance page", () => {
  const decision = navigation.planTrakCareNavigation({
    record: anaesthesiaCommentsRecord(),
    page: {
      title: "Operative Forms", text: "Operative Forms", chunks: [], formValues: [],
      elements: [patientSummaryControl("Anaesthesia Clearance Row 3", "#clearance-row-3")]
    }
  });
  assert.equal(decision.action.selector, "#clearance-row-3");
  assert.deepEqual(decision.postcondition, {
    kind: "page_matches_contract", contractId: "anaesthesia_clearance",
    failureReasonCode: "trakcare_anaesthesia_clearance_not_observed"
  });
});

test("Operative Forms [All] remains a true clearance-row destination", () => {
  const decision = navigation.planTrakCareNavigation({
    record: anaesthesiaCommentsRecord(),
    page: {
      title: "Operative Forms [All]",
      text: "Operative Forms [All]",
      chunks: [],
      formValues: [],
      elements: [patientSummaryControl("Anaesthesia Clearance Row 3", "#clearance-row-all-3")]
    }
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.action.type, "click");
  assert.equal(decision.action.selector, "#clearance-row-all-3");
  assert.equal(decision.reasonCode, "trakcare_anaesthesia_clearance_row_observed");
  assert.equal(decision.postcondition.contractId, "anaesthesia_clearance");
});

test("Anaesthesia Comments blocks when the required Operations or Operative Forms control is missing", () => {
  const operationsMissing = navigation.planTrakCareNavigation({
    record: anaesthesiaCommentsRecord(),
    page: patientSummaryPage([
      patientSummaryControl(CLINICAL_ASSESSMENT_ACCESSIBLE_NAME, "#generated-clinical-903"),
    ])
  });
  assert.equal(operationsMissing.kind, "blocked");
  assert.equal(operationsMissing.reasonCode, "trakcare_operations_menu_not_observed");
  assert.equal(operationsMissing.allowVisualFallback, false);

  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const operativeFormsMissing = navigation.planTrakCareNavigation({
    record,
    page: patientSummaryPage([
      patientSummaryControl(OPERATIONS_ACCESSIBLE_NAME, "#generated-operations-842"),
    ])
  });
  assert.equal(operativeFormsMissing.kind, "blocked");
  assert.equal(operativeFormsMissing.reasonCode, "trakcare_operative_forms_not_observed");
  assert.equal(operativeFormsMissing.allowVisualFallback, false);
});

test("Anaesthesia Comments rejects duplicate and cross-frame Operations or Operative Forms candidates", () => {
  const duplicateOperations = navigation.planTrakCareNavigation({
    record: anaesthesiaCommentsRecord(),
    page: patientSummaryPage([
      patientSummaryControl(OPERATIONS_ACCESSIBLE_NAME, "#generated-operations-one"),
      patientSummaryControl(OPERATIONS_ACCESSIBLE_NAME, "#generated-operations-two"),
    ])
  });
  assert.equal(duplicateOperations.kind, "blocked");
  assert.equal(duplicateOperations.reasonCode, "trakcare_operations_menu_not_observed");

  const record = anaesthesiaCommentsRecord();
  workflows.currentContractGoal(record).exploration.operativeForms = {
    operationsExpanded: true,
    operationsFrameId: 0
  };
  const crossFrameOperativeForms = navigation.planTrakCareNavigation({
    record,
    page: patientSummaryPage([
      patientSummaryControl(OPERATIVE_FORMS_ACCESSIBLE_NAME, "#generated-operative-main", { frameId: 0 }),
      patientSummaryControl(OPERATIVE_FORMS_ACCESSIBLE_NAME, "#generated-operative-frame", { frameId: 4 }),
    ])
  });
  assert.equal(crossFrameOperativeForms.kind, "blocked");
  assert.equal(crossFrameOperativeForms.reasonCode, "trakcare_operative_forms_not_observed");
});

test("Episode List deterministically opens the menu for the smallest visible row number", () => {
  const page = episodeListPage([
    episodeControl("Episode List Action Menu Row 3", "#later-row"),
    episodeControl("Admission Date Row 2", "#top-row-date", { tag: "span", role: "" }),
    episodeControl("Episode List Action Menu Row 2", "#top-row-menu"),
    episodeControl("Admission Date Row 3", "#later-row-date", { tag: "span", role: "" }),
  ]);

  const decision = navigation.planTrakCareNavigation({
    record: episodeRecord(),
    page
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.planningMode, "deterministic");
  assert.equal(decision.goal, "chartbook.open_top_episode_menu");
  assert.equal(decision.action.selector, "#top-row-menu");
  assert.equal(decision.action.type, "click");
  assert.match(decision.action.description, /top displayed episode/i);
  assert.deepEqual(decision.postcondition, {
    kind: "trakcare_epr_menu_observed",
    frameId: 0
  });
  assert.equal(decision.allowVisualFallback, false);
});

test("Episode List never substitutes a lower row when the top row menu is absent", () => {
  const page = episodeListPage([
    episodeControl("Admission Date Row 2", "#top-row-date", { tag: "span", role: "" }),
    episodeControl("Episode List Action Menu Row 3", "#later-row-menu"),
  ]);

  const decision = navigation.planTrakCareNavigation({
    record: episodeRecord(),
    page
  });

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.goal, "chartbook.open_top_episode_menu");
  assert.equal(decision.reasonCode, "trakcare_top_episode_menu_not_observed");
  assert.equal(decision.allowVisualFallback, false);
});

test("Episode List pauses when no visible row identity can be established", () => {
  const decision = navigation.planTrakCareNavigation({
    record: episodeRecord(),
    page: episodeListPage([
      episodeControl("Episode List Action Menu", "#unscoped-menu"),
    ])
  });

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "trakcare_top_episode_row_not_observed");
  assert.equal(decision.allowVisualFallback, false);
});

test("Episode List rejects cross-frame and duplicate top-row menu evidence", () => {
  const crossFrame = navigation.planTrakCareNavigation({
    record: episodeRecord(),
    page: episodeListPage([
      episodeControl("Admission Date Row 2", "#row-frame-4", {
        frameId: 4,
        tag: "span",
        role: ""
      }),
      episodeControl("Episode List Action Menu Row 2", "#menu-frame-9", {
        frameId: 9
      }),
    ])
  });
  assert.equal(crossFrame.kind, "blocked");
  assert.equal(crossFrame.reasonCode, "trakcare_top_episode_menu_unscoped");

  const duplicate = navigation.planTrakCareNavigation({
    record: episodeRecord(),
    page: episodeListPage([
      episodeControl("Admission Date Row 2", "#row-frame-4", {
        frameId: 4,
        tag: "span",
        role: ""
      }),
      episodeControl("Episode List Action Menu Row 2", "#first-menu", {
        frameId: 4
      }),
      episodeControl("Episode List Action Menu Row 2", "#second-menu", {
        frameId: 4
      }),
    ])
  });
  assert.equal(duplicate.kind, "blocked");
  assert.equal(duplicate.reasonCode, "trakcare_top_episode_menu_unscoped");
});

test("a pre-existing EPR cannot stand in for opening the top episode menu", () => {
  const page = episodeListPage([
    episodeControl("Admission Date Row 2", "#top-row-date", { tag: "span", role: "" }),
    episodeControl("Episode List Action Menu Row 2", "#top-row-menu"),
    episodeControl("EPR Link. Menu item in Main Menu.", "#epr", {
      tag: "a",
      role: "menuitem",
      type: ""
    }),
  ]);

  const decision = navigation.planTrakCareNavigation({
    record: episodeRecord(),
    page
  });

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.goal, "chartbook.open_top_episode_menu");
  assert.equal(decision.reasonCode, "trakcare_top_episode_epr_unscoped");
  assert.equal(decision.allowVisualFallback, false);
});

test("the active EPR goal selects one EPR in the exact top-menu frame", () => {
  const page = episodeListPage([
    episodeControl("Admission Date Row 2", "#top-row-date", {
      tag: "span",
      role: "",
      frameId: 4
    }),
    episodeControl("Episode List Action Menu Row 2", "#top-row-menu", {
      frameId: 4
    }),
    episodeControl("EPR Link. Menu item in Main Menu.", "#epr", {
      frameId: 4,
      tag: "a",
      role: "menuitem",
      type: ""
    }),
  ]);

  const decision = navigation.planTrakCareNavigation({
    record: episodeRecord({ eprGoal: true }),
    page
  });

  assert.equal(decision.kind, "action");
  assert.equal(decision.goal, "chartbook.open_epr");
  assert.equal(decision.action.selector, "#epr");
  assert.deepEqual(decision.postcondition, {
    kind: "page_matches_contract",
    contractId: "active_problems",
    failureReasonCode: "trakcare_active_problems_not_opened"
  });
  assert.equal(decision.allowVisualFallback, false);
});

test("the active EPR goal rejects cross-frame and duplicate EPR controls", () => {
  const controls = [
    episodeControl("Episode List Action Menu Row 2", "#top-row-menu", {
      frameId: 4
    }),
    episodeControl("EPR Link. Menu item in Main Menu.", "#other-frame-epr", {
      frameId: 5,
      tag: "a",
      role: "menuitem"
    }),
  ];
  const crossFrame = navigation.planTrakCareNavigation({
    record: episodeRecord({ eprGoal: true }),
    page: episodeListPage(controls)
  });
  assert.equal(crossFrame.kind, "blocked");
  assert.equal(crossFrame.reasonCode, "trakcare_top_episode_epr_unscoped");

  controls.push(episodeControl("EPR Link. Menu item in Main Menu.", "#first-epr", {
    frameId: 4,
    tag: "a",
    role: "menuitem"
  }));
  controls.push(episodeControl("EPR Link. Menu item in Main Menu.", "#second-epr", {
    frameId: 4,
    tag: "a",
    role: "menuitem"
  }));
  const duplicate = navigation.planTrakCareNavigation({
    record: episodeRecord({ eprGoal: true }),
    page: episodeListPage(controls)
  });
  assert.equal(duplicate.kind, "blocked");
  assert.equal(duplicate.reasonCode, "trakcare_top_episode_epr_unscoped");
});

test("the active EPR goal pauses immediately when EPR is absent or disabled", () => {
  const missing = navigation.planTrakCareNavigation({
    record: episodeRecord({ eprGoal: true }),
    page: episodeListPage([
      episodeControl("Episode List Action Menu Row 2", "#top-row-menu"),
    ])
  });
  assert.equal(missing.kind, "blocked");
  assert.equal(missing.reasonCode, "trakcare_top_episode_epr_not_observed");
  assert.equal(missing.allowVisualFallback, false);

  const disabled = navigation.planTrakCareNavigation({
    record: episodeRecord({ eprGoal: true }),
    page: episodeListPage([
      episodeControl("Episode List Action Menu Row 2", "#top-row-menu"),
      episodeControl("EPR Link. Menu item in Main Menu.", "#epr", {
        tag: "a",
        role: "menuitem",
        disabled: true
      }),
    ])
  });
  assert.equal(disabled.kind, "blocked");
  assert.equal(disabled.reasonCode, "trakcare_top_episode_epr_disabled");
  assert.equal(disabled.allowVisualFallback, false);
});
