import assert from "node:assert/strict";
import test from "node:test";

import { UROLITHIASIS_FIELD_SCHEMA } from "./urolithiasis.js";
import {
  fieldContractsForGoal,
  UROLITHIASIS_FIELD_CONTRACTS
} from "./playbook-contract.js";

test("playbook contract covers every workflow field exactly once", () => {
  assert.deepEqual(
    Object.keys(UROLITHIASIS_FIELD_CONTRACTS).sort(),
    Object.keys(UROLITHIASIS_FIELD_SCHEMA).sort()
  );
  for (const [fieldId, contract] of Object.entries(UROLITHIASIS_FIELD_CONTRACTS)) {
    assert.ok(contract.name, `${fieldId} is missing a name`);
    assert.ok(contract.rule, `${fieldId} is missing a rule`);
  }
});

test("playbook contract preserves date anchors, zero values, and All Meds priority semantics", () => {
  assert.match(UROLITHIASIS_FIELD_CONTRACTS.L.rule, /closest before surgery/i);
  assert.match(UROLITHIASIS_FIELD_CONTRACTS.CE.rule, /zero is valid/i);
  assert.match(UROLITHIASIS_FIELD_CONTRACTS.CN.rule, /Priority.*discharge/i);
  assert.match(UROLITHIASIS_FIELD_CONTRACTS.CO.rule, /Priority.*discharge/i);
  assert.deepEqual(fieldContractsForGoal({ fieldIds: ["CN", "CO"] }).map(field => field.id), ["CN", "CO"]);
});
