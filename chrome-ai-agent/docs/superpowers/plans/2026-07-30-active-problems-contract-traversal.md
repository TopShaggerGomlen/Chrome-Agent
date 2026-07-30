# Active Problems Contract Traversal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Workflow Mode exhaust every Active Problems page before continuing, prevent unrelated navigation and premature completion, route correctly to Operative Forms, and report review readiness accurately.

**Architecture:** Add a persisted, contract-owned Active Problems traversal state machine that alternates provider extraction with deterministic semantic pagination. Gate unresolved evidence and goal completion on traversal exhaustion, make termination contract-owned, and add deterministic Operations → Operative Forms navigation. Increment the goal contract to version 4 so partially completed v3 runs restart cleanly.

**Tech Stack:** Node.js ES modules, Express, Chrome MV3 extension APIs, `node:test`, and Playwright.

## Global Constraints

- Workflow Mode remains read-only and must never activate New, Save, Update, Submit, or edit controls.
- Match the exact semantic control `Active Problems Next Page`; never use another panel’s `Next`.
- Provider actions cannot navigate while `comorbidities.active_problems` is active.
- Screenshot-coordinate actions are prohibited for Active Problems pagination and Operations → Operative Forms.
- An Active Problems page must be extracted before its `Next` control is clicked.
- Unresolved fields cannot complete Active Problems until pagination is exhausted.
- Provider `done` cannot terminate a non-terminal contract goal.
- Existing contract-v3 runs must become `restart_required`; do not migrate partial state.
- Do not add production dependencies or alter the workbook schema.

---

### Task 1: Add the persisted Active Problems traversal state machine

**Files:**
- Create: `server/workflows/active-problems.js`
- Create: `server/workflows/active-problems.test.js`
- Modify: `server/workflows/index.js`
- Modify: `server/workflows/workflow-adapters.js`

**Interfaces:**
- Produces: `inspectActiveProblemsPage(page) -> { recognized, signature, frameId, next, terminal, reasonCode }`
- Produces: `planActiveProblemsTraversal(record, page) -> { kind, signature, action, postcondition, reasonCode, allowUnresolved, suppressProviderActions } | null`
- Produces: `recordActiveProblemsPageObserved(record, signature) -> void`
- Produces: `activeProblemsTraversalComplete(record) -> boolean`
- Adapter method: `goalTraversal(profile, record, page) -> traversal decision | null`

- [ ] **Step 1: Write failing semantic-inspection tests**

Create fixtures containing the real captured names:

```js
const pageOne = activeProblemsPage([
  control("Active Problems Next Page", "#PAProblem_List_0-misc-nextPage", 4),
  control("Patient History Next Page", "#PAPatMas_ListHistory_0-misc-nextPage", 4),
]);
const lastPage = activeProblemsPage([
  control("Active Problems Previous Page", "#PAProblem_List_0-misc-prevPage", 4),
  control("Patient History Next Page", "#PAPatMas_ListHistory_0-misc-nextPage", 4),
]);

assert.equal(inspectActiveProblemsPage(pageOne).next.selector,
  "#PAProblem_List_0-misc-nextPage");
assert.equal(inspectActiveProblemsPage(lastPage).terminal, true);
```

Also test duplicate exact `Next` controls, exact controls split across frames,
a disabled Active Problems `Next`, and an unrelated page.

- [ ] **Step 2: Run the new tests and confirm the red state**

Run:

```powershell
node --test server/workflows/active-problems.test.js
```

Expected: FAIL because `active-problems.js` and its exports do not exist.

- [ ] **Step 3: Implement page inspection and stable signatures**

In `active-problems.js`, normalize semantic values from `ariaLabel`, `label`,
`text`, `valueText`, and `name`. Require one unique frame for the exact Active
Problems pagination controls. Build the page signature from normalized title,
chunks, relevant row controls, and exact Active Problems pagination controls:

```js
export function inspectActiveProblemsPage(page) {
  // Return unrecognized unless the page title/text contains Active Problems.
  // Reject duplicate or cross-frame exact paginators.
  // next is an enabled exact "Active Problems Next Page" control.
  // terminal is true only when the exact Next control is absent or disabled.
}
```

Hash the canonical signature input with the repository’s existing FNV-1a
pattern; do not persist clinical text in diagnostics or audit entries.

- [ ] **Step 4: Write failing traversal-cycle tests**

Initialize a contract record at `comorbidities.active_problems` and assert:

