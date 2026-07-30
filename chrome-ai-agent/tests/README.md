# Browser integration tests

These tests load the unpacked Manifest V3 extension into Playwright Chromium. A
local fixture service provides redacted EMR/PACS pages and a deterministic mock
backend on the same loopback ports used by the extension. No provider
credentials or live model calls are used.

```powershell
npm install
npx playwright install chromium
npm run test:e2e
```

The active suite covers tab switching during delayed model planning, stale
document rejection, sensitive/write-action blocking, one-approval action
batches, stop-versus-plan races, the first-patient checkpoint, actual
reload/resume continuation, and event-based external-viewer leasing. Viewer
cases verify exact patient/report terms, wrong-patient rejection, created-tab
ownership and cleanup, reused-tab preservation, and source restoration.

The representative TrakCare fixtures additionally cover 128-frame workflow
observation, button-like input naming, semantic URN/Find discovery, nested
scrollable regions, already-filled and mismatched URN states, ignored DOM
typing/clicking with guarded CDP fallback, constrained visual typing, verified
navigation, dynamic laboratory content, form values (including zero/ranges),
and stopping during postcondition polling. Pure workflow tests cover the
persisted goal sequence, page classification, adaptive exploration, all 36
playbook field contracts, extraction-goal completion, postconditions, and
diagnostic sanitization. All identifiers and clinical values are deterministic
synthetic values.
