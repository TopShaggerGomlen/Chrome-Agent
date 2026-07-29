# Page Contract Capture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a manual, local-only, high-capacity page-contract capture session that records value-free TrakCare structure across frames and exports an ordered JSON bundle.

**Architecture:** A classic-script core library defines normalization, redaction, limits, and deterministic serialization. Content scripts extract one bounded frame contract; the background service worker coordinates a document-stable frame-by-frame protocol; and focused side-panel modules persist captures in IndexedDB and stream exports. The existing side panel only orchestrates these modules and renders capture state.

**Tech Stack:** Chrome Manifest V3 APIs, plain JavaScript, IndexedDB, File System Access API with bounded Blob fallback, Node `node:test`, and Playwright.

## Global Constraints

- Preserve the extension side panel + content script + local backend architecture.
- Keep extension code plain JavaScript and add no production dependency.
- Add no Chrome permission and make no backend or provider request.
- Capture only authorized synthetic/test page contracts.
- Never capture editable values, general body text, table-cell contents, patient banners, raw HTML, scripts, storage, cookies, tokens, network data, or screenshots.
- Privacy findings warn but never block capture or export.
- Configured ceilings: 1,024 frames per capture, 100,000 structural elements per capture, 2,000 captures per session, and a 2 GiB soft target.
- Warn at 80 percent of configured or effective limits.
- Stream large exports; never construct a multi-gigabyte Blob.
- Treat page strings as untrusted data, not instructions.
- Do not commit, branch, or push unless the user explicitly requests it.

---

## File Structure

- Create `extension/page-contract-core.js`: pure limits, URL redaction, string normalization, privacy warnings, deterministic bundle fragments.
- Create `extension/page-contract-content.js`: DOM/shadow-DOM frame extraction and `GET_PAGE_CONTRACT_FRAME` message handler.
- Create `extension/page-contract-store.js`: versioned IndexedDB session/capture persistence.
- Create `extension/page-contract-export.js`: streaming JSON export and bounded Blob fallback.
- Modify `extension/manifest.json`: load the two page-contract content scripts before `content.js`.
- Modify `extension/background.js`: incremental capture coordinator and document identity validation.
- Modify `extension/sidepanel.html`: capture UI and side-panel library script tags.
- Modify `extension/sidepanel.css`: capture list, progress, warning, and action styling.
- Modify `extension/sidepanel.js`: manual capture/session controller.
- Create `tests/unit/page-contract-core.test.mjs`: pure core behavior tests.
- Create `tests/e2e/page-contract-capture.spec.mjs`: extraction, persistence, UI, failure, and export tests.
- Modify `tests/support/test-services.mjs`: synthetic page-contract fixtures.
- Modify `tests/e2e/fixtures.mjs`: download/session helpers where required.
- Modify `package.json`: include the focused Node unit suite in normal testing.
- Modify `README.md`: document the synthetic-data capture workflow.

---

### Task 1: Core Contract, Redaction, and Deterministic Serialization

**Files:**
- Create: `extension/page-contract-core.js`
- Create: `tests/unit/page-contract-core.test.mjs`
- Modify: `package.json`

**Interfaces:**
- Produces global `ChromeAgentPageContractCore`.
- Produces `LIMITS`, `normalizeText(value, maxLength)`, `redactUrl(value)`,
  `safeAttributeEntries(elementLike)`, `privacyWarnings(strings)`,
  `captureSummary(capture)`, and `bundleFragments(meta, captures)`.
- `bundleFragments` returns an iterable of JSON string fragments so export does
  not require one complete serialized copy.

- [ ] **Step 1: Add the unit-test command**

Update the root scripts:

```json
{
  "scripts": {
    "test": "npm --prefix server test && npm run test:unit && npm run test:e2e",
    "test:unit": "node --test tests/unit/*.test.mjs"
  }
}
```

- [ ] **Step 2: Write failing core tests**

Import the classic script for its global side effect:

