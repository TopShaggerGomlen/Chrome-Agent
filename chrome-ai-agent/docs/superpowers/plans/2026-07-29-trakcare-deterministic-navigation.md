# Deterministic TrakCare Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the TrakCare workflow reliably locate, type into, and submit the Patient Episode Search form across nested frames, with selector-backed CDP fallback, tightly constrained visual typing, and verified postconditions.

**Architecture:** Keep the Manifest V3 side-panel extension and local backend. Add a workflow-specific, frame-aware observation mode; enrich the existing bounded control representation; and let the TrakCare adapter deterministically plan routine patient-search actions before invoking a model. Execute normal DOM actions first, retry selector-backed actions through CDP only after the existing safety checks pass, and reserve screenshot actions for structurally inaccessible controls. Every state-changing navigation step must be followed by a local postcondition check.

**Tech Stack:** Chrome Manifest V3, plain JavaScript, Chrome Tabs/WebNavigation/Debugger APIs, Node.js built-in test runner, Express, Playwright Chromium E2E fixtures.

## Global Constraints

- Preserve the extension side panel + content script + local backend architecture.
- Keep extension code plain JavaScript and do not add a production dependency.
- Continue using `<all_urls>`; do not introduce a domain allowlist.
- Never type into password, OTP, card, PIN, token, or secret fields.
- Keep Save, Update, Submit, Delete, Remove, Payment, Transfer, and other write/destructive workflow actions blocked.
- Never send the actual URN to a model; model-visible actions use the literal `{{URN}}` token.
- Do not expose real patient identifiers in diagnostics, fixtures, screenshots, test output, or committed files.
- Treat all frame, element, screenshot, and action collections as bounded.
- Retain tab, frame, document, URL, target-fingerprint, approval, and action-age validation.
- Use deterministic synthetic identifiers in every automated test.
- Do not enable screenshot fallback for providers or workflow profiles that currently prohibit it.
- Do not use real patient data until the patient-banner identity guard passes in an authorized staging environment.

---

## File Map

### Files to modify

- `extension/content.js`
  - Enrich semantic control metadata.
  - Return selector-backed element geometry for guarded CDP fallback.
  - Keep sensitive-field and freshness checks authoritative.
- `extension/background.js`
  - Add bounded workflow frame collection.
  - Route selector-backed CDP click/type fallback.
  - Execute verified visual typing for the `{{URN}}` token only.
- `extension/sidepanel.js`
  - Request workflow context rather than generic light context.
  - Execute and verify navigation postconditions.
  - Escalate DOM → CDP → visual in that order.
  - Report precise no-progress diagnostics.
- `server/workflows/trakcare-adapter.js`
  - Recognize Patient Episode Search controls and patient identity states.
  - Produce deterministic navigation decisions.
- `server/workflows/workflow-adapters.js`
  - Expose the deterministic navigation hook through the adapter interface.
- `server/index.js`
  - Run deterministic navigation before provider planning.
  - Validate deterministic and visual-type actions.
  - Return navigation postconditions and reason codes.
- `server/observability.js`
  - Accept bounded, PHI-safe navigation diagnostic fields.
- `tests/support/test-services.mjs`
  - Add a nested-frame TrakCare-like fixture with generated IDs and `<input value="Find">`.
  - Add deterministic mock responses for postcondition/fallback E2E cases.
- `tests/e2e/synthetic-trakcare.spec.mjs`
  - Cover semantic extraction and actions in a third nested frame.
- `tests/e2e/browser-safety.spec.mjs`
  - Cover selector-backed CDP fallback and constrained visual typing.
- `tests/e2e/sidepanel.spec.mjs`
  - Cover escalation order, postconditions, and precise pause reasons.
- `server/workflows/workflows.test.js`
  - Unit-test deterministic TrakCare navigation decisions.
- `server/security.integration.test.js`
  - Verify provider bypass for deterministic actions and visual-type restrictions.
- `server/protocol.test.js`
  - Verify PHI-safe diagnostic sanitization.
- `tests/README.md`
  - Document the realistic navigation fixture and commands.
- `README.md`
  - Document the production navigation order and limitations.

### Files not to change

- `server/workbooks/**`
- `server/providers/**`
- `server/workflows/urolithiasis.js`
- Provider authentication and runtime-secret storage

---

### Task 1: Capture Realistic TrakCare Control Semantics

**Files:**
- Modify: `extension/content.js:291-314`
- Modify: `extension/content.js:549-623`
- Modify: `server/index.js:401-419`
- Modify: `tests/support/test-services.mjs:106-122`
- Test: `tests/e2e/synthetic-trakcare.spec.mjs`

**Interfaces:**
- Consumes: Existing `getAssociatedLabel(el, root)`, `getElementText(el, root)`, `collectInteractiveElements(options)`, and `collectFormValues(options)`.
- Produces: Each observed control includes `valueText: string` and `controlKind: string`; `text` includes the visible value of button-like inputs but never includes editable text-field values.

- [ ] **Step 1: Add a failing fixture and semantic-extraction test**

Add a fixture route whose controls resemble the supplied TrakCare screen:

```js
if (url.pathname === "/trakcare/realistic-search-frame") {
  return send(res, 200, "text/html", html(
    "Patient Episode Search",
    `<section aria-label="Patient Episode Search">
       <div><span>URN</span><input id="generated-4821" name="URNLookup" type="text"></div>
       <div><span>MRN :</span><input id="generated-4822" name="MRNLookup" type="text"></div>
       <div><span>NationalID</span><input id="generated-4823" name="NationalIDLookup" type="text"></div>
       <input id="generated-9917" type="button" value="Find">
       <output id="search-state">idle</output>
     </section>`,
    `document.querySelector('input[value="Find"]').addEventListener('click', () => {
       document.querySelector('#search-state').textContent =
         document.querySelector('input[name="URNLookup"]').value === 'SYN-1001' ? 'found' : 'not-found';
     });`
  ));
}
```

Add this E2E assertion:

