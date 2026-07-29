# Page Contract Capture Design

**Date:** 2026-07-29  
**Status:** Approved for implementation planning

## Goal

Add a manual, local-only page-contract collector to the Chrome extension so an
authorized user can navigate a synthetic TrakCare patient manually, capture each
important application state, review the ordered capture session, and download a
single JSON bundle. The bundle will provide enough structural evidence to design
and test deterministic navigation for the complete clinical extraction workflow.

This first version uses a dedicated structural collector. Raw HTML and CDP DOM
snapshot capture remain a future fallback if the resulting contracts are
insufficient.

## User Workflow

The side panel will include a **Page Contract Capture** section with:

- an optional state label;
- a suggested label derived from safe structural signals such as the document
  title and first heading;
- a **Capture Current State** button;
- an ordered list of captured states;
- frame, element, truncation, and warning counts for each state;
- a **Remove** action for each captured state;
- a **Download Bundle** action for the complete session; and
- a **Clear Session** action protected by a confirmation step.

The user navigates TrakCare manually using an authorized synthetic patient,
optionally edits the suggested state label, and captures each relevant state.
Capturing never performs navigation, clicks controls, types data, or sends
content to the backend or a model provider.

Duplicate labels are allowed. Sequence numbers are the authoritative ordering.

## Architecture

The feature remains inside the existing Manifest V3 architecture:

1. The side panel starts a capture and freezes the active tab identity.
2. The background service worker enumerates the tab's frame tree with
   `chrome.webNavigation.getAllFrames`.
3. It requests a purpose-built contract from the content script in each frame.
4. Each content script extracts a bounded, value-free structural description of
   its own document.
5. The background worker incrementally returns frame contracts and diagnostics
   without constructing one unbounded Chrome runtime message.
6. The side panel verifies that the tab and top document did not change during
   capture, assembles the capture, and persists it in extension-local IndexedDB.
7. The side panel renders the ordered session and downloads a formatted JSON
   bundle on request.

No backend endpoint, provider call, screenshot, debugger attachment, network
capture, or new Chrome permission is required.

### Component Boundaries

- **Page contract extractor:** inspects one frame and returns only the defined
  structural schema.
- **Capture coordinator:** owns frame enumeration, document identity checks,
  incremental collection, limits, and partial-frame diagnostics.
- **Session store:** owns the versioned IndexedDB database and session CRUD.
- **Side-panel controller:** owns explicit user actions, progress, labels,
  summaries, warnings, removal, clearing, and download.
- **Bundle serializer:** produces a deterministic, schema-versioned JSON export
  incrementally.

Each component will expose a narrow interface so extraction, persistence, and UI
behavior can be tested independently.

## Data Contract

### Bundle

The exported JSON bundle contains:

- schema name and version;
- extension version;
- capture-session ID;
- session creation and export timestamps;
- capture count;
- configured and effective resource limits;
- browser storage quota information when available;
- session-level warnings; and
- captures in sequence order.

### Capture

Each capture contains:

- sequence number;
- optional user label;
- suggested label;
- capture timestamp;
- redacted top-level origin and path;
- document title;
- viewport dimensions;
- aggregate frame and structural-element counts;
- truncation details;
- warnings; and
- ordered frame contracts.

Query strings, fragments, embedded credentials, and URL parameter values are
excluded. Paths are retained only in redacted structural form.

### Frame

Each frame contract contains:

- Chrome frame ID and parent frame ID;
- tree depth and sequence;
- redacted origin and path;
- accessibility status;
- document title;
- viewport and document dimensions;
- scroll position;
- headings and landmarks;
- forms;
- table headers;
- scrollable regions;
- interactive elements; and
- frame-level warnings and truncation details.

Frames that cannot be inspected remain represented by diagnostic entries rather
than disappearing from the capture.

### Structural Elements

Eligible structural entries include controls, links, menus, menu items, tabs,
dialogs, forms, table headers, landmarks, and scrollable regions. Fields include:

- element tag and input type;
- semantic role;
- accessible name;
- associated label;
- placeholder;
- button `value` when it names the button;
- safe `id`, `name`, `data-*`, `aria-*`, and class tokens;
- generated selector and shadow-root path;
- visibility, enabled, readonly, expanded, selected, checked, and required
  states;
- bounding rectangle relative to the frame;
- scroll position or scrollability where relevant; and
- deterministic sequence within the frame.

The extractor will distinguish a button's label-bearing `value` from an editable
control's entered value. Editable values are never captured.

## Excluded Data

The dedicated collector excludes:

- editable control values and selected free-form option values;
- general page body text and table-cell contents;
- patient banner content;
- clinical notes, results, and report bodies;
- cookies and browser storage;
- authentication/session tokens and credentials;
- password, OTP, card, CVV/CVC, hidden, and secret fields;
- scripts and stylesheets;
- raw HTML;
- network requests and responses;
- console logs; and
- screenshots.

Accessible names, labels, link text, button text, headings, or titles can still
contain synthetic identifiers when the application embeds them into navigation
chrome. A local pattern scanner will report those occurrences as warnings.
Per the approved synthetic-data workflow, warnings never block capture or export.

