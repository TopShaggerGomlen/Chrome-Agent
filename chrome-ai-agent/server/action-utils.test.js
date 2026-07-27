import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  isRepeatedTypePoint,
  typePointFingerprint
} = require("../extension/action-utils.js");

test("normalizes equivalent typePoint actions to the same fingerprint", () => {
  const first = typePointFingerprint({
    type: "typePoint",
    text: "  Ryan   Gosling Wife ",
    x: 300.2,
    y: 75.4,
    screenshotWidth: 1200,
    screenshotHeight: 800,
    submit: true
  });
  const repeated = typePointFingerprint({
    type: "typePoint",
    text: "ryan gosling wife",
    x: 300.4,
    y: 75.49,
    screenshotWidth: 1200,
    screenshotHeight: 800,
    submit: true
  });

  assert.equal(first, repeated);
});

test("distinguishes different text, targets, and submit behavior", () => {
  const base = {
    type: "typePoint",
    text: "first query",
    x: 300,
    y: 75,
    screenshotWidth: 1200,
    screenshotHeight: 800,
    submit: false
  };

  assert.notEqual(
    typePointFingerprint(base),
    typePointFingerprint({ ...base, text: "second query" })
  );
  assert.notEqual(
    typePointFingerprint(base),
    typePointFingerprint({ ...base, x: 400 })
  );
  assert.notEqual(
    typePointFingerprint(base),
    typePointFingerprint({ ...base, submit: true })
  );
  assert.equal(typePointFingerprint({ type: "clickPoint" }), "");
});

test("blocks identical typePoint actions from the current or previous step", () => {
  const action = {
    type: "typePoint",
    text: "new query",
    x: 300,
    y: 75,
    screenshotWidth: 1200,
    screenshotHeight: 800,
    submit: true
  };
  const fingerprint = typePointFingerprint(action);

  assert.equal(isRepeatedTypePoint(action, new Set(), new Set()), false);
  assert.equal(
    isRepeatedTypePoint(action, new Set([fingerprint]), new Set()),
    true
  );
  assert.equal(
    isRepeatedTypePoint(action, new Set(), new Set([fingerprint])),
    true
  );
  assert.equal(
    isRepeatedTypePoint({ ...action, text: "different query" }, new Set([fingerprint]), new Set()),
    false
  );
});

test("fingerprints DOM mutations by target and expected state", () => {
  const replace = {
    type: "replaceText",
    targetId: "t4",
    text: "New query",
    submit: true
  };
  const checked = {
    type: "setChecked",
    targetId: "t7",
    checked: true
  };

  assert.equal(
    typePointFingerprint(replace),
    typePointFingerprint({ ...replace, text: " new   QUERY " })
  );
  assert.notEqual(
    typePointFingerprint(replace),
    typePointFingerprint({ ...replace, targetId: "t5" })
  );
  assert.notEqual(
    typePointFingerprint(checked),
    typePointFingerprint({ ...checked, checked: false })
  );
});