```js
test("button-like input values and URN control semantics are observed", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search-frame`);
  await target.bringToFront();

  const observed = await observeActivePage(panel, "semantic-search-controls");
  const urn = observed.page.elements.find(element => element.name === "URNLookup");
  const find = observed.page.elements.find(element => element.valueText === "Find");

  expect(urn?.controlKind).toBe("text-input");
  expect(find?.text).toBe("Find");
  expect(find?.controlKind).toBe("button");
  expect(observed.page.formValues.find(value => value.name === "URNLookup")?.value).toBe("");
});
```

- [ ] **Step 2: Run the focused test and confirm the regression**

Run:

```powershell
npx playwright test tests/e2e/synthetic-trakcare.spec.mjs -g "button-like input values"
```

Expected: FAIL because button-like input values are not represented and `controlKind` does not exist.

- [ ] **Step 3: Implement bounded semantic metadata**

Add these helpers to `extension/content.js`:

```js
function inputControlKind(el) {
  if (!(el instanceof HTMLInputElement)) return "";
  const type = (el.type || "text").toLowerCase();
  if (["button", "submit", "reset", "image"].includes(type)) return "button";
  if (["checkbox", "radio"].includes(type)) return type;
  return "text-input";
}

function controlKind(el) {
  if (el instanceof HTMLInputElement) return inputControlKind(el);
  if (el instanceof HTMLTextAreaElement || el.isContentEditable) return "text-input";
  if (el instanceof HTMLSelectElement) return "select";
  if (el instanceof HTMLButtonElement || el.getAttribute("role") === "button") return "button";
  if (el instanceof HTMLAnchorElement || el.getAttribute("role") === "link") return "link";
  return "interactive";
}

function buttonValueText(el) {
  if (!(el instanceof HTMLInputElement)) return "";
  return ["button", "submit", "reset"].includes((el.type || "").toLowerCase())
    ? cleanText(el.value, 180)
    : "";
}
```

Update `getElementText` so editable values remain private but button values are visible:

```js
if (el instanceof HTMLInputElement) {
  return buttonValueText(el) ||
    cleanText(el.placeholder || el.getAttribute("aria-label") || getAssociatedLabel(el, root));
}
```

Add these fields to interactive elements:

```js
valueText: buttonValueText(el),
controlKind: controlKind(el),
```

Add the same `controlKind` field to form values. Do not add editable field values to interactive elements.

Preserve the bounded fields through `normalizePageElement`:

```js
valueText: safeText(source.valueText, 180),
controlKind: safeText(source.controlKind, 40),
```

- [ ] **Step 4: Run focused and syntax checks**

Run:

```powershell
node --check extension/content.js
npx playwright test tests/e2e/synthetic-trakcare.spec.mjs -g "button-like input values"
```

Expected: syntax check exits 0 and the focused test passes.

- [ ] **Step 5: Commit the semantic extraction change**

```powershell
git add extension/content.js server/index.js tests/support/test-services.mjs tests/e2e/synthetic-trakcare.spec.mjs
git commit -m "fix: capture TrakCare control semantics"
```

---

### Task 2: Observe Every Accessible Workflow Frame Within a Hard Limit

**Files:**
- Modify: `extension/background.js:17-44`
- Modify: `extension/background.js:1186-1318`
- Modify: `extension/background.js:1633-1679`
- Modify: `extension/sidepanel.js:1725-1740`
- Modify: `server/index.js:475-488`
- Modify: `tests/support/test-services.mjs`
- Test: `tests/e2e/synthetic-trakcare.spec.mjs`

**Interfaces:**
- Consumes: `collectDeepPageContext(options)`.
- Produces: Runtime message `GET_WORKFLOW_PAGE_CONTEXT`; context mode `workflow`; page field `frameCoverage: { discovered, attempted, accessible, omitted }`.

- [ ] **Step 1: Add a failing nested-frame observation test**

Create a shell with two utility frames before the patient-search frame:

```js
if (url.pathname === "/trakcare/realistic-shell") {
  return send(res, 200, "text/html", html(
    "TrakCare Shell",
    `<iframe title="navigation" src="/trakcare/utility-frame"></iframe>
     <iframe title="notifications" src="/trakcare/utility-frame"></iframe>
     <iframe title="patient workspace" src="/trakcare/realistic-search-frame"></iframe>`
  ));
}

