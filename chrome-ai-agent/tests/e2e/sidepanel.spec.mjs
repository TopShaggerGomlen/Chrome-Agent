import {
  configureTestBackend,
  expect,
  fixtureOrigin,
  openSidePanelPage,
  readTestBackendState,
  test
} from "./fixtures.mjs";

test("OpenAI sign-in offers the supported GPT-5.6 model choices", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);

  await panel.locator("#provider").selectOption("openai_signin_codex");

  await expect(panel.locator("#modelField")).toBeHidden();
  await expect(panel.locator("#codexModelField")).toBeVisible();
  await expect(panel.locator("#codexModel")).toHaveValue("gpt-5.6-sol");
  await expect(panel.locator("#codexModel option")).toHaveCount(3);
  await expect(panel.locator("#codexModel option").allTextContents()).resolves.toEqual([
    "GPT-5.6 Sol",
    "GPT-5.6 Terra",
    "GPT-5.6 Luna"
  ]);

  await panel.locator("#codexModel").selectOption("gpt-5.6-luna");
  await expect(panel.locator("#codexModel")).toHaveValue("gpt-5.6-luna");

  const workflowRequestPromise = panel.waitForRequest(request =>
    request.method() === "POST" && new URL(request.url()).pathname === "/workflow-runs"
  );
  await panel.locator("#workflowDisclosure").evaluate(disclosure => {
    disclosure.open = true;
  });
  await panel.locator("#workflowQueue").fill("12345,2026-01-10");
  await panel.locator("#workflowStartBtn").click();
  const workflowRequest = await workflowRequestPromise;

  expect(workflowRequest.postDataJSON()).toMatchObject({
    provider: "openai_signin_codex",
    model: "gpt-5.6-luna"
  });
});

test("an action returned by the mock provider waits for explicit batch approval", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "none" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-a`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#task").value = "Run the safe fixture action";
    document.querySelector("#askBtn").click();
  });

  await expect(panel.locator("#runBatchBtn")).toBeVisible();
  await expect(target.locator("#count")).toHaveText("0");

  await panel.evaluate(() => document.querySelector("#runBatchBtn").click());
  await expect(target.locator("#count")).toHaveText("1");
  await expect(panel.locator("#agentStateTitle")).toHaveText("Completed");
});

test("one explicit approval runs a true multi-action batch", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "none", agentActionCount: 2 });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-a`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#task").value = "Run both safe fixture actions";
    document.querySelector("#askBtn").click();
  });
  await expect(panel.locator("#runBatchBtn")).toHaveText(/Run 2 approved actions/);
  await expect(target.locator("#count")).toHaveText("0");

  await panel.evaluate(() => document.querySelector("#runBatchBtn").click());
  await expect(target.locator("#count")).toHaveText("2");
  await expect(panel.locator("#agentStateTitle")).toHaveText("Completed");
});

test("a contract-v9 stopped workflow run is restored and remains resumable after reload", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "restore-stopped" });
  const panel = await openSidePanelPage(extensionContext);
  await expect(panel.locator("#workflowStatus")).toContainText("Restored local workflow run run-redacted-001");
  await expect(panel.locator("#workflowSummary")).toContainText("Status: stopped");
  await expect(panel.locator("#workflowContinueBtn")).toHaveText("Resume Run");
  await expect(panel.locator("#workflowContinueBtn")).toHaveJSProperty("disabled", false);
  await expect(panel.locator("#workflowContinueBtn")).toBeEnabled();

  await panel.reload();
  await expect(panel.locator("#workflowStatus")).toContainText("Restored local workflow run run-redacted-001");
  await expect(panel.locator("#workflowSummary")).toContainText("Current: record-redacted-001 (laboratory)");
});

test("a contract-v3 workflow is restart-required, cannot be resumed, and offers a fresh start", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "restart-required" });
  const panel = await openSidePanelPage(extensionContext);

  await expect(panel.locator("#workflowSummary")).toContainText("Status: restart_required");
  await expect(panel.locator("#workflowContinueBtn")).toBeHidden();
  await expect(panel.locator("#workflowStartBtn")).toBeEnabled();
  await expect(panel.locator("#workflowDeleteBtn")).toBeEnabled();
});

test("a contract-v7 workflow is restart-required instead of being resumed by v9", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "restart-required-v7" });
  const panel = await openSidePanelPage(extensionContext);

  await expect(panel.locator("#workflowSummary")).toContainText("Status: restart_required");
  await expect(panel.locator("#workflowContinueBtn")).toBeHidden();
  await expect(panel.locator("#workflowStartBtn")).toBeEnabled();
  await expect(panel.locator("#workflowDeleteBtn")).toBeEnabled();
});

