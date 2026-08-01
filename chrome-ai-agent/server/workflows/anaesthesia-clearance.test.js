import assert from "node:assert/strict";
import test from "node:test";
import { classifyTrakCarePage } from "./trakcare-navigation.js";
import {
  extractAnaesthesiaAsaEvidence,
  filterAnaesthesiaProviderFields,
  isObservedAnaesthesiaClearanceRowAction,
  selectAnaesthesiaClearanceRow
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

function clearanceRow(rowNumber, selector, rowCreateDate, extra = {}) {
  return {
    selector,
    frameId: 0,
    ariaLabel: `Anaesthesia Clearance Row ${rowNumber}`,
    visible: true,
    enabled: true,
    disabled: false,
    ...(rowCreateDate ? { rowCreateDate } : {}),
    ...extra
  };
}

test("clearance row selection chooses the latest dated row on or before surgery", () => {
  const selection = selectAnaesthesiaClearanceRow({
    elements: [
      clearanceRow(8, "#row-8", "2026-01-05"),
      clearanceRow(14, "#row-14", "2026-01-09"),
      clearanceRow(18, "#row-18", "2026-01-12")
    ]
  }, { surgeryDate: "2026-01-10" });

  assert.equal(selection.status, "selected");
  assert.equal(selection.element.selector, "#row-14");
  assert.equal(selection.rowNumber, 14);
  assert.equal(selection.createDate, "2026-01-09");
});

test("clearance row selection blocks when no dated row is eligible", () => {
  const selection = selectAnaesthesiaClearanceRow({
    elements: [clearanceRow(18, "#future", "2026-01-12")]
  }, { surgeryDate: "2026-01-10" });
  assert.deepEqual(selection, {
    status: "blocked",
    reasonCode: "trakcare_anaesthesia_clearance_row_not_resolved"
  });
});

test("clearance row selection blocks ties and undated ambiguity", () => {
  const tied = selectAnaesthesiaClearanceRow({
    elements: [
      clearanceRow(8, "#row-8", "2026-01-09"),
      clearanceRow(14, "#row-14", "09/01/2026")
    ]
  }, { surgeryDate: "2026-01-10" });
  assert.equal(tied.status, "blocked");
  assert.equal(tied.reasonCode, "trakcare_anaesthesia_clearance_row_not_resolved");

  const ambiguous = selectAnaesthesiaClearanceRow({
    elements: [clearanceRow(8, "#row-8"), clearanceRow(14, "#row-14")]
  }, { surgeryDate: "2026-01-10" });
  assert.equal(ambiguous.status, "blocked");
  assert.equal(ambiguous.reasonCode, "trakcare_anaesthesia_clearance_row_not_resolved");
});

test("a single undated clearance row retains the direct-click fallback", () => {
  const selection = selectAnaesthesiaClearanceRow({
    elements: [clearanceRow(3, "#row-3")]
  }, { surgeryDate: "2026-01-10" });
  assert.equal(selection.status, "selected");
  assert.equal(selection.element.selector, "#row-3");
  assert.equal(selection.createDate, "");
});
