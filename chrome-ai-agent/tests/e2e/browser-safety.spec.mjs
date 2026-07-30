import {
  actionFor,
  configureTestBackend,
  expect,
  fixtureOrigin,
  observeActivePage,
  openSidePanelPage,
  readTestBackendState,
  sendExtensionMessage,
  test
} from "./fixtures.mjs";

test("selector-backed CDP fallback produces trusted typing and clicking", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/cdp-input-required`);
  await target.bringToFront();

  let observed = await observeActivePage(panel, "cdp-trusted-input");
  const typeAction = actionFor(observed, "#cdp-urn", "type", { text: "SYN-1001" });
  const ordinaryType = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    collection: true,
    action: typeAction
  });
  expect(ordinaryType.error, ordinaryType.error).toBeFalsy();
  await expect(target.locator("#cdp-urn")).toHaveValue("");

  const blockedWorkflowType = await sendExtensionMessage(panel, {
    type: "RUN_CDP_TARGET_ACTION",
    action: { ...typeAction, workflowMode: true }
  });
  expect(blockedWorkflowType.error).toContain("unclassified Workflow Mode typing");
  await expect(target.locator("#cdp-urn")).toHaveValue("");

  const mismatchedWorkflowType = await sendExtensionMessage(panel, {
    type: "RUN_CDP_TARGET_ACTION",
    action: { ...typeAction, workflowMode: true, typingPurpose: "search_filter" }
  });
  expect(mismatchedWorkflowType.error).toContain("approved workflow search/filter policy");
  await expect(target.locator("#cdp-urn")).toHaveValue("");

  const trustedType = await sendExtensionMessage(panel, {
    type: "RUN_CDP_TARGET_ACTION",
    action: typeAction
  });
  expect(trustedType.error, trustedType.error).toBeFalsy();
  await expect(target.locator("#cdp-urn")).toHaveValue("SYN-1001");

  observed = await observeActivePage(panel, "cdp-trusted-click");
  const clickAction = actionFor(observed, "#cdp-find");
  const trustedClick = await sendExtensionMessage(panel, {
    type: "RUN_CDP_TARGET_ACTION",
    action: clickAction
  });
  expect(trustedClick.error, trustedClick.error).toBeFalsy();
  await expect(target.locator("#cdp-state")).toHaveText("found");
});

test("visual typing targets a fresh editable top-document field", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/cdp-input-required`);
  await target.bringToFront();
  const observed = await observeActivePage(panel, "visual-type-test");
  const captured = await sendExtensionMessage(panel, {
    type: "GET_WORKFLOW_VISUAL_CONTEXT",
    taskId: "visual-type-test",
    target: observed.page.target
  });
  const point = await target.locator("#cdp-urn").evaluate(input => {
    const bounds = input.getBoundingClientRect();
    return {
      x: bounds.left + window.scrollX + bounds.width / 2,
      y: bounds.top + window.scrollY + bounds.height / 2
    };
  });
  const result = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    collection: true,
    action: {
      type: "visualType",
      captureId: captured.visualContext.captureId,
      coordinateSpace: "document-css-px",
      x: point.x,
      y: point.y,
      text: "SYN-1001",
      description: "Patient Episode Search URN field",
      target: captured.target,
      taskId: "visual-type-test"
    }
  });
  expect(result.error, result.error).toBeFalsy();
  await expect(target.locator("#cdp-urn")).toHaveValue("SYN-1001");
});

test("the delayed model response stays bound to the tab observed before the user switches tabs", async ({ extensionContext }) => {
  await configureTestBackend({ scenario: "none", agentDelayMs: 400 });
  const pageA = await extensionContext.newPage();
  const pageB = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await pageA.goto(`${fixtureOrigin}/page-a`);
  await pageB.goto(`${fixtureOrigin}/page-b`);
  await pageA.bringToFront();

  await panel.evaluate(() => {
    document.querySelector("#task").value = "Run the safe fixture action after planning";
    document.querySelector("#askBtn").click();
  });
  await expect.poll(async () => (await readTestBackendState()).agentRequestStarted).toBe(1);
  await pageB.bringToFront();

  await expect(panel.locator("#runBatchBtn")).toBeVisible();
  await panel.evaluate(() => document.querySelector("#runBatchBtn").click());
  await expect(pageA.locator("#count")).toHaveText("1");
  await expect(pageB.locator("#count")).toHaveText("0");
});

