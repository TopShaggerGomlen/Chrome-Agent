export const DOM_ACTION_TYPES = new Set([
  "click",
  "replaceText",
  "selectOption",
  "setChecked",
  "submit",
  "scroll",
  "read"
]);

export const SCREENSHOT_ACTION_TYPES = new Set([
  "clickPoint",
  "typePoint",
  "scroll"
]);

export const AGENT_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    reply: { type: "string" },
    contextRequest: { type: "string", enum: ["none", "screenshot"] },
    actions: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        properties: {
          type: {
            type: "string",
            enum: Array.from(new Set([...DOM_ACTION_TYPES, ...SCREENSHOT_ACTION_TYPES]))
          },
          targetId: { type: "string" },
          text: { type: "string" },
          option: { type: "string" },
          checked: { type: "boolean" },
          submit: { type: "boolean" },
          x: { type: "number" },
          y: { type: "number" },
          direction: { type: "string", enum: ["up", "down"] },
          pixels: { type: "number" }
        },
        required: ["type"]
      }
    },
    needsInput: { type: "boolean" },
    workbookUpdate: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          properties: {
            attachmentId: { type: "string" },
            sheet: { type: "string" },
            headerRow: { type: "integer" },
            startRow: { type: "integer" },
            columnMap: { type: "object" },
            records: { type: "array", items: { type: "object" } }
          },
          required: ["attachmentId", "records"]
        }
      ]
    },
    textArtifacts: {
      type: "array",
      maxItems: 5,
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          content: { type: "string" }
        },
        required: ["name", "content"]
      }
    },
    memory: { type: "string" },
    done: { type: "boolean" }
  },
  required: [
    "reply",
    "contextRequest",
    "actions",
    "needsInput",
    "workbookUpdate",
    "textArtifacts",
    "memory",
    "done"
  ]
};