test("a contract-v8 workflow is restart-required instead of being resumed by v9", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "restart-required-v8" });
  const panel = await openSidePanelPage(extensionContext);

  await expect(panel.locator("#workflowSummary")).toContainText("Status: restart_required");
  await expect(panel.locator("#workflowContinueBtn")).toBeHidden();
  await expect(panel.locator("#workflowStartBtn")).toBeEnabled();
  await expect(panel.locator("#workflowDeleteBtn")).toBeEnabled();
});

test("review message distinguishes missing fields, review items, rules, and ready records", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const messages = await panel.evaluate(() => [
    window.workflowReviewStatusMessage({ reviewReady: false, missing: ["AA", "AB"], unresolved: [], blockingErrors: [] }),
    window.workflowReviewStatusMessage({ reviewReady: false, missing: [], unresolved: [], blockingErrors: [{ fieldId: "W", message: "Rule failed." }] }),
    window.workflowReviewStatusMessage({ reviewReady: true, missing: [], unresolved: ["W"], blockingErrors: [] }),
    window.workflowReviewStatusMessage({ reviewReady: true, missing: [], unresolved: [], blockingErrors: [] })
  ]);

  expect(messages).toEqual([
    { text: "Workflow incomplete: 2 fields have not been collected.", tone: "danger" },
    { text: "Patient requires review: 1 validation rule failed.", tone: "danger" },
    { text: "Patient is ready for review with 1 unresolved field.", tone: "warning" },
    { text: "Patient is ready for review.", tone: "success" }
  ]);
});

test("a restored stopped workflow actually resumes after reload", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "resume" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-a`);
  await target.bringToFront();
  await expect(panel.locator("#workflowContinueBtn")).toHaveText("Resume Run");

  await panel.evaluate(() => document.querySelector("#workflowContinueBtn").click());
  await expect.poll(async () => (await readTestBackendState()).workflowContinueCalls).toBe(1);
  await expect.poll(async () => (await readTestBackendState()).workflowPlanCompleted).toBe(1);
  await expect(panel.locator("#workflowStatus")).toContainText("ready for review");

  await panel.reload();
  await expect(panel.locator("#workflowSummary")).toContainText("Status: active");
  await expect(panel.locator("#workflowSummary")).toContainText("(review)");
});

test("the first-patient checkpoint prevents planning patient two until approval", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "checkpoint" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-a`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "REC-001,2026-01-15\nREC-002,2026-01-16";
    document.querySelector("#workflowStartBtn").click();
  });
  await expect(panel.locator("#workflowSummary")).toContainText("Status: awaiting_first_review");
  await expect(panel.locator("#workflowContinueBtn")).toHaveText("Approve & Continue");
  let state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(1);
  expect(state.workflowRun.records[1].phase).toBe("patient_search");
  expect(state.secondRecordPlannedBeforeApproval).toBe(false);

  await panel.evaluate(() => document.querySelector("#workflowContinueBtn").click());
  await expect.poll(async () => (await readTestBackendState()).workflowPlanCompleted).toBe(2);
  state = await readTestBackendState();
  expect(state.workflowContinueCalls).toBe(1);
  expect(state.workflowRun.records[1].phase).toBe("review");
  expect(state.secondRecordPlannedBeforeApproval).toBe(false);
});

test("stopping while a plan is in flight prevents the late plan from reviving the run", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "race" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-a`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "REC-001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });
  await expect.poll(async () => (await readTestBackendState()).workflowPlanStarted).toBe(1);
  await panel.evaluate(() => document.querySelector("#workflowStopBtn").click());
  await expect.poll(async () => (await readTestBackendState()).workflowStopCalls).toBe(1);
  await expect.poll(async () => (await readTestBackendState()).latePlanRejected).toBe(true);

  const state = await readTestBackendState();
  expect(state.workflowRun.status).toBe("stopped");
  expect(state.workflowPlanCompleted).toBe(0);
  await panel.reload();
  await expect(panel.locator("#workflowSummary")).toContainText("Status: stopped");
});

test("Workflow Mode automatically retries image-only navigation with full-page visual context", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "visual-fallback" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/visual-canvas`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "REC-001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await expect(target.locator("#visual-count")).toHaveText("1");
  await expect.poll(async () => (await readTestBackendState()).workflowVisualPlanCount).toBe(1);
  await expect.poll(async () => (await readTestBackendState()).workflowPlanStarted).toBeGreaterThanOrEqual(3);
  const state = await readTestBackendState();
  expect(state.workflowVisualPlanCount).toBe(1);
  await expect(panel.locator("#workflowStatus")).toContainText("ready for review");
});

test("Workflow Mode verifies URN typing and Find navigation before counting progress", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "deterministic-search" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await target.waitForURL(/\/trakcare\/realistic-patient-list/);
  await expect(target.locator("#urn-type-count")).toHaveText("1");
  await expect(target.locator("#find-click-count")).toHaveText("1");
  await expect.poll(async () => (await readTestBackendState()).workflowPlanCompleted).toBe(3);
  await expect.poll(async () => (await readTestBackendState()).workflowGoalOutcomeCalls).toBe(2);
  await expect(panel.locator("#workflowStatus")).toContainText("ready for review");
});

