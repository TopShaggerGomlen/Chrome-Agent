import assert from "node:assert/strict";
import test from "node:test";

import {
  activeProblemsTraversalComplete,
  inspectActiveProblemsPage,
  planActiveProblemsTraversal,
  recordActiveProblemsPageObserved
} from "./active-problems.js";
import { completeContractGoal, currentContractGoal, ensureContractGoalState } from "./goal-engine.js";
import { workflowAdapterFor } from "./workflow-adapters.js";
import * as workflows from "./index.js";

function control(ariaLabel, selector, frameId, extra = {}) {
  return {
    ariaLabel,
    label: "",
    text: "",
    valueText: "",
    name: "",
    selector,
    frameId,
    shadowPath: [],
    disabled: false,
    ...extra
  };
}

function activeProblemsPage(elements) {
  return {
    title: "Active Problems",
    text: "Active Problems",
    chunks: [{ frameId: 4, chunkId: "problems", heading: "Active Problems", text: "Problem rows" }],
    elements
  };
}

test("recognizes the unique enabled Active Problems Next control", () => {
  const pageOne = activeProblemsPage([
    control("Active Problems Next Page", "#generated-control-47", 4),
    control("Patient History Next Page", "#PAPatMas_ListHistory_0-misc-nextPage", 4),
  ]);

  const inspection = inspectActiveProblemsPage(pageOne);
  assert.equal(inspection.recognized, true);
  assert.equal(inspection.next.selector, "#generated-control-47");
  assert.equal(inspection.terminal, false);
  assert.match(inspection.signature, /^[a-f0-9]{8}$/);
});

test("treats an Active Problems page without an exact Next control as terminal", () => {
  const lastPage = activeProblemsPage([
    control("Active Problems Previous Page", "#PAProblem_List_0-misc-prevPage", 4),
    control("Patient History Next Page", "#PAPatMas_ListHistory_0-misc-nextPage", 4),
  ]);

  const inspection = inspectActiveProblemsPage(lastPage);
  assert.equal(inspection.recognized, true);
  assert.equal(inspection.next, null);
  assert.equal(inspection.terminal, true);
});

test("binds Active Problems signatures to the scoped frame and panel", () => {
  const page = activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
    control("Patient History Next Page", "#PAPatMas_ListHistory_0-misc-nextPage", 4)
  ]);
  const foreignFrameChanged = {
    ...page,
    chunks: [...page.chunks, {
      frameId: 9,
      chunkId: "other-panel",
      heading: "Active Problems",
      text: "Foreign frame refreshed"
    }]
  };
  const otherPanelChanged = {
    ...page,
    chunks: [...page.chunks, {
      frameId: 4,
      chunkId: "history",
      heading: "Patient History",
      text: "Patient History refreshed"
    }],
    elements: [...page.elements, control("Patient History Filter", "#PAPatMas_ListHistory_0-filter", 4)]
  };

  const signature = inspectActiveProblemsPage(page).signature;
  assert.equal(inspectActiveProblemsPage(foreignFrameChanged).signature, signature);
  assert.equal(inspectActiveProblemsPage(otherPanelChanged).signature, signature);
});

test("treats an Active Problems page with no exact Next as terminal", () => {
  const inspection = inspectActiveProblemsPage(activeProblemsPage([
    control("Patient History Next Page", "#PAPatMas_ListHistory_0-misc-nextPage", 4)
  ]));

  assert.equal(inspection.recognized, true);
  assert.equal(inspection.next, null);
  assert.equal(inspection.terminal, true);
});

test("rejects duplicate exact Active Problems Next controls", () => {
  const inspection = inspectActiveProblemsPage(activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage-duplicate", 4),
  ]));

  assert.equal(inspection.recognized, false);
  assert.equal(inspection.reasonCode, "active_problems_paginator_unscoped");
});

test("returns one blocked decision instead of provider fallback when Next is ambiguous", () => {
  const record = activeProblemsRecord();
  const decision = planActiveProblemsTraversal(record, activeProblemsPage([
    control("Active Problems Next Page", "#first", 4),
    control("Active Problems Next Page", "#second", 4)
  ]));

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.action, null);
  assert.equal(decision.reasonCode, "trakcare_active_problems_paginator_unscoped");
  assert.equal(decision.suppressProviderActions, true);
});

test("rejects exact Active Problems pagination controls split across frames", () => {
  const inspection = inspectActiveProblemsPage(activeProblemsPage([
    control("Active Problems Previous Page", "#PAProblem_List_0-misc-prevPage", 4),
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 9),
  ]));

  assert.equal(inspection.recognized, false);
  assert.equal(inspection.reasonCode, "active_problems_paginator_unscoped");
});

test("treats a disabled exact Active Problems Next control as terminal", () => {
  const inspection = inspectActiveProblemsPage(activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4, { disabled: true }),
  ]));

  assert.equal(inspection.recognized, true);
  assert.equal(inspection.next, null);
  assert.equal(inspection.terminal, true);
});

test("does not recognize unrelated pages", () => {
  const inspection = inspectActiveProblemsPage({
    title: "Patient History",
    text: "Patient History",
    chunks: [],
    elements: [control("Patient History Next Page", "#next", 4)]
  });

  assert.equal(inspection.recognized, false);
  assert.equal(inspection.reasonCode, "active_problems_not_observed");
});

