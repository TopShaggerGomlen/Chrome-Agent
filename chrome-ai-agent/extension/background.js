importScripts("page-contract-core.js");

const SCREENSHOT_MAX_WIDTH = 1200;
const SCREENSHOT_MAX_HEIGHT = 1200;
const SCREENSHOT_QUALITY = 0.72;
const SCREENSHOT_MAX_BYTES = 900000;
const CONTEXT_TARGET_TTL_MS = 30 * 60 * 1000;
const MAX_CONTEXT_TARGETS = 80;
const VIEWER_LEASE_TTL_MS = 2 * 60 * 1000;
const MAX_VIEWER_LEASES = 24;
const VISUAL_TILE_SIZE = 4096;
const VISUAL_TILE_OVERLAP = 128;
const VISUAL_MAX_TILES = 32;
const VISUAL_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const VISUAL_CAPTURE_TTL_MS = 10 * 60 * 1000;
const VISUAL_MAX_CAPTURES = 8;
const VISUAL_PATCH_DIFFERENCE_LIMIT = 0.2;

// These limits are enforced in the service worker, so a content-script change
// cannot accidentally cause an unbounded model payload.
const CONTEXT_LIMITS = Object.freeze({
  light: Object.freeze({
    maxFrames: 2,
    maxElements: 60,
    maxFormValues: 35,
    maxChunks: 8,
    maxTextChars: 7000,
    maxChunkChars: 900,
    maxAccessibilityFrames: 0,
    maxAccessibilityNodes: 0,
    accessibilityDepth: 0,
    maxCollectionMs: 4500
  }),
  deep: Object.freeze({
    maxFrames: 6,
    maxElements: 180,
    maxFormValues: 120,
    maxChunks: 20,
    maxTextChars: 16000,
    maxChunkChars: 1400,
    maxAccessibilityFrames: 6,
    maxAccessibilityNodes: 140,
    accessibilityDepth: 5,
    maxCollectionMs: 12000
  }),
  workflow: Object.freeze({
    maxFrames: 128,
    maxElements: 720,
    maxFormValues: 360,
    maxChunks: 96,
    maxTextChars: 60000,
    maxChunkChars: 1200,
    maxAccessibilityFrames: 0,
    maxAccessibilityNodes: 0,
    accessibilityDepth: 0,
    maxCollectionMs: 20000
  })
});

// Contexts are scoped to a task, rather than whatever tab happens to be
// active when a model response arrives.
const observedTargets = new Map();
const lastObservedTargetByTask = new Map();
const committedDocuments = new Map();
// External viewers are associated with the action that opened/activated them.
// A tab is never selected merely because an unrelated, already-open tab has a
// PACS-looking title.
const viewerLeases = new Map();
const visualCaptures = new Map();
const pageContractCaptures = new Map();
const PAGE_CONTRACT_TOKEN_TTL_MS = 5 * 60 * 1000;

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

function rememberCommittedDocument(details) {
  if (!Number.isInteger(details?.tabId) || !Number.isInteger(details?.frameId)) return;
  const previous = committedDocuments.get(documentMapKey(details.tabId, details.frameId));

  committedDocuments.set(documentMapKey(details.tabId, details.frameId), {
    documentId: String(details.documentId || previous?.documentId || ""),
    url: details.url || "",
    committedAt: nowIso()
  });
}

chrome.webNavigation.onCommitted.addListener(rememberCommittedDocument);
chrome.webNavigation.onHistoryStateUpdated.addListener(rememberCommittedDocument);
chrome.webNavigation.onReferenceFragmentUpdated.addListener(rememberCommittedDocument);

chrome.webNavigation.onCommitted.addListener(details => {
  noteViewerTabEvent(details?.tabId, "navigation", {
    url: details?.url,
    documentId: details?.documentId,
    frameId: details?.frameId
  });
});

chrome.tabs.onCreated.addListener(tab => {
  noteViewerTabEvent(tab?.id, "created", { tab });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo?.status || changeInfo?.url || changeInfo?.title) {
    noteViewerTabEvent(tabId, "updated", { tab, changeInfo });
  }
});

chrome.tabs.onActivated.addListener(activeInfo => {
  noteViewerTabEvent(activeInfo?.tabId, "activated", { windowId: activeInfo?.windowId });
});

chrome.tabs.onRemoved.addListener(tabId => {
  for (const key of committedDocuments.keys()) {
    if (key.startsWith(`${tabId}:`)) committedDocuments.delete(key);
  }

  for (const [contextId, target] of observedTargets) {
    if (target.tabId === tabId) observedTargets.delete(contextId);
  }

  for (const lease of viewerLeases.values()) {
    lease.candidates.delete(tabId);
    if (lease.viewerTabId === tabId) {
      lease.status = "lost";
      lease.error = "The associated viewer tab was closed.";
    }
  }

  for (const [captureId, capture] of visualCaptures) {
    if (capture.tabId === tabId) visualCaptures.delete(captureId);
  }

  trimTargets();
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

function tabsGet(tabId) {
  return new Promise((resolve, reject) => {
    chrome.tabs.get(tabId, tab => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(tab);
    });
  });
}

function tabsUpdate(tabId, updateProperties) {
  return new Promise((resolve, reject) => {
    chrome.tabs.update(tabId, updateProperties, tab => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(tab);
    });
  });
}

function tabsRemove(tabId) {
  return new Promise((resolve, reject) => {
    chrome.tabs.remove(tabId, () => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve();
    });
  });
}

function focusWindow(windowId) {
  if (!Number.isInteger(windowId) || !chrome.windows?.update) return Promise.resolve();
  return new Promise((resolve, reject) => {
    chrome.windows.update(windowId, { focused: true }, () => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve();
    });
  });
}

function tabsSendMessage(tabId, message, options = {}) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, options, response => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(response);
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

