import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_RESPONSE_SCHEMA,
  isAttachmentCompletenessRefusal,
  modelPageContext,
  normalizeAgentPage,
  repairOrdinaryFindPlan,
  taskAllowsSubmit,
  validateAgentPlan
} from "./agent-protocol.js";

test("requires explicit workflow completion and durable memory in every plan", () => {
  assert.equal(AGENT_RESPONSE_SCHEMA.required.includes("done"), true);
  assert.equal(AGENT_RESPONSE_SCHEMA.required.includes("memory"), true);
  assert.equal(AGENT_RESPONSE_SCHEMA.properties.done.type, "boolean");
});

function domPage() {
  return normalizeAgentPage({
    contextMode: "dom",
    snapshotId: "page-1",
    url: "https://example.com",
    title: "Example",
    visibleText: "Visible page text",
    elements: [
      {
        targetId: "t1",
        localTargetId: "local-input",
        frameId: 4,
        frameSnapshotId: "frame-snapshot",
        role: "searchbox",
        tag: "input",
        type: "search",
        name: "Search",
        value: "old query",
        editable: true
      },
      {
        targetId: "t2",
        localTargetId: "local-secret",
        frameId: 0,
        frameSnapshotId: "frame-main",
        role: "textbox",
        tag: "input",
        type: "password",
        name: "Password",
        value: "must-not-leak",
        editable: true,
        sensitive: true
      },
      {
        targetId: "t3",
        localTargetId: "local-country",
        frameId: 0,
        frameSnapshotId: "frame-main",
        role: "combobox",
        tag: "select",
        name: "Country",
        editable: true,
        options: [{ label: "Saudi Arabia", value: "SA", selected: false }]
      },
      {
        targetId: "t4",
        localTargetId: "local-check",
        frameId: 0,
        frameSnapshotId: "frame-main",
        role: "checkbox",
        tag: "input",
        type: "checkbox",
        name: "Remember",
        checked: false
      },
      {
        targetId: "t5",
        localTargetId: "local-submit",
        frameId: 0,
        frameSnapshotId: "frame-main",
        role: "button",
        tag: "button",
        type: "submit",
        name: "Submit",
        submitControl: true
      }
    ],
    regions: [{
      targetId: "r1",
      localTargetId: "local-region",
      frameId: 0,
      frameSnapshotId: "frame-main",
      role: "region",
      name: "Details",
      preview: "Visible details"
    }],
    primaryFrameSnapshotId: "frame-main",
    domSufficient: true
  });
}

test("allows ordinary submission without approval prompts unless the task forbids it", () => {
  assert.equal(taskAllowsSubmit("search Google for headphones"), true);
  assert.equal(taskAllowsSubmit("fill this form and submit it"), true);
  assert.equal(taskAllowsSubmit("post this comment"), true);
  assert.equal(taskAllowsSubmit("start from URN 1158691 (patient number 25)"), true);
  assert.equal(taskAllowsSubmit("research current pricing"), true);
  assert.equal(taskAllowsSubmit("describe the post without publishing it"), false);
  assert.equal(taskAllowsSubmit("fill the form but do not submit it"), false);
  assert.equal(taskAllowsSubmit("enter the URN but do not press Find"), false);
});

test("repairs an ordinary Find permission prompt into an executable click", () => {
  const page = domPage();
  page.elements[4].name = "Find";

  const result = repairOrdinaryFindPlan({
    reply: "URN 1158691 is already entered. Please explicitly ask me to search/find so I can activate the Find form.",
    contextRequest: "none",
    actions: [],
    needsInput: true
  }, page, {
    task: "start with URN: 1158691",
    allowSubmit: true
  });

  assert.equal(result.repaired, true);
  assert.equal(result.parsed.needsInput, false);
  assert.equal(result.parsed.reply, "Searching for the entered patient identifier.");
  assert.deepEqual(result.parsed.actions, [{ type: "click", targetId: "t5" }]);
});

test("detects and repairs the exact false truncated-playbook refusal", () => {
  const page = domPage();
  page.elements[4].name = "Find";
  const parsed = {
    reply: "I need the complete Markdown playbook before taking browser actions because the attached playbook content is marked truncated. Please provide the full playbook or an untruncated attachment.",
    contextRequest: "none",
    actions: [],
    needsInput: true,
    done: false
  };

  assert.equal(isAttachmentCompletenessRefusal(parsed), true);
  const result = repairOrdinaryFindPlan(parsed, page, {
    task: "patient URN is 1158691, date of surgery is 2/1/2024",
    allowSubmit: true
  });
  assert.equal(result.repaired, true);
  assert.deepEqual(result.parsed.actions, [{ type: "click", targetId: "t5" }]);
  assert.equal(result.parsed.needsInput, false);
});

test("does not repair Find prompts when submission is prohibited or no safe control exists", () => {
  const page = domPage();
  page.elements[4].name = "Find";
  const parsed = {
    reply: "Please explicitly ask me to search.",
    actions: []
  };

  assert.equal(repairOrdinaryFindPlan(parsed, page, {
    task: "enter the URN but do not press Find",
    allowSubmit: false
  }).repaired, false);

  page.elements[4].sensitive = true;
  assert.equal(repairOrdinaryFindPlan(parsed, page, {
    task: "start with URN 1158691",
    allowSubmit: true
  }).repaired, false);
});