```js
const observe = planActiveProblemsTraversal(record, pageOne);
assert.equal(observe.kind, "observe");
assert.equal(observe.suppressProviderActions, true);
assert.equal(observe.allowUnresolved, false);

recordActiveProblemsPageObserved(record, observe.signature);
const advance = planActiveProblemsTraversal(record, pageOne);
assert.equal(advance.kind, "action");
assert.equal(advance.action.selector, "#PAProblem_List_0-misc-nextPage");
assert.equal(advance.postcondition.kind, "active_problems_page_advanced");
```

After recording the last-page signature, assert `kind === "finalize"` and
`activeProblemsTraversalComplete(record) === true`. Re-observing a previously
visited non-current signature must block with a cycle reason.

- [ ] **Step 5: Implement traversal persistence**

Persist only bounded structural state under:

```js
goal.exploration.activeProblems = {
  visitedSignatures: [],
  currentSignature: "",
  exhausted: false,
  pageCount: 0
};
```

Cap signatures at 100 pages. The deterministic action must preserve
`selector`, `frameId`, and `shadowPath`, use `allowVisualFallback: false`, and
carry:

```js
{
  kind: "active_problems_page_advanced",
  previousSignature,
  frameId
}
```

- [ ] **Step 6: Expose the traversal through the adapter boundary**

Add `goalTraversal()` to both adapters. The generic adapter returns `null`;
TrakCare delegates to `planActiveProblemsTraversal`. Export the new module from
`server/workflows/index.js`.

- [ ] **Step 7: Run focused tests**

Run:

```powershell
node --test server/workflows/active-problems.test.js server/workflows/exploration.test.js server/workflows/trakcare-navigation.test.js
```

Expected: PASS.

- [ ] **Step 8: Commit the isolated traversal unit**

```powershell
git add server/workflows/active-problems.js server/workflows/active-problems.test.js server/workflows/index.js server/workflows/workflow-adapters.js
git commit -m "feat: add active problems traversal contract"
```

---

### Task 2: Enforce extraction-before-pagination and traversal-gated completion

**Files:**
- Modify: `server/index.js`
- Modify: `server/workflows/goal-engine.js`
- Modify: `server/workflows/goal-engine.test.js`
- Modify: `server/security.integration.test.js`

**Interfaces:**
- Consumes: Task 1’s `goalTraversal`, `recordActiveProblemsPageObserved`, and `activeProblemsTraversalComplete`
- Produces: `filterActiveProblemsFieldUpdates(fields, { allowUnresolved }) -> fields`
- Extends: `recordContractFieldEvidence(record, fieldIds, { traversalComplete, ...completion })`

- [ ] **Step 1: Write failing goal-completion tests**

Add tests proving that five populated field IDs do not complete
`comorbidities.active_problems` while traversal is incomplete:

```js
assert.equal(recordContractFieldEvidence(
  record,
  ["K", "M", "N", "V", "W"],
  { traversalComplete: false }
), false);
assert.equal(currentContractGoal(record).id, "comorbidities.active_problems");
```

After marking traversal exhausted, the same evidence must complete the goal.
Also test completion when the fields were accumulated across several pages and
the final call supplies no new IDs.

- [ ] **Step 2: Run the goal-engine tests and confirm failure**

```powershell
node --test server/workflows/goal-engine.test.js
```

Expected: FAIL because completion currently depends only on field ID count.

- [ ] **Step 3: Add the traversal completion gate**

Update `recordContractFieldEvidence` so only
`comorbidities.active_problems` requires `completion.traversalComplete === true`.
Other goals retain current behavior. Preserve accumulated `resolvedFieldIds`
and allow an empty final field list to complete an already populated goal.

- [ ] **Step 4: Write failing server integration tests**

Use a mocked provider sequence:

1. page 1 returns one found field, four unresolved fields, a Clinical
   Assessment click, and `done: true`;
2. server accepts only the found field, discards the click, ignores `done`, and
   records page 1 observed;
3. the next request returns the deterministic Active Problems `Next` click;
4. final page extraction permits unresolved entries only after exhaustion.

Assert that no provider click is returned while the confined goal is active.

- [ ] **Step 5: Integrate traversal decisions before ordinary provider planning**

In the workflow plan route:

```js
const traversal = adapter.goalTraversal(profile, record, page);
```

- Return `traversal.kind === "action"` through the existing deterministic
  validation path.
- For `observe`, call the provider but force `proposedAction = null` and filter
  out unresolved updates.
- After applying allowed fields, call
  `recordActiveProblemsPageObserved(record, traversal.signature)`.
- For `finalize`, permit unresolved updates and pass
  `{ traversalComplete: true }` to `recordContractFieldEvidence`.
- For `blocked`, return no action with `allowVisualFallback: false`.

