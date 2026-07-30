import assert from "node:assert/strict";
import test from "node:test";

import { validateTrakCareTypingTarget } from "./typing-policy.js";

const page = {
  elements: [
    { frameId: 2, selector: "#lab-search", shadowPath: [], controlKind: "text-input", placeholder: "Search results" },
    { frameId: 2, selector: "#clinical-note", shadowPath: [], controlKind: "text-input", label: "Clinical Notes" },
    { frameId: 3, selector: "#urn", shadowPath: [], controlKind: "text-input", label: "URN", name: "RegistrationNo" }
  ]
};

test("TrakCare provider typing is limited to observed search/filter controls", () => {
  const search = validateTrakCareTypingTarget({
    type: "type", frameId: 2, selector: "#lab-search", shadowPath: []
  }, page, { goalId: "laboratory.creatinine", providerPlanned: true });
  assert.deepEqual(search, { allowed: true, purpose: "search_filter", reason: "" });

  const note = validateTrakCareTypingTarget({
    type: "type", frameId: 2, selector: "#clinical-note", shadowPath: []
  }, page, { goalId: "operations.index_operation", providerPlanned: true });
  assert.equal(note.allowed, false);

  const providerUrn = validateTrakCareTypingTarget({
    type: "type", frameId: 3, selector: "#urn", shadowPath: []
  }, page, { goalId: "patient_search.enter_urn", providerPlanned: true });
  assert.equal(providerUrn.allowed, false);

  const deterministicUrn = validateTrakCareTypingTarget({
    type: "type", frameId: 3, selector: "#urn", shadowPath: []
  }, page, { goalId: "patient_search.enter_urn", providerPlanned: false });
  assert.deepEqual(deterministicUrn, { allowed: true, purpose: "urn", reason: "" });
});
