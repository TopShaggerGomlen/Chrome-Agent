# Workflow Mode synthetic-patient staging

No setup is required beyond the normal unpacked-extension and paired-backend
setup. Use only an authorized synthetic patient and keep the workbook closed
while a row is written.

## Before the run

1. Sign in to TrakCare normally and open Patient Episode Search.
2. Start the backend and reload the unpacked extension after updating its
   source.
3. Open Workflow Mode, select the urolithiasis profile/provider, paste the
   synthetic queue, and save the required cloud approval when applicable.
4. If workbook output is required, open the configured workbook alias and
   confirm the expected patient row.

## Required live checks

- Patient Search enters the queued value in URN, not MRN, and opens Patient
  List exactly once.
- Episode List opens the action menu for the top displayed row only, selects
  its visible enabled EPR control, and verifies that Active Problems opens.
  It must pause rather than trying another row when the top row or EPR is
  unavailable. This safety-critical transition uses semantic DOM controls with
  guarded CDP retry; unbound screenshot-coordinate fallback is disabled.
- Long result/history/medication panes scroll incrementally and stop at their
  actual boundary without repeating the same unchanged region.
- Active Problems and Anaesthesia Clearance contribute only direct evidence.
- Laboratory searches select the required closest-before results and preserve
  valid zero/range form values.
- Pre-op and post-op CT selection follows the surgery-date rules and the
  event-associated viewer returns to TrakCare.
- Operation Record values and notes are read without activating Save/Update.
- All Meds uses the Priority column for discharge antibiotic classification.
- Every one of the 36 fields is found, explicitly N/A under its rule, or
  unresolved with a concrete reason.
- The first completed row pauses for review before any second patient begins.

## When a step fails

Do not repeatedly restart the whole run. Copy the complete Workflow status,
then click **Diagnostics JSON**. The export contains no queued URN and records
the failing goal, classified page, action/method (DOM, CDP, or visual),
postcondition, attempt, reason code, frame coverage, and correlation ID.

Runs created with the older contract-v2 navigation sequence are intentionally
marked `restart_required` and cannot be resumed. Delete that run and start a
new one so the top-row EPR safeguards apply from the beginning.