test("Workflow Mode reports three failed DOM-to-CDP URN attempts with details", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "deterministic-search-noop-type" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search?rejectType=1`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await expect(panel.locator("#workflowStatus")).toContainText("URN value did not apply", { timeout: 10000 });
  await expect(panel.locator("#workflowStatus")).toContainText("Goal: patient_search.enter_urn");
  await expect(panel.locator("#workflowStatus")).toContainText("Action/method: type/cdp");
  await expect(panel.locator("#workflowStatus")).toContainText("Attempt: 3/3");
  const state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(3);
  expect(await target.evaluate(() => sessionStorage.getItem("urnTypeCount"))).toBe("6");
});

test("Workflow Mode skips typing when the queued URN is already present", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "deterministic-search-prefilled" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search?prefill=SYN-1001`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await target.waitForURL(/\/trakcare\/realistic-patient-list/);
  await expect(target.locator("#urn-type-count")).toHaveText("0");
  await expect(target.locator("#find-click-count")).toHaveText("1");
  await expect(panel.locator("#workflowStatus")).toContainText("ready for review");
});

test("Workflow Mode pauses immediately when Patient Search contains another URN", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "deterministic-search-mismatch" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search?prefill=SYN-9999`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await expect(panel.locator("#workflowStatus")).toContainText("URN field contains a different identifier");
  const state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(1);
  expect(await target.evaluate(() => sessionStorage.getItem("urnTypeCount"))).toBeNull();
  expect(await target.evaluate(() => sessionStorage.getItem("findClickCount"))).toBeNull();
});

test("Workflow Mode pauses after three Find clicks that do not open Patient List", async ({ extensionContext }) => {
  test.setTimeout(50000);
  await configureTestBackend({ scenario: "deterministic-search-noop-find" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search?rejectFind=1`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await expect(panel.locator("#workflowStatus")).toContainText("Find did not open Patient List", { timeout: 40000 });
  const state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(4);
  expect(await target.evaluate(() => sessionStorage.getItem("urnTypeCount"))).toBe("1");
  expect(await target.evaluate(() => sessionStorage.getItem("findClickCount"))).toBe("6");
});

test("Workflow Mode stop interrupts Patient List postcondition polling", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "deterministic-search-noop-find" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/realistic-search?rejectFind=1`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });
  await expect.poll(async () => (await readTestBackendState()).workflowPlanCompleted).toBe(2);
  await expect.poll(async () => target.evaluate(() => sessionStorage.getItem("findClickCount"))).toBe("1");

  await panel.locator("#workflowStopBtn").click();

  await expect(panel.locator("#workflowStatus")).toContainText("Workflow stopped", { timeout: 3000 });
  await expect.poll(async () => (await readTestBackendState()).workflowStopCalls).toBe(1);
  expect((await readTestBackendState()).workflowPlanCompleted).toBe(2);
});

test("Workflow Mode opens EPR from the top Episode List row and reaches Active Problems", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "episode-navigation" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/episodes?urn=SYN-1001`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await target.waitForURL(/section=problems/, { timeout: 30000 });
  await expect(target.locator("h2")).toHaveText("Active Problems");
  await expect(panel.locator("#workflowStatus")).toContainText("Patient is ready for review", {
    timeout: 30000
  });
  expect(await target.evaluate(() => sessionStorage.getItem("topEpisodeMenuClicks"))).toBe("1");
  expect(await target.evaluate(() => sessionStorage.getItem("lowerEpisodeMenuClicks"))).toBeNull();
  const state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(3);
  expect(state.workflowGoalOutcomeCalls).toBe(2);
});

test("Workflow Mode routes from ASA through the chart menu and verifies the changed destination", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "chart-menu-navigation" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/chartbook?section=workflow-clearance&urn=SYN-1001&workflowChartMenu=1`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await target.waitForURL(/section=workflow-laboratory/, { timeout: 30000 });
  await expect(target.locator("h2")).toHaveText("Lab Results - All Episodes");
  await expect(panel.locator("#workflowStatus")).toContainText("Patient is ready for review", { timeout: 30000 });
  const clicks = await target.evaluate(() => ({
    back: sessionStorage.getItem("workflowBackClicks"),
    group: sessionStorage.getItem("workflowLabGroupClicks"),
    target: sessionStorage.getItem("workflowLabTargetClicks")
  }));
  expect(clicks).toEqual({ back: "1", group: "1", target: "1" });
  const state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(4);
  expect(state.workflowGoalOutcomeCalls).toBe(0);
  expect(state.workflowVisualPlanCount).toBe(0);
});

test("Workflow Mode pauses without trying another episode when the top-row menu is unavailable", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "episode-navigation-menu-missing" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/episodes?urn=SYN-1001`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await expect(panel.locator("#workflowStatus")).toContainText(
    "action menu for the top displayed episode was not observable",
    { timeout: 10000 }
  );
  await expect(panel.locator("#workflowStatus")).toContainText("Attempt: 1/1");
  expect(await target.evaluate(() => sessionStorage.getItem("topEpisodeMenuClicks"))).toBeNull();
  expect(await target.evaluate(() => sessionStorage.getItem("lowerEpisodeMenuClicks"))).toBeNull();
  const state = await readTestBackendState();
  expect(state.workflowPlanCompleted).toBe(1);
  expect(state.workflowGoalOutcomeCalls).toBe(1);
});