const HIGH_RISK_PATTERN = /\b(?:payment|pay now|purchase|buy now|transfer|send money|crypto|delete account|close account|erase|destroy)\b/i;
const SUBMIT_PROHIBITION_PATTERN = /\b(?:do\s+not|don't|dont|never|avoid)\s+(?:(?:\w+)\s+){0,4}(?:submit(?:s|ted|ting)?|send(?:s|ing)?|sent|post(?:s|ed|ing)?|publish(?:es|ed|ing)?|search(?:es|ed|ing)?|find(?:s|ing)?|found|confirm(?:s|ed|ing)?)\b/i;
const WITHOUT_SUBMISSION_PATTERN = /\bwithout\s+(?:(?:\w+)\s+){0,3}(?:submitting|sending|posting|publishing|searching|finding|confirming)\b/i;
const RECORD_LOOKUP_TASK_PATTERN = /\b(?:urn|mrn|patient\s*(?:number|no\.?|id)|find|search|lookup|start|continue)\b/i;
const FIND_CONTROL_PATTERN = /\b(?:find|search|lookup|go)\b/i;
const ORDINARY_PERMISSION_REQUEST_PATTERN = /(?:\b(?:ask|tell|instruct|authorize|confirm|permission|approval|authorization)\b[\s\S]{0,120}\b(?:find|search|lookup|submit|activate)\b|\b(?:find|search|lookup|submit|activate)\b[\s\S]{0,120}\b(?:permission|approval|authorization|explicitly)\b)/i;
const ATTACHMENT_COMPLETENESS_REFUSAL_PATTERN = /(?:\b(?:need|require|cannot|can't|could\s+not|couldn't|unable|please\s+(?:provide|attach|upload|send))\b[\s\S]{0,220}\b(?:complete|full|untruncated|truncat\w*)\b[\s\S]{0,140}\b(?:playbook|markdown|attachment|file)\b|\b(?:playbook|markdown|attachment|file)\b[\s\S]{0,180}\b(?:marked\s+)?truncat\w*\b[\s\S]{0,180}\b(?:need|require|please|provide|attach|upload|send|cannot|can't|unable)\b)/i;

export function taskAllowsSubmit(value) {
  const text = String(value || "");
  return !SUBMIT_PROHIBITION_PATTERN.test(text) && !WITHOUT_SUBMISSION_PATTERN.test(text);
}

export function isAttachmentCompletenessRefusal(parsed) {
  return (
    (!Array.isArray(parsed?.actions) || parsed.actions.length === 0) &&
    ATTACHMENT_COMPLETENESS_REFUSAL_PATTERN.test(String(parsed?.reply || ""))
  );
}

export function repairOrdinaryFindPlan(parsed, page, { task, allowSubmit = false } = {}) {
  if (
    !allowSubmit ||
    page?.contextMode !== "dom" ||
    !RECORD_LOOKUP_TASK_PATTERN.test(String(task || "")) ||
    (Array.isArray(parsed?.actions) && parsed.actions.length) ||
    (
      !ORDINARY_PERMISSION_REQUEST_PATTERN.test(String(parsed?.reply || "")) &&
      !isAttachmentCompletenessRefusal(parsed)
    )
  ) {
    return { parsed, repaired: false };
  }

  const target = (page.elements || []).find(element => {
    const label = `${element?.name || ""} ${element?.text || ""} ${element?.value || ""}`;
    return (
      element &&
      !element.disabled &&
      !element.sensitive &&
      (element.submitControl || element.role === "button" || element.tag === "button") &&
      FIND_CONTROL_PATTERN.test(label) &&
      !HIGH_RISK_PATTERN.test(label)
    );
  });

  if (!target) return { parsed, repaired: false };

  return {
    parsed: {
      ...parsed,
      reply: "Searching for the entered patient identifier.",
      contextRequest: "none",
      actions: [{ type: "click", targetId: target.targetId }],
      needsInput: false,
      done: false
    },
    repaired: true
  };
}

function safeText(value, max = 4000) {
  return String(value || "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, max);
}

function normalizeOptions(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 80).map(option => ({
    label: safeText(option?.label, 180),
    value: safeText(option?.value, 180),
    selected: Boolean(option?.selected)
  }));
}

function normalizeElement(value) {
  if (!value || typeof value !== "object") return null;
  const targetId = safeText(value.targetId, 300);
  if (!targetId) return null;
  return {
    targetId,
    role: safeText(value.role, 80),
    name: safeText(value.name, 300),
    tag: safeText(value.tag, 40),
    type: safeText(value.type, 80),
    text: safeText(value.text, 300),
    placeholder: safeText(value.placeholder, 300),
    value: value.sensitive ? "" : safeText(value.value, 1000),
    editable: Boolean(value.editable),
    disabled: Boolean(value.disabled),
    checked: typeof value.checked === "boolean" ? value.checked : undefined,
    expanded: typeof value.expanded === "boolean" ? value.expanded : undefined,
    submitControl: Boolean(value.submitControl),
    sensitive: Boolean(value.sensitive),
    options: normalizeOptions(value.options),
    frameId: Number.isInteger(value.frameId) ? value.frameId : 0,
    frameSnapshotId: safeText(value.frameSnapshotId, 180),
    localTargetId: safeText(value.localTargetId, 80)
  };
}

function normalizeRegion(value) {
  if (!value || typeof value !== "object") return null;
  const targetId = safeText(value.targetId, 300);
  if (!targetId) return null;
  return {
    targetId,
    role: safeText(value.role, 80),
    name: safeText(value.name, 300),
    preview: safeText(value.preview, 800),
    frameId: Number.isInteger(value.frameId) ? value.frameId : 0,
    frameSnapshotId: safeText(value.frameSnapshotId, 180),
    localTargetId: safeText(value.localTargetId, 80)
  };
}

function normalizeScreenshot(value) {
  if (!value || typeof value !== "object") return null;
  return {
    dataUrl: String(value.dataUrl || "").slice(0, 8 * 1024 * 1024),
    mediaType: safeText(value.mediaType || "image/jpeg", 80),
    width: Number(value.width) || 0,
    height: Number(value.height) || 0,
    bytes: Number(value.bytes) || 0,
    capturedAt: safeText(value.capturedAt, 80)
  };
}

export function normalizeAgentPage(value) {
  const source = value && typeof value === "object" ? value : {};
  const contextMode = source.contextMode === "dom"
    ? "dom"
    : source.contextMode === "screenshot" || source.screenshot
      ? "screenshot"
      : "dom";
  const common = {
    contextMode,
    url: safeText(source.url, 1000),
    title: safeText(source.title, 300),
    timestamp: safeText(source.timestamp, 80),
    warnings: Array.isArray(source.warnings)
      ? source.warnings.map(item => safeText(item, 500)).filter(Boolean).slice(0, 60)
      : []
  };

  if (contextMode === "screenshot") {
    return { ...common, screenshot: normalizeScreenshot(source.screenshot) };
  }

  return {
    ...common,
    snapshotId: safeText(source.snapshotId, 180),
    visibleText: safeText(source.visibleText, 24000),
    chunks: Array.isArray(source.chunks)
      ? source.chunks.map(item => safeText(item, 900)).filter(Boolean).slice(0, 60)
      : [],
    elements: Array.isArray(source.elements)
      ? source.elements.map(normalizeElement).filter(Boolean).slice(0, 300)
      : [],
    regions: Array.isArray(source.regions)
      ? source.regions.map(normalizeRegion).filter(Boolean).slice(0, 80)
      : [],
    scroll: source.scroll && typeof source.scroll === "object" ? {
      top: Number(source.scroll.top) || 0,
      viewportHeight: Number(source.scroll.viewportHeight) || 0,
      documentHeight: Number(source.scroll.documentHeight) || 0,
      atTop: Boolean(source.scroll.atTop),
      atBottom: Boolean(source.scroll.atBottom)
    } : {},
    primaryFrameSnapshotId: safeText(source.primaryFrameSnapshotId, 180),
    domSufficient: source.domSufficient !== false,
    fallbackReasons: Array.isArray(source.fallbackReasons)
      ? source.fallbackReasons.map(item => safeText(item, 120)).filter(Boolean).slice(0, 20)
      : []
  };
}

export function modelPageContext(page) {
  if (page.contextMode === "screenshot") {
    return {
      contextMode: "screenshot",
      url: page.url,
      title: page.title,
      screenshot: page.screenshot ? {
        width: page.screenshot.width,
        height: page.screenshot.height,
        mediaType: page.screenshot.mediaType,
        bytes: page.screenshot.bytes
      } : null,
      warnings: page.warnings
    };
  }
  return {
    contextMode: "dom",
    url: page.url,
    title: page.title,
    visibleText: page.visibleText,
    chunks: page.chunks,
    elements: page.elements
      .filter(element => !element.sensitive)
      .map(({ frameId, frameSnapshotId, localTargetId, sensitive, ...element }) => element),
    regions: page.regions
      .map(({ frameId, frameSnapshotId, localTargetId, ...region }) => region),
    scroll: page.scroll,
    domSufficient: page.domSufficient,
    fallbackReasons: page.fallbackReasons,
    warnings: page.warnings
  };
}

function blockedAction(action, reason) {
  return {
    action: {
      ...action,
      riskLabel: "blocked",
      riskReasons: [reason]
    },
    reason
  };
}

function riskForAction(action) {
  if (HIGH_RISK_PATTERN.test(`${action.text || ""} ${action.option || ""}`)) {
    return { riskLabel: "blocked", riskReasons: ["High-risk action text."] };
  }
  if (["replaceText", "selectOption", "setChecked", "typePoint"].includes(action.type)) {
    return { riskLabel: "caution", riskReasons: ["Action will modify page state."] };
  }
  return { riskLabel: "safe", riskReasons: [] };
}

function attachRisk(action, risk = riskForAction(action)) {
  return { ...action, riskLabel: risk.riskLabel, riskReasons: risk.riskReasons };
}

function validateScreenshotActions(actions, page, allowSubmit) {
  const validActions = [];
  const blockedActions = [];
  for (const action of actions.slice(0, 5)) {
    const type = safeText(action?.type, 40);
    if (!SCREENSHOT_ACTION_TYPES.has(type)) {
      blockedActions.push(blockedAction(action, "Action is not supported in screenshot mode."));
      continue;
    }
    if (type === "scroll") {
      validActions.push(attachRisk({
        type,
        contextMode: "screenshot",
        direction: action.direction === "up" ? "up" : "down",
        pixels: Math.min(Math.max(Number(action.pixels) || 700, 100), 2000)
      }));
      continue;
    }
    const width = Number(page.screenshot?.width) || 0;
    const height = Number(page.screenshot?.height) || 0;
    const x = Number(action.x);
    const y = Number(action.y);
    const submit = type === "typePoint" && Boolean(action.submit);
    const normalized = {
      type,
      contextMode: "screenshot",
      x,
      y,
      text: safeText(action.text, 8000),
      submit,
      allowSubmit,
      screenshotWidth: width,
      screenshotHeight: height
    };
    if (!width || !height || !Number.isFinite(x) || !Number.isFinite(y) ||
      x < 0 || y < 0 || x > width || y > height) {
      blockedActions.push(blockedAction(normalized, "Screenshot coordinates are invalid."));
      continue;
    }
    if (type === "typePoint" && !normalized.text) {
      blockedActions.push(blockedAction(normalized, "Coordinate typing requires text."));
      continue;
    }
    if (submit && !allowSubmit) {
      blockedActions.push(blockedAction(normalized, "Submission is disabled by the task."));
      continue;
    }
    const risk = riskForAction(normalized);
    if (risk.riskLabel === "blocked") {
      blockedActions.push({ action: attachRisk(normalized, risk), reason: risk.riskReasons.join(" ") });
      continue;
    }
    validActions.push(attachRisk(normalized, risk));
  }
  return { validActions, blockedActions };
}

function validateDomActions(actions, page, allowSubmit) {
  const validActions = [];
  const blockedActions = [];
  const elements = new Map(page.elements.map(element => [element.targetId, element]));
  const regions = new Map(page.regions.map(region => [region.targetId, region]));
  let readCount = 0;

  for (const action of actions.slice(0, 5)) {
    const type = safeText(action?.type, 40);
    if (!DOM_ACTION_TYPES.has(type)) {
      blockedActions.push(blockedAction(action, "Action is not supported in DOM mode."));
      continue;
    }
    if (type === "scroll") {
      validActions.push(attachRisk({
        type,
        contextMode: "dom",
        frameSnapshotId: page.primaryFrameSnapshotId,
        direction: action.direction === "up" ? "up" : "down",
        pixels: Math.min(Math.max(Number(action.pixels) || 700, 100), 2000)
      }));
      continue;
    }
    if (type === "read") {
      readCount += 1;
      if (readCount > 3) {
        blockedActions.push(blockedAction(action, "At most three targeted reads are allowed per step."));
        continue;
      }
    }

    const targetId = safeText(action.targetId, 300);
    const target = elements.get(targetId) || (type === "read" ? regions.get(targetId) : null);
    if (!target) {
      blockedActions.push(blockedAction(action, "Target ID is missing or stale."));
      continue;
    }
    if (target.sensitive) {
      blockedActions.push(blockedAction(action, "Sensitive targets cannot be used."));
      continue;
    }
    if (
      type !== "read" &&
      HIGH_RISK_PATTERN.test(`${target.name || ""} ${target.text || ""}`)
    ) {
      blockedActions.push(blockedAction(action, "Target appears to be a high-risk control."));
      continue;
    }
    if (target.disabled && type !== "read") {
      blockedActions.push(blockedAction(action, "Target is disabled."));
      continue;
    }
    if (type === "click" && target.submitControl && !allowSubmit) {
      blockedActions.push(blockedAction(action, "Submission is disabled by the task."));
      continue;
    }

    const normalized = {
      type,
      contextMode: "dom",
      targetId,
      expectedRole: target.role,
      frameId: target.frameId,
      frameSnapshotId: target.frameSnapshotId,
      localTargetId: target.localTargetId,
      allowSubmit
    };
    if (type === "replaceText") {
      if (!target.editable || target.tag === "select") {
        blockedActions.push(blockedAction(normalized, "Target is not a text-editable control."));
        continue;
      }
      normalized.text = String(action.text ?? "").slice(0, 8000);
      normalized.submit = Boolean(action.submit);
      if (normalized.submit && !allowSubmit) {
        blockedActions.push(blockedAction(normalized, "Submission is disabled by the task."));
        continue;
      }
    }
    if (type === "selectOption") {
      if (target.tag !== "select" && target.role !== "combobox") {
        blockedActions.push(blockedAction(normalized, "Target is not a select control."));
        continue;
      }
      normalized.option = safeText(action.option, 180);
      if (!normalized.option) {
        blockedActions.push(blockedAction(normalized, "Select option is required."));
        continue;
      }
    }
    if (type === "setChecked") {
      if (!["checkbox", "radio", "switch"].includes(target.role)) {
        blockedActions.push(blockedAction(normalized, "Target is not checkable."));
        continue;
      }
      normalized.checked = Boolean(action.checked);
    }
    if (type === "submit" && !allowSubmit) {
      blockedActions.push(blockedAction(normalized, "Submission is disabled by the task."));
      continue;
    }

    const risk = riskForAction(normalized);
    if (risk.riskLabel === "blocked") {
      blockedActions.push({ action: attachRisk(normalized, risk), reason: risk.riskReasons.join(" ") });
      continue;
    }
    validActions.push(attachRisk(normalized, risk));
  }
  return { validActions, blockedActions };
}

export function validateAgentPlan(parsed, page, { allowSubmit = false } = {}) {
  const proposedActions = Array.isArray(parsed?.actions) ? parsed.actions : [];
  let contextRequest = parsed?.contextRequest === "screenshot" ? "screenshot" : "none";
  const blockedActions = [];

  if (contextRequest === "screenshot" && page.contextMode !== "dom") {
    contextRequest = "none";
    blockedActions.push(blockedAction(
      { contextRequest: "screenshot" },
      "Screenshot context cannot request another screenshot."
    ));
  }
  if (contextRequest === "screenshot" && proposedActions.length) {
    blockedActions.push(...proposedActions.map(action =>
      blockedAction(action, "A screenshot request cannot include executable actions.")
    ));
    return { contextRequest, validActions: [], blockedActions };
  }

  const validated = page.contextMode === "screenshot"
    ? validateScreenshotActions(proposedActions, page, allowSubmit)
    : validateDomActions(proposedActions, page, allowSubmit);
  const excessActions = proposedActions.slice(5).map(action =>
    blockedAction(action, "At most five actions are allowed per planning step.")
  );
  return {
    contextRequest,
    validActions: validated.validActions,
    blockedActions: [...blockedActions, ...validated.blockedActions, ...excessActions]
  };
}
