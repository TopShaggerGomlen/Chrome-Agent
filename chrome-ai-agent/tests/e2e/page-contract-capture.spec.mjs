import {
  expect,
  fixtureOrigin,
  openSidePanelPage,
  sendExtensionMessage,
  test
} from "./fixtures.mjs";

async function readTopFrameContract(panel, maxElements = 100000) {
  return panel.evaluate(limit => new Promise(resolve => {
    chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
      chrome.tabs.sendMessage(tabs[0].id, {
        type: "GET_PAGE_CONTRACT_FRAME",
        options: { maxElements: limit, captureId: "capture-test" }
      }, { frameId: 0 }, response => {
        if (chrome.runtime.lastError) {
          resolve({ error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response);
      });
    });
  }), maxElements);
}

test("frame contract preserves navigation structure and excludes values and clinical text", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex?urn=SYN-999999#patient`);
  await target.bringToFront();

  const result = await readTopFrameContract(panel);

  expect(result.url).toEqual({
    origin: fixtureOrigin,
    path: "/page-contract/complex"
  });
  expect(result.headings[0].text).toBe("Patient Episode Search");
  expect(result.tableHeaders.map(item => item.text)).toEqual(["Date", "Result"]);
  expect(result.elements).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: "URN", name: "URNLookup", inputType: "text" }),
    expect.objectContaining({
      tag: "input",
      inputType: "button",
      name: "FindAction",
      accessibleName: "Find"
    })
  ]));

  const serialized = JSON.stringify(result);
  expect(serialized).not.toContain("SYN-999999");
  expect(serialized).not.toContain("Synthetic clinical result");
  expect(serialized).not.toContain("synthetic diagnosis");
  expect(serialized).not.toContain("secret-password");
  expect(serialized).not.toContain("synthetic-secret");
  expect(serialized).not.toContain("\"value\"");
  expect(serialized).not.toContain("?urn=");
});