test("Workflow Mode traverses both Active Problems pages before routing to Operative Forms", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "active-problems-traversal" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/chartbook?section=problems&urn=SYN-1001`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await target.waitForURL(/section=operative-forms/, { timeout: 30000 });
  await expect(target.locator("h2")).toHaveText("Operative Forms");
  await expect(panel.locator("#workflowStatus")).toContainText("ready for review", { timeout: 30000 });

  const counts = await target.evaluate(() => ({
    activeProblemsNextClicks: sessionStorage.getItem("activeProblemsNextClicks"),
    patientHistoryNextClicks: sessionStorage.getItem("patientHistoryNextClicks"),
    clinicalAssessmentClicks: sessionStorage.getItem("clinicalAssessmentClicks"),
    operativeFormsClicks: sessionStorage.getItem("operativeFormsClicks")
  }));
  expect(counts.activeProblemsNextClicks).toBe("1");
  expect(counts.patientHistoryNextClicks).toBe("0");
  expect(counts.clinicalAssessmentClicks).toBe("0");
  expect(counts.operativeFormsClicks).toBe("1");

  const state = await readTestBackendState();
  expect(state.activeProblemsEvidence).toEqual(["Diabetes mellitus", "Ischemic heart disease", "Hypertension"]);
  expect(state.activeProblemsEvidencePersistedBeforeNext).toBe(true);
  expect(state.activeProblemsFinalPageObserved).toBe(true);
  expect(state.activeProblemsFinalPageHadExactNext).toBe(false);
  expect(state.providerDoneIgnoredOnActiveProblemsPageOne).toBe(true);
});

test("Workflow Mode waits for the delayed Operative Forms submenu without clicking Operations twice", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "active-problems-traversal" });
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/trakcare/chartbook?section=problems&urn=SYN-1001&activeProblemsVariant=delayed-operations`);
  await target.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
    document.querySelector("#workflowStartBtn").click();
  });

  await target.waitForURL(/section=operative-forms/, { timeout: 30000 });
  expect(await target.evaluate(() => sessionStorage.getItem("operationsMenuClicks"))).toBe("1");
  const state = await readTestBackendState();
  expect(state.workflowPlanContextModes[2]).toBe("full");
});

test("Workflow Mode waits ten seconds after EPR and never repeats an expanded Operations click", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const policy = await panel.evaluate(() => {
    const epr = { kind: "page_matches_contract", contractId: "active_problems" };
    const operations = { kind: "trakcare_operative_forms_control_observed" };
    return {
      eprDelayMs: window.workflowPostActionDelayMs(epr),
      ordinaryDelayMs: window.workflowPostActionDelayMs({ kind: "observation_changed" }),
      operationsCdpFallback: window.workflowPostconditionAllowsCdpFallback(operations),
      operationsTimeoutReason: window.workflowPostconditionTimeoutReason(
        operations,
        "trakcare_operative_forms_not_observed"
      ),
      forceFullAfterEpr: window.workflowPostconditionRequiresFreshContext(epr),
      forceFullAfterOperations: window.workflowPostconditionRequiresFreshContext(operations),
      persistVerifiedOperationsExpansion: window.workflowOutcomeRequiresPersistence(
        {
          completesGoal: false,
          postcondition: operations
        },
        { status: "verified" }
      )
    };
  });

  expect(policy).toEqual({
    eprDelayMs: 10000,
    ordinaryDelayMs: 500,
    operationsCdpFallback: false,
    operationsTimeoutReason: "trakcare_operative_forms_submenu_load_timeout",
    forceFullAfterEpr: true,
    forceFullAfterOperations: true,
    persistVerifiedOperationsExpansion: true
  });
});

test("Workflow Mode preserves a late Active Problems Next control when shrinking context", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(() => {
    const elements = Array.from({ length: 44 }, (_, index) => ({
      frameId: 0,
      selector: `#control-${index}`,
      ariaLabel: `Operations Has Data. Press Enter to Expand Sub Menus`
    }));
    elements[43] = {
      frameId: 0,
      selector: "#PAProblem_List_0-misc-nextPage",
      ariaLabel: "Active Problems Next Page"
    };

    const shrunk = window.shrinkWorkflowSnapshot({
      title: "Active Problems",
      elements,
      chunks: [],
      formValues: []
    });
    return {
      elementCount: shrunk.elements.length,
      selectors: shrunk.elements.map(element => element.selector)
    };
  });

  expect(result.elementCount).toBe(40);
  expect(result.selectors).toContain("#PAProblem_List_0-misc-nextPage");
});

