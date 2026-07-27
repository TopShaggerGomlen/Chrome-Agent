const API_BASE = "http://localhost:3000";
const CHAT_STORAGE_KEY = "chromeAgentCurrentChatV1";
const MEMORY_STORAGE_KEY = "chromeAgentCurrentMemoryV1";
const MAX_MESSAGES = 200;
const MAX_HISTORY_MESSAGES = 100;
const MAX_ATTACHMENTS = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_ATTACHMENT_CHARS = 120000;
const MAX_WORKBOOK_CONTEXT_CHARS = 100000;
const MAX_DOCUMENT_CONTEXT_CHARS = 120000;
const MAX_AUTONOMOUS_STEPS = 40;
const MAX_CONSECUTIVE_STALLED_PLANS = 3;
const {
  isRepeatedTypePoint,
  typePointFingerprint
} = globalThis.ChromeAgentActionUtils;
const {
  classifyActionResult,
  isScreenshotRequest,
  nextContextMode,
  pageNeedsScreenshot,
  shouldRetryIncompletePlan
} = globalThis.ChromeAgentLoopUtils;
const {
  mergeAgentMemory,
  selectConversationAttachments
} = globalThis.ChromeAgentMemoryUtils;
const {
  CODEX_SIGNIN_DEFAULT_MODEL,
  CODEX_SIGNIN_MODELS,
  CODEX_SIGNIN_PROVIDER,
  defaultModelForProvider
} = globalThis.ChromeAgentProviderModelUtils;

const messagesElement = document.getElementById("messages");
const conversationElement = document.getElementById("conversation");
const liveStatusElement = document.getElementById("liveStatus");
const taskInput = document.getElementById("task");
const askBtn = document.getElementById("askBtn");
const stopBtn = document.getElementById("stopBtn");
const clearBtn = document.getElementById("clearBtn");
const attachFileBtn = document.getElementById("attachFileBtn");
const fileInput = document.getElementById("fileInput");
const attachmentTray = document.getElementById("attachmentTray");
const backendStatus = document.getElementById("backendStatus");
const modelPopover = document.getElementById("modelPopover");
const settingsToggleBtn = document.getElementById("settingsToggleBtn");
const modelMenuLabel = document.getElementById("modelMenuLabel");
const providerSelect = document.getElementById("provider");
const modelFieldLabel = document.getElementById("modelFieldLabel");
const modelInput = document.getElementById("model");
const codexModelSelect = document.getElementById("codexModel");
const baseUrlField = document.getElementById("baseUrlField");
const baseUrlInput = document.getElementById("baseUrl");
const apiKeyInput = document.getElementById("apiKey");
const apiKeyToggleBtn = document.getElementById("apiKeyToggleBtn");
const saveSettingsBtn = document.getElementById("saveSettingsBtn");
const settingsStatus = document.getElementById("settingsStatus");
const codexSigninPanel = document.getElementById("codexSigninPanel");
const codexLoginBtn = document.getElementById("codexLoginBtn");
const codexCheckBtn = document.getElementById("codexCheckBtn");
const codexSigninStatus = document.getElementById("codexSigninStatus");
const ollamaSetupPanel = document.getElementById("ollamaSetupPanel");
const ollamaSetupStatus = document.getElementById("ollamaSetupStatus");
const ollamaProgress = document.getElementById("ollamaProgress");
const ollamaInstallBtn = document.getElementById("ollamaInstallBtn");
const ollamaCheckBtn = document.getElementById("ollamaCheckBtn");
const ollamaPullBtn = document.getElementById("ollamaPullBtn");
const ollamaCancelBtn = document.getElementById("ollamaCancelBtn");

let messages = [];
let pendingAttachments = [];
let agentMemory = "";
let activeAbortController = null;
let actionRunStopped = false;
let codexSigninPollTimer = null;
let ollamaPullAbortController = null;
let busy = false;

