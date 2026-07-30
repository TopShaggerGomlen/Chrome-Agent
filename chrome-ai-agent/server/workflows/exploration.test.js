import assert from "node:assert/strict";
import test from "node:test";

import {
  currentContractGoal,
  ensureContractGoalState,
  planContractExploration
} from "./index.js";

test("contract exploration incrementally scrolls the largest unfinished region", () => {
  const record = { id: "record-1", queueIndex: 0, phase: "queued" };
  ensureContractGoalState(record);
  const page = {
    chunks: [{ chunkId: "one", text: "Visible clinical rows" }],
    elements: [],
    formValues: [],
    scroll: { scrollTop: 0, viewportHeight: 900, documentHeight: 900, atBottom: true },
    scrollableRegions: [
      {
        selector: "#short",
        frameId: 2,
        shadowPath: [],
        vertical: true,
        scrollTop: 0,
        clientHeight: 200,
        scrollHeight: 450,
        atBottom: false
      },
      {
        selector: "#results",
        frameId: 7,
        shadowPath: ["#workspace"],
        vertical: true,
        scrollTop: 0,
        clientHeight: 600,
        scrollHeight: 2400,
        atBottom: false
      }
    ]
  };

  const step = planContractExploration(record, page, { pageStateId: "laboratory_results" });
  assert.equal(step.action.type, "scroll");
  assert.equal(step.action.selector, "#results");
  assert.equal(step.action.frameId, 7);
  assert.equal(step.action.pixels, 450);
  assert.equal(step.completesGoal, false);
  assert.deepEqual(step.postcondition, {
    kind: "scroll_position_changed",
    selector: "#results",
    frameId: 7,
    shadowPath: ["#workspace"],
    previousScrollTop: 0
  });
  assert.equal(currentContractGoal(record).exploration.observations, 1);
});

test("contract exploration stops retrying unchanged or exhausted regions", () => {
  const record = { id: "record-2", queueIndex: 0, phase: "queued" };
  ensureContractGoalState(record);
  const page = {
    chunks: [{ chunkId: "one", text: "Same content" }],
    elements: [],
    formValues: [],
    scroll: { scrollTop: 0, viewportHeight: 800, documentHeight: 800, atBottom: true },
    scrollableRegions: [{
      selector: "#results",
      frameId: 4,
      shadowPath: [],
      vertical: true,
      scrollTop: 0,
      clientHeight: 500,
      scrollHeight: 2000,
      atBottom: false
    }]
  };

  assert.ok(planContractExploration(record, page));
  assert.ok(planContractExploration(record, page));
  assert.equal(planContractExploration(record, page), null);

  page.scrollableRegions[0].scrollTop = 1500;
  page.scrollableRegions[0].atBottom = true;
  assert.equal(planContractExploration(record, page), null);
});

test("contract exploration routes selectorless document scrolling to its nested frame", () => {
  const record = { id: "nested-document", queueIndex: 0, phase: "queued" };
  ensureContractGoalState(record);
  const step = planContractExploration(record, {
    documentScrolls: [
      { frameId: 0, scrollTop: 0, viewportHeight: 800, documentHeight: 800, atBottom: true },
      { frameId: 12, scrollTop: 100, viewportHeight: 600, documentHeight: 2400, atBottom: false }
    ],
    scrollableRegions: []
  });
  assert.deepEqual(step.action, {
    type: "scroll",
    direction: "down",
    pixels: 450,
    frameId: 12
  });
  assert.equal(step.postcondition.frameId, 12);
  assert.equal(step.postcondition.selector, "");
});