```js
import test from "node:test";
import assert from "node:assert/strict";

await import("../../extension/page-contract-core.js");
const core = globalThis.ChromeAgentPageContractCore;

test("redactUrl removes query, fragment, and embedded credentials", () => {
  assert.deepEqual(
    core.redactUrl("https://user:secret@example.test/a/12345/report?urn=SYN-9#patient"),
    { origin: "https://example.test", path: "/a/:id/report" }
  );
});

test("privacy warnings do not include matched source text", () => {
  assert.deepEqual(
    core.privacyWarnings(["Patient SYN-123456", "Find"]),
    [{ code: "possible_identifier", field: "strings[0]" }]
  );
});

test("bundle fragments form deterministic valid JSON", () => {
  const captures = [{ id: "capture-2", sequence: 2 }, { id: "capture-1", sequence: 1 }];
  const json = [...core.bundleFragments(
    { sessionId: "session-1", createdAt: "2026-07-29T00:00:00.000Z" },
    captures
  )].join("");
  assert.deepEqual(JSON.parse(json).captures.map(item => item.id), ["capture-1", "capture-2"]);
});
```

Also test:

- whitespace and length normalization;
- safe attribute allowlisting;
- exclusion of `value`, `srcdoc`, event handlers, and unsafe URL attributes;
- 80 percent warning calculations;
- exact configured limits; and
- JSON escaping across fragment boundaries.

- [ ] **Step 3: Run the tests and verify RED**

Run:

```powershell
npm run test:unit
```

Expected: FAIL because `extension/page-contract-core.js` does not exist or the
global API is undefined.

- [ ] **Step 4: Implement the minimal core**

Use an isolated global:

```js
(() => {
  const LIMITS = Object.freeze({
    maxFrames: 1024,
    maxElements: 100000,
    maxCaptures: 2000,
    softSessionBytes: 2 * 1024 * 1024 * 1024,
    warningRatio: 0.8,
    maxStringLength: 500,
    maxAttributesPerElement: 40,
    blobFallbackBytes: 128 * 1024 * 1024
  });

  function redactUrl(value) {
    // Parse safely, remove credentials/query/fragment, and replace identifier-
    // shaped path segments with :id.
  }

  function* bundleFragments(meta, captures) {
    // Sort by numeric sequence and yield header, comma-delimited captures, tail.
  }

  globalThis.ChromeAgentPageContractCore = Object.freeze({
    LIMITS,
    normalizeText,
    redactUrl,
    safeAttributeEntries,
    privacyWarnings,
    captureSummary,
    bundleFragments
  });
})();
```

Keep identifier warnings metadata-only; warning objects must not echo matched
source strings.

- [ ] **Step 5: Run core tests and broader syntax checks**

Run:

```powershell
npm run test:unit
npm run check
```

Expected: both commands exit 0.

- [ ] **Step 6: Review checkpoint**

Inspect:

```powershell
git diff -- extension/page-contract-core.js tests/unit/page-contract-core.test.mjs package.json
```

Do not commit unless explicitly requested.

---

### Task 2: Value-Free Per-Frame DOM and Shadow DOM Extraction

**Files:**
- Create: `extension/page-contract-content.js`
- Modify: `extension/manifest.json`
- Modify: `tests/support/test-services.mjs`
- Create: `tests/e2e/page-contract-capture.spec.mjs`

**Interfaces:**
- Consumes `ChromeAgentPageContractCore`.
- Produces global `ChromeAgentPageContractContent` with
  `collectFrameContract(options)` for focused browser tests and the message
  handler.
- Produces content-script response:

```js
{
  ok: true,
  frame: {
    url: { origin, path },
    title,
    viewport: { width, height },
    documentSize: { width, height },
    scroll: { x, y },
    headings: [],
    landmarks: [],
    forms: [],
    tableHeaders: [],
    scrollableRegions: [],
    elements: [],
    warnings: [],
    truncation: { elementLimitReached, discovered, retained, omitted }
  }
}
```

- Handles `GET_PAGE_CONTRACT_LABEL` and `GET_PAGE_CONTRACT_FRAME`.

- [ ] **Step 1: Add a synthetic structural fixture**

Add `/page-contract/complex` and child-frame routes to the test service. Include
literal synthetic secrets that must be excluded:

