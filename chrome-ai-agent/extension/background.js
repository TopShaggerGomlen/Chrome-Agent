const SCREENSHOT_MAX_WIDTH = 1200;
const SCREENSHOT_MAX_HEIGHT = 1200;
const SCREENSHOT_QUALITY = 0.78;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

function runtimeError() {
  return chrome.runtime.lastError ? new Error(chrome.runtime.lastError.message) : null;
}

function tabsQuery(queryInfo) {
  return new Promise((resolve, reject) => {
    chrome.tabs.query(queryInfo, tabs => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(tabs || []);
    });
  });
}

function tabsSendMessage(tabId, message, options = {}) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, options, response => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(response || {});
    });
  });
}

function getAllFrames(tabId) {
  return new Promise((resolve, reject) => {
    chrome.webNavigation.getAllFrames({ tabId }, frames => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(frames || []);
    });
  });
}

function executeContentScript(tabId, frameId) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      files: ["content.js"]
    }, results => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(results || []);
    });
  });
}

function captureVisibleTab(windowId, options) {
  return new Promise((resolve, reject) => {
    chrome.tabs.captureVisibleTab(windowId, options, dataUrl => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(dataUrl);
    });
  });
}

function debuggerAttach(target, protocolVersion) {
  return new Promise((resolve, reject) => {
    chrome.debugger.attach(target, protocolVersion, () => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve();
    });
  });
}

function debuggerDetach(target) {
  return new Promise(resolve => {
    chrome.debugger.detach(target, () => resolve());
  });
}

function debuggerSendCommand(target, method, params) {
  return new Promise((resolve, reject) => {
    chrome.debugger.sendCommand(target, method, params || {}, result => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(result || {});
    });
  });
}

