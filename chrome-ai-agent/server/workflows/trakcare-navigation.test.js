import assert from "node:assert/strict";
import test from "node:test";

import * as navigation from "./trakcare-adapter.js";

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