function getAllFrames(tabId) {
  return new Promise((resolve, reject) => {
    chrome.webNavigation.getAllFrames({ tabId }, frames => {
      const error = runtimeError();
      if (error) reject(error);
      else resolve(frames || []);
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

function documentMapKey(tabId, frameId) {
  return `${tabId}:${frameId}`;
}

function cleanTaskId(value) {
  const taskId = String(value || "default").trim();
  return taskId.slice(0, 160) || "default";
}

function contextMode(value) {
  const normalized = String(value || "deep").toLowerCase();
  return ["light", "workflow"].includes(normalized) ? normalized : "deep";
}

function getContextLimits(mode) {
  return CONTEXT_LIMITS[contextMode(mode)];
}

function nowIso() {
  return new Date().toISOString();
}

function newViewerLeaseId() {
  const suffix = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `viewer-${suffix}`;
}

function newVisualCaptureId() {
  const suffix = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `visual-${suffix}`;
}

function normalizeViewerExpectation(value) {
  if (typeof value === "string") {
    return { kind: value.trim().toLowerCase() || "viewer", urlIncludes: [], titleIncludes: [] };
  }
  if (!value || typeof value !== "object") return { kind: "viewer", urlIncludes: [], titleIncludes: [] };
  return {
    kind: String(value.kind || value.id || "viewer").trim().toLowerCase(),
    urlIncludes: Array.isArray(value.urlIncludes)
      ? value.urlIncludes.map(item => String(item).trim().toLowerCase()).filter(Boolean).slice(0, 12)
      : [],
    titleIncludes: Array.isArray(value.titleIncludes)
      ? value.titleIncludes.map(item => String(item).trim().toLowerCase()).filter(Boolean).slice(0, 12)
      : []
  };
}

function viewerKindTerms(kind) {
  if (kind === "pacs") return ["pacs", "xero"];
  if (kind === "xero") return ["xero"];
  return kind && kind !== "viewer" ? [kind] : ["viewer", "pacs", "xero"];
}

function viewerCandidateMatches(candidate, expected) {
  const url = String(candidate.url || candidate.tab?.url || "").toLowerCase();
  const title = String(candidate.title || candidate.tab?.title || "").toLowerCase();
  const kindMatch = viewerKindTerms(expected.kind).some(term => url.includes(term) || title.includes(term));
  const urlMatch = !expected.urlIncludes.length || expected.urlIncludes.some(term => url.includes(term));
  const titleMatch = !expected.titleIncludes.length || expected.titleIncludes.some(term => title.includes(term));
  return kindMatch && urlMatch && titleMatch;
}

function candidateScore(candidate, lease) {
  let score = 0;
  if (candidate.openerTabId === lease.sourceTabId) score += 100;
  if (candidate.ownership === "created") score += 40;
  if (candidate.events.has("activated")) score += 20;
  if (candidate.events.has("navigation")) score += 15;
  if (candidate.events.has("updated")) score += 10;
  if (candidate.windowId === lease.sourceWindowId) score += 5;
  if (viewerCandidateMatches(candidate, lease.expectedViewer)) score += 30;
  return score;
}

function trimViewerLeases() {
  const now = Date.now();
  for (const [leaseId, lease] of viewerLeases) {
    if (now - lease.createdAtMs > VIEWER_LEASE_TTL_MS) {
      cleanupExpiredViewerLease(lease).catch(() => {});
      viewerLeases.delete(leaseId);
    }
  }
  if (viewerLeases.size <= MAX_VIEWER_LEASES) return;
  const ordered = [...viewerLeases.values()].sort((a, b) => a.createdAtMs - b.createdAtMs);
  for (const lease of ordered.slice(0, viewerLeases.size - MAX_VIEWER_LEASES)) {
    cleanupExpiredViewerLease(lease).catch(() => {});
    viewerLeases.delete(lease.leaseId);
  }
}

async function cleanupExpiredViewerLease(lease) {
  const ownedTabIds = lease.status === "resolved" && lease.ownership === "created"
    ? [lease.viewerTabId]
    : [...lease.candidates.values()]
      .filter(candidate => candidate.ownership === "created" && candidate.openerTabId === lease.sourceTabId)
      .map(candidate => candidate.tabId);
  for (const tabId of new Set(ownedTabIds.filter(Number.isInteger))) {
    try { await tabsRemove(tabId); } catch (_) { /* The tab may already be closed. */ }
  }
}

function noteViewerTabEvent(tabId, eventType, details = {}) {
  if (!Number.isInteger(tabId)) return;
  const at = Date.now();
  trimViewerLeases();
  for (const lease of viewerLeases.values()) {
    if (lease.status !== "pending" || at < lease.createdAtMs || tabId === lease.sourceTabId) continue;

    const suppliedTab = details.tab;
    const windowId = suppliedTab?.windowId ?? details.windowId;

    const existedAtStart = lease.existingTabIds.has(tabId);
    // Reused tabs become eligible only because they were activated or navigated
    // after BEGIN; an arbitrary update to an old background tab is insufficient.
    const existing = lease.candidates.get(tabId);
    if (!existing && existedAtStart && eventType !== "activated" && eventType !== "navigation") continue;

    const candidate = existing || {
      tabId,
      ownership: existedAtStart ? "reused" : "created",
      firstSeenAtMs: at,
      openerTabId: suppliedTab?.openerTabId,
      windowId,
      events: new Set()
    };
    candidate.events.add(eventType);
    candidate.lastSeenAtMs = at;
    if (suppliedTab) {
      candidate.tab = suppliedTab;
      candidate.url = suppliedTab.url || candidate.url;
      candidate.title = suppliedTab.title || candidate.title;
      candidate.windowId = suppliedTab.windowId ?? candidate.windowId;
      candidate.openerTabId = suppliedTab.openerTabId ?? candidate.openerTabId;
    }
    if (details.url) candidate.url = details.url;
    if (details.documentId && (details.frameId === 0 || details.frameId == null)) {
      candidate.documentId = String(details.documentId);
    }
    if (details.changeInfo?.url) candidate.url = details.changeInfo.url;
    if (details.changeInfo?.title) candidate.title = details.changeInfo.title;
    lease.candidates.set(tabId, candidate);
  }
}

async function beginViewerLease(message) {
  trimViewerLeases();
  const sourceTarget = message?.sourceTarget || message?.target || {};
  if (!Number.isInteger(sourceTarget.tabId)) {
    return { error: "A source tab is required to begin an external viewer lease.", code: "viewer_source_required" };
  }

  let sourceTab;
  try {
    sourceTab = await tabsGet(sourceTarget.tabId);
  } catch (error) {
    return { error: `The source tab is unavailable: ${error.message}`, code: "viewer_source_unavailable" };
  }

  const frameId = Number.isInteger(sourceTarget.frameId) ? sourceTarget.frameId : 0;
  const currentSourceDocument = currentDocumentId(sourceTab.id, frameId, { url: sourceTab.url || "" });
  if (sourceTarget.documentId && currentSourceDocument && sourceTarget.documentId !== currentSourceDocument) {
    return { error: "The source document changed before the viewer action.", code: "viewer_source_stale" };
  }

  const existingTabs = await tabsQuery({});
  const leaseId = newViewerLeaseId();
  const lease = {
    leaseId,
    runId: String(message.runId || "").slice(0, 160),
    recordId: String(message.recordId || "").slice(0, 160),
    actionId: String(message.actionId || "").slice(0, 160),
    sourceTabId: sourceTab.id,
    sourceWindowId: sourceTab.windowId,
    sourceTarget: {
      tabId: sourceTab.id,
      frameId,
      url: sourceTarget.url || sourceTab.url || "",
      documentId: sourceTarget.documentId || currentSourceDocument || ""
    },
    expectedViewer: normalizeViewerExpectation(message.expectedViewer),
    requireVerification: message.requireVerification !== false,
    existingTabIds: new Set(existingTabs.map(tab => tab.id).filter(Number.isInteger)),
    candidates: new Map(),
    createdAtMs: Date.now(),
    status: "pending"
  };
  viewerLeases.set(leaseId, lease);
  trimViewerLeases();
  return { ok: true, leaseId, sourceTarget: lease.sourceTarget, expiresInMs: VIEWER_LEASE_TTL_MS };
}

function publicCandidate(candidate, lease) {
  return {
    tabId: candidate.tabId,
    ownership: candidate.ownership,
    openerMatched: candidate.openerTabId === lease.sourceTabId,
    events: [...candidate.events],
    score: candidateScore(candidate, lease)
  };
}

async function hydrateViewerCandidates(lease) {
  for (const candidate of lease.candidates.values()) {
    try {
      const tab = await tabsGet(candidate.tabId);
      candidate.tab = tab;
      candidate.url = tab.url || candidate.url;
      candidate.title = tab.title || candidate.title;
      candidate.windowId = tab.windowId;
      candidate.openerTabId = tab.openerTabId ?? candidate.openerTabId;
    } catch (_) {
      lease.candidates.delete(candidate.tabId);
    }
  }
}

function normalizedVerificationTerms(value) {
  if (!Array.isArray(value)) return [];
  return value.map(item => String(item || "").trim().toLowerCase()).filter(Boolean).slice(0, 12);
}

function verificationTermMatches(searchable, term) {
  const escaped = String(term || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(searchable);
}

async function verifyViewerCandidate(candidate, verification = {}, required = false) {
  const identityTerms = normalizedVerificationTerms(verification.identityTerms);
  const reportTerms = normalizedVerificationTerms(verification.reportTerms);
  if (required && (!identityTerms.length || !reportTerms.length)) {
    return { ok: false, code: "viewer_verification_required" };
  }
  if (!identityTerms.length && !reportTerms.length) {
    return { ok: true, identityVerified: false, reportVerified: false };
  }

  try {
    const frames = await getAllFrames(candidate.tabId);
    const snapshots = [];
    for (const frame of (frames.length ? frames : [{ frameId: 0 }]).slice(0, 6)) {
      try {
        const snapshot = await tabsSendMessage(candidate.tabId, {
          type: "GET_PAGE_CONTEXT",
          snapshotOptions: {
            snapshotMode: "light",
            maxElements: 20,
            maxFormValues: 10,
            maxChunks: 5,
            maxTextChars: 5000,
            maxChunkChars: 1000
          }
        }, { frameId: frame.frameId });
        if (snapshot) snapshots.push(snapshot);
      } catch (_) {
        // PACS viewers often contain inaccessible cross-origin utility frames.
      }
    }
    if (!snapshots.length) return { ok: false, code: "viewer_verification_unavailable" };
    const searchable = snapshots.flatMap(snapshot => [
      snapshot?.title,
      snapshot?.text,
      ...(snapshot?.chunks || []).map(chunk => chunk?.text)
    ]).filter(Boolean).join("\n").toLowerCase();
    const missingIdentity = identityTerms.filter(term => !verificationTermMatches(searchable, term));
    const missingReport = reportTerms.filter(term => !verificationTermMatches(searchable, term));
    if (missingIdentity.length || missingReport.length) {
      return { ok: false, code: "viewer_verification_mismatch" };
    }
    return {
      ok: true,
      identityVerified: identityTerms.length > 0,
      reportVerified: reportTerms.length > 0
    };
  } catch (_) {
    return { ok: false, code: "viewer_verification_unavailable" };
  }
}

async function resolveViewerLease(message) {
  trimViewerLeases();
  const lease = viewerLeases.get(String(message?.leaseId || ""));
  if (!lease) return { error: "Viewer lease was not found or expired.", code: "viewer_lease_missing" };
  if (lease.status === "resolved") return { ok: true, lease: lease.publicLease };
  if (lease.status !== "pending") return { error: lease.error || "Viewer lease is not active.", code: "viewer_lease_inactive" };

  const waitMs = Math.max(0, Math.min(Number(message.waitMs) || 0, 15000));
  if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
  await hydrateViewerCandidates(lease);

  const matching = [...lease.candidates.values()]
    .filter(candidate => viewerCandidateMatches(candidate, lease.expectedViewer))
    .sort((a, b) => candidateScore(b, lease) - candidateScore(a, lease));
  if (!matching.length) {
    return {
      error: "No event-associated external viewer matched the expected application.",
      code: "viewer_not_associated"
    };
  }

  const best = matching[0];
  const second = matching[1];
  if (second && candidateScore(best, lease) - candidateScore(second, lease) < 20) {
    return {
      error: "More than one external viewer could belong to this action; user review is required.",
      code: "viewer_ambiguous",
      candidates: matching.slice(0, 4).map(candidate => publicCandidate(candidate, lease))
    };
  }

  const verification = await verifyViewerCandidate(
    best,
    message.verification || {},
    lease.requireVerification
  );
  if (!verification.ok) {
    return {
      error: "The associated viewer did not pass patient/report verification.",
      code: verification.code
    };
  }

  const documentId = best.documentId || currentDocumentId(best.tabId, 0, { url: best.url || "" });
  lease.viewerTabId = best.tabId;
  lease.ownership = best.ownership;
  lease.status = "resolved";
  lease.publicLease = {
    leaseId: lease.leaseId,
    runId: lease.runId,
    recordId: lease.recordId,
    actionId: lease.actionId,
    sourceTarget: lease.sourceTarget,
    viewerTarget: { tabId: best.tabId, frameId: 0, url: best.url || "", documentId },
    ownership: best.ownership,
    verified: verification.identityVerified && verification.reportVerified,
    identityVerified: Boolean(verification.identityVerified),
    reportVerified: Boolean(verification.reportVerified)
  };
  return { ok: true, lease: lease.publicLease };
}

async function releaseViewerLease(message) {
  trimViewerLeases();
  const leaseId = String(message?.leaseId || "");
  const lease = viewerLeases.get(leaseId);
  if (!lease) return { error: "Viewer lease was not found or expired.", code: "viewer_lease_missing" };

  const result = { ok: true, leaseId, viewerClosed: false, sourceRestored: false };
  if (message.closeCreated !== false) {
    const ownedTabIds = lease.status === "resolved" && lease.ownership === "created"
      ? [lease.viewerTabId]
      : [...lease.candidates.values()]
        .filter(candidate => candidate.ownership === "created" && candidate.openerTabId === lease.sourceTabId)
        .map(candidate => candidate.tabId);
    for (const tabId of new Set(ownedTabIds.filter(Number.isInteger))) {
      try {
        await tabsRemove(tabId);
        result.viewerClosed = true;
      } catch (error) {
        result.closeError = error.message;
      }
    }
  }
  if (message.restoreSource !== false) {
    try {
      await tabsUpdate(lease.sourceTabId, { active: true });
      await focusWindow(lease.sourceWindowId);
      result.sourceRestored = true;
    } catch (error) {
      result.restoreError = error.message;
    }
  }
  viewerLeases.delete(leaseId);
  return result;
}

function newContextId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `context-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function currentDocumentId(tabId, frameId, frame = {}) {
  return String(
    frame.documentId ||
    committedDocuments.get(documentMapKey(tabId, frameId))?.documentId ||
    ""
  );
}

function trimTargets() {
  const cutoff = Date.now() - CONTEXT_TARGET_TTL_MS;

  for (const [contextId, target] of observedTargets) {
    if (Date.parse(target.observedAt || "") < cutoff) observedTargets.delete(contextId);
  }

  while (observedTargets.size > MAX_CONTEXT_TARGETS) {
    observedTargets.delete(observedTargets.keys().next().value);
  }

  for (const [taskId, target] of lastObservedTargetByTask) {
    if (!target?.contextId || !observedTargets.has(target.contextId)) {
      lastObservedTargetByTask.delete(taskId);
    }
  }
}

function rememberObservedTarget(taskId, target) {
  trimTargets();
  observedTargets.set(target.contextId, target);
  lastObservedTargetByTask.set(taskId, target);
}

function normalizeTargetRef(value = {}) {
  if (!value || typeof value !== "object") return {};

  return {
    contextId: value.contextId ? String(value.contextId) : "",
    tabId: Number.isInteger(value.tabId) ? value.tabId : undefined,
    frameId: Number.isInteger(value.frameId) ? value.frameId : undefined,
    url: typeof value.url === "string" ? value.url : "",
    documentId: value.documentId ? String(value.documentId) : ""
  };
}

function targetForFrame(contextTarget, frame) {
  const frameId = Number.isInteger(frame.frameId) ? frame.frameId : 0;
  return {
    contextId: contextTarget.contextId,
    taskId: contextTarget.taskId,
    tabId: contextTarget.tabId,
    frameId,
    url: frame.url || "",
    documentId: currentDocumentId(contextTarget.tabId, frameId, frame),
    observedAt: contextTarget.observedAt
  };
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";

  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }

  return btoa(binary);
}

async function compressScreenshot(dataUrl) {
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
    const base64 = arrayBufferToBase64(await outputBlob.arrayBuffer());

    return {
      dataUrl: `data:image/jpeg;base64,${base64}`,
      mediaType: "image/jpeg",
      width,
      height,
      bytes: outputBlob.size,
      capturedAt: new Date().toISOString()
    };
  } catch (error) {
    return {
      dataUrl,
      mediaType: dataUrl.slice(5, dataUrl.indexOf(";")) || "image/png",
      width: 0,
      height: 0,
      bytes: Math.round(dataUrl.length * 0.75),
      capturedAt: new Date().toISOString(),
      warning: `Screenshot captured but could not be compressed: ${error.message}`
    };
  }
}

async function captureScreenshotForTab(tab) {
  const dataUrl = await captureVisibleTab(tab.windowId, { format: "png" });
  const screenshot = await compressScreenshot(dataUrl);

  if (screenshot.bytes > SCREENSHOT_MAX_BYTES) {
    return {
      omitted: true,
      bytes: screenshot.bytes,
      capturedAt: screenshot.capturedAt,
      warning: `Screenshot omitted because it exceeds the ${SCREENSHOT_MAX_BYTES}-byte context limit.`
    };
  }

  return screenshot;
}

function trimVisualCaptures() {
  const cutoff = Date.now() - VISUAL_CAPTURE_TTL_MS;
  for (const [captureId, capture] of visualCaptures) {
    if (Date.parse(capture.capturedAt || "") < cutoff) visualCaptures.delete(captureId);
  }
  while (visualCaptures.size > VISUAL_MAX_CAPTURES) {
    visualCaptures.delete(visualCaptures.keys().next().value);
  }
}

function visualTileRanges(total, tileSize = VISUAL_TILE_SIZE, overlap = VISUAL_TILE_OVERLAP) {
  const ranges = [];
  let start = 0;
  while (start < total) {
    const size = Math.min(tileSize, total - start);
    ranges.push({ start, size });
    if (start + size >= total) break;
    start += Math.max(1, size - overlap);
  }
  return ranges;
}

function publicVisualCapture(capture) {
  return {
    captureId: capture.captureId,
    url: capture.url,
    documentId: capture.documentId,
    capturedAt: capture.capturedAt,
    coordinateSpace: "document-css-px",
    contentWidth: capture.contentWidth,
    contentHeight: capture.contentHeight,
    deviceScaleFactor: capture.deviceScaleFactor,
    tileOverlap: VISUAL_TILE_OVERLAP,
    totalBytes: capture.totalBytes,
    tiles: capture.tiles.map(tile => ({
      index: tile.index,
      row: tile.row,
      column: tile.column,
      x: tile.x,
      y: tile.y,
      width: tile.width,
      height: tile.height,
      mediaType: tile.mediaType,
      bytes: tile.bytes,
      dataUrl: tile.dataUrl
    }))
  };
}

async function captureFullPageVisual(target, { remember = true } = {}) {
  const verified = await validateActionTarget({ ...target, frameId: 0 });
  if (verified.error) throw new Error(verified.error);
  const debuggerTarget = { tabId: target.tabId };
  let attached = false;

  try {
    await debuggerAttach(debuggerTarget, "1.3");
    attached = true;
    await debuggerSendCommand(debuggerTarget, "Page.enable");
    const metrics = await debuggerSendCommand(debuggerTarget, "Page.getLayoutMetrics");
    const contentSize = metrics.cssContentSize || metrics.contentSize || {};
    const contentWidth = Math.ceil(Number(contentSize.width) || 0);
    const contentHeight = Math.ceil(Number(contentSize.height) || 0);

    if (!contentWidth || !contentHeight) throw new Error("The page did not report a capturable document size.");

    const xRanges = visualTileRanges(contentWidth);
    const yRanges = visualTileRanges(contentHeight);
    if (xRanges.length * yRanges.length > VISUAL_MAX_TILES) {
      const error = new Error(`Full-page visual capture needs ${xRanges.length * yRanges.length} tiles, exceeding the ${VISUAL_MAX_TILES}-tile limit.`);
      error.code = "VISUAL_CAPTURE_TOO_LARGE";
      throw error;
    }

    const tiles = [];
    let totalBytes = 0;
    for (let row = 0; row < yRanges.length; row += 1) {
      for (let column = 0; column < xRanges.length; column += 1) {
        const xRange = xRanges[column];
        const yRange = yRanges[row];
        const result = await debuggerSendCommand(debuggerTarget, "Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
          fromSurface: true,
          clip: {
            x: xRange.start,
            y: yRange.start,
            width: xRange.size,
            height: yRange.size,
            scale: 1
          }
        });
        const data = String(result.data || "");
        const bytes = Math.floor(data.length * 0.75);
        totalBytes += bytes;
        if (!data || totalBytes > VISUAL_MAX_TOTAL_BYTES) {
          const error = new Error(`Full-page visual capture exceeds the ${VISUAL_MAX_TOTAL_BYTES}-byte limit.`);
          error.code = "VISUAL_CAPTURE_TOO_LARGE";
          throw error;
        }
        tiles.push({
          index: tiles.length,
          row,
          column,
          x: xRange.start,
          y: yRange.start,
          width: xRange.size,
          height: yRange.size,
          mediaType: "image/png",
          bytes,
          dataUrl: `data:image/png;base64,${data}`
        });
      }
    }

    const capture = {
      captureId: newVisualCaptureId(),
      tabId: target.tabId,
      url: verified.tab.url || target.url || "",
      documentId: verified.documentId || target.documentId || "",
      capturedAt: nowIso(),
      contentWidth,
      contentHeight,
      deviceScaleFactor: Number(metrics.cssVisualViewport?.scale) || 1,
      totalBytes,
      tiles
    };
    if (remember) {
      trimVisualCaptures();
      visualCaptures.set(capture.captureId, capture);
    }
    return capture;
  } finally {
    if (attached) await debuggerDetach(debuggerTarget);
  }
}

async function captureVisualContextForMessage(message) {
  const resolved = resolveActionTarget(message, { frameId: 0 });
  if (resolved.error) return resolved;
  try {
    const capture = await captureFullPageVisual(resolved.target);
    return {
      ok: true,
      visualContext: publicVisualCapture(capture),
      target: { ...resolved.target, documentId: capture.documentId, url: capture.url }
    };
  } catch (error) {
    return { error: error.message || "Could not capture the full page.", code: error.code || "VISUAL_CAPTURE_FAILED" };
  }
}

function tileForVisualPoint(capture, x, y) {
  return capture.tiles.find(tile =>
    x >= tile.x && x < tile.x + tile.width && y >= tile.y && y < tile.y + tile.height
  ) || null;
}

async function visualPatchVector(capture, x, y) {
  const tile = tileForVisualPoint(capture, x, y);
  if (!tile) throw new Error("Visual target is outside the captured tiles.");
  const blob = await (await fetch(tile.dataUrl)).blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const sampleSize = 96;
    const relativeX = (x - tile.x) * (bitmap.width / tile.width);
    const relativeY = (y - tile.y) * (bitmap.height / tile.height);
    const sourceX = Math.max(0, Math.min(bitmap.width - sampleSize, relativeX - sampleSize / 2));
    const sourceY = Math.max(0, Math.min(bitmap.height - sampleSize, relativeY - sampleSize / 2));
    const sourceWidth = Math.min(sampleSize, bitmap.width - sourceX);
    const sourceHeight = Math.min(sampleSize, bitmap.height - sourceY);
    const canvas = new OffscreenCanvas(16, 16);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, 16, 16);
    const pixels = context.getImageData(0, 0, 16, 16).data;
    const vector = [];
    for (let index = 0; index < pixels.length; index += 4) {
      vector.push(Math.round((pixels[index] * 0.299) + (pixels[index + 1] * 0.587) + (pixels[index + 2] * 0.114)));
    }
    return vector;
  } finally {
    bitmap.close?.();
  }
}

function visualPatchDifference(left, right) {
  if (!left?.length || left.length !== right?.length) return 1;
  return left.reduce((sum, value, index) => sum + Math.abs(value - right[index]), 0) / (left.length * 255);
}

function visualReferenceForAction(action, target) {
  const reference = action?.visualReference;
  const patchVector = Array.isArray(reference?.patchVector) ? reference.patchVector.map(Number) : [];
  const validVector = patchVector.length === 256 &&
    patchVector.every(value => Number.isInteger(value) && value >= 0 && value <= 255);
  const contentWidth = Number(reference?.contentWidth);
  const contentHeight = Number(reference?.contentHeight);
  const capturedAtMs = Date.parse(String(reference?.capturedAt || ""));
  if (
    !reference ||
    String(reference.captureId || "") !== String(action.captureId || "") ||
    !validVector ||
    !Number.isFinite(capturedAtMs) ||
    capturedAtMs < Date.now() - VISUAL_CAPTURE_TTL_MS ||
    capturedAtMs > Date.now() + 60_000 ||
    !Number.isFinite(contentWidth) || contentWidth < 1 ||
    !Number.isFinite(contentHeight) || contentHeight < 1
  ) {
    return null;
  }
  return {
    captureId: String(reference.captureId),
    tabId: target.tabId,
    url: String(reference.url || ""),
    documentId: String(reference.documentId || ""),
    capturedAt: new Date(capturedAtMs).toISOString(),
    contentWidth,
    contentHeight,
    deviceScaleFactor: Number(reference.deviceScaleFactor) || 1,
    patchVector
  };
}

function flattenFrameTree(node, output = []) {
  if (!node?.frame) return output;

  output.push({
    frameId: node.frame.id,
    parentFrameId: node.frame.parentId || "",
    url: node.frame.url || "",
    name: node.frame.name || "",
    securityOrigin: node.frame.securityOrigin || ""
  });

  for (const child of node.childFrames || []) {
    flattenFrameTree(child, output);
  }

  return output;
}

function axValue(value) {
  if (!value || typeof value !== "object") return "";
  const raw = value.value;
  if (raw === undefined || raw === null) return "";
  if (typeof raw === "object") return JSON.stringify(raw).slice(0, 300);
  return String(raw).slice(0, 300);
}

function normalizeAxNode(node) {
  const properties = {};

  for (const prop of node.properties || []) {
    if (prop?.name) properties[prop.name] = axValue(prop.value);
  }

  return {
    nodeId: String(node.nodeId || ""),
    parentId: String(node.parentId || ""),
    childIds: Array.isArray(node.childIds) ? node.childIds.slice(0, 40).map(String) : [],
    frameId: String(node.frameId || ""),
    role: axValue(node.role),
    name: axValue(node.name),
    value: axValue(node.value),
    description: axValue(node.description),
    ignored: Boolean(node.ignored),
    properties
  };
}

async function getAccessibilityTree(tabId, limits) {
  const target = { tabId };
  const warnings = [];
  const frames = [];
  const deadline = Date.now() + Math.min(limits.maxCollectionMs, 8000);

  if (!limits.maxAccessibilityFrames || !limits.maxAccessibilityNodes) {
    return {
      capturedAt: nowIso(),
      frames,
      warnings: ["Accessibility extraction is disabled for lightweight context."]
    };
  }

  try {
    await debuggerAttach(target, "1.3");
    await debuggerSendCommand(target, "Accessibility.enable");

    const frameTree = await debuggerSendCommand(target, "Page.getFrameTree");
    const cdpFrames = flattenFrameTree(frameTree.frameTree).slice(0, limits.maxAccessibilityFrames);

    for (const frame of cdpFrames) {
      if (Date.now() >= deadline) {
        warnings.push("Accessibility extraction stopped at its context time limit.");
        break;
      }

      try {
        const result = await debuggerSendCommand(target, "Accessibility.getFullAXTree", {
          depth: limits.accessibilityDepth,
          frameId: frame.frameId
        });

        frames.push({
          frameId: frame.frameId,
          url: frame.url,
          nodes: (result.nodes || []).slice(0, limits.maxAccessibilityNodes).map(normalizeAxNode),
          truncated: (result.nodes || []).length > limits.maxAccessibilityNodes
        });
      } catch (error) {
        warnings.push(`Accessibility tree unavailable for frame ${frame.url || frame.frameId}: ${error.message}`);
      }
    }
  } catch (error) {
    warnings.push(`Accessibility extraction unavailable: ${error.message}`);
  } finally {
    await debuggerDetach(target);
  }

  return {
    capturedAt: nowIso(),
    frames,
    warnings
  };
}

function normalizeFrameInfo(frame, tabId) {
  return {
    frameId: frame.frameId,
    parentFrameId: frame.parentFrameId ?? -1,
    url: frame.url || "",
    documentId: currentDocumentId(tabId, frame.frameId, frame),
    errorOccurred: Boolean(frame.errorOccurred)
  };
}

function truncateText(value, maxLength) {
  return String(value || "").slice(0, Math.max(0, maxLength));
}

function limitFrameSnapshot(snapshot, frame, limits) {
  const perFrameTextChars = Math.max(800, Math.floor(limits.maxTextChars / limits.maxFrames));
  const perFrameChunks = Math.max(1, Math.ceil(limits.maxChunks / limits.maxFrames));
  const perFrameElements = Math.max(1, Math.ceil(limits.maxElements / limits.maxFrames));
  const perFrameFormValues = Math.max(1, Math.ceil(limits.maxFormValues / limits.maxFrames));
  let remainingText = perFrameTextChars;
  const chunks = [];

  for (const chunk of snapshot?.chunks || []) {
    if (!remainingText || chunks.length >= perFrameChunks) break;

    const text = truncateText(chunk?.text, Math.min(limits.maxChunkChars, remainingText));
    if (!text) continue;

    chunks.push({ ...chunk, text });
    remainingText -= text.length;
  }

  return {
    ...snapshot,
    frameId: frame.frameId,
    parentFrameId: frame.parentFrameId ?? -1,
    url: snapshot?.url || frame.url || "",
    text: truncateText(chunks.map(chunk => chunk.text).join("\n"), perFrameTextChars),
    elements: (snapshot?.elements || []).slice(0, perFrameElements),
    formValues: (snapshot?.formValues || []).slice(0, perFrameFormValues),
    chunks,
    truncated: {
      text: String(snapshot?.text || "").length > perFrameTextChars,
      elements: (snapshot?.elements || []).length > perFrameElements,
      formValues: (snapshot?.formValues || []).length > perFrameFormValues,
      chunks: (snapshot?.chunks || []).length > perFrameChunks
    }
  };
}

function annotateFrameSnapshot(snapshot, frame, limits) {
  const frameId = frame.frameId;
  const frameUrl = frame.url || snapshot?.url || "";
  const limited = limitFrameSnapshot(snapshot, frame, limits);

  return {
    ...limited,
    frameId,
    parentFrameId: frame.parentFrameId ?? -1,
    url: limited.url || frameUrl,
    elements: (limited.elements || []).map(element => ({ ...element, frameId })),
    formValues: (limited.formValues || []).map(value => ({ ...value, frameId })),
    chunks: (limited.chunks || []).map(chunk => ({ ...chunk, frameId })),
    scrollableRegions: (limited.scrollableRegions || []).map(region => ({ ...region, frameId }))
  };
}

function aggregateFrameSnapshots(tab, frames, snapshots, warnings, limits, contextTarget) {
  const accessibleFrames = snapshots.map(item => item.snapshot);
  const elements = accessibleFrames.flatMap(frame => frame.elements || []).slice(0, limits.maxElements);
  const formValues = accessibleFrames.flatMap(frame => frame.formValues || []).slice(0, limits.maxFormValues);
  const chunks = accessibleFrames.flatMap(frame => frame.chunks || []).slice(0, limits.maxChunks);
  const scrollableRegions = accessibleFrames.flatMap(frame => frame.scrollableRegions || []).slice(0, 256);
  const text = chunks.map(chunk => chunk.text).join("\n\n").slice(0, limits.maxTextChars);
  const mainFrame = frames.find(frame => frame.frameId === 0) || frames[0] || {};

  return {
    url: tab.url || accessibleFrames[0]?.url || "",
    title: tab.title || accessibleFrames[0]?.title || "",
    timestamp: nowIso(),
    contextMode: contextTarget.contextMode,
    context: {
      contextId: contextTarget.contextId,
      taskId: contextTarget.taskId,
      tabId: contextTarget.tabId,
      frameId: mainFrame.frameId ?? 0,
      url: mainFrame.url || tab.url || "",
      documentId: currentDocumentId(contextTarget.tabId, mainFrame.frameId ?? 0, mainFrame),
      observedAt: contextTarget.observedAt
    },
    // `target` is retained as a convenient action-routing alias for clients
    // that do not yet consume the fuller `context` property.
    target: targetForFrame(contextTarget, mainFrame),
    text,
    frames: frames.map(frame => ({ ...normalizeFrameInfo(frame, tab.id), target: targetForFrame(contextTarget, frame) })),
    accessibleFrames,
    elements,
    formValues,
    chunks,
    scrollableRegions,
    scroll: accessibleFrames.find(frame => frame.frameId === 0)?.scroll || accessibleFrames[0]?.scroll || {},
    documentScrolls: accessibleFrames.map(frame => ({
      frameId: Number(frame.frameId || 0),
      ...(frame.scroll || {})
    })),
    frameCoverage: {
      discovered: contextTarget.discoveredFrameCount,
      attempted: frames.length,
      accessible: accessibleFrames.length,
      omitted: Math.max(0, contextTarget.discoveredFrameCount - frames.length)
    },
    warnings,
    truncated: {
      frames: Boolean(contextTarget.discoveredFrameCount > frames.length),
      elements: accessibleFrames.flatMap(frame => frame.elements || []).length > elements.length,
      formValues: accessibleFrames.flatMap(frame => frame.formValues || []).length > formValues.length,
      chunks: accessibleFrames.flatMap(frame => frame.chunks || []).length > chunks.length,
      text: chunks.map(chunk => chunk.text).join("\n\n").length > text.length
    }
  };
}

function prioritizeFrames(frames, requestedFrameId) {
  const uniqueFrames = [...new Map(frames.map(frame => [frame.frameId, frame])).values()];

  return uniqueFrames.sort((left, right) => {
    const leftRank = left.frameId === requestedFrameId ? 0 : left.frameId === 0 ? 1 : 2;
    const rightRank = right.frameId === requestedFrameId ? 0 : right.frameId === 0 ? 1 : 2;
    return leftRank - rightRank || left.frameId - right.frameId;
  });
}

async function resolveObservationTab(options, taskId) {
  const requested = normalizeTargetRef(options.target || options.context || {});
  const cached = requested.contextId ? observedTargets.get(requested.contextId) : lastObservedTargetByTask.get(taskId);
  const tabId = requested.tabId ?? cached?.tabId;

  if (Number.isInteger(tabId)) return tabsGet(tabId);
  return getActiveTab();
}

async function collectDeepPageContext(options = {}) {
  const taskId = cleanTaskId(options.taskId || options.target?.taskId || options.context?.taskId);
  const mode = contextMode(options.contextMode);
  const limits = getContextLimits(mode);
  const tab = await resolveObservationTab(options, taskId);

  if (!tab?.id) {
    return { error: "No active tab found." };
  }

  const warnings = [];
  let frames = [];

  try {
    frames = await getAllFrames(tab.id);
  } catch (error) {
    warnings.push(`Could not enumerate frames: ${error.message}`);
  }

  if (!frames.length) {
    frames = [{ frameId: 0, parentFrameId: -1, url: tab.url || "" }];
  }

  const requested = normalizeTargetRef(options.target || options.context || {});
  const discoveredFrameCount = frames.length;
  frames = prioritizeFrames(frames, requested.frameId ?? 0).slice(0, limits.maxFrames);

  if (discoveredFrameCount > frames.length) {
    warnings.push(`Context limited to ${frames.length} of ${discoveredFrameCount} frames (${mode} mode).`);
  }

  const observedAt = nowIso();
  const mainFrame = frames.find(frame => frame.frameId === 0) || frames[0];
  const contextTarget = {
    contextId: newContextId(),
    taskId,
    tabId: tab.id,
    frameId: mainFrame?.frameId ?? 0,
    url: mainFrame?.url || tab.url || "",
    documentId: currentDocumentId(tab.id, mainFrame?.frameId ?? 0, mainFrame),
    observedAt,
    contextMode: mode,
    discoveredFrameCount,
    frames: new Map()
  };

  for (const frame of frames) {
    contextTarget.frames.set(frame.frameId, targetForFrame(contextTarget, frame));
  }

  const snapshots = [];
  const deadline = Date.now() + limits.maxCollectionMs;
  const perFrameLimits = { ...limits, maxFrames: Math.max(1, frames.length) };

  for (const frame of frames) {
    if (Date.now() >= deadline) {
      warnings.push(`Context collection stopped after ${limits.maxCollectionMs}ms (${mode} mode).`);
      break;
    }

    try {
      const snapshot = await tabsSendMessage(
        tab.id,
        {
          type: "GET_FRAME_CONTEXT",
          snapshotOptions: {
            snapshotMode: mode,
            textChars: Math.max(800, Math.floor(perFrameLimits.maxTextChars / perFrameLimits.maxFrames)),
            chunks: Math.max(1, Math.ceil(perFrameLimits.maxChunks / perFrameLimits.maxFrames)),
            chunkChars: perFrameLimits.maxChunkChars,
            elements: Math.max(1, Math.ceil(perFrameLimits.maxElements / perFrameLimits.maxFrames)),
            formValues: Math.max(1, Math.ceil(perFrameLimits.maxFormValues / perFrameLimits.maxFrames))
          }
        },
        { frameId: frame.frameId }
      );

      if (snapshot?.error) {
        warnings.push(`Frame ${frame.url || frame.frameId}: ${snapshot.error}`);
        continue;
      }

      snapshots.push({
        frame,
        snapshot: annotateFrameSnapshot(snapshot || {}, frame, perFrameLimits)
      });
    } catch (error) {
      warnings.push(`Frame ${frame.url || frame.frameId} inaccessible: ${error.message}`);
    }
  }

  const page = aggregateFrameSnapshots(tab, frames, snapshots, warnings, limits, contextTarget);
  rememberObservedTarget(taskId, contextTarget);

  if (options.includeScreenshot && mode === "deep") {
    try {
      const activeTab = await getActiveTab();

      if (activeTab?.id !== tab.id) {
        page.warnings.push("Screenshot omitted because the observed tab is no longer the visible tab.");
      } else {
        page.screenshot = await captureScreenshotForTab(tab);
      }

      if (page.screenshot?.warning) {
        page.warnings.push(page.screenshot.warning);
      }
    } catch (error) {
      page.warnings.push(`Screenshot capture failed: ${error.message}`);
    }
  } else if (options.includeScreenshot) {
    page.warnings.push("Screenshot omitted in lightweight context mode.");
  }

  if (options.includeAccessibility && mode === "deep") {
    page.accessibility = await getAccessibilityTree(tab.id, limits);
    page.warnings.push(...(page.accessibility.warnings || []));
  } else if (options.includeAccessibility) {
    page.warnings.push("Accessibility tree omitted in lightweight context mode.");
  }

  return { tab, page };
}

function resolveActionTarget(message, action) {
  const taskId = cleanTaskId(
    message.taskId || action.taskId || message.target?.taskId || action.target?.taskId || action.context?.taskId
  );
  const reference = normalizeTargetRef(
    message.target || message.context || action.target || action.targetContext || action.context || {
      contextId: message.contextId || action.contextId
    }
  );
  const stored = reference.contextId
    ? observedTargets.get(reference.contextId)
    : lastObservedTargetByTask.get(taskId);

  if (reference.contextId && !stored && !Number.isInteger(reference.tabId)) {
    return { error: "The action context has expired. Collect fresh page context and re-plan." };
  }

  const frameId = Number.isInteger(action.frameId)
    ? action.frameId
    : Number.isInteger(reference.frameId)
      ? reference.frameId
      : stored?.frameId ?? 0;
  const storedFrameTarget = stored?.frames?.get(frameId);
  const target = {
    contextId: reference.contextId || stored?.contextId || "",
    taskId,
    tabId: reference.tabId ?? storedFrameTarget?.tabId ?? stored?.tabId,
    frameId,
    url: reference.url || storedFrameTarget?.url || "",
    documentId: reference.documentId || storedFrameTarget?.documentId || ""
  };

  if (!Number.isInteger(target.tabId)) {
    return { error: "Action is missing a target context. Collect page context and re-plan before executing." };
  }

  return { target };
}

async function validateActionTarget(target) {
  let tab;

  try {
    tab = await tabsGet(target.tabId);
  } catch (error) {
    return { error: `Target tab is unavailable: ${error.message}` };
  }

  let frames;
  try {
    frames = await getAllFrames(target.tabId);
  } catch (error) {
    return { error: `Could not verify target document: ${error.message}` };
  }

  const frame = frames.find(candidate => candidate.frameId === target.frameId) ||
    (target.frameId === 0 ? { frameId: 0, url: tab.url || "" } : null);

  if (!frame) return { error: `Target frame ${target.frameId} no longer exists. Collect fresh page context and re-plan.` };

  const currentUrl = frame.url || (target.frameId === 0 ? tab.url || "" : "");
  const documentId = currentDocumentId(target.tabId, target.frameId, frame);

  if (target.documentId && documentId && target.documentId !== documentId) {
    return { error: "Target document changed since planning. Collect fresh page context and re-plan." };
  }

  if (target.url && currentUrl && target.url !== currentUrl) {
    return { error: "Target URL changed since planning. Collect fresh page context and re-plan." };
  }

  return { tab, frame, documentId };
}

function visualActionBlocked(action, hit) {
  const text = [
    action?.description,
    hit?.tag,
    hit?.type,
    hit?.role,
    hit?.text,
    hit?.ariaLabel,
    hit?.title,
    hit?.name
  ].join(" ").toLowerCase();
  const blockedTerms = [
    "password", "passcode", "otp", "one-time", "credit card", "card number", "cvv", "cvc",
    "payment", "purchase", "transfer", "crypto", "delete", "remove", "save", "update", "submit",
    "approve", "confirm", "secret", "token", "pin"
  ];
  return hit?.disabled || hit?.inert || hit?.tag === "iframe" || blockedTerms.some(term => text.includes(term));
}

async function removeVisualPreview(tabId) {
  const debuggerTarget = { tabId };
  let attached = false;
  try {
    await debuggerAttach(debuggerTarget, "1.3");
    attached = true;
    await debuggerSendCommand(debuggerTarget, "Runtime.evaluate", {
      expression: `document.getElementById("__chrome_ai_visual_preview__")?.remove()`
    });
  } catch {
    // A missing/stale preview is harmless; freshness checks below still fail closed.
  } finally {
    if (attached) await debuggerDetach(debuggerTarget);
  }
}

async function runVisualClick(message) {
  const action = message.action || {};
  const visualType = action.type === "visualType";
  if (!["visualClick", "visualType"].includes(action.type)) return { error: "Unsupported visual action." };
  if (action.coordinateSpace !== "document-css-px" || !Number.isFinite(action.x) || !Number.isFinite(action.y)) {
    return { error: "Visual action requires finite document CSS coordinates." };
  }
  trimVisualCaptures();

  const resolved = resolveActionTarget(message, action);
  if (resolved.error) return resolved;
  const { target } = resolved;
  const original = visualCaptures.get(String(action.captureId || ""));
  const planned = original || visualReferenceForAction(action, target);
  if (!planned) return { error: "The visual capture expired. Capture the full page and re-plan." };
  const verified = await validateActionTarget({ ...target, frameId: 0 });
  if (verified.error) return verified;
  if (
    planned.tabId !== target.tabId ||
    (planned.url && verified.tab.url && planned.url !== verified.tab.url) ||
    (planned.documentId && verified.documentId && planned.documentId !== verified.documentId)
  ) {
    return { error: "The visual target document changed after planning." };
  }
  if (
    action.x < 0 || action.y < 0 ||
    action.x >= planned.contentWidth || action.y >= planned.contentHeight
  ) {
    return { error: "Visual click coordinates are outside the captured document." };
  }

  if (!message.preview) await removeVisualPreview(target.tabId);

  let fresh;
  try {
    fresh = await captureFullPageVisual({ ...target, frameId: 0 }, { remember: false });
    if (
      fresh.url !== planned.url ||
      fresh.documentId !== planned.documentId ||
      fresh.contentWidth !== planned.contentWidth ||
      fresh.contentHeight !== planned.contentHeight ||
      fresh.deviceScaleFactor !== planned.deviceScaleFactor
    ) {
      return { error: "The page layout changed after visual planning. Capture and plan again." };
    }
    const [beforePatch, afterPatch] = await Promise.all([
      original ? visualPatchVector(original, action.x, action.y) : Promise.resolve(planned.patchVector),
      visualPatchVector(fresh, action.x, action.y)
    ]);
    if (visualPatchDifference(beforePatch, afterPatch) > VISUAL_PATCH_DIFFERENCE_LIMIT) {
      return { error: "The visual target region changed after planning. Capture and plan again." };
    }
  } catch (error) {
    return { error: `Could not verify the visual target: ${error.message}` };
  }

  const debuggerTarget = { tabId: target.tabId };
  let attached = false;
  try {
    await debuggerAttach(debuggerTarget, "1.3");
    attached = true;
    await debuggerSendCommand(debuggerTarget, "Page.enable");
    await debuggerSendCommand(debuggerTarget, "Runtime.evaluate", {
      expression: `window.scrollTo({left:${Math.max(0, action.x - 400)},top:${Math.max(0, action.y - 300)},behavior:"instant"})`
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    const located = await debuggerSendCommand(debuggerTarget, "Runtime.evaluate", {
      returnByValue: true,
      expression: `(() => {
        const clientX = ${action.x} - window.scrollX;
        const clientY = ${action.y} - window.scrollY;
        const el = document.elementFromPoint(clientX, clientY);
        if (!el) return { clientX, clientY, hit: null };
        const text = String(el.innerText || el.textContent || "").replace(/\\s+/g, " ").slice(0, 240);
        return {
          clientX,
          clientY,
          hit: {
            tag: String(el.tagName || "").toLowerCase(),
            type: String(el.getAttribute?.("type") || "").toLowerCase(),
            role: String(el.getAttribute?.("role") || "").toLowerCase(),
            text,
            ariaLabel: String(el.getAttribute?.("aria-label") || "").slice(0, 160),
            title: String(el.getAttribute?.("title") || "").slice(0, 160),
            name: String(el.getAttribute?.("name") || "").slice(0, 160),
            contentEditable: Boolean(el.isContentEditable),
            disabled: Boolean(el.disabled || el.getAttribute?.("aria-disabled") === "true"),
            inert: Boolean(el.inert || el.closest?.("[inert]"))
          }
        };
      })()`
    });
    const point = located.result?.value || {};
    if (!point.hit) return { error: "No current page element exists at the visual target." };
    if (visualActionBlocked(action, point.hit)) {
      return { error: "The visual target is sensitive, write-like, destructive, disabled, or inaccessible." };
    }
    if (visualType && !["input", "textarea"].includes(point.hit.tag) && !point.hit.contentEditable) {
      return { error: "Visual typing requires an editable top-document input." };
    }

    if (message.preview) {
      await debuggerSendCommand(debuggerTarget, "Runtime.evaluate", {
        expression: `(() => {
          document.getElementById("__chrome_ai_visual_preview__")?.remove();
          const marker = document.createElement("div");
          marker.id = "__chrome_ai_visual_preview__";
          Object.assign(marker.style, {
            position:"fixed",left:"${point.clientX - 18}px",top:"${point.clientY - 18}px",
            width:"36px",height:"36px",border:"3px solid #ff8a00",borderRadius:"50%",
            boxShadow:"0 0 0 4px rgba(255,138,0,.25)",zIndex:"2147483647",
            pointerEvents:"none"
          });
          document.documentElement.appendChild(marker);
          setTimeout(() => marker.remove(), 3000);
        })()`
      });
      return { ok: true, result: "visual target previewed", captureId: planned.captureId };
    }

    await debuggerSendCommand(debuggerTarget, "Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: point.clientX,
      y: point.clientY
    });
    await debuggerSendCommand(debuggerTarget, "Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: point.clientX,
      y: point.clientY,
      button: "left",
      clickCount: 1
    });
    await debuggerSendCommand(debuggerTarget, "Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: point.clientX,
      y: point.clientY,
      button: "left",
      clickCount: 1
    });
    if (visualType) {
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyDown", key: "a", code: "KeyA", modifiers: 2
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyUp", key: "a", code: "KeyA", modifiers: 2
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyDown", key: "Backspace", code: "Backspace"
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyUp", key: "Backspace", code: "Backspace"
      });
      await debuggerSendCommand(debuggerTarget, "Input.insertText", {
        text: String(action.text || "")
      });
      return { ok: true, result: "visual target typed", captureId: planned.captureId };
    }
    return { ok: true, result: "visual target clicked", captureId: planned.captureId };
  } catch (error) {
    return { error: `Could not run the visual click: ${error.message}` };
  } finally {
    if (attached) await debuggerDetach(debuggerTarget);
  }
}

async function runActionInFrame(message) {
  const action = message.action || {};
  if (["visualClick", "visualType"].includes(action.type)) return runVisualClick(message);
  if (message.collection && action.type === "dismissAlert") {
    return dismissAlertInTarget(message);
  }
  const resolvedTarget = resolveActionTarget(message, action);
  if (resolvedTarget.error) return resolvedTarget;

  const { target } = resolvedTarget;
  const verified = await validateActionTarget(target);
  if (verified.error) return verified;

  const messageType = message.preview
    ? "PREVIEW_ACTION"
    : message.collection
      ? "RUN_COLLECTION_ACTION"
      : "RUN_ACTION";

  try {
    const result = await tabsSendMessage(
      target.tabId,
      {
        type: messageType,
        action
      },
      { frameId: target.frameId }
    );
    return { ...result, target: { ...target, documentId: verified.documentId || target.documentId } };
  } catch (error) {
    return { error: `Could not run action in target tab/frame ${target.tabId}/${target.frameId}: ${error.message}` };
  }
}

async function runCdpTargetAction(message) {
  const action = message.action || {};
  if (!["click", "type"].includes(String(action.type || ""))) {
    return { error: "CDP target fallback supports selector-backed click and type actions only." };
  }
  if (!action.selector || Number(action.frameId) < 0) {
    return { error: "CDP target fallback requires an observed selector and frame." };
  }
  if (action.type === "type" && action.workflowMode &&
      !["urn", "search_filter"].includes(String(action.typingPurpose || ""))) {
    return { error: "CDP blocked unclassified Workflow Mode typing." };
  }
  const resolvedTarget = resolveActionTarget(message, action);
  if (resolvedTarget.error) return resolvedTarget;
  const { target } = resolvedTarget;
  const verified = await validateActionTarget(target);
  if (verified.error) return verified;
  const preview = await tabsSendMessage(
    target.tabId,
    { type: "PREVIEW_ACTION", action },
    { frameId: target.frameId }
  );
  if (preview?.error) return preview;
  if (action.type === "click" && !["button", "link"].includes(preview?.controlKind)) {
    return { error: "CDP click fallback is limited to observed buttons and links." };
  }

  const debuggerTarget = { tabId: target.tabId };
  let attached = false;
  try {
    await debuggerAttach(debuggerTarget, "1.3");
    attached = true;
    if (action.type === "type") {
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyDown", key: "a", code: "KeyA", modifiers: 2
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyUp", key: "a", code: "KeyA", modifiers: 2
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyDown", key: "Backspace", code: "Backspace"
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyUp", key: "Backspace", code: "Backspace"
      });
      await debuggerSendCommand(debuggerTarget, "Input.insertText", {
        text: String(action.text || "")
      });
      return { ok: true, result: "CDP text input dispatched", method: "cdp" };
    }

    if (preview.topFrame) {
      const rect = preview.targetRect || {};
      const x = Number(rect.x || 0) + Number(rect.width || 0) / 2;
      const y = Number(rect.y || 0) + Number(rect.height || 0) / 2;
      if (!Number.isFinite(x) || !Number.isFinite(y) || Number(rect.width) <= 0 || Number(rect.height) <= 0) {
        return { error: "The observed CDP click target has invalid geometry." };
      }
      await debuggerSendCommand(debuggerTarget, "Input.dispatchMouseEvent", {
        type: "mouseMoved", x, y
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchMouseEvent", {
        type: "mousePressed", x, y, button: "left", clickCount: 1
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchMouseEvent", {
        type: "mouseReleased", x, y, button: "left", clickCount: 1
      });
    } else {
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyDown", key: "Enter", code: "Enter"
      });
      await debuggerSendCommand(debuggerTarget, "Input.dispatchKeyEvent", {
        type: "keyUp", key: "Enter", code: "Enter"
      });
    }
    return { ok: true, result: "CDP click dispatched", method: "cdp" };
  } catch (error) {
    return { error: `Could not run the CDP target fallback: ${error.message}` };
  } finally {
    if (attached) await debuggerDetach(debuggerTarget);
  }
}

async function dismissAlertInTarget(message) {
  const resolvedTarget = resolveActionTarget(message, message.action || {});
  if (resolvedTarget.error) return resolvedTarget;
  const { target } = resolvedTarget;
  const verified = await validateActionTarget(target);
  if (verified.error) return verified;

  const debuggerTarget = { tabId: target.tabId };
  try {
    await debuggerAttach(debuggerTarget, "1.3");
    await debuggerSendCommand(debuggerTarget, "Page.enable");
    await debuggerSendCommand(debuggerTarget, "Page.handleJavaScriptDialog", { accept: true });
    return { ok: true, result: "dismissed alert dialog", target };
  } catch (error) {
    return { error: `No dismissible alert was available: ${error.message}` };
  } finally {
    await debuggerDetach(debuggerTarget);
  }
}

function pageContractCaptureState(token) {
  const state = pageContractCaptures.get(String(token || ""));
  if (!state || Date.now() - state.startedAtMs > PAGE_CONTRACT_TOKEN_TTL_MS) {
    if (state) pageContractCaptures.delete(state.token);
    throw new Error("Page-contract capture token is expired or invalid.");
  }
  return state;
}

function pruneExpiredPageContractCaptures(now = Date.now()) {
  for (const [token, state] of pageContractCaptures) {
    if (now - state.startedAtMs > PAGE_CONTRACT_TOKEN_TTL_MS) pageContractCaptures.delete(token);
  }
}

function pageContractFrameDepth(frame, byId) {
  let depth = 0;
  let current = frame;
  const visited = new Set([frame.frameId]);
  while (Number.isInteger(current?.parentFrameId) && current.parentFrameId >= 0 && depth < 128) {
    if (visited.has(current.parentFrameId)) break;
    visited.add(current.parentFrameId);
    current = byId.get(current.parentFrameId);
    depth += 1;
  }
  return depth;
}

function pageContractFrameDescriptor(frame, byId) {
  return {
    frameId: frame.frameId,
    parentFrameId: Number.isInteger(frame.parentFrameId) ? frame.parentFrameId : -1,
    documentId: String(frame.documentId || ""),
    depth: pageContractFrameDepth(frame, byId),
    url: globalThis.ChromeAgentPageContractCore.redactUrl(frame.url || "")
  };
}

async function beginPageContractCapture(message = {}) {
  pruneExpiredPageContractCaptures();
  const tab = await getActiveTab();
  if (!Number.isInteger(tab?.id)) throw new Error("No active tab found.");

  let discovered = await getAllFrames(tab.id);
  if (!discovered.length) {
    discovered = [{ frameId: 0, parentFrameId: -1, documentId: "", url: tab.url || "" }];
  }
  const discoveredCount = discovered.length;
  const retained = discovered.slice(0, globalThis.ChromeAgentPageContractCore.LIMITS.maxFrames);
  const byId = new Map(retained.map(frame => [frame.frameId, frame]));
  retained.sort((left, right) =>
    pageContractFrameDepth(left, byId) - pageContractFrameDepth(right, byId) ||
    left.frameId - right.frameId
  );
  const top = retained.find(frame => frame.frameId === 0) || retained[0];
  const token = crypto.randomUUID();
  const startedAtMs = Date.now();
  const state = {
    token,
    tabId: tab.id,
    topDocumentId: String(top?.documentId || currentDocumentId(tab.id, 0, top) || ""),
    topUrl: String(top?.url || tab.url || ""),
    frames: new Map(retained.map(frame => [frame.frameId, frame])),
    startedAtMs
  };
  pageContractCaptures.set(token, state);

  return {
    captureToken: token,
    requestedLabel: globalThis.ChromeAgentPageContractCore.normalizeText(message.requestedLabel, 160),
    target: {
      tabId: tab.id,
      documentId: state.topDocumentId,
      url: globalThis.ChromeAgentPageContractCore.redactUrl(state.topUrl)
    },
    frames: retained.map(frame => pageContractFrameDescriptor(frame, byId)),
    frameCoverage: {
      discovered: discoveredCount,
      retained: retained.length,
      omitted: Math.max(0, discoveredCount - retained.length)
    },
    limits: {
      maxFrames: globalThis.ChromeAgentPageContractCore.LIMITS.maxFrames,
      maxElements: globalThis.ChromeAgentPageContractCore.LIMITS.maxElements
    },
    startedAt: new Date(startedAtMs).toISOString()
  };
}

async function getPageContractCaptureFrame(message = {}) {
  const state = pageContractCaptureState(message.captureToken);
  const frameId = Number(message.frameId);
  const frame = state.frames.get(frameId);
  if (!frame) throw new Error("Requested frame is not part of this page-contract capture.");
  const remainingElements = Math.max(0, Math.min(
    globalThis.ChromeAgentPageContractCore.LIMITS.maxElements,
    Math.floor(Number(message.remainingElements) || 0)
  ));
  const descriptor = pageContractFrameDescriptor(frame, state.frames);

  try {
    const contract = await tabsSendMessage(state.tabId, {
      type: "GET_PAGE_CONTRACT_FRAME",
      options: {
        captureId: state.token,
        maxElements: remainingElements
      }
    }, { frameId });
    if (!contract || contract.captureId !== state.token) {
      throw new Error("Frame returned a mismatched capture identity.");
    }
    return { ...descriptor, status: "accessible", frame: contract };
  } catch (error) {
    return {
      ...descriptor,
      status: "inaccessible",
      warning: {
        code: "frame_unavailable",
        message: String(error?.message || "Frame content script was unavailable.").slice(0, 300)
      }
    };
  }
}

async function finishPageContractCapture(message = {}) {
  const state = pageContractCaptureState(message.captureToken);
  try {
    const tab = await tabsGet(state.tabId);
    const frames = await getAllFrames(state.tabId);
    const top = frames.find(frame => frame.frameId === 0) || frames[0];
    const currentUrl = String(top?.url || tab?.url || "");
    const currentId = String(top?.documentId || currentDocumentId(state.tabId, 0, top) || "");
    const documentChanged = Boolean(state.topDocumentId && currentId && state.topDocumentId !== currentId);
    if (!tab || currentUrl !== state.topUrl || documentChanged) {
      throw new Error("The target document changed during capture. Retry the current state.");
    }
    return {
      ok: true,
      target: {
        tabId: state.tabId,
        documentId: currentId,
        url: globalThis.ChromeAgentPageContractCore.redactUrl(currentUrl)
      },
      finishedAt: nowIso()
    };
  } finally {
    pageContractCaptures.delete(state.token);
  }
}

function cancelPageContractCapture(message = {}) {
  const removed = pageContractCaptures.delete(String(message.captureToken || ""));
  return { ok: true, removed };
}

async function getPageContractSuggestedLabel() {
  const tab = await getActiveTab();
  if (!Number.isInteger(tab?.id)) throw new Error("No active tab found.");
  return tabsSendMessage(tab.id, { type: "GET_PAGE_CONTRACT_LABEL" }, { frameId: 0 });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GET_PAGE_CONTRACT_SUGGESTED_LABEL") {
    getPageContractSuggestedLabel()
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not suggest a page-contract label." }));
    return true;
  }

  if (message?.type === "BEGIN_PAGE_CONTRACT_CAPTURE") {
    beginPageContractCapture(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not begin page-contract capture." }));
    return true;
  }

  if (message?.type === "GET_PAGE_CONTRACT_CAPTURE_FRAME") {
    getPageContractCaptureFrame(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not collect page-contract frame." }));
    return true;
  }

  if (message?.type === "FINISH_PAGE_CONTRACT_CAPTURE") {
    finishPageContractCapture(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not finish page-contract capture." }));
    return true;
  }

  if (message?.type === "CANCEL_PAGE_CONTRACT_CAPTURE") {
    sendResponse(cancelPageContractCapture(message));
    return false;
  }

  if (message?.type === "BEGIN_EXTERNAL_VIEWER_OPEN" || message?.type === "BEGIN_VIEWER_LEASE") {
    beginViewerLease(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not begin viewer tracking.", code: "viewer_begin_failed" }));
    return true;
  }

  if (message?.type === "RESOLVE_EXTERNAL_VIEWER" || message?.type === "RESOLVE_VIEWER_LEASE") {
    resolveViewerLease(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not resolve the viewer tab.", code: "viewer_resolve_failed" }));
    return true;
  }

  if (message?.type === "RELEASE_EXTERNAL_VIEWER" || message?.type === "RELEASE_VIEWER_LEASE") {
    releaseViewerLease(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not release the viewer tab.", code: "viewer_release_failed" }));
    return true;
  }

  if (message?.type === "GET_DEEP_PAGE_CONTEXT") {
    collectDeepPageContext({
      taskId: message.taskId,
      target: message.target || message.context,
      contextMode: message.contextMode || "deep",
      includeScreenshot: Boolean(message.includeScreenshot),
      includeAccessibility: message.includeAccessibility !== false
    })
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not collect page context." }));
    return true;
  }

  if (message?.type === "GET_LIGHT_PAGE_CONTEXT") {
    collectDeepPageContext({
      taskId: message.taskId,
      target: message.target || message.context,
      contextMode: "light",
      includeScreenshot: false,
      includeAccessibility: false
    })
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not collect page context." }));
    return true;
  }

  if (message?.type === "GET_WORKFLOW_PAGE_CONTEXT") {
    collectDeepPageContext({
      taskId: message.taskId,
      target: message.target || message.context,
      contextMode: "workflow",
      includeScreenshot: false,
      includeAccessibility: false
    })
      .then(sendResponse)
      .catch(error => sendResponse({
        error: error.message || "Could not collect workflow page context.",
        code: "WORKFLOW_CONTEXT_FAILED"
      }));
    return true;
  }

  if (message?.type === "GET_WORKFLOW_VISUAL_CONTEXT") {
    captureVisualContextForMessage(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not capture full-page visual context.", code: error.code || "VISUAL_CAPTURE_FAILED" }));
    return true;
  }

  if (message?.type === "RUN_PAGE_ACTION") {
    runActionInFrame({
      action: message.action,
      taskId: message.taskId,
      target: message.target || message.context,
      contextId: message.contextId,
      collection: Boolean(message.collection)
    })
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not run page action." }));
    return true;
  }

  if (message?.type === "RUN_CDP_TARGET_ACTION") {
    runCdpTargetAction({
      action: message.action,
      taskId: message.taskId,
      target: message.target || message.context,
      contextId: message.contextId
    })
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not run CDP target fallback." }));
    return true;
  }

  if (message?.type === "PREVIEW_PAGE_ACTION") {
    runActionInFrame({
      action: message.action,
      taskId: message.taskId,
      target: message.target || message.context,
      contextId: message.contextId,
      preview: true
    })
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not preview page action." }));
    return true;
  }

  if (message?.type === "DISMISS_JAVASCRIPT_ALERT") {
    dismissAlertInTarget(message)
      .then(sendResponse)
      .catch(error => sendResponse({ error: error.message || "Could not dismiss alert dialog." }));
    return true;
  }

  return false;
});