## Capacity and Resource Management

The configured ceilings are intentionally high:

- 1,024 enumerated frames per capture;
- 100,000 structural elements per capture;
- 2,000 captures per session; and
- a 2 GiB soft session target.

The UI begins warning at 80 percent of each configured or effective limit.
Capture truncates only at a hard ceiling and records the exact discovered,
attempted, retained, and omitted counts.

The 2 GiB value is a target, not a storage guarantee. Before persisting, the
session store uses `navigator.storage.estimate()` when available and reports the
browser's measured quota and usage. The effective persistence ceiling is the
lower of the configured target and available browser-managed storage. IndexedDB
is used instead of `chrome.storage.local` because the latter is unsuitable for
large structured sessions.

Frame responses are collected incrementally. Extraction yields periodically and
updates visible progress so large pages do not appear frozen. The implementation
must avoid retaining redundant serialized copies of the full session in memory.
Large exports stream JSON capture-by-capture through Chrome's user-initiated
save-file picker when the File System Access API is available. A Blob download
fallback is limited to sessions small enough to serialize safely in panel
memory; larger fallback exports show a clear requirement to use a Chrome version
that supports streaming file save.

## Consistency and Failure Handling

- **Navigation during capture:** discard the in-progress capture and ask the
  user to retry. Earlier captures remain intact.
- **Inaccessible frame:** retain a diagnostic frame entry and finish the partial
  capture.
- **Content script unavailable:** record the frame failure and continue.
- **Frame or element ceiling:** retain bounded results and exact truncation
  diagnostics.
- **Storage quota exceeded:** preserve the assembled capture in the current
  panel session when feasible, offer immediate bundle download, and warn that
  persistence failed.
- **Side-panel or service-worker suspension:** committed captures survive in
  IndexedDB; an uncommitted in-progress capture may be retried.
- **Duplicate selector:** preserve all matching entries and emit a diagnostic.
- **Privacy-pattern finding:** display and export a warning without blocking.
- **Schema upgrade:** migrate explicitly compatible records; identify
  incompatible entries without silently deleting them.
- **Download failure:** leave the local session unchanged and show a retryable
  error.
- **Streaming save unavailable for a large session:** leave the session intact
  and explain that the bundle must be saved in a Chrome context supporting the
  File System Access API; never attempt an unsafe multi-gigabyte Blob.

Removing a capture updates sequence presentation without changing its stored
capture ID. Clearing a session requires confirmation and deletes only the page
contract capture database records for the active session.

## Security and Privacy

The feature is explicitly labeled for authorized synthetic/test data. It is
manual and local-only. It does not weaken the extension's action policy and
cannot execute page actions.

All strings pass through length limits and sensitive-pattern diagnostics.
External page content is treated as untrusted data and is never interpreted as
instructions. Export uses JSON serialization and a Blob download; it does not
construct executable markup.

The manifest retains its current permissions. If a future raw HTML/CDP fallback
is proposed, it requires a separate design and explicit review.

## Testing

### Extraction

Synthetic fixtures will cover:

- labels associated by `for`, nesting, ARIA, and surrounding structure;
- generated IDs and stable attributes;
- `<input type="button" value="Find">`;
- links, buttons, menus, menu items, tabs, dialogs, forms, tables, and scrollable
  panes;
- hidden, disabled, checked, selected, expanded, required, and readonly states;
- nested same-origin and inaccessible frames;
- open shadow roots;
- duplicate selectors; and
- pages exceeding test-configured limits.

Assertions will verify that editable values, general body text, patient-banner
text, scripts, query strings, storage content, and synthetic clinical table-cell
values do not appear in the contract.

### Coordination and Persistence

Tests will cover:

- frame enumeration and incremental assembly;
- stable capture ordering;
- optional and suggested labels;
- navigation during capture;
- partial frame failures;
- exact truncation diagnostics;
- IndexedDB persistence across panel reopening;
- removal and confirmed clearing;
- quota estimation and persistence failure;
- compatible and incompatible schema records;
- warning-only privacy findings; and
- deterministic JSON serialization, streaming export, and bounded Blob
  fallback.

### End-to-End Validation

Playwright extension tests will capture multiple states from a synthetic,
nested-frame TrakCare fixture, reopen the side panel, remove one state, download
the bundle, and validate its structure and exclusions.

Before completion, validation will include:

1. focused tests for each new component;
2. extension syntax checks;
3. the relevant Playwright suite;
4. the full repository test suite; and
5. manual inspection of a generated synthetic JSON bundle.

## Out of Scope

This phase does not implement:

- automated TrakCare navigation;
- workflow extraction behavior;
- screenshots;
- raw HTML export;
- CDP DOM snapshots;
- network recording;
- backend upload;
- provider/model processing;
- real-patient data handling guarantees; or
- automatic inference of extraction rules.

The exported bundle will be evaluated before deciding whether the separate raw
HTML/CDP fallback is necessary.