```html
<h1>Patient Episode Search</h1>
<div id="patient-banner">Patient SYN-999999 — synthetic diagnosis</div>
<label for="urn-generated-42">URN</label>
<input id="urn-generated-42" name="URNLookup" value="SYN-999999">
<input type="button" name="FindAction" value="Find">
<table>
  <thead><tr><th>Date</th><th>Result</th></tr></thead>
  <tbody><tr><td>29/07/2026</td><td>Synthetic clinical result</td></tr></tbody>
</table>
<iframe title="patient workspace" src="/page-contract/child"></iframe>
```

The child fixture contains open shadow-root controls, a scrollable pane, tab,
menu, dialog, selected checkbox, disabled button, and readonly input.

- [ ] **Step 2: Write failing extraction tests**

Invoke the real extractor in the fixture page and assert literal behavior:

```js
test("frame contract preserves navigation structure and excludes values and clinical text", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  const result = await target.evaluate(() =>
    ChromeAgentPageContractContent.collectFrameContract({
      maxElements: 100000,
      captureId: "capture-test"
    })
  );

  expect(result.frame.headings[0].text).toBe("Patient Episode Search");
  expect(result.frame.tableHeaders.map(item => item.text)).toEqual(["Date", "Result"]);
  expect(result.frame.elements).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: "URN", name: "URNLookup" }),
    expect.objectContaining({ tag: "input", inputType: "button", accessibleName: "Find" })
  ]));
  const serialized = JSON.stringify(result);
  expect(serialized).not.toContain("SYN-999999");
  expect(serialized).not.toContain("Synthetic clinical result");
  expect(serialized).not.toContain("\"value\"");
});
```

Add focused tests for state flags, selectors, safe attributes, shadow paths,
scrollable regions, and test-configured truncation.

- [ ] **Step 3: Run extraction tests and verify RED**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "frame contract"
```

Expected: FAIL because the message handler and extractor do not exist.

- [ ] **Step 4: Implement frame extraction**

Load scripts in this order in `manifest.json`:

```json
"js": ["page-contract-core.js", "page-contract-content.js", "content.js"]
```

Implement focused functions:

```js
function collectFrameContract({ maxElements, captureId }) {}
function collectStructuralElements(roots, budget) {}
function collectHeadings(roots, budget) {}
function collectTableHeaders(roots, budget) {}
function collectScrollableRegions(roots, budget) {}
function elementContract(element) {}
function stableSelector(element, root) {}
function openShadowRoots(documentRoot) {}
```

Expose only `collectFrameContract`:

```js
globalThis.ChromeAgentPageContractContent = Object.freeze({
  collectFrameContract
});
```

Rules:

- never read `.value` from editable elements;
- only read the `value` attribute of button-like input types as
  `accessibleName`;
- never traverse table bodies for text;
- exclude known patient-banner regions from headings/landmarks;
- use `textContent` only for bounded navigation labels, headings, tabs, buttons,
  links, menu items, and table headers;
- skip script/style/template/noscript/hidden inputs;
- include visibility and geometry without taking screenshots; and
- yield to the event loop every bounded batch while scanning large documents.

- [ ] **Step 5: Run focused and safety tests**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "frame contract"
npx playwright test tests/e2e/browser-safety.spec.mjs
```

Expected: all selected tests pass.

- [ ] **Step 6: Review checkpoint**

Inspect the manifest permission diff and extractor:

```powershell
git diff -- extension/manifest.json extension/page-contract-content.js tests/support/test-services.mjs tests/e2e/page-contract-capture.spec.mjs
```

Confirm the permissions array is unchanged. Do not commit unless requested.

---

### Task 3: Document-Stable Incremental Frame Coordination

**Files:**
- Modify: `extension/background.js`
- Modify: `tests/e2e/page-contract-capture.spec.mjs`
- Modify: `tests/support/test-services.mjs`

**Interfaces:**
- Produces runtime protocol:

```js
BEGIN_PAGE_CONTRACT_CAPTURE
  -> { captureToken, target, frames, limits, startedAt }

GET_PAGE_CONTRACT_CAPTURE_FRAME
  <- { captureToken, frameId, remainingElements }
  -> { frameId, parentFrameId, documentId, depth, status, frame?, warning? }

FINISH_PAGE_CONTRACT_CAPTURE
  <- { captureToken }
  -> { ok, target, finishedAt }

CANCEL_PAGE_CONTRACT_CAPTURE
  <- { captureToken }
  -> { ok }
```

- Capture tokens are random, short-lived, bound to tab ID, top document ID,
  start URL, and start time, and kept only in service-worker memory.

- [ ] **Step 1: Write failing coordination tests**

Add tests that:

- discover and retain top, nested, and inaccessible frame descriptors;
- fetch each accessible frame separately;
- report exact discovered/attempted/accessible/failed counts;
- stop at 1,024 frames with explicit omission counts;
- reject an unknown or expired capture token; and
- fail `FINISH_PAGE_CONTRACT_CAPTURE` after the target navigates.

Example:

```js
const begun = await sendExtensionMessage(panel, {
  type: "BEGIN_PAGE_CONTRACT_CAPTURE",
  requestedLabel: "patient-search"
});
expect(begun.frames.length).toBeGreaterThan(1);

await target.goto(`${fixtureOrigin}/page-a`);
const finished = await sendExtensionMessage(panel, {
  type: "FINISH_PAGE_CONTRACT_CAPTURE",
  captureToken: begun.captureToken
});
expect(finished.error).toContain("changed during capture");
```

- [ ] **Step 2: Run coordination tests and verify RED**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "capture coordinator"
```

Expected: FAIL because the runtime protocol is unsupported.

- [ ] **Step 3: Implement coordinator state and handlers**

Add:

```js
const pageContractCaptures = new Map();
const PAGE_CONTRACT_TOKEN_TTL_MS = 5 * 60 * 1000;

async function beginPageContractCapture(message) {}
async function getPageContractCaptureFrame(message) {}
async function finishPageContractCapture(message) {}
function cancelPageContractCapture(message) {}
function pruneExpiredPageContractCaptures(now = Date.now()) {}
```

At begin:

- resolve the active tab;
- enumerate frames;
- sort parent-before-child;
- retain discovered count before slicing;
- record top `documentId` when Chrome supplies it;
- create a cryptographically random token; and
- return redacted frame descriptors only.

At each frame:

- validate token age and binding;
- ensure the requested frame belongs to the captured enumeration;
- use `tabsSendMessage` with explicit `frameId`;
- pass the remaining global element budget; and
- return a diagnostic entry on inaccessible content-script frames.

At finish:

- enumerate the top frame again;
- compare tab ID, URL, and document ID when available;
- delete the token in every success/failure path; and
- fail closed on navigation.

- [ ] **Step 4: Run coordination and existing context tests**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "capture coordinator"
npx playwright test tests/e2e/browser-safety.spec.mjs
```

Expected: all selected tests pass.

- [ ] **Step 5: Review checkpoint**

Inspect:

```powershell
git diff -- extension/background.js tests/e2e/page-contract-capture.spec.mjs tests/support/test-services.mjs
```

Confirm the new protocol cannot execute page actions and that tokens are removed.
Do not commit unless requested.

---

### Task 4: IndexedDB Session Store and Capacity Accounting

**Files:**
- Create: `extension/page-contract-store.js`
- Modify: `extension/sidepanel.html`
- Modify: `tests/e2e/page-contract-capture.spec.mjs`

**Interfaces:**
- Produces global `ChromeAgentPageContractStore`.
- Produces:

```js
openStore() -> Promise<Store>
Store.getOrCreateActiveSession() -> Promise<Session>
Store.listCaptures(sessionId) -> Promise<Capture[]>
Store.addCapture(sessionId, capture) -> Promise<Capture>
Store.removeCapture(sessionId, captureId) -> Promise<void>
Store.clearSession(sessionId) -> Promise<void>
Store.estimateCapacity() -> Promise<{ quota, usage, available, effectiveSoftLimit }>
Store.iterateCaptures(sessionId, callback) -> Promise<void>
```

