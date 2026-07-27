import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  classifyActionResult,
  isScreenshotRequest,
  nextContextMode,
  pageNeedsScreenshot,
  shouldRetryIncompletePlan
} = require("../extension/agent-loop-utils.js");

test("requests screenshot context for sparse DOM or explicit model requests", () => {
  assert.equal(pageNeedsScreenshot({
    page: { contextMode: "dom", domSufficient: false }
  }, "dom"), true);
  assert.equal(pageNeedsScreenshot({
    page: { contextMode: "dom", domSufficient: true }
  }, "dom"), false);
  assert.equal(pageNeedsScreenshot({
    page: { contextMode: "screenshot", domSufficient: false }
  }, "screenshot"), false);
  assert.equal(isScreenshotRequest({ contextRequest: "screenshot" }), true);
  assert.equal(isScreenshotRequest({ contextRequest: "none" }), false);
});

test("falls back only for operational action failures", () => {
  assert.equal(classifyActionResult({ ok: true }), "ok");
  assert.equal(classifyActionResult({
    error: "stale",
    code: "TARGET_STALE",
    fallbackEligible: true
  }), "fallback");
  assert.equal(classifyActionResult({
    error: "unverified",
    code: "ACTION_UNVERIFIED",
    fallbackEligible: true
  }), "fallback");
  assert.equal(classifyActionResult({
    error: "blocked",
    code: "SAFETY_BLOCKED",
    fallbackEligible: true
  }), "stop");
  assert.equal(classifyActionResult({
    error: "submit blocked",
    code: "SUBMIT_NOT_ALLOWED",
    fallbackEligible: true
  }), "stop");
});

test("selects the next context mode from the action outcome", () => {
  assert.equal(nextContextMode(null), "dom");
  assert.equal(nextContextMode({ code: "TARGET_STALE" }), "screenshot");
});

test("automatically replans an incomplete response with no actions", () => {
  assert.equal(shouldRetryIncompletePlan({
    done: false,
    needsInput: false,
    contextRequest: "none"
  }, 0, 0), true);
  assert.equal(shouldRetryIncompletePlan({ done: true }, 0, 0), false);
  assert.equal(shouldRetryIncompletePlan({ done: false, needsInput: true }, 0, 0), false);
  assert.equal(shouldRetryIncompletePlan({ done: false }, 1, 0), false);
  assert.equal(shouldRetryIncompletePlan({ done: false }, 0, 3), false);
});
