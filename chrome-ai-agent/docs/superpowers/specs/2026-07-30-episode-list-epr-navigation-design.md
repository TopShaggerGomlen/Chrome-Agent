# Episode List to EPR Navigation Design

## Scope

Correct Workflow Mode's transition from Episode List into EPR/Chartbook. This
change applies only to the TrakCare urolithiasis workflow navigation sequence.
It does not change patient search, clinical extraction rules, workbook writes,
or non-workflow browser actions.

## Required Flow

Workflow Mode must follow this sequence:

1. Confirm that the current page is Episode List.
2. Identify the top visible episode data row.
3. Open that row's action menu.
4. Confirm that the opened menu contains a visible, enabled EPR control.
5. Select EPR.
6. Confirm that TrakCare opens Chartbook on Active Problems.
7. Continue with the existing extraction goals.

The top visible data row is authoritative. Workflow Mode must not rank episodes
by date or type and must not try a lower row.

## Semantic Targeting

Navigation must use the current observation rather than generated selector
constants:

- Identify the episode table from its Episode List structure and semantics.
- Exclude headers, filters, pagination controls, and hidden rows.
- Select the first visible data row in document order.
- Bind the action-menu control to that same row.
- After opening the menu, locate EPR by its accessible name, visible text, or
  equivalent semantic metadata.

Selectors, frame IDs, shadow paths, document identity, and target fingerprints
remain action-routing and freshness safeguards. They are not the rule used to
choose which episode to open.

## Goal and Postcondition Model

Replace the current Encounter Record sequence with two persisted navigation
goals:

### Open Top-Row Episode Menu

- Precondition: the classified page is Episode List.
- Action: click the action-menu control belonging to the top visible data row.
- Completion condition: a fresh observation shows a visible, enabled EPR
  control associated with the opened menu.
- A generic observation change is not sufficient.

### Open EPR

- Precondition: the EPR control is visible in the opened top-row menu.
- Action: click EPR.
- Completion condition: the classified destination is Active Problems and
  Chartbook structure is observable.
- The workflow advances to extraction only after this condition passes.

The obsolete `chartbook.open_encounter_record` transition must not remain in
newly created goal sequences. The contract-goal version must increase.
Persisted runs created under the previous goal version must stop with a clear
restart-required status; they must not migrate or silently reinterpret a
completed or failed goal. Restarting means creating a new Workflow Mode run
with the same queue and does not require reinstalling the extension.

## Failure Behavior

Workflow Mode pauses without trying another episode when:

- Episode List cannot be classified.
- No visible data row exists.
- The top row has no observable action-menu control.
- Opening the menu does not expose EPR.
- EPR is disabled or not safely actionable.
- Clicking EPR does not open Active Problems.
- The target changes between observation and action.
- A persisted run uses the previous contract-goal version.

The status and diagnostics export must identify:

- the navigation goal;
- the classified page;
- whether the top row, its menu, or EPR was missing;
- the attempted method and postcondition;
- the attempt count, frame coverage, reason code, and correlation ID.

DOM remains the first execution method. A guarded CDP click may retry the same
observed target when DOM execution fails. Screenshot-coordinate fallback is
disabled for these two navigation goals because coordinates cannot be bound
strongly enough to the observed top-row control to exclude another row.

## Testing

Add regression coverage for:

- multiple episode rows where only the first row is selected;
- the first row's menu exposing EPR and navigating to Active Problems;
- a second row also exposing EPR, proving it is never selected;
- the top row lacking EPR, causing an immediate diagnostic pause;
- menu expansion without EPR not completing the first navigation goal;
- an EPR click that leaves the page unchanged;
- an EPR click that reaches an unexpected page;
- rejection of the previous goal version with a restart-required diagnostic;
- DOM failure followed by guarded CDP success on the same EPR target.

The real-site synthetic-patient staging check must confirm:

`Episode List → top-row menu → EPR → Active Problems`

before validating the remaining extraction flow.