for (const { scenario, variant, diagnostic, nextClicks } of [
  {
    scenario: "active-problems-unchanged",
    variant: "unchanged",
    diagnostic: "Active Problems did not advance to a different page",
    nextClicks: "2"
  },
  {
    scenario: "active-problems-duplicate-next",
    variant: "duplicate-next",
    diagnostic: "Active Problems pagination could not be uniquely scoped",
    nextClicks: "0"
  },
  {
    scenario: "active-problems-operations-missing",
    variant: "operations-missing",
    diagnostic: "Operations expanded, but Operative Forms did not finish loading within 10 seconds",
    nextClicks: "1"
  }
]) {
  test(`Workflow Mode fails closed when Active Problems traversal is unsafe (${scenario})`, async ({ extensionContext }) => {
    await configureTestBackend({ scenario });
    const target = await extensionContext.newPage();
    const panel = await openSidePanelPage(extensionContext);
    await target.goto(`${fixtureOrigin}/trakcare/chartbook?section=problems&urn=SYN-1001&activeProblemsVariant=${variant}`);
    await target.bringToFront();

    await panel.evaluate(() => {
      document.querySelector("#workflowQueue").value = "SYN-1001,2026-01-15";
      document.querySelector("#workflowStartBtn").click();
    });

    await expect(panel.locator("#workflowStatus")).toContainText(diagnostic, { timeout: 30000 });
    expect(await target.evaluate(() => sessionStorage.getItem("activeProblemsNextClicks"))).toBe(nextClicks);
    await target.waitForTimeout(750);
    expect(await target.evaluate(() => sessionStorage.getItem("activeProblemsNextClicks"))).toBe(nextClicks);
    expect(await target.evaluate(() => sessionStorage.getItem("patientHistoryNextClicks"))).toBe("0");
    expect(await target.evaluate(() => sessionStorage.getItem("clinicalAssessmentClicks"))).toBe("0");
    expect(await target.evaluate(() => sessionStorage.getItem("operativeFormsClicks"))).toBe("0");
    expect((await readTestBackendState()).workflowGoalOutcomeCalls).toBe(1);
  });
}


test("Workflow Mode accepts deterministic field-only progress", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const results = await panel.evaluate(() => ({
    asaObservation: window.deterministicStepNeedsPause({
      planningMode: "deterministic",
      action: null,
      fieldsUpdated: ["Y"],
      allowVisualFallback: false
    }),
    blockedObservation: window.deterministicStepNeedsPause({
      planningMode: "deterministic",
      action: null,
      fieldsUpdated: [],
      allowVisualFallback: false
    })
  }));

  expect(results.asaObservation).toBe(false);
  expect(results.blockedObservation).toBe(true);
});

test("Workflow Mode verifies URN postconditions within the planned shadow root", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const results = await panel.evaluate(() => {
    const postcondition = {
      kind: "field_value_equals_queued_urn",
      frameId: 0,
      selector: "#urn",
      shadowPath: ["#patient-search-host"]
    };
    const record = { mrn: "SYN-1001" };
    const otherRootOnly = {
      formValues: [{
        frameId: 0,
        selector: "#urn",
        shadowPath: ["#other-host"],
        value: "SYN-1001"
      }]
    };
    const plannedRoot = {
      formValues: [
        ...otherRootOnly.formValues,
        {
          frameId: 0,
          selector: "#urn",
          shadowPath: ["#patient-search-host"],
          value: "SYN-1001"
        }
      ]
    };
    return {
      otherRoot: window.evaluateWorkflowPostcondition(postcondition, otherRootOnly, record),
      plannedRoot: window.evaluateWorkflowPostcondition(postcondition, plannedRoot, record)
    };
  });

  expect(results.otherRoot.ok).toBe(false);
  expect(results.plannedRoot.ok).toBe(true);
});

