# Active Problems Contract Traversal Design

## Problem

Workflow Mode currently delegates Active Problems extraction and navigation to
the provider. In the observed failure, the provider extracted one field,
clicked Clinical Assessment while the Active Problems goal was still active,
then marked four remaining fields unresolved. The goal engine counted those
unresolved entries as completed field evidence and advanced without proving
that the Active Problems `Next` control had been exhausted.

The same provider response path also passes `done: true` directly to the side
panel. The side panel therefore stopped a non-terminal contract run and showed
the generic “validation has blocking errors” message even though the principal
problem was that most workflow fields had never been collected.

## Approved Behavior

After EPR opens Patient Summary, Workflow Mode must:

1. remain on Active Problems;
2. extract direct evidence from the current Active Problems page;
3. click the exact enabled `Active Problems Next Page` control;
4. verify that the Active Problems page changed;
5. repeat until that exact `Next` control is absent or disabled;
6. only then finalize missing Active Problems fields;
7. navigate through Operations → Operative Forms → the closest eligible
   Anaesthesia Clearance;
8. continue through the remaining persisted contract goals.

It must never use `Patient History Next Page`, another panel’s paginator,
Clinical Assessment, or a screenshot coordinate as a substitute.

## Architecture

### Contract-owned Active Problems traversal

Add a focused Active Problems traversal module. It recognizes the exact
semantic paginator exposed by the supplied page contracts:

- `Active Problems Next Page`
- `Active Problems Previous Page`

The module stores visited page signatures in the active goal’s persisted
exploration state. Each page follows a two-step cycle:

1. **Observe:** permit provider extraction but discard provider navigation.
2. **Advance:** after the page signature is recorded, deterministically click
   the exact Active Problems `Next` control and verify a new signature.

On the last page, the absence or disabled state of the exact `Next` control
marks traversal exhausted. Duplicate, cross-frame, ambiguous, or unchanged
pagination fails closed with a precise diagnostic.

### Field completion gate

Before traversal is exhausted:

- accept direct `found` and valid `not_applicable` evidence;
- defer provider-supplied `unresolved` entries;
- never complete the Active Problems goal, even if all five field IDs have
  values.

After exhaustion, the provider receives one finalization observation and may
emit concrete unresolved reasons for remaining goal fields. The goal completes
only when both conditions hold:

- all goal fields are resolved or explicitly unresolved; and
- persisted Active Problems traversal is exhausted.

This keeps existing evidence behavior while proving every page was inspected.

### Navigation confinement

While `comorbidities.active_problems` is active, provider actions are discarded.
Only contract-generated pagination actions may execute.

After that goal completes, deterministic semantic navigation opens:

1. `Operations Has Data. Press Enter to Expand Sub Menus`;
2. `Operative Forms Has Data...`.

The provider may then choose the closest Anaesthesia Clearance dated on or
before surgery. Clinical Assessment is not an allowed substitute.

### Contract-owned termination

Provider `done` is advisory only and is ignored outside terminal contract
handling. Only `validation.apply_rules` and `review.prepare` may return
`done: true` to the side panel.

The persisted goal contract version becomes 4. Existing contract-v3 runs are
marked `restart_required` rather than being migrated midway through traversal.
Operators must delete those runs and restart them under contract-v4; a resumed
contract-v3 run cannot demonstrate the required full traversal.

### Review messaging

The side panel reports distinct outcomes:

- missing fields: workflow collection is incomplete;
- unresolved fields: collection completed with explicit review items;
- blocking validation errors: deterministic cross-field rules failed;
- ready: the record reached the contract review checkpoint.

It must not call every `reviewReady: false` result a blocking validation error.

## Operator-visible staging checks

The synthetic-patient check is successful only when the observed workflow:

1. remains on Patient Summary while Active Problems is active;
2. extracts each current page before using `Active Problems Next Page`;
3. traverses that exact paginator until it is absent or disabled, without
   using a `Next` control owned by another panel;
4. routes through Operations → Operative Forms after traversal; and
5. ignores provider-reported completion until contract-owned termination.

The status surface must separately report missing fields, unresolved fields,
and blocking validation errors so an incomplete collection is not represented
as a validation failure.

## Diagnostics

Add allowlisted reason codes for:

- Active Problems panel or paginator not observed;
- duplicate or cross-frame paginator;
- pagination page unchanged;
- pagination cycle/repeated signature;
- provider navigation discarded during a confined goal;
- provider `done` ignored before terminal review;
- workflow incomplete because fields remain missing.

Diagnostics remain identifier-free and include goal, page state, method,
postcondition, attempt, frame coverage, and correlation ID.

## Testing

Unit and integration coverage must prove:

- page 1 is extracted before `Next` is clicked;
- the exact Active Problems paginator wins over Patient History and other
  `Next` controls;
- every distinct Active Problems page is visited once;
- the final page is recognized by missing/disabled `Next`;
- unchanged, duplicate, and cross-frame pagination pauses safely;
- unresolved entries cannot complete the goal before exhaustion;
- Clinical Assessment clicks are discarded;
- Operations → Operative Forms is selected semantically;
- premature provider `done` cannot stop the run;
- missing fields and true blocking errors produce different UI messages;
- a synthetic browser run traverses multiple pages before leaving Patient
  Summary.