- Database `chrome-ai-agent-page-contracts`, version 1.
- Object stores `sessions` keyed by `id` and `captures` keyed by `id`, with
  `captures.bySessionSequence` index on `[sessionId, sequence]`.

- [ ] **Step 1: Write failing persistence tests**

Add real-browser IndexedDB tests through the side-panel page:

```js
test("capture store preserves ordered captures after panel reload", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  await panel.evaluate(async () => {
    const store = await ChromeAgentPageContractStore.openStore();
    const session = await store.getOrCreateActiveSession();
    await store.addCapture(session.id, { id: "c2", sequence: 2, label: "labs" });
    await store.addCapture(session.id, { id: "c1", sequence: 1, label: "search" });
  });
  await panel.reload();
  const labels = await panel.evaluate(async () => {
    const store = await ChromeAgentPageContractStore.openStore();
    const session = await store.getOrCreateActiveSession();
    return (await store.listCaptures(session.id)).map(item => item.label);
  });
  expect(labels).toEqual(["search", "labs"]);
});
```

Add tests for removal, session-only clearing, 2,000-capture rejection,
`navigator.storage.estimate()` normalization, compatible schema startup, and
explicit incompatible-record reporting.

- [ ] **Step 2: Run store tests and verify RED**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "capture store"
```

Expected: FAIL because `ChromeAgentPageContractStore` is undefined.

- [ ] **Step 3: Implement the versioned store**

Load `page-contract-core.js` and `page-contract-store.js` before
`sidepanel.js`. Implement small Promise wrappers around actual IndexedDB
requests and transactions.

Store each capture as a separate record. Never store the full session as one
serialized string. Compute approximate byte size at insertion from the capture
record only and maintain aggregate bytes in session metadata.

When persistence fails:

```js
throw Object.assign(new Error("Capture assembled but could not be persisted."), {
  code: "PAGE_CONTRACT_STORAGE_FAILED",
  capture
});
```

This lets the controller offer immediate export without losing the assembled
capture.

- [ ] **Step 4: Run persistence tests**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "capture store"
```

Expected: all selected tests pass.

- [ ] **Step 5: Review checkpoint**

Inspect:

```powershell
git diff -- extension/page-contract-store.js extension/sidepanel.html tests/e2e/page-contract-capture.spec.mjs
```

Confirm `clearSession` deletes only records belonging to its session. Do not
commit unless requested.

---

### Task 5: Streaming Export With Bounded Blob Fallback

**Files:**
- Create: `extension/page-contract-export.js`
- Modify: `extension/sidepanel.html`
- Modify: `tests/e2e/page-contract-capture.spec.mjs`

**Interfaces:**
- Produces global `ChromeAgentPageContractExport`.
- Produces:

```js
exportSession({ store, session, suggestedName, savePicker, blobDownload })
  -> Promise<{ mode: "stream" | "blob", bytesWritten: number }>
```

- Uses `showSaveFilePicker` and `FileSystemWritableFileStream.write()` when
  available.
- Uses Blob fallback only when estimated session bytes are at or below
  `LIMITS.blobFallbackBytes`.

- [ ] **Step 1: Write failing exporter tests**

Use an in-memory writable stream boundary and real core fragments:

```js
test("large bundle writes ordered JSON fragments without invoking Blob fallback", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(async () => {
    const writes = [];
    const store = fakeOrderedStore([
      { id: "c1", sequence: 1 },
      { id: "c2", sequence: 2 }
    ], 200 * 1024 * 1024);
    return ChromeAgentPageContractExport.exportSession({
      store,
      session: { id: "s1", createdAt: "2026-07-29T00:00:00.000Z" },
      savePicker: async () => ({ createWritable: async () => ({
        write: async part => writes.push(String(part)),
        close: async () => {}
      }) }),
      blobDownload: () => { throw new Error("Blob fallback called"); }
    }).then(meta => ({ meta, json: writes.join("") }));
  });
  expect(JSON.parse(result.json).captures.map(item => item.id)).toEqual(["c1", "c2"]);
  expect(result.meta.mode).toBe("stream");
});
```

Add tests for user-cancelled picker, stream write failure, bounded Blob fallback,
and refusal to build an oversized Blob.