test("Workflow Mode verifies the EPR menu and Active Problems destination semantically", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const results = await panel.evaluate(() => ({
    missingEpr: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_epr_menu_observed" },
      { title: "Episode List", elements: [] },
      {}
    ),
    disabledEpr: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_epr_menu_observed", frameId: 0 },
      {
        title: "Episode List",
        elements: [{
          tag: "a",
          role: "menuitem",
          text: "EPR Link. Menu item in Main Menu.",
          disabled: true
        }]
      },
      {}
    ),
    enabledEpr: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_epr_menu_observed", frameId: 0 },
      {
        title: "Episode List",
        elements: [{
          tag: "a",
          role: "menuitem",
          ariaLabel: "EPR Link. Menu item in Main Menu.",
          disabled: false
        }]
      },
      {}
    ),
    otherFrameEpr: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_epr_menu_observed", frameId: 4 },
      {
        title: "Episode List",
        elements: [{
          frameId: 5,
          tag: "a",
          role: "menuitem",
          ariaLabel: "EPR Link. Menu item in Main Menu.",
          disabled: false
        }]
      },
      {}
    ),
    wrongDestination: window.evaluateWorkflowPostcondition(
      {
        kind: "page_matches_contract",
        contractId: "active_problems",
        failureReasonCode: "trakcare_active_problems_not_opened"
      },
      { title: "Episode List", elements: [] },
      {}
    ),
    activeProblems: window.evaluateWorkflowPostcondition(
      {
        kind: "page_matches_contract",
        contractId: "active_problems",
        failureReasonCode: "trakcare_active_problems_not_opened"
      },
      { title: "Active Problems", elements: [] },
      {}
    )
  }));

  expect(results.missingEpr).toEqual({
    ok: false,
    reasonCode: "trakcare_top_episode_menu_not_opened"
  });
  expect(results.disabledEpr).toEqual({
    ok: false,
    reasonCode: "trakcare_top_episode_epr_disabled"
  });
  expect(results.enabledEpr.ok).toBe(true);
  expect(results.otherFrameEpr).toEqual({
    ok: false,
    reasonCode: "trakcare_top_episode_menu_not_opened"
  });
  expect(results.wrongDestination).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_not_opened"
  });
  expect(results.activeProblems.ok).toBe(true);
});

test("Workflow Mode verifies semantic frame-scoped Operative Forms routing postconditions", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const results = await panel.evaluate(() => ({
    missingOperativeForms: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_operative_forms_control_observed", frameId: 4 },
      { title: "Patient Summary", elements: [] },
      {}
    ),
    wrongFrameOperativeForms: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_operative_forms_control_observed", frameId: 4 },
      {
        title: "Patient Summary",
        elements: [{
          frameId: 5,
          tag: "a",
          role: "treeitem",
          ariaLabel: "Operative Forms Has Data Loading",
          visible: true,
          enabled: true,
          disabled: false
        }]
      },
      {}
    ),
    duplicateOperativeForms: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_operative_forms_control_observed", frameId: 4 },
      {
        title: "Patient Summary",
        elements: [
          {
            frameId: 4,
            tag: "a",
            role: "treeitem",
            ariaLabel: "Operative Forms Has Data Loading",
            visible: true,
            enabled: true,
            disabled: false
          },
          {
            frameId: 9,
            tag: "a",
            role: "treeitem",
            ariaLabel: "Operative Forms Has Data Loading",
            visible: true,
            enabled: true,
            disabled: false
          }
        ]
      },
      {}
    ),
    observedOperativeForms: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_operative_forms_control_observed", frameId: 4 },
      {
        title: "Patient Summary",
        elements: [{
          frameId: 4,
          tag: "a",
          role: "treeitem",
          ariaLabel: "Operative Forms Has Data Loading",
          visible: true,
          enabled: true,
          disabled: false
        }]
      },
      {}
    ),
    readyOperativeForms: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_operative_forms_control_observed", frameId: 4 },
      {
        title: "Current Operation",
        elements: [{
          frameId: 4,
          tag: "div",
          role: "button",
          ariaLabel: "Operative Forms Has Data",
          visible: true,
          enabled: true,
          disabled: false
        }]
      },
      {}
    ),
    selectedOperativeForms: window.evaluateWorkflowPostcondition(
      { kind: "trakcare_operative_forms_control_observed", frameId: 4 },
      {
        title: "Operative Forms [All]",
        elements: [{
          frameId: 4,
          tag: "div",
          role: "button",
          ariaLabel: "Operative Forms Selected Has Data",
          visible: true,
          enabled: true,
          disabled: false
        }]
      },
      {}
    ),
    wrongOperativeFormsDestination: window.evaluateWorkflowPostcondition(
      {
        kind: "page_matches_contract",
        contractId: "operative_forms",
        failureReasonCode: "trakcare_operative_forms_not_observed"
      },
      { title: "Patient Summary", elements: [] },
      {}
    ),
    operativeFormsDestination: window.evaluateWorkflowPostcondition(
      {
        kind: "page_matches_contract",
        contractId: "operative_forms",
        failureReasonCode: "trakcare_operative_forms_not_observed"
      },
      { title: "Operative Forms", elements: [] },
      {}
    )
  }));

  expect(results.missingOperativeForms).toEqual({
    ok: false,
    reasonCode: "trakcare_operative_forms_not_observed"
  });
  expect(results.wrongFrameOperativeForms).toEqual({
    ok: false,
    reasonCode: "trakcare_operative_forms_not_observed"
  });
  expect(results.duplicateOperativeForms).toEqual({
    ok: false,
    reasonCode: "trakcare_operative_forms_not_observed"
  });
  expect(results.observedOperativeForms).toEqual({ ok: true, reasonCode: "" });
  expect(results.readyOperativeForms).toEqual({ ok: true, reasonCode: "" });
  expect(results.selectedOperativeForms).toEqual({ ok: true, reasonCode: "" });
  expect(results.wrongOperativeFormsDestination).toEqual({
    ok: false,
    reasonCode: "trakcare_operative_forms_not_observed"
  });
  expect(results.operativeFormsDestination).toEqual({ ok: true, reasonCode: "" });
});

