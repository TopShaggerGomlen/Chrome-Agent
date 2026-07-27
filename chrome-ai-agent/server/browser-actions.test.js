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

function createBackgroundHarness({
  editable = true,
  markup = "<textarea>old query</textarea>",
  verificationValues = []
} = {}) {
  const commands = [];
  let fieldValue = "old query";
  let messageListener;

  const chrome = {
    runtime: {
      lastError: null,
      onInstalled: { addListener() {} },
      onMessage: {
        addListener(listener) {
          messageListener = listener;
        }
      }
    },
    sidePanel: { setPanelBehavior() {} },
    tabs: {
      query(query, callback) {
        callback([{ id: 7, width: 1200, height: 800, windowId: 1 }]);
      },
      captureVisibleTab() {
        throw new Error("Screenshot capture is not expected in action tests.");
      }
    },
    debugger: {
      attach(target, version, callback) {
        commands.push({ method: "Debugger.attach", params: { target, version } });
        callback();
      },
      detach(target, callback) {
        commands.push({ method: "Debugger.detach", params: { target } });
        callback();
      },
      sendCommand(target, method, params, callback) {
        commands.push({ method, params });
        if (method === "DOM.getNodeForLocation") {
          callback({ backendNodeId: 41 });
          return;
        }
        if (method === "DOM.getOuterHTML") {
          callback({ outerHTML: markup });
          return;
        }
        if (method === "DOM.resolveNode") {
          callback({ object: { objectId: "editable-41" } });
          return;
        }
        if (method === "Runtime.callFunctionOn") {
          const shouldFocus = Boolean(params.arguments?.[0]?.value);
          const value = shouldFocus || !verificationValues.length
            ? fieldValue
            : verificationValues.shift();
          callback({
            result: {
              value: {
                editable,
                contentEditable: markup.includes("contenteditable"),
                value
              }
            }
          });
          return;
        }
        if (
          method === "Input.dispatchKeyEvent" &&
          params.type === "rawKeyDown" &&
          params.key === "Backspace"
        ) {
          fieldValue = "";
        }
        if (method === "Input.insertText") fieldValue = String(params.text || "");
        callback({});
      }
    }
  };

  vm.runInNewContext(backgroundSource, {
    chrome,
    console,
    Promise,
    setTimeout(callback) {
      callback();
      return 0;
    },
    clearTimeout() {},
    globalThis: {}
  });

  return {
    commands,
    async run(action) {
      return new Promise(resolve => {
        const keepChannelOpen = messageListener(
          { type: "RUN_PAGE_ACTION", action },
          {},
          resolve
        );
        assert.equal(keepChannelOpen, true);
      });
    }
  };
}

function typeAction(overrides = {}) {
  return {
    type: "typePoint",
    x: 400,
    y: 80,
    text: "new query",
    submit: true,
    allowSubmit: true,
    screenshotWidth: 1200,
    screenshotHeight: 800,
    ...overrides
  };
}

test("replaces, verifies, and submits text in command order", async () => {
  const harness = createBackgroundHarness();
  const result = await harness.run(typeAction());

  assert.equal(result.ok, true);
  assert.equal(result.result, "replaced text at screenshot target");
  assert.equal(result.verified, true);
  assert.equal(result.submitted, true);
  assert.equal(
    harness.commands.some(command =>
      command.method === "Input.dispatchKeyEvent" &&
      command.params.commands?.includes("selectAll")
    ),
    true
  );
  assert.equal(
    harness.commands.filter(command =>
      command.method === "Input.dispatchKeyEvent" &&
      command.params.type === "rawKeyDown" &&
      command.params.key === "Backspace"
    ).length,
    1
  );
  const verificationIndex = harness.commands.findLastIndex(command =>
    command.method === "Runtime.callFunctionOn" &&
    command.params.arguments?.[0]?.value === false
  );
  const enterIndex = harness.commands.findIndex(command =>
    command.method === "Input.dispatchKeyEvent" &&
    command.params.type === "rawKeyDown" &&
    command.params.key === "Enter"
  );
  assert.ok(verificationIndex >= 0);
  assert.ok(enterIndex > verificationIndex);
});

test("retries one failed replacement before submitting", async () => {
  const harness = createBackgroundHarness({
    verificationValues: ["wrong value", "new query"]
  });
  const result = await harness.run(typeAction());

  assert.equal(result.ok, true);
  assert.equal(
    harness.commands.filter(command => command.method === "Input.insertText").length,
    2
  );
  assert.equal(
    harness.commands.filter(command =>
      command.method === "Input.dispatchKeyEvent" &&
      command.params.type === "rawKeyDown" &&
      command.params.key === "Enter"
    ).length,
    1
  );
});

test("stops without submitting when replacement verification fails twice", async () => {
  const harness = createBackgroundHarness({
    verificationValues: ["wrong once", "wrong twice"]
  });
  const result = await harness.run(typeAction());

  assert.match(result.error, /verify the replacement text/i);
  assert.equal(
    harness.commands.filter(command =>
      command.method === "Input.dispatchKeyEvent" &&
      command.params.key === "Enter"
    ).length,
    0
  );
});

test("supports contenteditable targets", async () => {
  const harness = createBackgroundHarness({
    markup: '<div contenteditable="true">old query</div>'
  });
  const result = await harness.run(typeAction({ submit: false }));

  assert.equal(result.verified, true);
  assert.equal(result.submitted, false);
});

test("rejects non-editable and sensitive typing targets", async () => {
  const nonEditable = createBackgroundHarness({
    editable: false,
    markup: "<div>not editable</div>"
  });
  const nonEditableResult = await nonEditable.run(typeAction({ submit: false }));
  assert.match(nonEditableResult.error, /not an editable text field/i);

  const sensitive = createBackgroundHarness({
    markup: '<input type="password">'
  });
  const sensitiveResult = await sensitive.run(typeAction({ submit: false }));
  assert.match(sensitiveResult.error, /sensitive/i);
  assert.equal(
    sensitive.commands.some(command => command.method === "Input.insertText"),
    false
  );
});

test("blocks Enter when submission was not authorized", async () => {
  const harness = createBackgroundHarness();
  const result = await harness.run(typeAction({ allowSubmit: false }));

  assert.match(result.error, /unrequested submit/i);
  assert.equal(
    harness.commands.some(command =>
      command.method === "Input.dispatchKeyEvent" &&
      command.params.key === "Enter"
    ),
    false
  );
});
