import assert from "node:assert/strict";
import test from "node:test";

import { validateVisualWorkflowAction } from "./visual-action-policy.js";

const visualContext = {
  captureId: "capture-1",
  contentWidth: 1200,
  contentHeight: 900
};
const options = {
  profile: { adapterId: "trakcare-chartbook" },
  phase: "patient_search",
  provider: "openai_signin_codex"
};
const allowed = {
  type: "visualType",
  selector: "",
  text: "{{URN}}",
  description: "Patient Episode Search URN field",
  frameId: 0,
  shadowPath: [],
  x: 350,
  y: 88,
  coordinateSpace: "document-css-px",
  captureId: "capture-1"
};

test("visual URN typing is allowed only under the complete narrow policy", () => {
  assert.equal(validateVisualWorkflowAction(allowed, visualContext, options).reasons.length, 0);
  assert.ok(validateVisualWorkflowAction({ ...allowed, text: "SYN-1001" }, visualContext, options).reasons.length);
  assert.ok(validateVisualWorkflowAction({ ...allowed, description: "Password field" }, visualContext, options).reasons.length);
  assert.ok(validateVisualWorkflowAction(allowed, visualContext, { ...options, phase: "laboratory" }).reasons.length);
  assert.ok(validateVisualWorkflowAction({ ...allowed, captureId: "wrong" }, visualContext, options).reasons.length);
});

test("chartbook top-row navigation rejects unbound visual coordinates", () => {
  const visualClick = {
    type: "visualClick",
    description: "Action menu for the top displayed episode",
    x: 1100,
    y: 160,
    coordinateSpace: "document-css-px",
    captureId: "capture-1"
  };
  const chartbookOptions = {
    profile: { adapterId: "trakcare-chartbook" },
    phase: "chartbook",
    provider: "openai_signin_codex",
    goalId: "chartbook.open_top_episode_menu"
  };

  assert.ok(validateVisualWorkflowAction(
    visualClick,
    visualContext,
    chartbookOptions
  ).reasons.some(reason => /disabled/i.test(reason)));
  assert.ok(validateVisualWorkflowAction({
    ...visualClick,
    description: "Action menu for another episode"
  }, visualContext, chartbookOptions).reasons.length);

  assert.ok(validateVisualWorkflowAction({
    ...visualClick,
    description: "EPR in the opened top episode menu"
  }, visualContext, {
    ...chartbookOptions,
    goalId: "chartbook.open_epr"
  }).reasons.some(reason => /disabled/i.test(reason)));
  assert.ok(validateVisualWorkflowAction({
    ...visualClick,
    description: "Encounter Record"
  }, visualContext, {
    ...chartbookOptions,
    goalId: "chartbook.open_epr"
  }).reasons.length);
});

test("Anaesthesia Comments Operations expansion rejects visual coordinates", () => {
  const result = validateVisualWorkflowAction({
    type: "visualClick",
    description: "Operations Has Data. Press Enter to Expand Sub Menus",
    x: 320,
    y: 240,
    coordinateSpace: "document-css-px",
    captureId: "capture-1"
  }, visualContext, {
    profile: { adapterId: "trakcare-chartbook" },
    phase: "comorbidities",
    provider: "openai_signin_codex",
    goalId: "comorbidities.anaesthesia_comments",
    exploration: { operativeForms: { operationsExpanded: false } }
  });

  assert.ok(result.reasons.some(reason => /disabled/i.test(reason)));
});

test("Anaesthesia Comments Operative Forms selection rejects visual coordinates", () => {
  const result = validateVisualWorkflowAction({
    type: "visualClick",
    description: "Operative Forms Has Data Loading",
    x: 320,
    y: 280,
    coordinateSpace: "document-css-px",
    captureId: "capture-1"
  }, visualContext, {
    profile: { adapterId: "trakcare-chartbook" },
    phase: "comorbidities",
    provider: "openai_signin_codex",
    goalId: "comorbidities.anaesthesia_comments",
    exploration: { operativeForms: { operationsExpanded: true } }
  });

  assert.ok(result.reasons.some(reason => /disabled/i.test(reason)));
});