test("normalizes DOM context and keeps routing out of model-facing data", () => {
  const page = domPage();
  const modelPage = modelPageContext(page);
  const serialized = JSON.stringify(modelPage);

  assert.equal(modelPage.contextMode, "dom");
  assert.equal(modelPage.elements.some(element => element.targetId === "t1"), true);
  assert.equal(modelPage.elements.some(element => element.targetId === "t2"), false);
  assert.doesNotMatch(serialized, /must-not-leak/);
  assert.doesNotMatch(serialized, /local-input|frame-snapshot|frameId|localTargetId/);
});

test("validates DOM actions and attaches trusted routing metadata", () => {
  const page = domPage();
  const result = validateAgentPlan({
    contextRequest: "none",
    actions: [
      { type: "replaceText", targetId: "t1", text: "new query", submit: true },
      { type: "selectOption", targetId: "t3", option: "Saudi Arabia" },
      { type: "setChecked", targetId: "t4", checked: true },
      { type: "read", targetId: "r1" }
    ]
  }, page, { allowSubmit: true });

  assert.equal(result.blockedActions.length, 0);
  assert.equal(result.validActions.length, 4);
  assert.equal(result.validActions[0].frameId, 4);
  assert.equal(result.validActions[0].frameSnapshotId, "frame-snapshot");
  assert.equal(result.validActions[0].localTargetId, "local-input");
  assert.equal(result.validActions[0].contextMode, "dom");
});

test("blocks stale, sensitive, cross-mode, and unauthorized DOM actions", () => {
  const page = domPage();
  const result = validateAgentPlan({
    contextRequest: "none",
    actions: [
      { type: "replaceText", targetId: "missing", text: "x" },
      { type: "replaceText", targetId: "t2", text: "x" },
      { type: "clickPoint", x: 10, y: 10 },
      { type: "replaceText", targetId: "t1", text: "x", submit: true },
      { type: "submit", targetId: "t1" },
      { type: "click", targetId: "t5" }
    ]
  }, page, { allowSubmit: false });

  assert.equal(result.validActions.length, 0);
  assert.equal(result.blockedActions.length, 6);
  assert.match(
    result.blockedActions.map(item => item.reason).join(" "),
    /stale|sensitive|not supported|disabled by the task/i
  );
});

test("accepts a standalone screenshot request but never mixes it with actions", () => {
  const page = domPage();
  const request = validateAgentPlan({
    contextRequest: "screenshot",
    actions: []
  }, page);
  assert.equal(request.contextRequest, "screenshot");
  assert.equal(request.validActions.length, 0);

  const mixed = validateAgentPlan({
    contextRequest: "screenshot",
    actions: [{ type: "click", targetId: "t1" }]
  }, page);
  assert.equal(mixed.contextRequest, "screenshot");
  assert.equal(mixed.validActions.length, 0);
  assert.equal(mixed.blockedActions.length, 1);
});

test("limits targeted reads to three per planning step", () => {
  const page = domPage();
  page.regions.push(
    { ...page.regions[0], targetId: "r2", localTargetId: "local-r2" },
    { ...page.regions[0], targetId: "r3", localTargetId: "local-r3" },
    { ...page.regions[0], targetId: "r4", localTargetId: "local-r4" }
  );
  const result = validateAgentPlan({
    contextRequest: "none",
    actions: ["r1", "r2", "r3", "r4"].map(targetId => ({
      type: "read",
      targetId
    }))
  }, page);

  assert.equal(result.validActions.length, 3);
  assert.equal(result.blockedActions.length, 1);
  assert.match(result.blockedActions[0].reason, /three targeted reads/i);
});

test("limits every provider response to five actions per planning step", () => {
  const page = domPage();
  const result = validateAgentPlan({
    contextRequest: "none",
    actions: Array.from({ length: 7 }, () => ({ type: "click", targetId: "t1" }))
  }, page);

  assert.equal(result.validActions.length, 5);
  assert.equal(result.blockedActions.length, 2);
  assert.match(result.blockedActions[0].reason, /five actions/i);
});

test("validates screenshot actions separately and rejects repeated screenshot requests", () => {
  const page = normalizeAgentPage({
    contextMode: "screenshot",
    screenshot: {
      dataUrl: "data:image/png;base64,AA==",
      mediaType: "image/png",
      width: 1200,
      height: 800
    }
  });
  const actions = validateAgentPlan({
    contextRequest: "none",
    actions: [{ type: "typePoint", x: 300, y: 70, text: "query", submit: true }]
  }, page, { allowSubmit: true });
  assert.equal(actions.validActions.length, 1);
  assert.equal(actions.validActions[0].contextMode, "screenshot");

  const repeated = validateAgentPlan({
    contextRequest: "screenshot",
    actions: []
  }, page);
  assert.equal(repeated.contextRequest, "none");
  assert.equal(repeated.blockedActions.length, 1);
});
