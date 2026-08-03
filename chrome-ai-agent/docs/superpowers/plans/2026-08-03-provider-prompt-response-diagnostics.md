# Provider Prompt/Response Diagnostics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Include the exact workflow-provider prompt and response for each provider call in the exported run diagnostic so provider phase changes and proposed actions can be reconstructed.

**Architecture:** Keep the existing `DiagnosticsRegistry` event stream sanitized and PHI-safe for summaries. Add a separate, explicitly sensitive provider-trace collection keyed by run ID; each trace stores the logical request (`instructions`, `input`, and the sign-in provider's combined prompt) plus the raw and parsed provider response or error. The workflow diagnostic export includes the trace collection with a warning while the summary endpoint remains unchanged.

**Tech Stack:** Node.js ES modules, Node test runner, Express diagnostic export, existing `DiagnosticsRegistry`.

## Global Constraints

- Do not add dependencies or change lockfiles.
- Do not place raw prompt/response data in sanitized summary events.
- Preserve existing diagnostic event allowlists and identifier-redaction tests.
- Capture only the workflow provider calls used by `/workflow-runs/:runId/records/:recordId/plan`; do not broaden general-agent diagnostics.
- Mark exported traces as sensitive because provider context and responses can contain PHI or other page data.
- Do not commit changes unless the user explicitly requests a commit.

---

### Task 1: Define and test the sensitive provider-trace contract

**Files:**
- Create: `server/observability.test.js`
- Modify: `server/observability.js`

**Interfaces:**
- `sanitizeProviderTrace(input)` returns one trace with `timestamp`, `correlationId`, `phase`, `provider`, fingerprinted `model` and `providerRequestId`, `request`, `response`, and optional `error`.
- `DiagnosticsRegistry.recordProviderTrace(runId, trace)` stores one trace for the run.
- `DiagnosticsRegistry.providerTraces(runId)` returns copies of the stored traces.

- [x] **Step 1: Write failing tests for raw request/response retention**

  In `server/observability.test.js`, test that a trace preserves the exact `instructions`, `input`, combined provider prompt, raw response, and parsed response; fingerprints model/request IDs; preserves the correlation ID; and records an error trace without requiring a response.

- [x] **Step 2: Write failing tests for registry isolation and deletion**

  Test that traces are isolated by run ID, returned values are defensive copies, the existing sanitized event stream does not receive raw prompt/response fields, and `delete(runId)` removes both events and traces.

- [x] **Step 3: Run the focused tests and verify they fail**

  Run from `chrome-ai-agent`:

  ```powershell
  npm --prefix server test -- observability.test.js
  ```

  Expected: FAIL because the trace sanitizer and registry methods do not yet exist.

- [x] **Step 4: Implement the bounded sensitive trace storage**

  Add the sanitizer and registry methods in `server/observability.js`. Store traces in a separate map with the same run lifecycle as events, retain the most recent bounded set, and return cloned objects. Keep raw strings unchanged within the configured retention bound; expose a truncation marker if the bound is reached rather than silently presenting incomplete text as complete.

- [x] **Step 5: Run the focused tests and verify they pass**

  Run:

  ```powershell
  npm --prefix server test -- observability.test.js
  ```

  Expected: PASS.

### Task 2: Capture workflow provider requests and responses

**Files:**
- Modify: `server/index.js:2517-2691`
- Test: `server/security.integration.test.js`

**Interfaces:**
- The workflow planning route calls `workflowDiagnostics.recordProviderTrace(run.id, trace)` once for every provider attempt, including failed or aborted attempts.
- The trace request records `activeGoalId`, `pageStateId`, `phase`, `instructions`, `input`, and the exact combined Codex sign-in prompt when that provider is selected.
- The trace response records `raw`, `output`, and the parsed workflow response when available, plus provider request ID, latency, and error details when applicable.

- [x] **Step 1: Add an integration assertion for the exported trace**

  Extend the existing diagnostic export test in `server/security.integration.test.js` to assert that the export contains a sensitive provider-trace section, that a trace contains the workflow goal in its captured request and the fake provider's response in its captured response, and that the existing sanitized summary endpoint still contains no raw prompt/response fields.

- [x] **Step 2: Run the focused integration test and verify it fails**

  Run:

  ```powershell
  node --test server/security.integration.test.js
  ```

  Expected: FAIL because the export does not yet contain provider traces.

- [x] **Step 3: Capture the request before calling the provider**

  Build a trace object from the already-created workflow prompt. Preserve both `instructions` and `input`; for `openai_signin_codex`, also preserve the exact combined prompt format and 30,000-character provider bound used by `callOpenAISigninCodex`. Include only visual-context metadata, not binary image data.

- [x] **Step 4: Capture successful and failed responses**

  After `callSelectedProviderJson` returns, attach its raw response, structured output, request ID, model, usage, and latency. Record the trace before any later validation can discard or transform the provider result. In the route error path, attach the sanitized error name/message and the request trace so an interrupted provider call remains diagnosable.

- [x] **Step 5: Export traces without changing the summary contract**

  Extend `/workflow-runs/:runId/diagnostics.json` with:

  ```json
  "providerTraces": {
    "sensitive": true,
    "warning": "Contains raw provider prompts and responses and may include page or patient data.",
    "items": []
  }
  ```

  Leave `/workflow-runs/:runId/diagnostics` and sanitized `events` behavior unchanged.

- [x] **Step 6: Run the focused integration test and verify it passes**

  Run:

  ```powershell
  node --test server/security.integration.test.js
  ```

  Expected: PASS.

### Task 3: Complete verification and review the diff

**Files:**
- Review: `server/observability.js`
- Review: `server/index.js`
- Review: `server/observability.test.js`
- Review: `server/security.integration.test.js`

- [x] **Step 1: Run the server test suite**

  Result: 182 passed, 1 pre-existing failure in the Active Problems integration scenario at `server/security.integration.test.js:1048` (`trakcare_operative_forms_loading` versus `trakcare_operative_forms_observed`).

  ```powershell
  npm --prefix server test
  ```

- [x] **Step 2: Run syntax and repository checks**

  ```powershell
  npm run check
  ```

- [x] **Step 3: Inspect the final diff and status**

  ```powershell
  git diff --check
  git diff -- server/observability.js server/index.js server/observability.test.js server/security.integration.test.js
  git status --short
  ```

  Confirm that only the provider-trace implementation, its tests, and this plan are present; no secrets, temporary files, or generated artifacts are added.
