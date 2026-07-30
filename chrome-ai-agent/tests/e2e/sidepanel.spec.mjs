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

test("a stopped workflow run is restored after the side panel reloads", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "restore-stopped" });
  const panel = await openSidePanelPage(extensionContext);
  await expect(panel.locator("#workflowStatus")).toContainText("Restored local workflow run run-redacted-001");
  await expect(panel.locator("#workflowSummary")).toContainText("Status: stopped");
  await expect(panel.locator("#workflowContinueBtn")).toHaveText("Resume Run");

  await panel.reload();
  await expect(panel.locator("#workflowStatus")).toContainText("Restored local workflow run run-redacted-001");
  await expect(panel.locator("#workflowSummary")).toContainText("Current: record-redacted-001 (laboratory)");
});

test("a restart-required workflow cannot be resumed and offers a fresh start", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "restart-required" });
  const panel = await openSidePanelPage(extensionContext);

  await expect(panel.locator("#workflowSummary")).toContainText("Status: restart_required");
  await expect(panel.locator("#workflowContinueBtn")).toBeHidden();
  await expect(panel.locator("#workflowStartBtn")).toBeEnabled();
  await expect(panel.locator("#workflowDeleteBtn")).toBeEnabled();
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