test("a planned action remains bound to the observed tab after the user switches tabs", async ({ extensionContext }) => {
  const pageA = await extensionContext.newPage();
  const pageB = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await pageA.goto(`${fixtureOrigin}/page-a`);
  await pageB.goto(`${fixtureOrigin}/page-b`);

  await pageA.bringToFront();
  const observed = await observeActivePage(panel, "tab-lock-test");
  const action = actionFor(observed, "#do-action");

  await pageB.bringToFront();
  const result = await sendExtensionMessage(panel, { type: "RUN_PAGE_ACTION", action });

  expect(result.error).toBeFalsy();
  await expect(pageA.locator("#count")).toHaveText("1");
  await expect(pageB.locator("#count")).toHaveText("0");
});

test("a navigation commit invalidates an action planned against the previous document", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/reload`);
  await target.bringToFront();
  const observed = await observeActivePage(panel, "stale-document-test");
  const action = actionFor(observed, "#do-action");

  await target.reload();
  const result = await sendExtensionMessage(panel, { type: "RUN_PAGE_ACTION", action });

  expect(result.error).toMatch(/document changed|stale/i);
  await expect(target.locator("#count")).toHaveText("0");
});

test("password typing and collection-mode write controls are blocked", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/safety`);
  await target.bringToFront();
  const observed = await observeActivePage(panel, "safety-test");

  const passwordResult = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    action: actionFor(observed, "#account-password", "type", { text: "never-store-this" })
  });
  expect(passwordResult.error).toMatch(/blocked typing|password|sensitive/i);
  await expect(target.locator("#account-password")).toHaveValue("");

  const saveResult = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    collection: true,
    action: actionFor(observed, "#save-record")
  });
  expect(saveResult.error).toMatch(/blocked high-risk or write-like/i);
  await expect(target.locator("#saved")).toHaveText("not saved");
});

test("full-page visual fallback captures ordered tiles and safely previews a canvas click", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/visual-canvas`);
  await target.bringToFront();
  const observed = await observeActivePage(panel, "visual-fallback-test");

  const captured = await sendExtensionMessage(panel, {
    type: "GET_WORKFLOW_VISUAL_CONTEXT",
    taskId: "visual-fallback-test",
    target: observed.page.target
  });
  expect(captured.error).toBeFalsy();
  expect(captured.visualContext.coordinateSpace).toBe("document-css-px");
  expect(captured.visualContext.contentHeight).toBeGreaterThan(4096);
  expect(captured.visualContext.tiles.length).toBeGreaterThan(1);
  expect(captured.visualContext.tiles.map(tile => tile.index)).toEqual(
    captured.visualContext.tiles.map((_, index) => index)
  );

  const point = await target.locator("#visual-control").evaluate(canvas => {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: bounds.left + window.scrollX + (bounds.width / 2),
      y: bounds.top + window.scrollY + (bounds.height / 2)
    };
  });
  const action = {
    type: "visualClick",
    captureId: "visual-rehydrated-test",
    coordinateSpace: "document-css-px",
    x: point.x,
    y: point.y,
    description: "Open the safe canvas section",
    target: captured.target,
    taskId: "visual-fallback-test",
    visualReference: {
      captureId: "visual-rehydrated-test",
      url: captured.visualContext.url,
      documentId: captured.visualContext.documentId,
      capturedAt: captured.visualContext.capturedAt,
      contentWidth: captured.visualContext.contentWidth,
      contentHeight: captured.visualContext.contentHeight,
      deviceScaleFactor: captured.visualContext.deviceScaleFactor,
      patchVector: Array(256).fill(88)
    }
  };

  const preview = await sendExtensionMessage(panel, { type: "PREVIEW_PAGE_ACTION", action });
  expect(preview.error).toBeFalsy();
  await expect(target.locator("#visual-count")).toHaveText("0");

  const executed = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    collection: true,
    action
  });
  expect(executed.error).toBeFalsy();
  await expect(target.locator("#visual-count")).toHaveText("1");

  await target.locator("#visual-control").evaluate(canvas => {
    const context = canvas.getContext("2d");
    context.fillStyle = "#000";
    context.fillRect(0, 0, canvas.width, canvas.height);
  });
  const changed = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    collection: true,
    action
  });
  expect(changed.error).toMatch(/target region changed/i);
  await expect(target.locator("#visual-count")).toHaveText("1");

  await target.locator("#visual-control").evaluate(canvas => {
    const context = canvas.getContext("2d");
    context.fillStyle = "#1769aa";
    context.fillRect(0, 0, canvas.width, canvas.height);
  });
  const blocked = await sendExtensionMessage(panel, {
    type: "RUN_PAGE_ACTION",
    collection: true,
    action: { ...action, description: "Save changes" }
  });
  expect(blocked.error).toMatch(/sensitive|write-like|destructive/i);
  await expect(target.locator("#visual-count")).toHaveText("1");
});