test("Workflow Mode requires deterministic chart-menu controls and a fresh structural destination", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const results = await panel.evaluate(() => {
    const source = {
      url: "https://fixture.invalid/anaesthesia-clearance",
      title: "Anaesthesia Clearance",
      text: "ASA Classification",
      chunks: [{ chunkId: "clearance", heading: "Anaesthesia Clearance", text: "ASA Classification" }],
      elements: []
    };
    const group = {
      ...source,
      elements: [{
        tag: "a",
        role: "treeitem",
        ariaLabel: "Laboratory Has Data. Press Enter to Expand Sub Menus",
        visible: true,
        enabled: true,
        disabled: false
      }]
    };
    const duplicateGroup = {
      ...group,
      elements: [
        ...group.elements,
        { ...group.elements[0], selector: "#laboratory-copy" }
      ]
    };
    const submenu = {
      ...group,
      elements: [{
        ...group.elements[0],
        ariaLabel: "Laboratory Has Data. Press Enter to Collapse Sub Menus"
      }, {
        tag: "a",
        role: "treeitem",
        ariaLabel: "Lab Results - All Episodes Has Data",
        visible: true,
        enabled: true,
        disabled: false
      }]
    };
    const duplicateTarget = {
      ...submenu,
      elements: [
        ...submenu.elements,
        { ...submenu.elements[1], selector: "#lab-results-copy" }
      ]
    };
    const destination = {
      url: "https://fixture.invalid/laboratory-results",
      title: "Laboratory Results",
      text: "",
      chunks: [{ chunkId: "results", heading: "Laboratory Results", text: "Specimen results" }],
      elements: []
    };
    const postcondition = {
      kind: "trakcare_chart_menu_destination_observed",
      destinationContracts: ["laboratory_results"],
      titleTerms: [["Laboratory Results"]],
      previousFingerprint: window.workflowObservationFingerprint(source),
      failureReasonCode: "trakcare_chart_menu_destination_not_observed"
    };
    return {
      missingGroup: window.evaluateWorkflowPostcondition(
        { kind: "trakcare_chart_menu_group_observed", group: "laboratory" },
        source,
        {}
      ),
      duplicateGroup: window.evaluateWorkflowPostcondition(
        { kind: "trakcare_chart_menu_group_observed", group: "laboratory" },
        duplicateGroup,
        {}
      ),
      observedGroup: window.evaluateWorkflowPostcondition(
        { kind: "trakcare_chart_menu_group_observed", group: "laboratory" },
        group,
        {}
      ),
      missingTarget: window.evaluateWorkflowPostcondition(
        { kind: "trakcare_chart_submenu_observed", group: "laboratory", target: "lab results - all episode" },
        group,
        {}
      ),
      observedSubmenu: window.evaluateWorkflowPostcondition(
        { kind: "trakcare_chart_submenu_observed", group: "laboratory", target: "lab results - all episode" },
        submenu,
        {}
      ),
      duplicateTarget: window.evaluateWorkflowPostcondition(
        { kind: "trakcare_chart_submenu_observed", group: "laboratory", target: "lab results - all episode" },
        duplicateTarget,
        {}
      ),
      unchangedDestination: window.evaluateWorkflowPostcondition(postcondition, source, {}),
      changedWrongDestination: window.evaluateWorkflowPostcondition(postcondition, {
        ...destination,
        title: "Patient Summary",
        chunks: [{ chunkId: "summary", heading: "Patient Summary", text: "Laboratory Results" }]
      }, {}),
      destination: window.evaluateWorkflowPostcondition(postcondition, destination, {}),
      groupCdpFallback: window.workflowPostconditionAllowsCdpFallback({ kind: "trakcare_chart_menu_group_observed" }),
      submenuCdpFallback: window.workflowPostconditionAllowsCdpFallback({ kind: "trakcare_chart_submenu_observed" }),
      destinationCdpFallback: window.workflowPostconditionAllowsCdpFallback(postcondition),
      submenuTimeoutReason: window.workflowPostconditionTimeoutReason(
        { kind: "trakcare_chart_submenu_observed" },
        "workflow_destination_not_opened"
      ),
      destinationNeedsFreshContext: window.workflowPostconditionRequiresFreshContext(postcondition)
    };
  });

  expect(results.missingGroup).toEqual({
    ok: false,
    reasonCode: "trakcare_chart_menu_group_not_observed"
  });
  expect(results.duplicateGroup).toEqual({
    ok: false,
    reasonCode: "trakcare_chart_menu_group_unscoped"
  });
  expect(results.observedGroup).toEqual({ ok: true, reasonCode: "" });
  expect(results.missingTarget).toEqual({
    ok: false,
    reasonCode: "trakcare_chart_menu_target_not_observed"
  });
  expect(results.observedSubmenu).toEqual({ ok: true, reasonCode: "" });
  expect(results.duplicateTarget).toEqual({
    ok: false,
    reasonCode: "trakcare_chart_menu_target_unscoped"
  });
  expect(results.unchangedDestination).toEqual({
    ok: false,
    reasonCode: "trakcare_chart_menu_destination_not_observed"
  });
  expect(results.changedWrongDestination).toEqual({
    ok: false,
    reasonCode: "trakcare_chart_menu_destination_not_observed"
  });
  expect(results.destination).toEqual({ ok: true, reasonCode: "" });
  expect(results.groupCdpFallback).toBe(false);
  expect(results.submenuCdpFallback).toBe(false);
  expect(results.destinationCdpFallback).toBe(false);
  expect(results.submenuTimeoutReason).toBe("trakcare_chart_menu_load_timeout");
  expect(results.destinationNeedsFreshContext).toBe(true);
});

