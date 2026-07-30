# Anaesthesia Clearance ASA Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Read ASA Score during the first Anaesthesia Clearance visit and eliminate the later duplicate visit.

**Architecture:** Extend the existing `comorbidities.anaesthesia_comments` goal to allow ASA field `Y`. When reconciling evidence for this goal, count fields already resolved by the immediately preceding Active Problems goal, while still requiring new ASA evidence from Anaesthesia Clearance. Remove the later `operations.anaesthesia_clearance` goal from fresh workflow contracts.

**Tech Stack:** Node.js ES modules and `node:test`.

## Global Constraints

- Preserve the existing read-only TrakCare navigation behavior.
- Run focused tests only; do not run the full server suite.
- Do not create a commit.

---

### Task 1: Anaesthesia Clearance goal contract

**Files:**
- Modify: `server/workflows/goal-engine.test.js`
- Modify: `server/workflows/goal-engine.js`

**Interfaces:**
- Consumes: `ensureContractGoalState(record)` and `recordContractFieldEvidence(record, fieldIds, completion)`
- Produces: a first-clearance goal that accepts `Y`, reuses resolved `K/M/N`, and advances directly to `laboratory.a1c`

- [ ] **Step 1: Write the failing regression tests**

Add tests asserting that `comorbidities.anaesthesia_comments` exposes `["K", "M", "N", "Y"]`, completes when `K/M/N` already exist and `Y` is newly supplied, and that contract definitions no longer include `operations.anaesthesia_clearance`.

- [ ] **Step 2: Run the focused test and verify the expected failure**

Run: `node --test server/workflows/goal-engine.test.js`

Expected: assertions fail because the current goal omits `Y`, does not reuse prior resolved evidence, and still contains the later duplicate goal.

- [ ] **Step 3: Implement the minimal contract change**

Update `GOAL_DEFINITIONS` and `recordContractFieldEvidence` so the first clearance goal accepts `Y`, seeds `K/M/N` from existing non-missing record fields, requires `Y` from the current clearance response, and removes the later duplicate goal.

- [ ] **Step 4: Run focused verification**

Run:

```powershell
node --test server/workflows/goal-engine.test.js
node --test server/workflows/trakcare-navigation.test.js server/workflows/postconditions.test.js
node --check server/workflows/goal-engine.js
```

Expected: all focused checks pass.

- [ ] **Step 5: Inspect scope**

Run `git diff --check`, `git diff -- server/workflows/goal-engine.js server/workflows/goal-engine.test.js`, and `git status --short`; confirm no unrelated files changed.
