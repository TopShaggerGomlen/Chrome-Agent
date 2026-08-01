import assert from "node:assert/strict";
import test from "node:test";
import { classifyTrakCarePage } from "./trakcare-navigation.js";
import {
  extractAnaesthesiaAsaEvidence,
  filterAnaesthesiaProviderFields,
  isObservedAnaesthesiaClearanceRowAction
} from "./anaesthesia-clearance.js";

function clearancePage(value = "ASA III (Systemic illness not incapacitating)") {
  return {
    url: "https://fixture.invalid/epr", title: "Operative Forms",
    elements: [{ visible: true, label: "ASA Classification", name: "Q100a" }],
    formValues: [{ label: "ASA Classification", name: "Q100a", value }]
  };
}

test("ASA signature overrides outer Operative Forms title but a clearance list does not", () => {
  assert.deepEqual(classifyTrakCarePage(clearancePage()), {
    id: "anaesthesia_clearance", confidence: 1, matchedBy: "control_signature"
  });
  assert.equal(classifyTrakCarePage({
    title: "Operative Forms", elements: [{ ariaLabel: "Anaesthesia Clearance Row 3", visible: true }], formValues: []
  }).id, "operative_forms");
});

for (const [raw, expected] of [["ASA I", "1"], ["2 ASA II", "2"], ["ASA III (illness)", "3"], ["ASA IV", "4"], ["ASA V", "5"]]) {
  test(`ASA value ${raw} normalizes to ${expected}`, () => {
    const evidence = extractAnaesthesiaAsaEvidence(clearancePage(raw), { pageStateId: "anaesthesia_clearance" });
    assert.equal(evidence.status, "found"); assert.equal(evidence.value, expected); assert.match(evidence.snippet, /ASA Classification/);
  });
}

test("ASA extraction rejects off-page, empty, and duplicate candidates", () => {
  assert.equal(extractAnaesthesiaAsaEvidence(clearancePage("ASA III"), { pageStateId: "operative_forms" }), null);
  assert.equal(extractAnaesthesiaAsaEvidence(clearancePage(""), { pageStateId: "anaesthesia_clearance" }), null);
  const duplicate = clearancePage("ASA III");
  duplicate.formValues.push({ label: "ASA Classification", name: "Q100a-copy", value: "ASA III" });
  assert.equal(extractAnaesthesiaAsaEvidence(duplicate, { pageStateId: "anaesthesia_clearance" }), null);
});

test("provider fields are discarded off-page and unresolved fields cannot clobber evidence", () => {
  const fields = [
    { fieldId: "K", status: "unresolved" }, { fieldId: "M", status: "found", value: 1 },
    { fieldId: "N", status: "unresolved" }, { fieldId: "Y", status: "found", value: 4 }
  ];
  assert.deepEqual(filterAnaesthesiaProviderFields(fields, { pageStateId: "operative_forms" }), []);
  assert.deepEqual(filterAnaesthesiaProviderFields(fields, { pageStateId: "anaesthesia_clearance" }), [
    { fieldId: "M", status: "found", value: 1 }
  ]);
});


test("clearance list actions are constrained to an observed clearance row", () => {
  const page = {
    elements: [
      { selector: "#row-3", frameId: 2, ariaLabel: "Anaesthesia Clearance Row 3", visible: true },
      { selector: "#other", frameId: 2, ariaLabel: "Laboratory Results", visible: true }
    ]
  };
  assert.equal(isObservedAnaesthesiaClearanceRowAction({ type: "click", selector: "#row-3", frameId: 2 }, page), true);
  assert.equal(isObservedAnaesthesiaClearanceRowAction({ type: "click", selector: "#other", frameId: 2 }, page), false);
});