Add a warning when a provider action or premature unresolved field is
discarded, without logging clinical text.

- [ ] **Step 6: Prevent provider action leakage**

Even if the provider proposes `click`, `scroll`, `wait`, or a visual action
while the traversal returns `observe` or `finalize`, set `proposedAction = null`
before `validateWorkflowAction`. Only Task 1’s deterministic pagination action
may leave Active Problems.

- [ ] **Step 7: Run focused integration tests**

```powershell
node --test server/workflows/goal-engine.test.js server/security.integration.test.js
```

Expected: PASS, with zero mocked provider navigation actions returned during
Active Problems.

- [ ] **Step 8: Commit the server enforcement**

```powershell
git add server/index.js server/workflows/goal-engine.js server/workflows/goal-engine.test.js server/security.integration.test.js
git commit -m "fix: require complete active problems traversal"
```

---

### Task 3: Verify Active Problems pagination in the extension

**Files:**
- Modify: `extension/sidepanel.js`
- Modify: `server/observability.js`
- Modify: `tests/e2e/sidepanel.spec.mjs`

**Interfaces:**
- Consumes: `active_problems_page_advanced` postcondition from Task 1
- Produces: `evaluateWorkflowPostcondition()` support for page advancement
- Produces diagnostic reasons:
  - `trakcare_active_problems_not_observed`
  - `trakcare_active_problems_paginator_unscoped`
  - `trakcare_active_problems_page_unchanged`
  - `trakcare_active_problems_pagination_cycle`

- [ ] **Step 1: Write failing postcondition tests**

In the side-panel E2E evaluator test, construct previous/current snapshots:

```js
const postcondition = {
  kind: "active_problems_page_advanced",
  previousSignature: "page-one-signature",
  frameId: 4
};
```

Assert failure when only another panel changes, failure when the signature is
unchanged, and success when the Active Problems signature changes while the
page remains Active Problems.

- [ ] **Step 2: Run the focused E2E test and confirm failure**

```powershell
npx playwright test tests/e2e/sidepanel.spec.mjs --grep "Active Problems page advancement"
```

Expected: FAIL with `trakcare_unknown_postcondition`.

- [ ] **Step 3: Implement client-side postcondition evaluation**

Mirror Task 1’s canonical signature algorithm in the extension or move a
browser-safe signature helper into a shared script loaded by the side panel.
Do not use the whole-document observation fingerprint alone. Require:

- page text/title still identifies Active Problems;
- the relevant frame remains present;
- the canonical Active Problems signature differs from
  `previousSignature`.

- [ ] **Step 4: Add immediate, specific failure messaging**

Add every new reason to `workflowPostconditionMessage`,
`immediatePauseReasons`, `workflowFailureDetails`, and the server diagnostic
allowlist. Pagination ambiguity, cycles, and unchanged pages pause after the
guarded DOM→CDP attempt rather than clicking repeatedly.

- [ ] **Step 5: Run focused checks**

```powershell
node --check extension/sidepanel.js
npx playwright test tests/e2e/sidepanel.spec.mjs --grep "Active Problems page advancement"
```

Expected: PASS.

- [ ] **Step 6: Commit extension verification**

```powershell
git add extension/sidepanel.js server/observability.js tests/e2e/sidepanel.spec.mjs
git commit -m "fix: verify active problems pagination"
```

---

### Task 4: Add deterministic Operations → Operative Forms routing

**Files:**
- Modify: `server/workflows/trakcare-navigation.js`
- Modify: `server/workflows/trakcare-navigation.test.js`
- Modify: `server/workflows/postconditions.js`
- Modify: `server/workflows/postconditions.test.js`
- Modify: `server/workflows/visual-action-policy.js`
- Modify: `server/workflows/visual-action-policy.test.js`

**Interfaces:**
- Consumes: active goal `comorbidities.anaesthesia_comments`
- Produces deterministic reasons:
  - `trakcare_operations_menu_observed`
  - `trakcare_operations_menu_not_observed`
  - `trakcare_operative_forms_observed`
  - `trakcare_operative_forms_not_observed`
- Produces postcondition `trakcare_operative_forms_control_observed`

- [ ] **Step 1: Write failing navigation tests from captured semantics**

Use these exact accessible names from the supplied page-contract bundle:

```js
"Operations Has Data. Press Enter to Expand Sub Menus"
"Operative Forms Has Data Loading"
"Clinical Assessment Has Data. Press Enter to Expand Sub Menus"
```

Assert that the active Anaesthesia Comments goal first clicks Operations, never
Clinical Assessment. After Operative Forms becomes visible, assert it clicks
that exact control. Duplicate/cross-frame candidates and missing controls must
block.

