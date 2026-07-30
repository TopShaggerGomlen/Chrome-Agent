# Chrome AI Agent

Manifest V3 side-panel agent with a paired local Express backend. The
extension owns browser extraction and the backend owns provider calls,
workflow persistence, and (when explicitly configured) validated Excel I/O.

## Setup

```powershell
npm install
npx playwright install chromium
Copy-Item server/.env.example server/.env
```

Keep credentials only in `server/.env` or `server/.runtime-secrets.json`; never
commit either file. Start the backend using the server's documented command
and load the unpacked `extension/` directory in Chrome:

```powershell
npm --prefix server run dev
```

Excel support is disabled until `WORKBOOK_PATH_ALIASES` and
`WORKBOOK_ALLOWED_ROOTS` are configured. The complete one-time setup, approval
gate, lock/conflict states, recovery, retention, limitations, and pilot gates
are in [docs/excel-support.md](docs/excel-support.md).

## Checks

```powershell
node --check server/index.js
npm --prefix server test
npm run test:e2e
```

The end-to-end suite uses local deterministic fixtures and does not require
provider credentials or live model calls.

## TrakCare Workflow Mode

Workflow Mode persists a contract-driven goal sequence for every queued
patient. It observes up to 128 frames, classifies captured TrakCare page states,
and combines semantic controls with flexible model-planned navigation. It can
click, type into observed read-only search controls, navigate, and scroll both
documents and nested scrollable regions without relying on generated CSS IDs.

Patient Search remains deterministic: Workflow Mode selects URN rather than
MRN, substitutes the queued identifier locally through `{{URN}}`, verifies the
field value, activates the semantic Find control, and verifies Patient List.
A different nonempty URN pauses immediately.

Each subsequent goal supplies the planner with its page states, navigation
instruction, and only its allowed field contracts. The contracts cover all 36
approved study fields and their date/rule semantics. Discharge antibiotics are
classified from the **All Meds** Priority column; a separate Discharge Meds
destination is not required.

Every state-changing action must satisfy a local postcondition. Execution
escalates from normal DOM events to a selector-backed CDP retry, then—only when
policy permits—to a fresh full-page visual action. Visual typing is limited to
the Patient Search URN field and literal `{{URN}}`; the actual URN is
substituted only inside the extension.

Failures are persisted with the goal, page state, action/method, postcondition,
attempt, reason code, and a safe explanation. Use **Diagnostics JSON** in the
side panel to download the troubleshooting bundle. No additional setup is
required beyond the normal extension/backend setup. The live synthetic-patient
staging checklist is in
[docs/workflow-mode-staging.md](docs/workflow-mode-staging.md).

## Synthetic Page Contract Capture

Open **Page Contract Capture** in the side panel, navigate an authorized
synthetic/test record manually, optionally label the current state, and click
**Capture Current State**. Repeat for each workflow state, review warnings, then
use **Download Bundle** to save the ordered JSON session.

Captures stay in extension-local IndexedDB and are never sent to the backend or
model provider. Large bundles use Chrome's streaming file save; smaller bundles
can use a normal JSON download. Do not use this feature with real patient data.