test("does not recognize a page from chunk text alone", () => {
  const inspection = inspectActiveProblemsPage({
    title: "Patient History",
    text: "Patient History",
    chunks: [{ frameId: 4, chunkId: "nested", text: "Active Problems" }],
    elements: []
  });

  assert.equal(inspection.recognized, false);
  assert.equal(inspection.reasonCode, "active_problems_not_observed");
});

test("does not recognize Inactive Problems as Active Problems", () => {
  const inspection = inspectActiveProblemsPage({
    title: "Inactive Problems",
    text: "Inactive Problems",
    chunks: [],
    elements: []
  });

  assert.equal(inspection.recognized, false);
  assert.equal(inspection.reasonCode, "active_problems_not_observed");
});

function activeProblemsRecord() {
  const record = { id: "active-problems", queueIndex: 0, phase: "queued" };
  ensureContractGoalState(record);
  while (currentContractGoal(record)?.id !== "comorbidities.active_problems") {
    completeContractGoal(record, currentContractGoal(record).id, { method: "test" });
  }
  return record;
}

test("observes, advances, and finalizes persisted Active Problems traversal", () => {
  const record = activeProblemsRecord();
  const pageOne = activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
  ]);
  const lastPage = activeProblemsPage([
    control("Active Problems Previous Page", "#PAProblem_List_0-misc-prevPage", 4),
  ]);
  lastPage.chunks[0].text = "Final problem rows";

  const observe = planActiveProblemsTraversal(record, pageOne);
  assert.equal(observe.kind, "observe");
  assert.equal(observe.suppressProviderActions, true);
  assert.equal(observe.allowUnresolved, false);

  recordActiveProblemsPageObserved(record, observe.signature);
  const advance = planActiveProblemsTraversal(record, pageOne);
  assert.equal(advance.kind, "action");
  assert.equal(advance.action.selector, "#PAProblem_List_0-misc-nextPage");
  assert.equal(advance.action.frameId, 4);
  assert.deepEqual(advance.action.shadowPath, []);
  assert.equal(advance.action.allowVisualFallback, false);
  assert.equal(advance.allowVisualFallback, false);
  assert.deepEqual(advance.postcondition, {
    kind: "active_problems_page_advanced",
    previousSignature: observe.signature,
    frameId: 4
  });

  const observeLast = planActiveProblemsTraversal(record, lastPage);
  recordActiveProblemsPageObserved(record, observeLast.signature);
  assert.equal(planActiveProblemsTraversal(record, lastPage).kind, "finalize");
  assert.equal(activeProblemsTraversalComplete(record), true);
});

test("blocks a re-observed non-current Active Problems signature as a cycle", () => {
  const record = activeProblemsRecord();
  const firstPage = activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
  ]);
  const secondPage = activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
  ]);
  secondPage.chunks[0].text = "Different page";

  recordActiveProblemsPageObserved(record, planActiveProblemsTraversal(record, firstPage).signature);
  recordActiveProblemsPageObserved(record, planActiveProblemsTraversal(record, secondPage).signature);
  const decision = planActiveProblemsTraversal(record, firstPage);

  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "active_problems_page_cycle");
  assert.equal(decision.suppressProviderActions, true);
});

test("persists only generated Active Problems signatures", () => {
  const record = activeProblemsRecord();
  const goal = currentContractGoal(record);
  goal.exploration.activeProblems = {
    visitedSignatures: ["5a9a1c2d", "patient-identifier", "ABCDEF12"],
    currentSignature: "clinical text",
    exhausted: false,
    pageCount: 99
  };

  recordActiveProblemsPageObserved(record, "patient-identifier");
  const state = currentContractGoal(record).exploration.activeProblems;
  assert.deepEqual(state.visitedSignatures, ["5a9a1c2d"]);
  assert.equal(state.currentSignature, "");
  assert.equal(state.pageCount, 1);
});

test("blocks a 101st distinct page without marking traversal exhausted", () => {
  const record = activeProblemsRecord();
  const page = activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
  ]);
  page.chunks[0].text = "Page beyond traversal bound";
  const signature = inspectActiveProblemsPage(page).signature;
  const visitedSignatures = [];
  for (let index = 0; visitedSignatures.length < 100; index += 1) {
    const candidate = index.toString(16).padStart(8, "0");
    if (candidate !== signature) visitedSignatures.push(candidate);
  }
  const goal = currentContractGoal(record);
  goal.exploration.activeProblems = {
    visitedSignatures,
    currentSignature: visitedSignatures.at(-1),
    exhausted: false,
    pageCount: 100
  };

  const decision = planActiveProblemsTraversal(record, page);
  assert.equal(decision.kind, "blocked");
  assert.equal(decision.reasonCode, "active_problems_page_limit_reached");
  assert.equal(decision.allowUnresolved, false);
  assert.equal(decision.suppressProviderActions, true);
  assert.equal(activeProblemsTraversalComplete(record), false);

  recordActiveProblemsPageObserved(record, signature);
  assert.equal(activeProblemsTraversalComplete(record), false);
  assert.equal(currentContractGoal(record).exploration.activeProblems.pageCount, 100);
});

test("exports Active Problems traversal and scopes it to the TrakCare adapter", () => {
  assert.equal(workflows.planActiveProblemsTraversal, planActiveProblemsTraversal);
  const page = activeProblemsPage([
    control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
  ]);
  const record = activeProblemsRecord();

  assert.equal(workflowAdapterFor({}).goalTraversal({}, record, page), null);
  assert.equal(workflowAdapterFor({ adapterId: "trakcare-chartbook" })
    .goalTraversal({}, record, page).kind, "observe");
});