if (url.pathname === "/trakcare/utility-frame") {
  return send(res, 200, "text/html", html("Utility", `<button type="button">Utility</button>`));
}
```

Add an E2E test using a new helper:

```js
export async function observeWorkflowPage(panel, taskId) {
  const result = await sendExtensionMessage(panel, {
    type: "GET_WORKFLOW_PAGE_CONTEXT",
    taskId
  });
  expect(result?.error, result?.error).toBeFalsy();
  return result;
}
```

```js
test("workflow observation includes controls beyond the first two frames", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-shell`);
  await target.bringToFront();

  const observed = await observeWorkflowPage(panel, "nested-trakcare-search");
  expect(observed.page.frameCoverage.discovered).toBeGreaterThanOrEqual(4);
  expect(observed.page.elements.some(element => element.name === "URNLookup")).toBeTruthy();
  expect(observed.page.elements.some(element => element.valueText === "Find")).toBeTruthy();
});
```

- [ ] **Step 2: Run the focused test and verify the missing workflow mode**

Run:

```powershell
npx playwright test tests/e2e/synthetic-trakcare.spec.mjs -g "beyond the first two frames"
```

Expected: FAIL because `GET_WORKFLOW_PAGE_CONTEXT` is not implemented.

- [ ] **Step 3: Implement bounded workflow frame collection**

Add a workflow limit:

```js
workflow: Object.freeze({
  maxFrames: 24,
  maxElements: 240,
  maxFormValues: 160,
  maxChunks: 24,
  maxTextChars: 18000,
  maxChunkChars: 1200,
  maxAccessibilityFrames: 0,
  maxAccessibilityNodes: 0,
  accessibilityDepth: 0,
  maxCollectionMs: 15000
})
```

In `collectDeepPageContext`, attempt every enumerated frame up to `maxFrames`, retain inaccessible-frame warnings, and add:

```js
page.frameCoverage = {
  discovered: discoveredFrameCount,
  attempted: frames.length,
  accessible: snapshots.length,
  omitted: Math.max(0, discoveredFrameCount - frames.length)
};
```

Add a runtime route:

```js
if (message?.type === "GET_WORKFLOW_PAGE_CONTEXT") {
  collectDeepPageContext({
    taskId: message.taskId,
    target: message.target || message.context,
    contextMode: "workflow",
    includeScreenshot: false,
    includeAccessibility: false
  })
    .then(sendResponse)
    .catch(error => sendResponse({ error: error.message || "Could not collect workflow page context." }));
  return true;
}
```

Change `readWorkflowSnapshot()` to request `GET_WORKFLOW_PAGE_CONTEXT`. Keep screenshot and accessibility disabled.

Preserve only numeric coverage counts through `normalizePage`:

```js
frameCoverage: {
  discovered: Math.max(0, Math.floor(Number(source.frameCoverage?.discovered) || 0)),
  attempted: Math.max(0, Math.floor(Number(source.frameCoverage?.attempted) || 0)),
  accessible: Math.max(0, Math.floor(Number(source.frameCoverage?.accessible) || 0)),
  omitted: Math.max(0, Math.floor(Number(source.frameCoverage?.omitted) || 0))
},
```

- [ ] **Step 4: Run the nested-frame test and existing browser-safety suite**

Run:

```powershell
node --check extension/background.js
node --check extension/sidepanel.js
npx playwright test tests/e2e/synthetic-trakcare.spec.mjs tests/e2e/browser-safety.spec.mjs
```

Expected: all selected tests pass, including stale-document and sensitive-action protections.

- [ ] **Step 5: Commit workflow frame collection**

```powershell
git add extension/background.js extension/sidepanel.js server/index.js tests/support/test-services.mjs tests/e2e/fixtures.mjs tests/e2e/synthetic-trakcare.spec.mjs
git commit -m "fix: observe nested TrakCare workflow frames"
```

---

### Task 3: Plan Patient Search Deterministically Before Calling a Model

**Files:**
- Modify: `server/workflows/trakcare-adapter.js`
- Modify: `server/workflows/workflow-adapters.js`
- Modify: `server/index.js:2095-2235`
- Test: `server/workflows/workflows.test.js`
- Test: `server/security.integration.test.js`

**Interfaces:**
- Produces: `planTrakCareNavigation({ profile, record, page }): NavigationDecision | null`.
- `NavigationDecision` is one of:

```js
{ kind: "action", action, postcondition, reasonCode }
{ kind: "transition", phase, reasonCode }
{ kind: "blocked", message, reasonCode }
```

- Adapter method: `deterministicNavigation(profile, record, page)`.
- Response fields: `planningMode: "deterministic" | "provider"`, `navigationPostcondition`, and `reasonCode`.

- [ ] **Step 1: Write failing unit tests for Patient Episode Search**

Add synthetic element builders and tests:

```js
const target = (overrides = {}) => ({
  selector: "#generated",
  frameId: 3,
  shadowPath: [],
  tag: "input",
  type: "text",
  text: "",
  label: "",
  name: "",
  ariaLabel: "",
  valueText: "",
  controlKind: "text-input",
  ...overrides
});

test("TrakCare adapter types the URN token into the semantic URN control", () => {
  const record = { phase: "patient_search", mrn: "SYN-1001" };
  const page = {
    chunks: [{ text: "Patient Episode Search" }],
    elements: [
      target({ selector: "#urn-generated", name: "URNLookup" }),
      target({ selector: "#find-generated", type: "button", valueText: "Find", controlKind: "button" })
    ],
    formValues: [{ selector: "#urn-generated", frameId: 3, shadowPath: [], name: "URNLookup", value: "" }]
  };

  assert.deepEqual(planTrakCareNavigation({ record, page }), {
    kind: "action",
    action: {
      type: "type",
      selector: "#urn-generated",
      frameId: 3,
      shadowPath: [],
      text: "{{URN}}",
      description: "Enter the queued URN in Patient Episode Search"
    },
    postcondition: {
      type: "field_value_equals",
      selector: "#urn-generated",
      frameId: 3,
      shadowPath: [],
      expected: "{{URN}}"
    },
    reasonCode: "trakcare_patient_search_enter_urn"
  });
});

test("TrakCare adapter clicks Find only after the URN field matches", () => {
  const record = { phase: "patient_search", mrn: "SYN-1001" };
  const page = {
    chunks: [{ text: "Patient Episode Search" }],
    elements: [
      target({ selector: "#urn-generated", name: "URNLookup" }),
      target({ selector: "#find-generated", type: "button", valueText: "Find", controlKind: "button" })
    ],
    formValues: [{ selector: "#urn-generated", frameId: 3, shadowPath: [], name: "URNLookup", value: "SYN-1001" }]
  };

  const decision = planTrakCareNavigation({ record, page });
  assert.equal(decision.action.type, "click");
  assert.equal(decision.action.selector, "#find-generated");
  assert.equal(decision.postcondition.type, "page_or_results_changed");
});

test("TrakCare adapter blocks a mismatched patient banner", () => {
  const decision = planTrakCareNavigation({
    record: { phase: "patient_search", mrn: "SYN-1001" },
    page: { chunks: [{ text: "Patient banner · URN SYN-9999" }], elements: [], formValues: [] }
  });
  assert.deepEqual(decision, {
    kind: "blocked",
    message: "Observed patient identity does not match the queued URN.",
    reasonCode: "trakcare_patient_identity_mismatch"
  });
});

test("TrakCare adapter advances only after a matching patient identity", () => {
  const decision = planTrakCareNavigation({
    record: { phase: "patient_search", mrn: "SYN-1001" },
    page: { chunks: [{ text: "Patient banner · URN SYN-1001 · Episode List" }], elements: [], formValues: [] }
  });
  assert.deepEqual(decision, {
    kind: "transition",
    phase: "chartbook",
    reasonCode: "trakcare_patient_identity_verified"
  });
});
```

- [ ] **Step 2: Run the adapter tests and verify they fail**

Run:

```powershell
node --test --test-name-pattern="TrakCare adapter" server/workflows/workflows.test.js
```

Expected: FAIL because `planTrakCareNavigation` is not exported.

- [ ] **Step 3: Implement semantic matching and adapter routing**

Implement normalized matching:

```js
function normalizedText(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function semanticText(element) {
  return normalizedText([
    element?.label,
    element?.name,
    element?.ariaLabel,
    element?.placeholder,
    element?.text,
    element?.valueText
  ].join(" "));
}

function sameTarget(left, right) {
  return Number(left?.frameId || 0) === Number(right?.frameId || 0) &&
    String(left?.selector || "") === String(right?.selector || "") &&
    JSON.stringify(left?.shadowPath || []) === JSON.stringify(right?.shadowPath || []);
}
```

Implement `planTrakCareNavigation` with this decision order:

```js
export function planTrakCareNavigation({ record, page }) {
  if (record?.phase !== "patient_search") return null;

  const pageText = normalizedText((page?.chunks || []).map(chunk => chunk.text).join("\n"));
  const urnMentions = [...pageText.matchAll(/\b(?:urn|mrn)\s*[:#-]?\s*([a-z0-9-]+)/gi)]
    .map(match => match[1]);
  const identityPage = /patient banner|patient details|episode list/.test(pageText);
  if (identityPage && urnMentions.length) {
    const matching = urnMentions.some(value => normalizedText(value) === normalizedText(record.mrn));
    if (!matching) {
      return {
        kind: "blocked",
        message: "Observed patient identity does not match the queued URN.",
        reasonCode: "trakcare_patient_identity_mismatch"
      };
    }
    return {
      kind: "transition",
      phase: "chartbook",
      reasonCode: "trakcare_patient_identity_verified"
    };
  }

  const elements = page?.elements || [];
  const urn = elements.find(element =>
    element.controlKind === "text-input" &&
    /\burn\b/.test(semanticText(element)) &&
    !/\bmrn\b|\bnational\b/.test(semanticText(element))
  );
  const find = elements.find(element =>
    ["button", "link"].includes(element.controlKind) &&
    /(^|\s)find(\s|$)|(^|\s)search(\s|$)/.test(semanticText(element))
  );
  if (!urn || !find) return null;

  const formValue = (page?.formValues || []).find(value => sameTarget(value, urn));
  if (String(formValue?.value || "") !== String(record.mrn || "")) {
    return enterUrnDecision(urn);
  }
  return clickFindDecision(find, page);
}
```

Keep `enterUrnDecision` and `clickFindDecision` as small constructors returning the exact objects asserted above.

Expose it through `workflow-adapters.js`:

```js
deterministicNavigation(_profile, record, page) {
  return planTrakCareNavigation({ record, page });
}
```

Before provider prompt construction in the plan route:

```js
const deterministic = adapter.deterministicNavigation?.(profile, record, page) || null;
```

For `kind: "action"`, validate through `validateWorkflowAction`, record PHI-safe diagnostics, save the run audit with only `reasonCode`, and return immediately without invoking the provider. For `kind: "blocked"`, return HTTP 409 with `code: deterministic.reasonCode`. For `kind: "transition"`, validate the phase transition, save, and return with no action.

- [ ] **Step 4: Prove deterministic actions bypass the provider**

Add an integration assertion with an injected provider call counter:

```js
assert.equal(providerCalls, 0);
assert.equal(body.planningMode, "deterministic");
assert.equal(body.action.type, "type");
assert.equal(body.action.text, "{{URN}}");
assert.equal(body.navigationPostcondition.type, "field_value_equals");
```

Run:

```powershell
node --test --test-name-pattern="TrakCare adapter" server/workflows/workflows.test.js
node --test --test-name-pattern="deterministic patient search" server/security.integration.test.js
```

Expected: all focused unit and integration tests pass.

- [ ] **Step 5: Commit deterministic navigation planning**

```powershell
git add server/workflows/trakcare-adapter.js server/workflows/workflow-adapters.js server/index.js server/workflows/workflows.test.js server/security.integration.test.js
git commit -m "feat: plan TrakCare patient search deterministically"
```

---

### Task 4: Verify Every Navigation Postcondition Locally

**Files:**
- Modify: `extension/sidepanel.js:1972-2023`
- Modify: `extension/sidepanel.js:2047-2131`
- Test: `tests/e2e/sidepanel.spec.mjs`
- Modify: `tests/support/test-services.mjs`

**Interfaces:**
- Consumes: `navigationPostcondition` from Task 3.
- Produces: `verifyNavigationPostcondition(postcondition, beforeSnapshot, afterSnapshot, record)`.
- Returns: `{ ok: boolean, reasonCode: string, message: string }`.
- Produces: `pollNavigationPostcondition(postcondition, beforeSnapshot, record)` returning:

```js
{
  afterSnapshot: object | null,
  verification: { ok: boolean, reasonCode: string, message: string }
}
```

- Changes: `executeWorkflowAction(action, record, snapshot, postcondition = null)` returns:

```js
{
  ok: boolean,
  execution: object,
  afterSnapshot: object | null,
  verification: { ok: boolean, reasonCode: string, message: string }
}
```

- [ ] **Step 1: Add failing postcondition tests**

Add E2E cases that configure the mock workflow step with:

```js
navigationPostcondition: {
  type: "field_value_equals",
  selector: "input[name='URNLookup']",
  frameId: 3,
  shadowPath: [],
  expected: "{{URN}}"
}
```

Assert:

```js
await expect(panel.locator("#workflowStatus")).not.toContainText("completed");
await expect(target.frameLocator('iframe[title="patient workspace"]').locator('input[name="URNLookup"]'))
  .toHaveValue("SYN-1001");
```

Add a fixture mode that ignores typing and assert the workflow pauses with:

```text
Workflow paused: the URN field did not contain the queued value after typing.
```

- [ ] **Step 2: Run the focused side-panel tests**

Run:

```powershell
npx playwright test tests/e2e/sidepanel.spec.mjs -g "navigation postcondition"
```

Expected: FAIL because postconditions are not executed.

- [ ] **Step 3: Implement local verification**

Add:

```js
function targetMatches(left, right) {
  return Number(left?.frameId || 0) === Number(right?.frameId || 0) &&
    String(left?.selector || "") === String(right?.selector || "") &&
    JSON.stringify(left?.shadowPath || []) === JSON.stringify(right?.shadowPath || []);
}

function snapshotIdentity(snapshot) {
  return JSON.stringify({
    url: snapshot?.url || "",
    documentId: snapshot?.target?.documentId || snapshot?.context?.documentId || "",
    chunks: (snapshot?.chunks || []).map(chunk => [chunk.chunkId, chunk.text]),
    elements: (snapshot?.elements || []).map(element => [
      element.frameId,
      element.selector,
      element.text,
      element.valueText
    ])
  });
}

function verifyNavigationPostcondition(postcondition, beforeSnapshot, afterSnapshot, record) {
  if (!postcondition) return { ok: true, reasonCode: "", message: "" };

  if (postcondition.type === "field_value_equals") {
    const field = (afterSnapshot?.formValues || []).find(value => targetMatches(value, postcondition));
    const expected = postcondition.expected === "{{URN}}" ? String(record?.mrn || "") : String(postcondition.expected || "");
    return field?.value === expected
      ? { ok: true, reasonCode: "", message: "" }
      : {
          ok: false,
          reasonCode: "trakcare_urn_value_not_applied",
          message: "The URN field did not contain the queued value after typing."
        };
  }

  if (postcondition.type === "page_or_results_changed") {
    return snapshotIdentity(beforeSnapshot) !== snapshotIdentity(afterSnapshot)
      ? { ok: true, reasonCode: "", message: "" }
      : {
          ok: false,
          reasonCode: "trakcare_search_did_not_progress",
          message: "Find did not change the page or produce observable results."
        };
  }

  return {
    ok: false,
    reasonCode: "unknown_navigation_postcondition",
    message: "The workflow returned an unsupported navigation postcondition."
  };
}
```

After executing an action, poll `readWorkflowSnapshot()` at 200 ms intervals for up to 5 seconds. Stop polling on success. Do not reset `noProgress` until verification succeeds.

```js
async function pollNavigationPostcondition(postcondition, beforeSnapshot, record) {
  if (!postcondition) {
    return {
      afterSnapshot: beforeSnapshot,
      verification: { ok: true, reasonCode: "", message: "" }
    };
  }

  const deadline = Date.now() + 5000;
  let lastSnapshot = null;
  let lastVerification = {
    ok: false,
    reasonCode: "navigation_postcondition_timeout",
    message: "The navigation result was not observed before the verification timeout."
  };

  while (Date.now() < deadline && !workflowStopRequested) {
    await sleep(200);
    const observed = await readWorkflowSnapshot();
    if (observed?.error) {
      return {
        afterSnapshot: lastSnapshot,
        verification: {
          ok: false,
          reasonCode: "navigation_postcondition_observation_failed",
          message: observed.error
        }
      };
    }
    lastSnapshot = observed.snapshot;
    lastVerification = verifyNavigationPostcondition(
      postcondition,
      beforeSnapshot,
      lastSnapshot,
      record
    );
    if (lastVerification.ok) break;
  }

  return { afterSnapshot: lastSnapshot, verification: lastVerification };
}
```

Change the workflow call site to pass `step.navigationPostcondition` and consume the structured outcome:

```js
const outcome = await executeWorkflowAction(
  stepAction,
  record,
  observed.snapshot,
  step.navigationPostcondition || null
);
if (!outcome.ok) {
  throw Object.assign(new Error(outcome.verification.message), {
    code: outcome.verification.reasonCode
  });
}
noProgress = 0;
```

- [ ] **Step 4: Run postcondition and stop-race tests**

Run:

```powershell
node --check extension/sidepanel.js
npx playwright test tests/e2e/sidepanel.spec.mjs -g "navigation postcondition|stopping while a plan"
```

Expected: all selected tests pass and stop still cancels polling promptly.

- [ ] **Step 5: Commit postcondition verification**

```powershell
git add extension/sidepanel.js tests/support/test-services.mjs tests/e2e/sidepanel.spec.mjs
git commit -m "feat: verify TrakCare navigation outcomes"
```

---

### Task 5: Add Selector-Backed CDP Keyboard and Pointer Fallback

**Files:**
- Modify: `extension/content.js:846-879`
- Modify: `extension/content.js:996-1024`
- Modify: `extension/background.js:1328-1400`
- Modify: `extension/background.js:1579-1722`
- Modify: `extension/sidepanel.js:2455-2505`
- Test: `tests/e2e/browser-safety.spec.mjs`
- Modify: `tests/support/test-services.mjs`

**Interfaces:**
- `PREVIEW_ACTION` returns `targetRect: { x, y, width, height }` and `topFrame: boolean`.
- Runtime message: `RUN_CDP_TARGET_ACTION`.
- `runCdpTargetAction(message)` accepts selector-backed `click` and `type` only.
- `executeWorkflowAction` owns escalation because it has the workflow postcondition; generic agent actions do not gain automatic CDP escalation.

- [ ] **Step 1: Add failing fixtures for rejected synthetic input and click**

Create controls that ignore untrusted events:

```js
if (url.pathname === "/cdp-input-required") {
  return send(res, 200, "text/html", html(
    "CDP input fallback",
    `<label for="cdp-urn">URN</label><input id="cdp-urn">
     <button id="cdp-find" type="button">Find</button>
     <output id="cdp-state">idle</output>`,
    `const urn = document.querySelector('#cdp-urn');
     urn.addEventListener('input', event => {
       if (!event.isTrusted) urn.value = '';
     });
     document.querySelector('#cdp-find').addEventListener('click', event => {
       document.querySelector('#cdp-state').textContent =
         event.isTrusted && urn.value === 'SYN-1001' ? 'found' : 'ignored';
     });`
  ));
}
```

Add E2E assertions that normal DOM typing fails its postcondition, CDP typing succeeds, and CDP clicking changes `#cdp-state` to `found`.

- [ ] **Step 2: Run the focused fallback tests**

Run:

```powershell
npx playwright test tests/e2e/browser-safety.spec.mjs -g "selector-backed CDP"
```

Expected: FAIL because `RUN_CDP_TARGET_ACTION` does not exist.

- [ ] **Step 3: Return safe geometry and implement CDP actions**

Return geometry only after the existing preview checks:

```js
function elementRect(el) {
  const rect = el.getBoundingClientRect();
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height
  };
}
```

Add these fields to successful `previewAction`:

```js
targetRect: elementRect(el),
topFrame: window.top === window
```

Implement `runCdpTargetAction` with this order:

```js
const resolved = resolveActionTarget(message, action);
const verified = await validateActionTarget(resolved.target);
const preview = await tabsSendMessage(
  resolved.target.tabId,
  { type: "PREVIEW_ACTION", action },
  { frameId: resolved.target.frameId }
);
if (preview?.error) return preview;
```

For `type`, attach the debugger and send:

```js
await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
  type: "keyDown",
  key: "a",
  code: "KeyA",
  modifiers: 2
});
await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
  type: "keyUp",
  key: "a",
  code: "KeyA",
  modifiers: 2
});
await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
  type: "keyDown",
  key: "Backspace",
  code: "Backspace"
});
await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
  type: "keyUp",
  key: "Backspace",
  code: "Backspace"
});
await debuggerSendCommand(debuggerTarget, "Input.insertText", { text: String(action.text || "") });
```

For `click` in the top frame, calculate the center from `targetRect` and dispatch `mouseMoved`, `mousePressed`, and `mouseReleased`. A child-frame rectangle is relative to that frame, so never use it as a top-level CDP coordinate. For a focused selector-backed target in a child frame, dispatch trusted `Enter` key-down and key-up events instead. Limit this fallback to observed buttons and links. Always detach in `finally`.

Reject all action types except `click` and `type`. Require the same task/context/tab/frame/document/URL/fingerprint fields as normal execution. Never accept raw coordinates from the model in this route.

- [ ] **Step 4: Escalate only after a verified workflow DOM failure**

In `executeWorkflowAction`, use this order:

```js
const domOutcome = await executeActionWithPreviewAndRetry(bound, options);
const domCheck = await pollNavigationPostcondition(
  postcondition,
  snapshot,
  record
);
if (domCheck.verification.ok) {
  return {
    ok: true,
    execution: domOutcome,
    afterSnapshot: domCheck.afterSnapshot,
    verification: domCheck.verification
  };
}

if (!["click", "type"].includes(bound.type)) {
  return {
    ok: false,
    execution: domOutcome,
    afterSnapshot: domCheck.afterSnapshot,
    verification: domCheck.verification
  };
}

const cdpResult = await sendToBackground({
  type: "RUN_CDP_TARGET_ACTION",
  action: bound
});
if (cdpResult?.error) {
  return {
    ok: false,
    execution: { result: cdpResult },
    afterSnapshot: domCheck.afterSnapshot,
    verification: {
      ok: false,
      reasonCode: "trakcare_cdp_fallback_failed",
      message: cdpResult.error
    }
  };
}

const cdpCheck = await pollNavigationPostcondition(
  postcondition,
  snapshot,
  record
);
return {
  ok: cdpCheck.verification.ok,
  execution: { result: cdpResult },
  afterSnapshot: cdpCheck.afterSnapshot,
  verification: cdpCheck.verification
};
```

The existing selector-rematch retry remains inside `executeActionWithPreviewAndRetry`. Do not call CDP after stale-document, identity-mismatch, sensitive-target, blocked-write, stopped, or expired-action errors.

Run:

```powershell
node --check extension/content.js
node --check extension/background.js
node --check extension/sidepanel.js
npx playwright test tests/e2e/browser-safety.spec.mjs
```

Expected: all browser-safety tests pass, including password/write blocking and the new trusted-input cases.

- [ ] **Step 5: Commit CDP fallback**

```powershell
git add extension/content.js extension/background.js extension/sidepanel.js tests/support/test-services.mjs tests/e2e/browser-safety.spec.mjs
git commit -m "feat: add guarded CDP target fallback"
```

---

### Task 6: Add a Patient-Search-Only Visual Type Fallback

**Files:**
- Modify: `server/index.js:199-235`
- Modify: `server/index.js:1274-1337`
- Modify: `server/index.js:1418-1478`
- Modify: `extension/background.js:1437-1577`
- Modify: `extension/sidepanel.js:1748-1889`
- Test: `server/security.integration.test.js`
- Test: `tests/e2e/browser-safety.spec.mjs`
- Test: `tests/e2e/sidepanel.spec.mjs`

**Interfaces:**
- New action type: `visualType`.
- Required action fields: the visual-click fields plus `text: "{{URN}}"`.
- Allowed only when profile adapter is `trakcare-chartbook`, phase is `patient_search`, provider is `openai_signin_codex`, and the profile permits full-page screenshots.
- Visual typing is limited to an editable element in the top document. If `elementFromPoint` resolves to an iframe or non-editable host, fail closed and report that selector-backed frame navigation is required.

- [ ] **Step 1: Add failing security tests**

Add assertions that reject:

```js
{ type: "visualType", text: "real identifier", description: "URN field" }
{ type: "visualType", text: "{{URN}}", description: "Password field" }
{ type: "visualType", text: "{{URN}}", description: "URN field", phase: "laboratory" }
{ type: "visualType", text: "{{URN}}", description: "URN field", captureId: "wrong" }
```

Add one accepted action:

```js
{
  type: "visualType",
  selector: "",
  text: "{{URN}}",
  direction: "",
  pixels: 0,
  ms: 0,
  name: "",
  url: "",
  description: "Patient Episode Search URN field",
  frameId: 0,
  shadowPath: [],
  x: 350,
  y: 88,
  coordinateSpace: "document-css-px",
  captureId: visualContext.captureId
}
```

- [ ] **Step 2: Run the visual-type security tests**

Run:

```powershell
node --test --test-name-pattern="visual type" server/security.integration.test.js
```

Expected: FAIL because `visualType` is unsupported.

- [ ] **Step 3: Implement narrow schema and validation**

Create `VISUAL_TYPE_ACTION_SCHEMA` by explicitly listing the same fields as `VISUAL_CLICK_ACTION_SCHEMA` and requiring:

```js
type: { type: "string", enum: ["visualType"] },
text: { type: "string", enum: ["{{URN}}"] }
```

Update the workflow response schema:

```js
action: {
  anyOf: [
    COLLECTION_ACTION_SCHEMA,
    VISUAL_CLICK_ACTION_SCHEMA,
    VISUAL_TYPE_ACTION_SCHEMA,
    { type: "null" }
  ]
}
```

Extend `validateWorkflowAction(action, page, visualContext, { profile, phase })`. Reject unless every policy condition is satisfied. Reuse capture ID, coordinate bounds, description risk-word, and fresh-capture checks.

Update the visual prompt with:

```text
During patient_search only, if the URN input is visible but absent from supplied controls, visualType may target it. Its text must be exactly {{URN}}. Never use visualType for any other field or phase.
```

- [ ] **Step 4: Execute visual typing through guarded hit testing**

In the existing fresh-capture and patch-verification path, require the current hit element to be:

```js
const editable = ["input", "textarea"].includes(point.hit.tag) || point.hit.contentEditable;
```

Add `contentEditable` to the bounded result of the existing `Runtime.evaluate` hit test:

```js
contentEditable: Boolean(el.isContentEditable),
```

Reject password/sensitive/write-like/disabled/inert hits and reject `iframe`/`frame` hits. Click the verified top-document point, then send the substituted URN through the same keyboard sequence as Task 5. Do not send the substituted URN to the server or provider.

After execution, require the `field_value_equals` postcondition. A visual click that merely focuses the field does not count as progress.

Run:

```powershell
node --test --test-name-pattern="visual type|visual context" server/security.integration.test.js
npx playwright test tests/e2e/browser-safety.spec.mjs tests/e2e/sidepanel.spec.mjs -g "visual"
```

Expected: accepted patient-search visual typing passes; all forbidden variants fail closed.

- [ ] **Step 5: Commit constrained visual typing**

```powershell
git add server/index.js extension/background.js extension/sidepanel.js server/security.integration.test.js tests/e2e/browser-safety.spec.mjs tests/e2e/sidepanel.spec.mjs
git commit -m "feat: add constrained visual URN typing"
```

---

### Task 7: Replace Generic No-Progress Pauses With Evidence

**Files:**
- Modify: `extension/sidepanel.js:2047-2131`
- Modify: `server/observability.js:55-78`
- Modify: `server/index.js:2132-2209`
- Test: `server/protocol.test.js`
- Test: `tests/e2e/sidepanel.spec.mjs`

**Interfaces:**
- Navigation diagnostic fields:

```js
{
  reasonCode,
  planningMode,
  discoveredFrameCount,
  accessibleFrameCount,
  observedElementCount,
  observedFormValueCount,
  visualFallback,
  cdpFallback,
  postconditionResult
}
```

- No identifiers, URLs, page text, selectors, labels, screenshots, or action text are allowed.

- [ ] **Step 1: Add failing diagnostic-sanitization tests**

Add:

```js
const sanitized = sanitizeDiagnosticEvent({
  eventType: "workflow_navigation",
  result: "failed",
  reasonCode: "trakcare_search_controls_not_observed",
  planningMode: "deterministic",
  discoveredFrameCount: 7,
  accessibleFrameCount: 6,
  observedElementCount: 42,
  observedFormValueCount: 9,
  visualFallback: true,
  cdpFallback: false,
  postconditionResult: "failed",
  urn: "SYN-1001",
  selector: "#generated-4821",
  pageText: "Patient Episode Search"
});

assert.equal(sanitized.reasonCode, "trakcare_search_controls_not_observed");
assert.equal(sanitized.discoveredFrameCount, 7);
assert.equal("urn" in sanitized, false);
assert.equal("selector" in sanitized, false);
assert.equal("pageText" in sanitized, false);
```

- [ ] **Step 2: Run protocol tests and confirm fields are absent**

Run:

```powershell
node --test --test-name-pattern="diagnostics" server/protocol.test.js
```

Expected: FAIL because the new allowlisted fields are discarded.

- [ ] **Step 3: Implement PHI-safe diagnostic fields**

Extend `sanitizeDiagnosticEvent` with bounded strings/enums and nonnegative integers:

```js
reasonCode: safeEnum(input.reasonCode, NAVIGATION_REASON_CODES),
planningMode: safeEnum(input.planningMode, ["deterministic", "provider"]),
discoveredFrameCount: Math.floor(finiteNumber(input.discoveredFrameCount)),
accessibleFrameCount: Math.floor(finiteNumber(input.accessibleFrameCount)),
observedElementCount: Math.floor(finiteNumber(input.observedElementCount)),
observedFormValueCount: Math.floor(finiteNumber(input.observedFormValueCount)),
cdpFallback: Boolean(input.cdpFallback),
postconditionResult: safeEnum(input.postconditionResult, ["not_run", "passed", "failed"])
```

Record one event after each observation/action/postcondition boundary.

- [ ] **Step 4: Show a precise pause message**

Track the most recent reason code in the workflow loop. Map it locally:

```js
const NAVIGATION_PAUSE_MESSAGES = Object.freeze({
  trakcare_search_controls_not_observed:
    "Patient Episode Search was visible, but the URN and Find controls were not present in any accessible frame snapshot.",
  trakcare_urn_value_not_applied:
    "The URN field did not contain the queued value after DOM and CDP typing attempts.",
  trakcare_search_did_not_progress:
    "Find was activated, but no page or result change was observed.",
  trakcare_patient_identity_mismatch:
    "The observed patient banner did not match the queued URN.",
  provider_returned_no_navigation:
    "The provider returned no safe navigation action for the observed page."
});
```

After three observations, display the mapped message and include only safe counts:

```text
Workflow paused: Patient Episode Search was visible, but the URN and Find controls were not present in any accessible frame snapshot. Frames: 6/7 accessible; controls observed: 42.
```

Run:

```powershell
node --test --test-name-pattern="diagnostics" server/protocol.test.js
npx playwright test tests/e2e/sidepanel.spec.mjs -g "precise navigation pause"
```

Expected: tests pass and no identifier appears in the UI or diagnostics.

- [ ] **Step 5: Commit navigation diagnostics**

```powershell
git add extension/sidepanel.js server/observability.js server/index.js server/protocol.test.js tests/e2e/sidepanel.spec.mjs
git commit -m "feat: report actionable navigation failures"
```

---

### Task 8: End-to-End Regression, Documentation, and Staging Gate

**Files:**
- Modify: `tests/e2e/synthetic-trakcare.spec.mjs`
- Modify: `tests/e2e/sidepanel.spec.mjs`
- Modify: `tests/README.md`
- Modify: `README.md`

**Interfaces:**
- Uses every interface defined in Tasks 1–7.
- Produces no new runtime interface.

- [ ] **Step 1: Add the complete realistic synthetic search scenario**

Cover this sequence:

```js
test("realistic nested-frame workflow enters URN, finds the patient, and verifies identity", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await configureTestBackend({
    workflowScenario: "deterministic-realistic-search",
    queuedUrn: "SYN-1001"
  });

  await target.goto(`${fixtureOrigin}/trakcare/realistic-shell`);
  await target.bringToFront();
  await panel.locator("#workflowQueue").fill("SYN-1001,2026-01-15");
  await panel.locator("#workflowStartBtn").click();

  const workspace = target.frameLocator('iframe[title="patient workspace"]');
  await expect(workspace.locator('input[name="URNLookup"]')).toHaveValue("SYN-1001");
  await expect(workspace.locator("#search-state")).toHaveText("found");
  await expect(panel.locator("#workflowStatus")).not.toContainText("no safe progress");
});
```

Add variants for:

- target in frame 3;
- generated IDs changed after a rerender;
- DOM input accepted;
- DOM input rejected and CDP accepted;
- Find ignored and postcondition failure;
- wrong-patient banner;
- more than 24 frames, producing an explicit truncation warning;
- visual typing allowed only for the URN field;
- Stop pressed while waiting for a postcondition.

- [ ] **Step 2: Run the full repository verification**

Run:

```powershell
npm run check
npm test
```

Expected:

- syntax checks exit 0;
- all server tests pass;
- all Playwright E2E tests pass;
- no fixture contains a real identifier;
- no test requires provider credentials.

- [ ] **Step 3: Review security and accidental-change boundaries**

Run:

```powershell
git diff --check
git diff -- extension/manifest.json server/providers server/workbooks
git status --short
```

Expected:

- `git diff --check` prints nothing;
- no provider, workbook, or manifest permission changes appear;
- only files listed in this plan are modified;
- no runtime secrets, workflow-run files, screenshots, traces, or ZIP files are staged.

- [ ] **Step 4: Document behavior and staging validation**

Add this navigation order to `README.md` and `tests/README.md`:

```text
Workflow navigation order:
1. Deterministic semantic control match across bounded accessible frames.
2. Normal selector-backed DOM action.
3. Local postcondition verification.
4. Selector-backed CDP keyboard/pointer retry.
5. Patient-search-only visual URN typing when policy permits.
6. Precise fail-closed pause.
```

Document the authorized staging checklist:

```text
- Use a synthetic or designated test patient.
- Confirm all expected TrakCare frames are counted.
- Confirm URN and Find controls are observed without exposing the identifier.
- Confirm the DOM path succeeds or the fallback reason is recorded.
- Confirm the URN value postcondition.
- Confirm Find changes the results.
- Confirm the patient banner identity guard.
- Confirm wrong-patient and Save/Update controls fail closed.
- Export and review PHI-safe diagnostics.
```

- [ ] **Step 5: Commit the final regression and documentation**

```powershell
git add tests/e2e/synthetic-trakcare.spec.mjs tests/e2e/sidepanel.spec.mjs tests/README.md README.md
git commit -m "test: cover deterministic TrakCare navigation"
```

---

## Final Acceptance Criteria

- The Patient Episode Search form is found when it is in the third or later accessible frame, up to the 24-frame hard limit.
- `<input type="button" value="Find">` is represented as a button named “Find.”
- The actual URN never enters a model prompt, provider response, diagnostic event, fixture, or committed artifact.
- Patient-search typing and Find activation are planned deterministically without a provider call.
- A DOM action counts as progress only after its postcondition succeeds.
- Selector-backed CDP fallback runs only after the original target passes all existing safety and freshness checks.
- Visual typing accepts only `{{URN}}`, only during `patient_search`, and only under the existing Codex/profile screenshot policy.
- Wrong-patient identity stops the workflow before chart navigation or extraction.
- Save/Update/Submit/destructive actions remain blocked in every execution path.
- The UI reports the failing boundary and safe counts instead of “no safe progress.”
- `npm run check` and `npm test` pass.
- No new production dependency or Chrome permission is added.
- No real patient data is used during automated or staging validation.

## Rollback Boundaries

Each task is independently reversible:

- Tasks 1–2 affect observation only.
- Task 3 adds deterministic planning while leaving provider planning available for non-matching states.
- Task 4 adds verification without adding execution authority.
- Task 5 adds selector-backed CDP authority behind existing validation.
- Task 6 is isolated behind provider, profile, phase, capture, token, hit-test, and postcondition gates.
- Task 7 changes diagnostics and user-facing failure messages.
- Task 8 adds tests and documentation only.

If staging exposes an incompatibility, revert the independently committed deterministic-navigation task while retaining observation diagnostics; do not weaken safety validation or bypass postconditions.