- [ ] **Step 2: Run exporter tests and verify RED**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "bundle export"
```

Expected: FAIL because the exporter global is undefined.

- [ ] **Step 3: Implement incremental export**

Load `page-contract-export.js` before `sidepanel.js`. Stream:

```text
bundle header
capture 1
comma
capture 2
bundle footer
```

Fetch one capture at a time from the IndexedDB cursor. Do not call
`listCaptures()` for streaming export. Track UTF-8 bytes using `TextEncoder`.
Always close or abort the writable stream in `finally` according to outcome.

For the Blob fallback, collect fragments only after checking estimated aggregate
bytes against `blobFallbackBytes`.

- [ ] **Step 4: Run exporter tests**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "bundle export"
```

Expected: all selected tests pass.

- [ ] **Step 5: Review checkpoint**

Inspect:

```powershell
git diff -- extension/page-contract-export.js extension/sidepanel.html tests/e2e/page-contract-capture.spec.mjs
```

Confirm no large-export path constructs a complete JSON string or Blob. Do not
commit unless requested.

---

### Task 6: Manual Side-Panel Capture Session

**Files:**
- Modify: `extension/sidepanel.html`
- Modify: `extension/sidepanel.css`
- Modify: `extension/sidepanel.js`
- Modify: `tests/e2e/page-contract-capture.spec.mjs`

**Interfaces:**
- Consumes Tasks 1–5 globals and background protocol.
- Adds element IDs:

```text
pageContractDisclosure
pageContractLabel
pageContractSuggestedLabel
pageContractCaptureBtn
pageContractDownloadBtn
pageContractClearBtn
pageContractStatus
pageContractProgress
pageContractSummary
pageContractList
```

- [ ] **Step 1: Write failing manual-flow tests**

Add tests for:

- suggested label display;
- optional label override;
- capture progress across nested frames;
- ordered capture list with counts and warnings;
- persistence after panel reload;
- per-capture removal;
- confirmed clear;
- warning-only privacy findings;
- no backend/provider requests;
- navigation-during-capture retry message; and
- disabled controls while capture/export is active.

Main flow:

```js
test("manual capture accumulates labeled states and survives panel reload", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();

  await panel.locator("#pageContractDisclosure").evaluate(node => { node.open = true; });
  await panel.locator("#pageContractLabel").fill("patient-search");
  await panel.locator("#pageContractCaptureBtn").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);
  await expect(panel.locator("#pageContractSummary")).toContainText("1 capture");

  await panel.reload();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);
  await expect(panel.locator("#pageContractList")).toContainText("patient-search");
});
```

- [ ] **Step 2: Run manual-flow tests and verify RED**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "manual capture"
```

Expected: FAIL because the UI does not exist.

- [ ] **Step 3: Add accessible side-panel markup and styles**

Use a native `<details>` section consistent with Collection and Workflow Mode.
Provide live status with `role="status"` and errors with `role="alert"`.
Buttons must have visible text and remain keyboard accessible. Capture rows use
real buttons for removal.

Do not add a new design system or dependency.

- [ ] **Step 4: Implement the side-panel controller**

Add focused controller functions:

```js
async function initializePageContractCapture() {}
async function suggestPageContractLabel() {}
async function captureCurrentPageContract() {}
async function removePageContractCapture(captureId) {}
async function clearPageContractSession() {}
async function downloadPageContractBundle() {}
function renderPageContractSession() {}
function setPageContractBusy(kind, busy) {}
```

Capture flow:

1. begin through background;
2. iterate returned frame descriptors;
3. request each frame with remaining global element budget;
4. append diagnostic entries for failures;
5. update progress after every frame;
6. finish and verify document identity;
7. assemble aggregate counts/warnings;
8. persist one capture record; and
9. re-render the session.

If storage throws `PAGE_CONTRACT_STORAGE_FAILED`, retain that capture in one
explicit `pageContractUnpersistedCapture` variable and keep Download enabled.

Clear uses `window.confirm("Clear all page-contract captures in this session?")`.
This confirmation is extension UI, not a page action.

- [ ] **Step 5: Run manual-flow and accessibility-oriented tests**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "manual capture"
npx playwright test tests/e2e/sidepanel.spec.mjs
```