test("frame contract captures control state, scrollable regions, and open shadow controls", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/child`);
  await target.bringToFront();

  const result = await readTopFrameContract(panel);

  expect(result.elements).toEqual(expect.arrayContaining([
    expect.objectContaining({ role: "tab", accessibleName: "Laboratory", selected: true }),
    expect.objectContaining({ id: "nested-action", enabled: false }),
    expect.objectContaining({ id: "selected-flag", checked: true }),
    expect.objectContaining({ id: "readonly-field", readonly: true }),
    expect.objectContaining({
      id: "shadow-action",
      accessibleName: "Shadow action",
      shadowPath: ["#shadow-host"]
    })
  ]));
  expect(result.scrollableRegions).toEqual(expect.arrayContaining([
    expect.objectContaining({ selector: "#scroll-pane", vertical: true })
  ]));
  expect(result.dialogs).toEqual(expect.arrayContaining([
    expect.objectContaining({ accessibleName: "Synthetic review", open: true })
  ]));
  expect(JSON.stringify(result)).not.toContain("SYN-CHILD-SECRET");
});

test("frame contract reports exact truncation without exceeding its element budget", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();

  const result = await readTopFrameContract(panel, 1);

  expect(result.elements).toHaveLength(1);
  expect(result.truncation.elementLimitReached).toBe(true);
  expect(result.truncation.discovered).toBeGreaterThan(1);
  expect(result.truncation.retained).toBe(1);
  expect(result.truncation.omitted).toBe(result.truncation.discovered - 1);
});

test("capture coordinator enumerates nested frames and returns each contract incrementally", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();

  const begun = await sendExtensionMessage(panel, {
    type: "BEGIN_PAGE_CONTRACT_CAPTURE",
    requestedLabel: "patient-search"
  });
  expect(begun.error).toBeFalsy();
  expect(begun.frames).toHaveLength(2);
  expect(begun.frameCoverage).toEqual({
    discovered: 2,
    retained: 2,
    omitted: 0
  });
  expect(begun.limits).toMatchObject({ maxFrames: 1024, maxElements: 100000 });

  const frameResults = [];
  let remainingElements = begun.limits.maxElements;
  for (const frame of begun.frames) {
    const result = await sendExtensionMessage(panel, {
      type: "GET_PAGE_CONTRACT_CAPTURE_FRAME",
      captureToken: begun.captureToken,
      frameId: frame.frameId,
      remainingElements
    });
    frameResults.push(result);
    remainingElements -= result.frame?.elements?.length || 0;
  }

  expect(frameResults).toEqual(expect.arrayContaining([
    expect.objectContaining({
      status: "accessible",
      frame: expect.objectContaining({
        headings: expect.arrayContaining([expect.objectContaining({ text: "Patient Episode Search" })])
      })
    }),
    expect.objectContaining({
      status: "accessible",
      frame: expect.objectContaining({
        elements: expect.arrayContaining([expect.objectContaining({ id: "shadow-action" })])
      })
    })
  ]));

  const finished = await sendExtensionMessage(panel, {
    type: "FINISH_PAGE_CONTRACT_CAPTURE",
    captureToken: begun.captureToken
  });
  expect(finished.ok).toBe(true);
});

test("capture coordinator rejects unknown tokens and navigation during capture", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();

  const unknown = await sendExtensionMessage(panel, {
    type: "GET_PAGE_CONTRACT_CAPTURE_FRAME",
    captureToken: "unknown-token",
    frameId: 0,
    remainingElements: 100
  });
  expect(unknown.error).toContain("expired or invalid");

  const begun = await sendExtensionMessage(panel, {
    type: "BEGIN_PAGE_CONTRACT_CAPTURE"
  });
  await target.goto(`${fixtureOrigin}/page-a`);

  const finished = await sendExtensionMessage(panel, {
    type: "FINISH_PAGE_CONTRACT_CAPTURE",
    captureToken: begun.captureToken
  });
  expect(finished.error).toContain("changed during capture");
});

test("capture store preserves ordered captures after panel reload", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const databaseName = `page-contract-order-${Date.now()}`;

  await panel.evaluate(async name => {
    const store = await ChromeAgentPageContractStore.openStore({ databaseName: name });
    const session = await store.getOrCreateActiveSession();
    await store.addCapture(session.id, { id: "c2", sequence: 2, label: "labs" });
    await store.addCapture(session.id, { id: "c1", sequence: 1, label: "search" });
    store.close();
  }, databaseName);

  await panel.reload();
  const labels = await panel.evaluate(async name => {
    const store = await ChromeAgentPageContractStore.openStore({ databaseName: name });
    const session = await store.getOrCreateActiveSession();
    const captures = await store.listCaptures(session.id);
    store.close();
    return captures.map(item => item.label);
  }, databaseName);

  expect(labels).toEqual(["search", "labs"]);
});

test("capture store removes one capture and clears only the selected session", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(async name => {
    const store = await ChromeAgentPageContractStore.openStore({ databaseName: name });
    const active = await store.getOrCreateActiveSession();
    const other = await store.createSession();
    await store.addCapture(active.id, { id: "active-1", sequence: 1 });
    await store.addCapture(active.id, { id: "active-2", sequence: 2 });
    await store.addCapture(other.id, { id: "other-1", sequence: 1 });
    await store.removeCapture(active.id, "active-1");
    const afterRemove = (await store.listCaptures(active.id)).map(item => item.id);
    await store.clearSession(active.id);
    const activeAfterClear = await store.listCaptures(active.id);
    const otherAfterClear = (await store.listCaptures(other.id)).map(item => item.id);
    store.close();
    return { afterRemove, activeAfterClear, otherAfterClear };
  }, `page-contract-clear-${Date.now()}`);

  expect(result).toEqual({
    afterRemove: ["active-2"],
    activeAfterClear: [],
    otherAfterClear: ["other-1"]
  });
});

test("capture store enforces capture capacity and reports measured effective storage", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(async name => {
    const store = await ChromeAgentPageContractStore.openStore({
      databaseName: name,
      maxCaptures: 2
    });
    const session = await store.getOrCreateActiveSession();
    await store.addCapture(session.id, { id: "c1", sequence: 1 });
    await store.addCapture(session.id, { id: "c2", sequence: 2 });
    let capacityError = "";
    try {
      await store.addCapture(session.id, { id: "c3", sequence: 3 });
    } catch (error) {
      capacityError = `${error.code}:${error.message}`;
    }
    const capacity = await store.estimateCapacity();
    store.close();
    return { capacityError, capacity };
  }, `page-contract-capacity-${Date.now()}`);

  expect(result.capacityError).toContain("PAGE_CONTRACT_CAPTURE_LIMIT");
  expect(result.capacity.quota).toBeGreaterThan(0);
  expect(result.capacity.usage).toBeGreaterThanOrEqual(0);
  expect(result.capacity.available).toBeGreaterThanOrEqual(0);
  expect(result.capacity.effectiveSoftLimit).toBeLessThanOrEqual(2147483648);
});

test("bundle export streams ordered captures without invoking Blob fallback", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(async () => {
    const captures = [
      { id: "c1", sequence: 1, label: "search" },
      { id: "c2", sequence: 2, label: "labs" }
    ];
    const writes = [];
    const store = {
      async iterateCaptures(_sessionId, callback) {
        for (const capture of captures) await callback(capture);
      },
      async estimateCapacity() {
        return { quota: 3000000000, usage: 200000000, available: 2800000000, effectiveSoftLimit: 2147483648 };
      }
    };
    const metadata = await ChromeAgentPageContractExport.exportSession({
      store,
      session: {
        id: "session-1",
        createdAt: "2026-07-29T00:00:00.000Z",
        approximateBytes: 200 * 1024 * 1024
      },
      suggestedName: "contracts.json",
      savePicker: async () => ({
        createWritable: async () => ({
          write: async part => writes.push(String(part)),
          close: async () => {}
        })
      }),
      blobDownload: () => {
        throw new Error("Blob fallback must not run.");
      },
      now: () => "2026-07-29T01:00:00.000Z"
    });
    return { metadata, json: writes.join("") };
  });

  expect(result.metadata.mode).toBe("stream");
  expect(JSON.parse(result.json).captures.map(item => item.id)).toEqual(["c1", "c2"]);
});

test("bundle export uses Blob fallback only for bounded sessions", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(async () => {
    const store = {
      async iterateCaptures(_sessionId, callback) {
        await callback({ id: "c1", sequence: 1 });
      },
      async estimateCapacity() {
        return { quota: 1000000000, usage: 1000, available: 999999000, effectiveSoftLimit: 999999000 };
      }
    };
    let blobText = "";
    const metadata = await ChromeAgentPageContractExport.exportSession({
      store,
      session: { id: "session-small", createdAt: "2026-07-29T00:00:00.000Z", approximateBytes: 1024 },
      suggestedName: "small.json",
      savePicker: null,
      blobDownload: async blob => {
        blobText = await blob.text();
      },
      now: () => "2026-07-29T01:00:00.000Z"
    });
    return { metadata, blobText };
  });

  expect(result.metadata.mode).toBe("blob");
  expect(JSON.parse(result.blobText).captures[0].id).toBe("c1");
});

test("bundle export refuses an oversized Blob when streaming save is unavailable", async ({ extensionContext }) => {
  const panel = await openSidePanelPage(extensionContext);
  const result = await panel.evaluate(async () => {
    const store = {
      async iterateCaptures() {
        throw new Error("Captures must not be read.");
      },
      async estimateCapacity() {
        return { quota: 3000000000, usage: 0, available: 3000000000, effectiveSoftLimit: 2147483648 };
      }
    };
    try {
      await ChromeAgentPageContractExport.exportSession({
        store,
        session: { id: "session-large", approximateBytes: 200 * 1024 * 1024 },
        savePicker: null,
        blobDownload: () => {}
      });
      return { error: "" };
    } catch (error) {
      return { error: error.message, code: error.code };
    }
  });

  expect(result.code).toBe("PAGE_CONTRACT_STREAMING_REQUIRED");
  expect(result.error).toContain("streaming file save");
});

test("manual capture accumulates an optional label and survives panel reload", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();

  await panel.locator("#pageContractDisclosure").evaluate(node => { node.open = true; });
  await expect(panel.locator("#pageContractSuggestedLabel")).toContainText("Patient Episode Search");
  await panel.locator("#pageContractLabel").fill("patient-search");
  await panel.locator("#pageContractCaptureBtn").click();

  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);
  await expect(panel.locator("#pageContractList")).toContainText("patient-search");
  await expect(panel.locator("#pageContractSummary")).toContainText("1 capture");
  await expect(panel.locator("#pageContractStatus")).toContainText("Captured");

  await panel.reload();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);
  await expect(panel.locator("#pageContractList")).toContainText("patient-search");
});

test("manual capture can remove one state and confirmed clear empties the session", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();

  await panel.locator("#pageContractDisclosure").evaluate(node => { node.open = true; });
  await panel.locator("#pageContractCaptureBtn").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);
  await panel.locator("#pageContractList [data-action='remove']").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(0);

  await panel.locator("#pageContractCaptureBtn").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);
  panel.once("dialog", dialog => dialog.accept());
  await panel.locator("#pageContractClearBtn").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(0);
  await expect(panel.locator("#pageContractSummary")).toContainText("0 captures");
});

test("complete synthetic bundle preserves the selected state and excludes fixture values", async ({ extensionContext }) => {
  const target = await extensionContext.newPage();
  const panel = await openSidePanelPage(extensionContext);
  await target.goto(`${fixtureOrigin}/page-contract/complex`);
  await target.bringToFront();
  await panel.locator("#pageContractDisclosure").evaluate(node => { node.open = true; });

  await panel.locator("#pageContractLabel").fill("patient-search");
  await panel.locator("#pageContractCaptureBtn").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);

  await target.goto(`${fixtureOrigin}/page-contract/child`);
  await target.bringToFront();
  await panel.locator("#pageContractLabel").fill("laboratory-results");
  await panel.locator("#pageContractCaptureBtn").click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(2);

  await panel.locator(".page-contract-item")
    .filter({ hasText: "patient-search" })
    .locator("button[data-action='remove']")
    .click();
  await expect(panel.locator("#pageContractList [data-capture-id]")).toHaveCount(1);

  await panel.evaluate(() => {
    globalThis.__pageContractTestWrites = [];
    globalThis.showSaveFilePicker = async () => ({
      createWritable: async () => ({
        write: async part => globalThis.__pageContractTestWrites.push(String(part)),
        close: async () => {}
      })
    });
  });
  await panel.locator("#pageContractDownloadBtn").click();
  await expect(panel.locator("#pageContractStatus")).toContainText("Bundle saved");

  const json = await panel.evaluate(() => globalThis.__pageContractTestWrites.join(""));
  const bundle = JSON.parse(json);
  expect(bundle.schema).toBe("chrome-ai-agent/page-contract-bundle");
  expect(bundle.schemaVersion).toBe(1);
  expect(bundle.captureCount).toBe(1);
  expect(bundle.captures).toHaveLength(1);
  expect(bundle.captures[0].label).toBe("laboratory-results");
  expect(bundle.captures[0].frames).toHaveLength(1);
  expect(bundle.configuredLimits).toMatchObject({
    maxFrames: 1024,
    maxElements: 100000,
    maxCaptures: 2000,
    softSessionBytes: 2147483648
  });
  expect(bundle.storage.quota).toBeGreaterThan(0);
  expect(JSON.stringify(bundle)).not.toMatch(
    /SYN-999999|SYN-CHILD-SECRET|Synthetic clinical result|synthetic diagnosis/
  );
});