- [ ] **Step 2: Confirm the tests fail**

```powershell
node --test server/workflows/trakcare-navigation.test.js
```

Expected: FAIL because this deterministic route does not exist.

- [ ] **Step 3: Implement the two-state semantic route**

Persist `goal.exploration.operativeForms.operationsExpanded`. On Patient
Summary:

- if exact visible Operative Forms exists uniquely, click it;
- otherwise click exact visible Operations uniquely;
- after Operations click, require exact Operative Forms to become visible;
- never rank by generated selector or accept Clinical Assessment.

Use DOM with guarded CDP only and set `allowVisualFallback: false`.

- [ ] **Step 4: Add postconditions**

For Operations expansion, return:

```js
{ kind: "trakcare_operative_forms_control_observed", frameId }
```

For Operative Forms, require the `operative_forms` page contract. Add the
specific postcondition failure reason rather than
`workflow_destination_not_opened`.

- [ ] **Step 5: Reject visual coordinates for both states**

Extend `validateVisualWorkflowAction` so visual clicks are rejected for the
Anaesthesia Comments routing states, matching the top-episode safety policy.

- [ ] **Step 6: Run focused tests**

```powershell
node --test server/workflows/trakcare-navigation.test.js server/workflows/postconditions.test.js server/workflows/visual-action-policy.test.js
```

Expected: PASS.

- [ ] **Step 7: Commit deterministic Operative Forms routing**

```powershell
git add server/workflows/trakcare-navigation.js server/workflows/trakcare-navigation.test.js server/workflows/postconditions.js server/workflows/postconditions.test.js server/workflows/visual-action-policy.js server/workflows/visual-action-policy.test.js
git commit -m "fix: route comorbidity review through operative forms"
```

---

### Task 5: Make completion contract-owned and correct review messaging

**Files:**
- Modify: `server/index.js`
- Modify: `server/security.integration.test.js`
- Modify: `extension/sidepanel.js`
- Modify: `tests/e2e/sidepanel.spec.mjs`
- Modify: `server/workflows/goal-engine.js`
- Modify: `server/workflows/goal-engine.test.js`

**Interfaces:**
- Produces: provider-path responses always use `done: false`
- Produces: terminal contract handler remains the only source of `done: true`
- Produces: `workflowReviewStatusMessage(validation) -> { text, tone }`
- Changes: `CONTRACT_GOAL_VERSION` from `3` to `4`
- Changes metadata: `workflowEngine` from `contract-v3` to `contract-v4`

- [ ] **Step 1: Write a failing premature-done integration test**

Mock a provider response with:

```js
{
  done: true,
  phase: "comorbidities",
  action: null,
  fields: []
}
```

Assert the plan response has `done === false`, the run remains active, and the
current persisted goal is unchanged. Assert an identifier-free warning records
that provider completion was ignored.

- [ ] **Step 2: Implement contract-owned completion**

Replace provider-path `done: Boolean(parsed.done)` with `done: false`. Keep the
existing deterministic terminal branch for `validation.apply_rules` and
`review.prepare` as the sole completion source.

- [ ] **Step 3: Write failing review-message tests**

Test these separate cases:

```js
workflowReviewStatusMessage({
  reviewReady: false,
  missing: ["AA", "AB"],
  unresolved: [],
  blockingErrors: []
});
// "Workflow incomplete: 2 fields have not been collected."

workflowReviewStatusMessage({
  reviewReady: false,
  missing: [],
  unresolved: [],
  blockingErrors: [{ fieldId: "W", message: "..." }]
});
// "Patient requires review: 1 validation rule failed."
```

Also test ready-with-unresolved review items and fully ready records.

- [ ] **Step 4: Implement accurate status selection**

Replace the binary `step.validation.reviewReady` message in
`runWorkflowLoop()` with `workflowReviewStatusMessage`. Never use “blocking
errors” unless `blockingErrors.length > 0`.

- [ ] **Step 5: Increment contract compatibility**

Set:

```js
export const CONTRACT_GOAL_VERSION = 4;
workflowEngine: "contract-v4";
```

Update compatibility tests so v3 and earlier runs receive HTTP 409
`WORKFLOW_RESTART_REQUIRED`, persist `restart_required`, cannot continue, and
show no Resume button.

- [ ] **Step 6: Run focused tests**

```powershell
node --test server/workflows/goal-engine.test.js server/security.integration.test.js
npx playwright test tests/e2e/sidepanel.spec.mjs --grep "review message|premature completion|restart-required"
```