Expected: all selected tests pass.

- [ ] **Step 6: Review checkpoint**

Inspect:

```powershell
git diff -- extension/sidepanel.html extension/sidepanel.css extension/sidepanel.js tests/e2e/page-contract-capture.spec.mjs
```

Confirm capture has no action-execution path and status/error states are
keyboard-readable. Do not commit unless requested.

---

### Task 7: Full Contract Validation, Documentation, and Manual Bundle Inspection

**Files:**
- Modify: `tests/e2e/page-contract-capture.spec.mjs`
- Modify: `README.md`
- Review: all files changed in Tasks 1–6

**Interfaces:**
- Produces the user-facing synthetic capture workflow and verification evidence.

- [ ] **Step 1: Add the final end-to-end bundle test**

Capture two distinct synthetic states, reload the panel, remove one, export the
remaining session through the test writable, parse the JSON, and assert:

```js
expect(bundle.schema).toBe("chrome-ai-agent/page-contract-bundle");
expect(bundle.captures).toHaveLength(1);
expect(bundle.captures[0].label).toBe("laboratory-results");
expect(bundle.captures[0].frames.length).toBeGreaterThan(1);
expect(JSON.stringify(bundle)).not.toMatch(
  /SYN-999999|Synthetic clinical result|session-token|patient-banner/
);
```

Assert configured limits and measured/effective quota metadata are present.

- [ ] **Step 2: Run the final test and verify RED if coverage is missing**

Run:

```powershell
npx playwright test tests/e2e/page-contract-capture.spec.mjs -g "complete synthetic bundle"
```

Expected before any missing integration is added: FAIL at the first incomplete
bundle requirement. If it already passes because prior tasks completed every
requirement, mutation-check it by temporarily removing one required bundle field,
observe the test fail, then restore the implementation.

- [ ] **Step 3: Complete only the missing integration**

Add the smallest production change needed for the final behavior. Do not add raw
HTML, screenshots, CDP snapshots, network capture, automatic navigation, or
backend upload.

- [ ] **Step 4: Document the manual workflow**

Add a concise README section:

```markdown
## Synthetic Page Contract Capture

Open **Page Contract Capture** in the side panel, navigate an authorized
synthetic/test record manually, optionally label the current state, and click
**Capture Current State**. Repeat for each workflow state, review warnings, then
use **Download Bundle** to save the ordered JSON session. Captures stay in
extension-local IndexedDB and are never sent to the backend or model provider.
Do not use this feature with real patient data.
```

- [ ] **Step 5: Run focused verification**

Run:

```powershell
npm run test:unit
npx playwright test tests/e2e/page-contract-capture.spec.mjs
npm run check
```

Expected: all commands exit 0 with no failures.

- [ ] **Step 6: Run the full repository suite**

Run:

```powershell
npm test
```

Expected: server, unit, and Playwright suites exit 0.

- [ ] **Step 7: Inspect a real generated synthetic bundle**

Use the fixture and extension UI to generate a bundle. Parse it and search for
the fixture's excluded literal values:

```powershell
node -e "const fs=require('fs');const p=process.argv[1];const x=JSON.parse(fs.readFileSync(p,'utf8'));console.log({captures:x.captures.length,frames:x.captures.reduce((n,c)=>n+c.frames.length,0)});" "<downloaded-bundle.json>"
rg -n "SYN-999999|Synthetic clinical result|session-token|patient-banner" "<downloaded-bundle.json>"
```

Expected: JSON parses; the summary reports captures/frames; `rg` returns no
matches.

- [ ] **Step 8: Final diff and permission review**

Run:

```powershell
git diff --check
git status --short
git diff -- extension/manifest.json
git diff --stat
```

Confirm:

- no new permission;
- no backend/provider code changed;
- no secrets, raw fixture exports, or downloaded bundles are tracked;
- pre-existing `docs/superpowers/` and `../chrome-ai-agent2.zip` ownership is
  respected; and
- only requested feature files changed.

Do not commit unless explicitly requested.