function uniqueId(prefix = "item") {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function escapeFileName(name) {
  return String(name || "file")
    .replace(/[<>:\"/\\|?*\u0000-\u001f]/g, "_")
    .slice(0, 180);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function setBusy(nextBusy) {
  busy = Boolean(nextBusy);
  document.body.classList.toggle("is-busy", busy);
  askBtn.disabled = busy || !taskInput.value.trim();
  attachFileBtn.disabled = busy;
  settingsToggleBtn.disabled = busy;
  stopBtn.disabled = !busy;
  taskInput.disabled = busy;
}

function setLiveStatus(text = "", active = false) {
  liveStatusElement.textContent = text;
  liveStatusElement.classList.toggle("active", Boolean(active && text));
  if (text) scrollConversation();
}

function setBackendConnected(connected) {
  backendStatus.classList.toggle("offline", !connected);
  backendStatus.setAttribute("aria-label", connected ? "Backend connected" : "Backend offline");
}

function scrollConversation() {
  requestAnimationFrame(() => {
    conversationElement.scrollTop = conversationElement.scrollHeight;
  });
}

function createInlineContent(text) {
  const fragment = document.createDocumentFragment();
  const source = String(text || "");
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g;
  let index = 0;

  for (const match of source.matchAll(pattern)) {
    if (match.index > index) fragment.append(document.createTextNode(source.slice(index, match.index)));
    const token = match[0];

    if (token.startsWith("`")) {
      const code = document.createElement("code");
      code.textContent = token.slice(1, -1);
      fragment.append(code);
    } else if (token.startsWith("**")) {
      const strong = document.createElement("strong");
      strong.textContent = token.slice(2, -2);
      fragment.append(strong);
    } else {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      const link = document.createElement("a");
      link.textContent = linkMatch?.[1] || token;
      link.href = linkMatch?.[2] || "#";
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      fragment.append(link);
    }

    index = match.index + token.length;
  }

  if (index < source.length) fragment.append(document.createTextNode(source.slice(index)));
  return fragment;
}

function renderMarkdown(target, markdown) {
  target.textContent = "";
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  let paragraph = [];
  let list = null;
  let codeLines = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    const p = document.createElement("p");
    p.append(createInlineContent(paragraph.join(" ")));
    target.append(p);
    paragraph = [];
  };

  const flushList = () => {
    if (!list) return;
    target.append(list);
    list = null;
  };

  const flushCode = () => {
    if (!codeLines) return;
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = codeLines.join("\n");
    pre.append(code);
    target.append(pre);
    codeLines = null;
  };

  for (const line of lines) {
    if (line.startsWith("```")) {
      flushParagraph();
      flushList();
      if (codeLines) flushCode();
      else codeLines = [];
      continue;
    }

    if (codeLines) {
      codeLines.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    const ordered = line.match(/^\s*\d+\.\s+(.+)$/);
    const unordered = line.match(/^\s*[-*]\s+(.+)$/);

    if (heading) {
      flushParagraph();
      flushList();
      const h = document.createElement(`h${heading[1].length + 1}`);
      h.append(createInlineContent(heading[2]));
      target.append(h);
    } else if (ordered || unordered) {
      flushParagraph();
      const tag = ordered ? "ol" : "ul";
      if (!list || list.tagName.toLowerCase() !== tag) {
        flushList();
        list = document.createElement(tag);
      }
      const item = document.createElement("li");
      item.append(createInlineContent((ordered || unordered)[1]));
      list.append(item);
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else {
      paragraph.push(line.trim());
    }
  }

  flushParagraph();
  flushList();
  flushCode();
}

function messageAttachmentLink(attachment) {
  const link = document.createElement("a");
  link.className = "file-link";
  link.href = "#";
  link.textContent = attachment.name;
  link.addEventListener("click", async event => {
    event.preventDefault();
    const blob = await getStoredBlob(attachment.blobId);
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const download = document.createElement("a");
    download.href = url;
    download.download = escapeFileName(attachment.name);
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return link;
}

function renderMessage(message) {
  const article = document.createElement("article");
  article.className = `message ${message.role === "user" ? "user-message" : "assistant-message"}`;
  article.dataset.messageId = message.id;

  const content = document.createElement("div");
  content.className = "message-content";
  if (message.role === "assistant") renderMarkdown(content, message.content);
  else content.textContent = message.content;
  article.append(content);

  if (Array.isArray(message.attachments) && message.attachments.length) {
    const files = document.createElement("div");
    files.className = "message-files";
    for (const attachment of message.attachments) files.append(messageAttachmentLink(attachment));
    article.append(files);
  }

  return article;
}

function renderMessages() {
  messagesElement.textContent = "";
  if (!messages.length) {
    messagesElement.append(renderMessage({
      id: "welcome",
      role: "assistant",
      content: "How can I help with this page?"
    }));
  } else {
    for (const message of messages) messagesElement.append(renderMessage(message));
  }
  scrollConversation();
}

function updateMessage(id, content) {
  const message = messages.find(item => item.id === id);
  if (!message) return;
  message.content = content;
  const existing = messagesElement.querySelector(`[data-message-id="${CSS.escape(id)}"] .message-content`);
  if (existing) renderMarkdown(existing, content);
  scrollConversation();
}

async function persistChat() {
  const serializable = messages.slice(-MAX_MESSAGES).map(message => ({
    id: message.id,
    role: message.role,
    content: message.content,
    createdAt: message.createdAt,
    attachments: (message.attachments || []).map(({ blobId, name, type, size, kind, context, sheets, truncated }) => ({
      blobId, name, type, size, kind, context, sheets, truncated
    }))
  }));
  await chrome.storage.local.set({
    [CHAT_STORAGE_KEY]: serializable,
    [MEMORY_STORAGE_KEY]: agentMemory
  });
}

async function restoreChat() {
  const stored = await chrome.storage.local.get([CHAT_STORAGE_KEY, MEMORY_STORAGE_KEY]);
  messages = Array.isArray(stored[CHAT_STORAGE_KEY]) ? stored[CHAT_STORAGE_KEY].slice(-MAX_MESSAGES) : [];
  agentMemory = mergeAgentMemory("", stored[MEMORY_STORAGE_KEY]);
  renderMessages();
}

function openBlobDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("chromeAgentFiles", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("blobs")) request.result.createObjectStore("blobs");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function storedBlobOperation(mode, id, value) {
  const database = await openBlobDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("blobs", mode);
    const store = transaction.objectStore("blobs");
    const request = value === undefined ? store.get(id) : store.put(value, id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => database.close();
  });
}

function storeBlob(id, blob) {
  return storedBlobOperation("readwrite", id, blob);
}

function getStoredBlob(id) {
  return storedBlobOperation("readonly", id);
}

async function deleteStoredBlob(id) {
  const database = await openBlobDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction("blobs", "readwrite");
    transaction.objectStore("blobs").delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

async function clearStoredBlobs() {
  const database = await openBlobDatabase();
  await new Promise((resolve, reject) => {
    const transaction = database.transaction("blobs", "readwrite");
    transaction.objectStore("blobs").clear();
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
  });
  database.close();
}

function attachmentKind(file) {
  if (file.type.startsWith("image/")) return "image";
  if (/\.(xlsx)$/i.test(file.name)) return "workbook";
  if (/\.(docx|pptx|pdf)$/i.test(file.name)) return "document";
  return "text";
}

function renderPendingAttachments() {
  attachmentTray.textContent = "";
  attachmentTray.classList.toggle("has-files", pendingAttachments.length > 0);

  for (const attachment of pendingAttachments) {
    const chip = document.createElement("div");
    chip.className = "file-chip";

    const name = document.createElement("span");
    name.className = "file-chip-name";
    name.textContent = attachment.name;
    name.title = `${attachment.name} · ${formatBytes(attachment.size)}`;

    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${attachment.name}`);
    remove.addEventListener("click", async () => {
      pendingAttachments = pendingAttachments.filter(item => item.blobId !== attachment.blobId);
      await deleteStoredBlob(attachment.blobId);
      renderPendingAttachments();
    });

    chip.append(name, remove);
    attachmentTray.append(chip);
  }
}

async function addFiles(fileList) {
  const selected = Array.from(fileList || []);
  let totalBytes = pendingAttachments.reduce((sum, file) => sum + file.size, 0);

  for (const file of selected) {
    if (pendingAttachments.length >= MAX_ATTACHMENTS) {
      setLiveStatus(`You can attach up to ${MAX_ATTACHMENTS} files.`, false);
      break;
    }
    if (file.size > MAX_FILE_BYTES) {
      setLiveStatus(`${file.name} is larger than 10 MB.`, false);
      continue;
    }
    if (totalBytes + file.size > MAX_TOTAL_FILE_BYTES) {
      setLiveStatus("Attachments are limited to 25 MB per message.", false);
      break;
    }

    const blobId = uniqueId("blob");
    const attachment = {
      blobId,
      name: escapeFileName(file.name),
      type: file.type || "application/octet-stream",
      size: file.size,
      kind: attachmentKind(file)
    };

    try {
      await storeBlob(blobId, file);
      pendingAttachments.push(await inspectAttachment(file, attachment));
      totalBytes += file.size;
      setLiveStatus("");
    } catch (error) {
      await deleteStoredBlob(blobId).catch(() => {});
      setLiveStatus(`I couldn’t attach ${attachment.name}: ${error.message}`, false);
    }
  }

  renderPendingAttachments();
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function readAsBase64(blob) {
  const dataUrl = await readAsDataUrl(blob);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

async function inspectAttachment(file, attachment) {
  if (!["workbook", "document"].includes(attachment.kind)) return attachment;
  setLiveStatus(`Reading ${attachment.name}…`, true);
  const inspection = await postJson(`${API_BASE}/files/inspect`, {
    name: attachment.name,
    type: attachment.type,
    dataBase64: await readAsBase64(file)
  });
  return {
    ...attachment,
    context: String(inspection.context || "").slice(0, MAX_DOCUMENT_CONTEXT_CHARS),
    sheets: Array.isArray(inspection.sheets) ? inspection.sheets : [],
    truncated: Boolean(inspection.truncated)
  };
}

async function attachmentsForAgent(attachments) {
  const output = [];
  for (const attachment of attachments) {
    const blob = await getStoredBlob(attachment.blobId);
    if (!blob) continue;
    const item = {
      id: attachment.blobId,
      name: attachment.name,
      type: attachment.type,
      size: attachment.size,
      kind: attachment.kind,
      content: ""
    };
    if (attachment.kind === "text") {
      const text = await blob.text();
      item.content = text.slice(0, MAX_TEXT_ATTACHMENT_CHARS);
    }
    if (attachment.kind === "image") item.dataUrl = await readAsDataUrl(blob);
    if (attachment.context) {
      const context = String(attachment.context);
      const maxChars = attachment.kind === "workbook"
        ? MAX_WORKBOOK_CONTEXT_CHARS
        : MAX_DOCUMENT_CONTEXT_CHARS;
      item.content = context.slice(0, maxChars);
    }
    output.push(item);
  }
  return output;
}

async function sendToBackground(message) {
  try {
    return await chrome.runtime.sendMessage(message);
  } catch (error) {
    return { error: error.message || "Could not communicate with the extension background worker." };
  }
}

async function readCurrentPage(contextMode = "dom") {
  const result = await sendToBackground({
    type: "GET_DEEP_PAGE_CONTEXT",
    contextMode
  });
  if (pageNeedsScreenshot(result, contextMode)) {
    return sendToBackground({
      type: "GET_DEEP_PAGE_CONTEXT",
      contextMode: "screenshot"
    });
  }
  return result;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `Request failed: ${response.status}`);
  return data;
}

async function getJson(url) {
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed: ${response.status}`);
  return data;
}

function parseSseBlock(block) {
  let event = "message";
  const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith("event:")) event = line.slice(6).trim() || "message";
    if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
  }
  const raw = dataLines.join("\n");
  try {
    return { event, data: raw ? JSON.parse(raw) : {} };
  } catch (error) {
    return { event, data: { text: raw } };
  }
}

async function streamAgentRequest(payload, assistantMessageId) {
  activeAbortController = new AbortController();
  const response = await fetch(`${API_BASE}/agent/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: activeAbortController.signal
  });

  if (!response.ok || !response.body) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Request failed: ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let streamedText = "";
  let finalData = null;

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const blocks = buffer.split(/\n\n/);
    buffer = blocks.pop() || "";

    for (const block of blocks) {
      if (!block.trim()) continue;
      const parsed = parseSseBlock(block);
      if (parsed.event === "status") setLiveStatus(parsed.data.message || "Working…", true);
      if (parsed.event === "delta") {
        streamedText += parsed.data.text || "";
        updateMessage(assistantMessageId, streamedText);
      }
      if (parsed.event === "final") {
        finalData = parsed.data;
        const preferFinalReply = parsed.data.repairedPermissionPrompt ||
          parsed.data.needsInput ||
          parsed.data.contextRequest === "screenshot" ||
          parsed.data.blockedActions?.length;
        const finalText = preferFinalReply
          ? parsed.data.reply || streamedText
          : streamedText || parsed.data.reply || "";
        updateMessage(assistantMessageId, finalText);
      }
      if (parsed.event === "error") throw new Error(parsed.data.error || "Agent request failed.");
    }
    if (done) break;
  }

  if (!finalData) throw new Error("The response ended before the agent returned its final result.");
  return finalData;
}

function executableActions(data) {
  const actions = Array.isArray(data?.actions) ? data.actions : [];
  return actions.filter(action => String(action?.riskLabel || action?.risk || "safe").toLowerCase() !== "blocked");
}

async function runActionsAutomatically(data, previousTypePointFingerprints = new Set()) {
  const actions = executableActions(data);
  if (!actions.length) {
    return {
      typePointFingerprints: new Set(),
      readResults: [],
      fallbackFailure: null
    };
  }

  actionRunStopped = false;
  const currentTypePointFingerprints = new Set();
  const readResults = [];
  for (let index = 0; index < actions.length && !actionRunStopped; index += 1) {
    const action = actions[index];
    const fingerprint = typePointFingerprint(action);
    if (isRepeatedTypePoint(
      action,
      previousTypePointFingerprints,
      currentTypePointFingerprints
    )) {
      throw new Error("Repeated typing action blocked to prevent duplicate text.");
    }
    if (fingerprint) currentTypePointFingerprints.add(fingerprint);

    setLiveStatus(`Acting on the page · ${index + 1} of ${actions.length}`, true);
    const result = await sendToBackground({ type: "RUN_PAGE_ACTION", action });
    if (result?.error) {
      if (classifyActionResult(result) === "fallback") {
        return {
          typePointFingerprints: currentTypePointFingerprints,
          readResults,
          fallbackFailure: {
            code: result.code || "DOM_ACTION_FAILED",
            message: result.error,
            actionType: action.type
          }
        };
      }
      throw new Error(result.error);
    }
    if (result?.readResult) readResults.push(result.readResult);
    const delay = result?.submitted ? 1200 : 650;
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  return {
    typePointFingerprints: currentTypePointFingerprints,
    readResults,
    fallbackFailure: null
  };
}

function mergeAgentResults(accumulated, next) {
  const result = { ...next };
  const existingRecords = accumulated?.workbookUpdate?.records || [];
  const nextRecords = next?.workbookUpdate?.records || [];
  const uniqueRecords = [];
  const seen = new Set();

  for (const record of [...existingRecords, ...nextRecords]) {
    const key = JSON.stringify(record);
    if (!seen.has(key)) {
      seen.add(key);
      uniqueRecords.push(record);
    }
  }

  const workbookUpdate = next?.workbookUpdate || accumulated?.workbookUpdate;
  if (workbookUpdate) result.workbookUpdate = { ...workbookUpdate, records: uniqueRecords };
  result.textArtifacts = next?.textArtifacts?.length
    ? next.textArtifacts
    : accumulated?.textArtifacts || [];
  return result;
}

async function continueBrowserTask({
  task,
  provider,
  files,
  history,
  initial,
  initialPageUrl,
  initialContextMode,
  assistantMessageId
}) {
  let accumulated = mergeAgentResults({}, initial);
  let current = initial;
  agentMemory = mergeAgentMemory(agentMemory, initial?.memory);
  let previousTypePointFingerprints = new Set();
  let stickyScreenshotUrl = initialContextMode === "screenshot" ? initialPageUrl : "";
  let consecutiveStalledPlans = 0;

  for (let step = 0; step < MAX_AUTONOMOUS_STEPS; step += 1) {
    if (current?.needsInput || actionRunStopped) return accumulated;

    if (isScreenshotRequest(current)) {
      consecutiveStalledPlans = 0;
      setLiveStatus("Switching to visual page context...", true);
      const screenshotResult = await readCurrentPage("screenshot");
      if (screenshotResult.error) throw new Error(screenshotResult.error);
      stickyScreenshotUrl = screenshotResult.tab?.url || screenshotResult.page?.url || stickyScreenshotUrl;
      current = await postJson(`${API_BASE}/agent`, {
        task,
        provider,
        url: screenshotResult.tab?.url || screenshotResult.page?.url,
        title: screenshotResult.tab?.title || screenshotResult.page?.title,
        page: screenshotResult.page,
        files,
        history,
        memory: agentMemory,
        taskState: {
          step: step + 1,
          records: accumulated?.workbookUpdate?.records || []
        }
      });
      agentMemory = mergeAgentMemory(agentMemory, current?.memory);
      accumulated = mergeAgentResults(accumulated, current);
      if (current.reply) updateMessage(assistantMessageId, current.reply);
      continue;
    }

    const actions = executableActions(current);
    if (!actions.length) {
      if (current?.done) return accumulated;
      if (!shouldRetryIncompletePlan(
        current,
        actions.length,
        consecutiveStalledPlans,
        MAX_CONSECUTIVE_STALLED_PLANS
      )) {
        updateMessage(
          assistantMessageId,
          `${current?.reply || "I could not identify the next browser action."}\n\nThe workflow is not marked complete, but no executable next step was available after ${MAX_CONSECUTIVE_STALLED_PLANS} automatic replans.`
        );
        return accumulated;
      }

      consecutiveStalledPlans += 1;
      setLiveStatus("Finding the next workflow step…", true);
      const pageResult = await readCurrentPage(
        current.contextMode === "screenshot" && stickyScreenshotUrl ? "screenshot" : "dom"
      );
      if (pageResult.error) throw new Error(pageResult.error);
      current = await postJson(`${API_BASE}/agent`, {
        task,
        provider,
        url: pageResult.tab?.url || pageResult.page?.url,
        title: pageResult.tab?.title || pageResult.page?.title,
        page: pageResult.page,
        files,
        history,
        memory: agentMemory,
        taskState: {
          step: step + 1,
          records: accumulated?.workbookUpdate?.records || [],
          lastFailure: {
            code: "INCOMPLETE_PLAN_WITHOUT_ACTION",
            message: "The previous plan was incomplete but returned no executable action. Continue with the next action available on the current page.",
            actionType: ""
          }
        }
      });
      agentMemory = mergeAgentMemory(agentMemory, current?.memory);
      accumulated = mergeAgentResults(accumulated, current);
      if (current.reply) updateMessage(assistantMessageId, current.reply);
      continue;
    }

    consecutiveStalledPlans = 0;
    const outcome = await runActionsAutomatically(
      current,
      previousTypePointFingerprints
    );
    previousTypePointFingerprints = outcome.typePointFingerprints;
    if (actionRunStopped) return accumulated;

    const requestedContextMode = outcome.fallbackFailure
      ? nextContextMode(outcome.fallbackFailure)
      : current.contextMode === "screenshot" && stickyScreenshotUrl
        ? "screenshot"
        : nextContextMode(null);
    setLiveStatus(
      outcome.fallbackFailure
        ? "DOM action could not be verified. Switching to visual context..."
        : "Checking the updated page...",
      true
    );
    let pageResult = await readCurrentPage(requestedContextMode);
    if (pageResult.error) throw new Error(pageResult.error);
    const observedUrl = pageResult.tab?.url || pageResult.page?.url || "";
    if (
      requestedContextMode === "screenshot" &&
      stickyScreenshotUrl &&
      observedUrl &&
      observedUrl !== stickyScreenshotUrl
    ) {
      stickyScreenshotUrl = "";
      pageResult = await readCurrentPage("dom");
      if (pageResult.error) throw new Error(pageResult.error);
    } else if (requestedContextMode === "screenshot") {
      stickyScreenshotUrl = observedUrl || stickyScreenshotUrl;
    } else {
      stickyScreenshotUrl = "";
    }

    current = await postJson(`${API_BASE}/agent`, {
      task,
      provider,
      url: pageResult.tab?.url || pageResult.page?.url,
      title: pageResult.tab?.title || pageResult.page?.title,
      page: pageResult.page,
      files,
      history,
      memory: agentMemory,
      taskState: {
        step: step + 1,
        records: accumulated?.workbookUpdate?.records || [],
        readResults: outcome.readResults,
        lastFailure: outcome.fallbackFailure
      }
    });
    agentMemory = mergeAgentMemory(agentMemory, current?.memory);
    accumulated = mergeAgentResults(accumulated, current);
    if (current.reply) updateMessage(assistantMessageId, current.reply);
  }

  if (!current?.done && !current?.needsInput) {
    updateMessage(
      assistantMessageId,
      `${current.reply || "I made progress, but stopped."}\n\nI stopped after ${MAX_AUTONOMOUS_STEPS} page steps to avoid an unbounded run.`
    );
  }
  return accumulated;
}

function conversationHistory(currentTask) {
  const history = messages
    .filter(message => message.content)
    .slice(-MAX_HISTORY_MESSAGES)
    .map(message => ({ role: message.role, content: message.content.slice(0, 20000) }));
  const last = history.at(-1);
  if (last?.role === "user" && last.content === currentTask) history.pop();
  return history;
}

function conversationAttachments() {
  return selectConversationAttachments(messages, MAX_ATTACHMENTS);
}

function base64Blob(dataBase64, type) {
  const bytes = atob(dataBase64);
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    const chunk = bytes.slice(offset, offset + 32768);
    chunks.push(Uint8Array.from(chunk, character => character.charCodeAt(0)));
  }
  return new Blob(chunks, { type });
}

function outputWorkbookName(name) {
  return escapeFileName(String(name || "workbook.xlsx").replace(/\.xlsx$/i, "-updated.xlsx"));
}

async function addReturnedFiles(finalData, sentAttachments, assistantMessage) {
  const returned = [];

  if (finalData?.workbookUpdate) {
    const source = sentAttachments.find(attachment => attachment.blobId === finalData.workbookUpdate.attachmentId);
    if (source) {
      const sourceBlob = await getStoredBlob(source.blobId);
      if (sourceBlob) {
        setLiveStatus(`Updating ${source.name}…`, true);
        const result = await postJson(`${API_BASE}/files/update-workbook`, {
          dataBase64: await readAsBase64(sourceBlob),
          plan: finalData.workbookUpdate
        });
        const blobId = uniqueId("blob");
        const outputBlob = base64Blob(
          result.dataBase64,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        );
        await storeBlob(blobId, outputBlob);
        returned.push(await inspectAttachment(outputBlob, {
          blobId,
          name: outputWorkbookName(source.name),
          type: outputBlob.type,
          size: outputBlob.size,
          kind: "workbook"
        }));
      }
    }
  }

  for (const artifact of Array.isArray(finalData?.textArtifacts) ? finalData.textArtifacts : []) {
    const blob = new Blob([String(artifact.content || "")], { type: "text/plain;charset=utf-8" });
    const blobId = uniqueId("blob");
    await storeBlob(blobId, blob);
    returned.push({
      blobId,
      name: escapeFileName(artifact.name || "result.txt"),
      type: blob.type,
      size: blob.size,
      kind: "text"
    });
  }

  if (returned.length) {
    assistantMessage.attachments.push(...returned);
    renderMessages();
  }
}

async function sendMessage() {
  const task = taskInput.value.trim();
  if (!task || busy) return;

  const newAttachments = pendingAttachments.map(item => ({ ...item }));
  const userMessage = {
    id: uniqueId("message"),
    role: "user",
    content: task,
    attachments: newAttachments,
    createdAt: Date.now()
  };
  messages.push(userMessage);
  pendingAttachments = [];
  taskInput.value = "";
  autoResizeComposer();
  renderPendingAttachments();
  renderMessages();
  await persistChat();
  setBusy(true);

  const assistantMessage = {
    id: uniqueId("message"),
    role: "assistant",
    content: "",
    attachments: [],
    createdAt: Date.now()
  };
  messages.push(assistantMessage);
  renderMessages();

  try {
    setLiveStatus("Reading the current page…", true);
    const pageResult = await readCurrentPage();
    if (pageResult.error) throw new Error(pageResult.error);
    setLiveStatus("Thinking…", true);

    const sentAttachments = conversationAttachments();
    const files = await attachmentsForAgent(sentAttachments);
    const history = conversationHistory(task);
    const provider = providerSelect.value;
    const initialData = await streamAgentRequest({
      task,
      provider,
      url: pageResult.tab?.url || pageResult.page?.url,
      title: pageResult.tab?.title || pageResult.page?.title,
      page: pageResult.page,
      files,
      history,
      memory: agentMemory
    }, assistantMessage.id);

    agentMemory = mergeAgentMemory(agentMemory, initialData?.memory);
    actionRunStopped = false;
    const finalData = await continueBrowserTask({
      task,
      provider,
      files,
      history,
      initial: initialData,
      initialPageUrl: pageResult.tab?.url || pageResult.page?.url || "",
      initialContextMode: pageResult.page?.contextMode || "dom",
      assistantMessageId: assistantMessage.id
    });
    await addReturnedFiles(finalData, sentAttachments, assistantMessage);
    setLiveStatus("");
  } catch (error) {
    const message = error.name === "AbortError" ? "Stopped." : `I couldn’t complete that request: ${error.message}`;
    updateMessage(assistantMessage.id, message);
    setLiveStatus("");
  } finally {
    activeAbortController = null;
    setBusy(false);
    await persistChat();
  }
}

function isOllamaProvider(provider) {
  return provider === "qwen3_vl_ollama";
}

function populateCodexModelSelect(currentModel = CODEX_SIGNIN_DEFAULT_MODEL) {
  codexModelSelect.replaceChildren();

  for (const model of CODEX_SIGNIN_MODELS) {
    const option = document.createElement("option");
    option.value = model.value;
    option.textContent = model.label;
    codexModelSelect.append(option);
  }

  if (currentModel && !CODEX_SIGNIN_MODELS.some(model => model.value === currentModel)) {
    const currentOption = document.createElement("option");
    currentOption.value = currentModel;
    currentOption.textContent = `${currentModel} - current custom model`;
    codexModelSelect.prepend(currentOption);
  }

  codexModelSelect.value = currentModel || CODEX_SIGNIN_DEFAULT_MODEL;
}

function selectedModel() {
  if (providerSelect.value === CODEX_SIGNIN_PROVIDER) {
    return codexModelSelect.value || CODEX_SIGNIN_DEFAULT_MODEL;
  }
  return modelInput.value.trim() || defaultModelForProvider(providerSelect.value);
}

function providerLabel(provider) {
  const names = {
    openai_api_key: "OpenAI",
    claude_api_key: "Claude",
    openai_signin_codex: "OpenAI sign-in",
    qwen3_vl_ollama: "Qwen3-VL"
  };
  return names[provider] || "Model";
}

function updateModelLabel() {
  modelMenuLabel.textContent = `${providerLabel(providerSelect.value)} · ${selectedModel()}`;
}

function updateProviderFields() {
  const codex = providerSelect.value === CODEX_SIGNIN_PROVIDER;
  const ollama = isOllamaProvider(providerSelect.value);
  modelInput.hidden = codex;
  codexModelSelect.hidden = !codex;
  modelFieldLabel.htmlFor = codex ? "codexModel" : "model";
  codexSigninPanel.hidden = !codex;
  ollamaSetupPanel.hidden = !ollama;
  baseUrlField.hidden = !ollama;
  baseUrlInput.hidden = !ollama;
  apiKeyInput.placeholder = codex ? "Not required" : ollama ? "Optional Ollama API key" : "Paste key";
  updateModelLabel();
}

function setSettingsStatus(text, tone = "") {
  settingsStatus.textContent = text;
  settingsStatus.classList.remove("success", "danger");
  if (tone) settingsStatus.classList.add(tone);
}

async function loadSettings() {
  try {
    const data = await getJson(`${API_BASE}/settings`);
    providerSelect.value = data.provider || "openai_api_key";
    const model = data.model || data.openaiModel || defaultModelForProvider(providerSelect.value);
    modelInput.value = model;
    populateCodexModelSelect(model);
    baseUrlInput.value = data.baseUrl || data.ollamaBaseUrl || "";
    setBackendConnected(true);
    setSettingsStatus("Connected", "success");
  } catch (error) {
    modelInput.value = defaultModelForProvider(providerSelect.value);
    setBackendConnected(false);
    setSettingsStatus("Backend offline", "danger");
  }
  updateProviderFields();
  if (isOllamaProvider(providerSelect.value)) await checkOllamaStatus();
}

async function saveSettings({ checkOllama = true } = {}) {
  saveSettingsBtn.disabled = true;
  setSettingsStatus("Saving…");
  try {
    const data = await postJson(`${API_BASE}/settings`, {
      provider: providerSelect.value,
      model: selectedModel(),
      baseUrl: baseUrlInput.value.trim(),
      apiKey: apiKeyInput.value.trim()
    });
    apiKeyInput.value = "";
    setBackendConnected(true);
    setSettingsStatus(`Saved ${providerLabel(data.provider)}`, "success");
    updateModelLabel();
    if (checkOllama && isOllamaProvider(data.provider)) await checkOllamaStatus();
    return true;
  } catch (error) {
    setSettingsStatus(error.message, "danger");
    return false;
  } finally {
    saveSettingsBtn.disabled = false;
  }
}

function renderOllamaStatus(data) {
  const local = Boolean(data?.runtimeProfile?.local);
  ollamaInstallBtn.hidden = true;
  ollamaPullBtn.hidden = true;
  ollamaCancelBtn.hidden = true;
  ollamaProgress.hidden = true;
  ollamaSetupStatus.classList.remove("success", "danger");

  if (!data?.reachable) {
    ollamaSetupStatus.textContent = data?.error || "Ollama is not reachable.";
    ollamaSetupStatus.classList.add("danger");
    ollamaInstallBtn.hidden = !local;
    return;
  }

  if (!data.compatible) {
    ollamaSetupStatus.textContent = `Ollama ${data.version || "version unknown"} is too old. Update to ${data.minimumVersion} or newer.`;
    ollamaSetupStatus.classList.add("danger");
    if (local) ollamaInstallBtn.hidden = false;
    return;
  }

  if (!data.installed) {
    const estimate = data.model === "qwen3-vl:8b" ? " (~6.1 GB)" : "";
    ollamaSetupStatus.textContent = `${data.model} is not installed on this Ollama endpoint.`;
    ollamaPullBtn.textContent = `Download ${data.model}${estimate}`;
    ollamaPullBtn.hidden = !data.canPull;
    return;
  }

  const size = data.size ? ` · ${formatBytes(data.size)}` : "";
  const context = data.runtimeProfile?.numCtx ? ` · ${Math.round(data.runtimeProfile.numCtx / 1024)}K context` : "";
  ollamaSetupStatus.textContent = `${data.model} ready${size}${context}`;
  ollamaSetupStatus.classList.add("success");
}

async function checkOllamaStatus() {
  if (!isOllamaProvider(providerSelect.value)) return;
  ollamaCheckBtn.disabled = true;
  ollamaSetupStatus.textContent = "Checking Ollama…";
  try {
    renderOllamaStatus(await getJson(`${API_BASE}/ollama/status`));
  } catch (error) {
    let local = false;
    try {
      const hostname = new URL(baseUrlInput.value || "http://localhost:11434").hostname;
      local = ["localhost", "127.0.0.1", "::1"].includes(hostname);
    } catch (urlError) {
      local = false;
    }
    renderOllamaStatus({
      reachable: false,
      runtimeProfile: { local },
      error: error.message
    });
  } finally {
    ollamaCheckBtn.disabled = false;
  }
}

async function pullOllamaModel() {
  if (ollamaPullAbortController) return;
  const saved = await saveSettings({ checkOllama: false });
  if (!saved) return;

  ollamaPullAbortController = new AbortController();
  ollamaPullBtn.hidden = true;
  ollamaCancelBtn.hidden = false;
  ollamaProgress.hidden = false;
  ollamaProgress.value = 0;
  ollamaSetupStatus.textContent = "Starting model download…";

  try {
    const response = await fetch(`${API_BASE}/ollama/pull/stream`, {
      method: "POST",
      signal: ollamaPullAbortController.signal
    });
    if (!response.ok || !response.body) throw new Error(`Download failed: ${response.status}`);

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
      const blocks = buffer.split(/\n\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        if (!block.trim()) continue;
        const { event, data } = parseSseBlock(block);
        if (event === "progress") {
          ollamaProgress.value = Number(data.percent) || 0;
          const amount = data.total ? ` · ${formatBytes(data.completed)} of ${formatBytes(data.total)}` : "";
          ollamaSetupStatus.textContent = `${data.status || "Downloading"}${amount}`;
        }
        if (event === "error") throw new Error(data.error || "Model download failed.");
      }
      if (done) break;
    }
    await checkOllamaStatus();
  } catch (error) {
    if (error.name === "AbortError") {
      ollamaSetupStatus.textContent = "Download cancelled.";
    } else {
      ollamaSetupStatus.textContent = error.message;
      ollamaSetupStatus.classList.add("danger");
    }
  } finally {
    ollamaPullAbortController = null;
    ollamaCancelBtn.hidden = true;
    ollamaProgress.hidden = true;
  }
}

function renderCodexStatus(data) {
  const code = data?.deviceCode ? ` Code: ${data.deviceCode}.` : "";
  codexSigninStatus.textContent = `${data?.message || "Not checked yet."}${code}`;
}

function startCodexPolling() {
  if (codexSigninPollTimer) clearInterval(codexSigninPollTimer);
  codexSigninPollTimer = setInterval(async () => {
    try {
      const data = await getJson(`${API_BASE}/codex-login/status`);
      renderCodexStatus(data);
      if (data.status === "complete" || data.status === "failed") {
        clearInterval(codexSigninPollTimer);
        codexSigninPollTimer = null;
      }
    } catch (error) {
      codexSigninStatus.textContent = error.message;
    }
  }, 3000);
}

function toggleModelPopover(force) {
  const open = typeof force === "boolean" ? force : modelPopover.hidden;
  modelPopover.hidden = !open;
  settingsToggleBtn.setAttribute("aria-expanded", String(open));
  if (open) providerSelect.focus({ preventScroll: true });
}

function autoResizeComposer() {
  taskInput.style.height = "auto";
  taskInput.style.height = `${Math.min(taskInput.scrollHeight, 150)}px`;
  askBtn.disabled = busy || !taskInput.value.trim();
}

askBtn.addEventListener("click", sendMessage);
taskInput.addEventListener("input", autoResizeComposer);
taskInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
});

attachFileBtn.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  await addFiles(fileInput.files);
  fileInput.value = "";
});

stopBtn.addEventListener("click", () => {
  actionRunStopped = true;
  activeAbortController?.abort();
  setLiveStatus("Stopping…", true);
});

clearBtn.addEventListener("click", async () => {
  actionRunStopped = true;
  activeAbortController?.abort();
  messages = [];
  pendingAttachments = [];
  agentMemory = "";
  await chrome.storage.local.remove([CHAT_STORAGE_KEY, MEMORY_STORAGE_KEY]);
  await clearStoredBlobs();
  renderMessages();
  renderPendingAttachments();
  setLiveStatus("");
  taskInput.focus();
});

settingsToggleBtn.addEventListener("click", event => {
  event.stopPropagation();
  toggleModelPopover();
});

modelPopover.addEventListener("click", event => event.stopPropagation());
document.addEventListener("click", () => toggleModelPopover(false));
document.addEventListener("keydown", event => {
  if (event.key === "Escape") toggleModelPopover(false);
});

providerSelect.addEventListener("change", () => {
  const defaultModel = defaultModelForProvider(providerSelect.value);
  modelInput.value = defaultModel;
  populateCodexModelSelect(defaultModel);
  updateProviderFields();
  if (isOllamaProvider(providerSelect.value)) {
    ollamaSetupStatus.textContent = "Save the provider settings, then check Ollama.";
  }
});
modelInput.addEventListener("input", updateModelLabel);
codexModelSelect.addEventListener("change", updateModelLabel);
apiKeyToggleBtn.addEventListener("click", () => {
  const show = apiKeyInput.type === "password";
  apiKeyInput.type = show ? "text" : "password";
  apiKeyToggleBtn.textContent = show ? "Hide" : "Show";
});
saveSettingsBtn.addEventListener("click", () => saveSettings());
ollamaInstallBtn.addEventListener("click", () => {
  chrome.tabs.create({ url: "https://ollama.com/download/windows" });
});
ollamaCheckBtn.addEventListener("click", checkOllamaStatus);
ollamaPullBtn.addEventListener("click", pullOllamaModel);
ollamaCancelBtn.addEventListener("click", () => ollamaPullAbortController?.abort());

codexLoginBtn.addEventListener("click", async () => {
  try {
    const data = await postJson(`${API_BASE}/codex-login/start`, {});
    renderCodexStatus(data);
    await chrome.tabs.create({ url: data.loginUrl || `${API_BASE}/codex-login` });
    startCodexPolling();
  } catch (error) {
    codexSigninStatus.textContent = error.message;
  }
});

codexCheckBtn.addEventListener("click", async () => {
  try {
    renderCodexStatus(await postJson(`${API_BASE}/codex-login/check`, {}));
  } catch (error) {
    codexSigninStatus.textContent = error.message;
  }
});

window.addEventListener("beforeunload", () => {
  activeAbortController?.abort();
  ollamaPullAbortController?.abort();
});

async function initialize() {
  await restoreChat();
  renderPendingAttachments();
  autoResizeComposer();
  await loadSettings();
}

initialize().catch(error => {
  setBackendConnected(false);
  setLiveStatus(`Could not initialize the chat: ${error.message}`);
});