async function getActiveTab() {
  const tabs = await tabsQuery({ active: true, currentWindow: true });
  return tabs[0] || null;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

async function compressScreenshot(dataUrl, tab) {
  try {
    const sourceBlob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(sourceBlob);
    const scale = Math.min(
      1,
      SCREENSHOT_MAX_WIDTH / bitmap.width,
      SCREENSHOT_MAX_HEIGHT / bitmap.height
    );
    const width = Math.max(Math.round(bitmap.width * scale), 1);
    const height = Math.max(Math.round(bitmap.height * scale), 1);
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const outputBlob = await canvas.convertToBlob({
      type: "image/jpeg",
      quality: SCREENSHOT_QUALITY
    });

    return {
      dataUrl: `data:image/jpeg;base64,${arrayBufferToBase64(await outputBlob.arrayBuffer())}`,
      mediaType: "image/jpeg",
      width,
      height,
      viewportWidth: Number(tab.width) || 0,
      viewportHeight: Number(tab.height) || 0,
      bytes: outputBlob.size,
      capturedAt: new Date().toISOString()
    };
  } catch (error) {
    return {
      dataUrl,
      mediaType: dataUrl.slice(5, dataUrl.indexOf(";")) || "image/png",
      width: Number(tab.width) || 0,
      height: Number(tab.height) || 0,
      viewportWidth: Number(tab.width) || 0,
      viewportHeight: Number(tab.height) || 0,
      bytes: Math.round(dataUrl.length * 0.75),
      capturedAt: new Date().toISOString(),
      warning: `Screenshot captured without compression: ${error.message}`
    };
  }
}

async function collectScreenshotPage() {
  const tab = await getActiveTab();
  if (!tab?.id) return { error: "No active tab found." };

  const page = {
    contextMode: "screenshot",
    url: tab.url || "",
    title: tab.title || "",
    timestamp: new Date().toISOString(),
    text: "",
    chunks: [],
    elements: [],
    warnings: []
  };

  try {
    const dataUrl = await captureVisibleTab(tab.windowId, { format: "png" });
    page.screenshot = await compressScreenshot(dataUrl, tab);
    if (page.screenshot.warning) page.warnings.push(page.screenshot.warning);
  } catch (error) {
    page.warnings.push(`Screenshot capture failed: ${error.message}`);
  }

  return { tab, page };
}

async function sendFrameMessage(tabId, frameId, message) {
  try {
    return await tabsSendMessage(tabId, message, { frameId });
  } catch (firstError) {
    await executeContentScript(tabId, frameId);
    return tabsSendMessage(tabId, message, { frameId });
  }
}

async function collectDomPage() {
  const tab = await getActiveTab();
  if (!tab?.id) return { error: "No active tab found." };
  const warnings = [];
  let frames = [];

  try {
    frames = await getAllFrames(tab.id);
  } catch (error) {
    warnings.push(`Could not enumerate page frames: ${error.message}`);
  }
  if (!frames.length) frames = [{ frameId: 0, parentFrameId: -1, url: tab.url || "" }];

  const snapshots = [];
  for (const frame of frames) {
    try {
      const snapshot = await sendFrameMessage(
        tab.id,
        frame.frameId,
        { type: "GET_DOM_SNAPSHOT" }
      );
      if (!snapshot?.snapshotId) throw new Error("Frame returned no DOM snapshot.");
      snapshots.push({ frame, snapshot });
    } catch (error) {
      warnings.push(`Could not read frame ${frame.frameId}: ${error.message}`);
    }
  }

  const pageSnapshotId = `page-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const elements = [];
  const regions = [];
  const chunks = [];
  let textChars = 0;

  for (const { frame, snapshot } of snapshots) {
    for (const element of snapshot.elements || []) {
      if (elements.length >= 300) break;
      elements.push({
        ...element,
        targetId: `t${elements.length + 1}`,
        localTargetId: element.targetId,
        frameId: frame.frameId,
        frameSnapshotId: snapshot.snapshotId
      });
    }
    for (const region of snapshot.regions || []) {
      if (regions.length >= 80) break;
      regions.push({
        ...region,
        targetId: `r${regions.length + 1}`,
        localTargetId: region.targetId,
        frameId: frame.frameId,
        frameSnapshotId: snapshot.snapshotId
      });
    }
    for (const chunk of snapshot.chunks || []) {
      if (chunks.length >= 60 || textChars >= 24000) break;
      const remaining = 24000 - textChars;
      const text = String(chunk || "").slice(0, remaining);
      if (!text) continue;
      chunks.push(text);
      textChars += text.length;
    }
    warnings.push(...(snapshot.warnings || []).map(warning =>
      `Frame ${frame.frameId}: ${warning}`
    ));
  }

  const primary = snapshots.find(item => item.frame.frameId === 0) || snapshots[0];
  const domSufficient = Boolean(
    primary?.snapshot &&
    primary.snapshot.fallback?.sufficient !== false
  );
  const fallbackReasons = primary?.snapshot?.fallback?.reasons || (
    primary ? [] : ["dom-unavailable"]
  );

  return {
    tab,
    page: {
      contextMode: "dom",
      snapshotId: pageSnapshotId,
      url: tab.url || primary?.snapshot?.url || "",
      title: tab.title || primary?.snapshot?.title || "",
      timestamp: new Date().toISOString(),
      visibleText: chunks.join("\n").slice(0, 24000),
      chunks,
      elements,
      regions,
      scroll: primary?.snapshot?.scroll || {},
      primaryFrameSnapshotId: primary?.snapshot?.snapshotId || "",
      domSufficient,
      fallbackReasons,
      warnings
    }
  };
}

async function runDomAction(action) {
  const tab = await getActiveTab();
  if (!tab?.id) return { error: "No active tab found.", code: "DOM_UNAVAILABLE", fallbackEligible: true };
  const type = String(action?.type || "");
  if (type !== "scroll" && (
    !Number.isInteger(action.frameId) ||
    !action.frameSnapshotId ||
    !action.localTargetId
  )) {
    return { error: "DOM action target is invalid.", code: "TARGET_STALE", fallbackEligible: true };
  }
  const frameId = type === "scroll" ? 0 : action.frameId;
  const routedAction = {
    ...action,
    snapshotId: action.frameSnapshotId || "",
    localTargetId: action.localTargetId || ""
  };

  try {
    const result = await sendFrameMessage(
      tab.id,
      frameId,
      { type: "RUN_DOM_ACTION", action: routedAction }
    );
    if (result?.readResult) result.readResult.targetId = action.targetId;
    return result;
  } catch (error) {
    return {
      error: `Could not run DOM action: ${error.message}`,
      code: "DOM_UNAVAILABLE",
      fallbackEligible: true
    };
  }
}

function pointActionCoordinates(action, tab) {
  const screenshotWidth = Number(action.screenshotWidth);
  const screenshotHeight = Number(action.screenshotHeight);
  const viewportWidth = Number(tab.width);
  const viewportHeight = Number(tab.height);
  const x = Number(action.x);
  const y = Number(action.y);
  if (![screenshotWidth, screenshotHeight, viewportWidth, viewportHeight, x, y].every(Number.isFinite)) {
    throw new Error("Invalid screenshot coordinates.");
  }

  const cssX = Math.round(x * viewportWidth / screenshotWidth);
  const cssY = Math.round(y * viewportHeight / screenshotHeight);
  if (cssX < 0 || cssY < 0 || cssX > viewportWidth || cssY > viewportHeight) {
    throw new Error("Screenshot coordinates are outside the visible page.");
  }
  return { x: cssX, y: cssY };
}

async function inspectCoordinateTarget(target, point) {
  await debuggerSendCommand(target, "DOM.enable");
  const location = await debuggerSendCommand(target, "DOM.getNodeForLocation", {
    x: point.x,
    y: point.y,
    includeUserAgentShadowDOM: true
  });
  if (!location.backendNodeId) return { backendNodeId: 0, markup: "" };
  const outer = await debuggerSendCommand(target, "DOM.getOuterHTML", {
    backendNodeId: location.backendNodeId
  });
  return {
    backendNodeId: location.backendNodeId,
    markup: String(outer.outerHTML || "").slice(0, 5000).toLowerCase()
  };
}

function coordinateTargetIsBlocked(markup, allowSubmit) {
  const sensitive = /type=["']?(?:password|hidden)|autocomplete=["']?(?:one-time-code|cc-number|cc-csc|current-password|new-password)|\b(?:password|passcode|otp|credit card|card number|cvv|cvc|secret|token|pin|pay now|place order|delete account)\b/i;
  const unrequestedSubmit = /type=["']?submit|formaction=|>\s*(?:submit|send|post|confirm)\b/i;
  return sensitive.test(markup) || (!allowSubmit && unrequestedSubmit.test(markup));
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

async function resolveNodeObject(target, backendNodeId) {
  const resolved = await debuggerSendCommand(target, "DOM.resolveNode", { backendNodeId });
  return String(resolved.object?.objectId || "");
}

async function inspectEditableTarget(target, objectId, focus = false) {
  const response = await debuggerSendCommand(target, "Runtime.callFunctionOn", {
    objectId,
    functionDeclaration: `function(shouldFocus) {
      const selector = [
        "textarea",
        "input:not([type])",
        "input[type=text]",
        "input[type=search]",
        "input[type=email]",
        "input[type=url]",
        "input[type=tel]",
        "input[type=number]",
        "[contenteditable='']",
        "[contenteditable=true]",
        "[contenteditable=plaintext-only]"
      ].join(",");
      const editable = this.matches?.(selector) ? this : this.closest?.(selector);
      if (!editable || editable.disabled || editable.readOnly) {
        return { editable: false, value: "" };
      }
      if (shouldFocus) editable.focus();
      const contentEditable = editable.isContentEditable;
      return {
        editable: true,
        contentEditable,
        value: contentEditable ? editable.innerText : String(editable.value ?? "")
      };
    }`,
    arguments: [{ value: focus }],
    returnByValue: true
  });
  const value = response.result?.value;
  return value && typeof value === "object"
    ? value
    : { editable: false, value: "" };
}

async function dispatchSelectAll(target) {
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Control",
    code: "ControlLeft",
    windowsVirtualKeyCode: 17,
    nativeVirtualKeyCode: 17,
    modifiers: 2
  });
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "a",
    code: "KeyA",
    windowsVirtualKeyCode: 65,
    nativeVirtualKeyCode: 65,
    modifiers: 2,
    commands: ["selectAll"]
  });
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "a",
    code: "KeyA",
    windowsVirtualKeyCode: 65,
    nativeVirtualKeyCode: 65,
    modifiers: 2
  });
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Control",
    code: "ControlLeft",
    windowsVirtualKeyCode: 17,
    nativeVirtualKeyCode: 17
  });
}

async function dispatchBackspace(target) {
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
    nativeVirtualKeyCode: 8
  });
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
    nativeVirtualKeyCode: 8
  });
}

async function replaceEditableText(target, objectId, text) {
  const editable = await inspectEditableTarget(target, objectId, true);
  if (!editable.editable) {
    throw new Error("Screenshot typing target is not an editable text field.");
  }
  await dispatchSelectAll(target);
  await dispatchBackspace(target);
  await debuggerSendCommand(target, "Input.insertText", { text });
  await delay(75);
  return inspectEditableTarget(target, objectId);
}

async function dispatchEnter(target) {
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13,
    text: "\r",
    unmodifiedText: "\r"
  });
  await debuggerSendCommand(target, "Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
    nativeVirtualKeyCode: 13
  });
}

async function runScreenshotAction(action) {
  const tab = await getActiveTab();
  if (!tab?.id) return { error: "No active tab found." };
  const target = { tabId: tab.id };
  const point = action.type === "scroll" ? null : pointActionCoordinates(action, tab);
  let attached = false;
  let objectId = "";

  try {
    await debuggerAttach(target, "1.3");
    attached = true;

    if (action.type === "scroll") {
      await debuggerSendCommand(target, "Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: Math.round((Number(tab.width) || 1) / 2),
        y: Math.round((Number(tab.height) || 1) / 2),
        deltaX: 0,
        deltaY: action.direction === "up"
          ? -Math.abs(Number(action.pixels) || 700)
          : Math.abs(Number(action.pixels) || 700)
      });
      return { ok: true, result: "scrolled" };
    }

    const inspected = await inspectCoordinateTarget(target, point);
    if (coordinateTargetIsBlocked(inspected.markup, Boolean(action.allowSubmit))) {
      return { error: "Blocked a screenshot action targeting a sensitive, high-risk, or unrequested submit control." };
    }

    await debuggerSendCommand(target, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1
    });
    await debuggerSendCommand(target, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: point.x,
      y: point.y,
      button: "left",
      clickCount: 1
    });

    if (action.type === "typePoint") {
      if (action.submit && !action.allowSubmit) {
        return { error: "Blocked an unrequested submit action." };
      }
      objectId = await resolveNodeObject(target, inspected.backendNodeId);
      if (!objectId) return { error: "Could not resolve the screenshot typing target." };

      const expectedText = String(action.text || "");
      let inspectedValue = await replaceEditableText(target, objectId, expectedText);
      if (inspectedValue.value !== expectedText) {
        inspectedValue = await replaceEditableText(target, objectId, expectedText);
      }
      if (inspectedValue.value !== expectedText) {
        return { error: "Could not verify the replacement text after two attempts." };
      }
      if (action.submit) await dispatchEnter(target);

      return {
        ok: true,
        result: "replaced text at screenshot target",
        verified: true,
        submitted: Boolean(action.submit)
      };
    }

    return {
      ok: true,
      result: "clicked screenshot target"
    };
  } catch (error) {
    return { error: `Could not run screenshot action: ${error.message}` };
  } finally {
    if (objectId) {
      await debuggerSendCommand(target, "Runtime.releaseObject", { objectId }).catch(() => {});
    }
    if (attached) await debuggerDetach(target);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GET_DEEP_PAGE_CONTEXT") {
    const collector = message.contextMode === "screenshot"
      ? collectScreenshotPage
      : collectDomPage;
    collector()
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not read the current page." }));
    return true;
  }

  if (message?.type === "RUN_PAGE_ACTION") {
    const domActionTypes = new Set([
      "click",
      "replaceText",
      "selectOption",
      "setChecked",
      "submit",
      "read"
    ]);
    const runner = domActionTypes.has(String(message.action?.type || ""))
      ? runDomAction
      : String(message.action?.contextMode || "") === "dom" && message.action?.type === "scroll"
        ? runDomAction
        : runScreenshotAction;
    runner(message.action || {})
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not run page action." }));
    return true;
  }

  return false;
});