Expected: PASS.

- [ ] **Step 7: Commit completion and messaging**

```powershell
git add server/index.js server/security.integration.test.js extension/sidepanel.js tests/e2e/sidepanel.spec.mjs server/workflows/goal-engine.js server/workflows/goal-engine.test.js
git commit -m "fix: keep workflow completion contract-owned"
```

---

### Task 6: Add a complete multi-page browser regression

**Files:**
- Modify: `tests/support/test-services.mjs`
- Modify: `tests/e2e/sidepanel.spec.mjs`
- Modify: `tests/e2e/synthetic-trakcare.spec.mjs`

**Interfaces:**
- Adds fixture state:
  - `activeProblemsPage`
  - `activeProblemsNextClicks`
  - `patientHistoryNextClicks`
  - `clinicalAssessmentClicks`
  - `operativeFormsClicks`

- [ ] **Step 1: Extend the synthetic Patient Summary fixture**

Render two Active Problems pages with:

- exact `Active Problems Next Page` on page 1;
- exact `Active Problems Previous Page` and no Active Problems `Next` on page 2;
- a competing `Patient History Next Page` on both pages;
- diagnoses split across both pages;
- visible Clinical Assessment and Operations controls;
- Operative Forms revealed only after Operations expands.

Store each click count in `sessionStorage`.

- [ ] **Step 2: Write the failing Workflow Mode E2E test**

Assert:

```js
expect(activeProblemsNextClicks).toBe(1);
expect(patientHistoryNextClicks).toBe(0);
expect(clinicalAssessmentClicks).toBe(0);
expect(operativeFormsClicks).toBe(1);
```

Also assert evidence from both Active Problems pages is persisted before the
goal advances, and a provider `done: true` on page 1 does not stop the loop.

- [ ] **Step 3: Add fail-closed E2E variants**

Cover:

- Active Problems `Next` click leaves the page unchanged;
- duplicate exact Active Problems `Next` controls;
- the final page has no exact `Next`;
- Operations expands without exposing Operative Forms.

Each unsafe case must pause once with its exact diagnostic and perform no
competing-panel or Clinical Assessment click.

- [ ] **Step 4: Run the browser regressions**

```powershell
npx playwright test tests/e2e/sidepanel.spec.mjs tests/e2e/synthetic-trakcare.spec.mjs --grep "Active Problems|Operative Forms"
```

Expected: PASS.

- [ ] **Step 5: Commit browser coverage**

```powershell
git add tests/support/test-services.mjs tests/e2e/sidepanel.spec.mjs tests/e2e/synthetic-trakcare.spec.mjs
git commit -m "test: cover complete active problems traversal"
```

---

### Task 7: Update operator guidance and run full verification

**Files:**
- Modify: `docs/workflow-mode-staging.md`
- Modify: `docs/superpowers/specs/2026-07-30-active-problems-contract-traversal-design.md`

**Interfaces:**
- Documents contract-v4 restart behavior and observable staging checks.

- [ ] **Step 1: Update staging instructions**

Document that the synthetic-patient check must visibly:

1. remain on Patient Summary;
2. traverse `Active Problems Next Page` until absent;
3. never click another panel’s `Next`;
4. open Operations → Operative Forms;
5. ignore premature provider completion;
6. report missing, unresolved, and validation errors separately.

State that existing contract-v3 runs must be deleted and restarted.

- [ ] **Step 2: Run syntax and diff checks**

```powershell
npm run check
git diff --check
```

Expected: both exit 0.

- [ ] **Step 3: Run the complete test suite**

```powershell
npm test
```

Expected: all server, unit, and Playwright tests pass.

- [ ] **Step 4: Review final scope**

```powershell
git status --short
git diff --stat
rg -n "contract-v3|done: Boolean\\(parsed.done\\)|validation has blocking errors" server extension docs
```

Expected:

- only intended source, test, and documentation files changed;
- old contract-v3 references remain only in compatibility tests and migration
  documentation;
- provider workflow responses no longer pass through `parsed.done`;
- the generic misleading review message is absent.

- [ ] **Step 5: Request independent safety review**

Ask the reviewer to inspect:

- exact paginator scoping;
- extraction-before-click ordering;
- unresolved completion gating;
- provider action confinement;
- contract-owned termination;
- Operative Forms routing;
- restart compatibility;
- review-message accuracy.

- [ ] **Step 6: Commit documentation and final adjustments**

```powershell
git add docs/workflow-mode-staging.md docs/superpowers/specs/2026-07-30-active-problems-contract-traversal-design.md
git commit -m "docs: describe active problems traversal safeguards"
```

