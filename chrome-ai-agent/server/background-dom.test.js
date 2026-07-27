import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backgroundSource = fs.readFileSync(
  path.join(__dirname, "..", "extension", "background.js"),
  "utf8"
);

function createHarness() {
  let listener;
  let debuggerAttachCount = 0;
  let screenshotCount = 0;
  const routedActions = [];
  const chrome = {
    runtime: {
      lastError: null,
      onInstalled: { addListener() {} },
      onMessage: {
        addListener(callback) {
          listener = callback;
        }
      }
    },
    sidePanel: { setPanelBehavior() {} },
    tabs: {
      query(query, callback) {
        callback([{
          id: 9,
          width: 1200,
          height: 800,
          windowId: 2,
          url: "https://example.com",
          title: "Example"
        }]);
      },
      sendMessage(tabId, message, options, callback) {
        if (message.type === "GET_DOM_SNAPSHOT") {
          callback({
            snapshotId: `frame-${options.frameId}`,
            chunks: [`Frame ${options.frameId} text`],
            elements: [{
              targetId: "local-t1",
              role: options.frameId === 0 ? "button" : "textbox",
              name: options.frameId === 0 ? "Continue" : "Search",
              tag: options.frameId === 0 ? "button" : "input",
              editable: options.frameId !== 0,
              sensitive: false
            }],
            regions: [],
            scroll: { top: 0, atTop: true, atBottom: false },
            fallback: { sufficient: true, reasons: [] },
            warnings: []
          });
          return;
        }
        if (message.type === "RUN_DOM_ACTION") {
          routedActions.push({ tabId, options, action: message.action });
          callback({ ok: true, verified: true, result: "DOM action complete" });
          return;
        }
        callback({});
      },
      captureVisibleTab(windowId, options, callback) {
        screenshotCount += 1;
        callback("data:image/png;base64,AA==");
      }
    },
    webNavigation: {
      getAllFrames({ tabId }, callback) {
        callback([
          { frameId: 0, parentFrameId: -1, url: "https://example.com" },
          { frameId: 3, parentFrameId: 0, url: "https://frame.example.com" }
        ]);
      }
    },
    scripting: {
      executeScript(options, callback) {
        callback([]);
      }
    },
    debugger: {
      attach(target, version, callback) {
        debuggerAttachCount += 1;
        callback();
      },
      detach(target, callback) {
        callback();
      },
      sendCommand(target, method, params, callback) {
        callback({});
      }
    }
  };

  vm.runInNewContext(backgroundSource, {
    chrome,
    console,
    Promise,
    Math,
    Date,
    Uint8Array,
    btoa,
    fetch: async () => {
      throw new Error("Skip image compression in test.");
    },
    setTimeout,
    clearTimeout
  });

  return {
    get debuggerAttachCount() {
      return debuggerAttachCount;
    },
    get screenshotCount() {
      return screenshotCount;
    },
    routedActions,
    send(message) {
      return new Promise(resolve => {
        assert.equal(listener(message, {}, resolve), true);
      });
    }
  };
}

test("collects and aggregates DOM frames without screenshot or debugger access", async () => {
  const harness = createHarness();
  const result = await harness.send({
    type: "GET_DEEP_PAGE_CONTEXT",
    contextMode: "dom"
  });

  assert.equal(result.page.contextMode, "dom");
  assert.equal(result.page.elements.length, 2);
  assert.deepEqual(
    Array.from(result.page.elements, element => element.targetId),
    ["t1", "t2"]
  );
  assert.equal(result.page.elements[1].frameId, 3);
  assert.equal(result.page.elements[1].localTargetId, "local-t1");
  assert.equal(harness.debuggerAttachCount, 0);
  assert.equal(harness.screenshotCount, 0);
});

test("routes a validated opaque DOM target to its originating frame", async () => {
  const harness = createHarness();
  const result = await harness.send({
    type: "RUN_PAGE_ACTION",
    action: {
      type: "replaceText",
      contextMode: "dom",
      targetId: "t2",
      frameId: 3,
      frameSnapshotId: "frame-3",
      localTargetId: "local-t1",
      text: "query"
    }
  });

  assert.equal(result.ok, true);
  assert.equal(harness.routedActions.length, 1);
  assert.equal(harness.routedActions[0].options.frameId, 3);
  assert.equal(harness.routedActions[0].action.snapshotId, "frame-3");
  assert.equal(harness.routedActions[0].action.localTargetId, "local-t1");
  assert.equal(harness.debuggerAttachCount, 0);
});

test("captures screenshot context without attaching the debugger", async () => {
  const harness = createHarness();
  const result = await harness.send({
    type: "GET_DEEP_PAGE_CONTEXT",
    contextMode: "screenshot"
  });

  assert.equal(result.page.contextMode, "screenshot");
  assert.equal(result.page.screenshot.mediaType, "image/png");
  assert.equal(harness.screenshotCount, 1);
  assert.equal(harness.debuggerAttachCount, 0);
});