test("Active Problems page advancement requires a scoped structural change", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const results = await panel.evaluate(() => {
    const postcondition = {
      kind: "active_problems_page_advanced",
      previousSignature: "79165b13",
      frameId: 4
    };
    const pageOne = {
      title: "Active Problems",
      text: "Active Problems",
      frames: [{ frameId: 4 }],
      chunks: [{ frameId: 4, chunkId: "active-problems", heading: "Active Problems", text: "Diabetes mellitus" }],
      elements: [
        {
          frameId: 4,
          tag: "button",
          role: "button",
          ariaLabel: "active problems previous page",
          selector: "#generated-previous",
          disabled: true
        },
        {
          frameId: 4,
          tag: "button",
          role: "button",
          ariaLabel: "active problems next page",
          selector: "#generated-next",
          disabled: false
        }
      ]
    };
    const pageTwo = {
      ...pageOne,
      chunks: [{ frameId: 4, chunkId: "active-problems", heading: "Active Problems", text: "Hypertension" }]
    };
    const cycleRecord = {
      goalState: {
        goals: [{
          id: "comorbidities.active_problems",
          exploration: {
            activeProblems: {
              visitedSignatures: ["79165b13", "406c9da9"]
            }
          }
        }]
      }
    };
    return {
      advanced: window.evaluateWorkflowPostcondition(postcondition, pageTwo, {}),
      terminalPageAdvanced: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageTwo,
        elements: [pageOne.elements[0]]
      }, {}),
      otherPanelChanged: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageOne,
        text: "Active Problems\nAnother panel refreshed"
      }, {}),
      foreignFrameChanged: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageOne,
        chunks: [...pageOne.chunks, {
          frameId: 5,
          chunkId: "foreign-panel",
          heading: "Active Problems",
          text: "Foreign frame refreshed"
        }]
      }, {}),
      sameFramePanelChanged: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageOne,
        chunks: [...pageOne.chunks, {
          frameId: 4,
          chunkId: "patient-history",
          heading: "Patient History",
          text: "Patient History refreshed"
        }],
        elements: [...pageOne.elements, {
          frameId: 4,
          tag: "button",
          role: "button",
          ariaLabel: "patient history next page",
          selector: "#PAPatMas_ListHistory_0-misc-nextPage",
          disabled: false
        }]
      }, {}),
      terminalWithoutPaginator: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageOne,
        elements: []
      }, {}),
      unobserved: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageOne,
        title: "Episode List",
        text: "Episode List"
      }, {}),
      unscoped: window.evaluateWorkflowPostcondition(postcondition, {
        ...pageOne,
        frames: [{ frameId: 4 }, { frameId: 5 }],
        elements: [...pageOne.elements, {
          frameId: 5,
          tag: "button",
          role: "button",
          ariaLabel: "active problems next page",
          disabled: false
        }]
      }, {}),
      unchanged: window.evaluateWorkflowPostcondition(postcondition, pageOne, {}),
      cycle: window.evaluateWorkflowPostcondition(postcondition, pageTwo, cycleRecord)
    };
  });

  expect(results.advanced).toEqual({ ok: true, reasonCode: "" });
  expect(results.terminalPageAdvanced).toEqual({ ok: true, reasonCode: "" });
  expect(results.otherPanelChanged).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_page_unchanged"
  });
  expect(results.foreignFrameChanged).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_page_unchanged"
  });
  expect(results.sameFramePanelChanged).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_page_unchanged"
  });
  expect(results.terminalWithoutPaginator).toEqual({ ok: true, reasonCode: "" });
  expect(results.unobserved).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_not_observed"
  });
  expect(results.unscoped).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_paginator_unscoped"
  });
  expect(results.unchanged).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_page_unchanged"
  });
  expect(results.cycle).toEqual({
    ok: false,
    reasonCode: "trakcare_active_problems_pagination_cycle"
  });
});
