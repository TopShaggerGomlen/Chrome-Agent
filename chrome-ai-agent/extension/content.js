(function initializeDomAgent() {
  if (globalThis.__chromeAiDomAgentLoaded) return;
  globalThis.__chromeAiDomAgentLoaded = true;

  const MAX_TARGETS = 300;
  const MAX_REGIONS = 80;
  const MAX_TEXT_CHUNKS = 60;
  const MAX_TEXT_CHARS = 24000;
  const MAX_READ_CHARS = 8000;
  const MAX_SHADOW_DEPTH = 4;
  const INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input",
    "textarea",
    "select",
    "summary",
    "[contenteditable='']",
    "[contenteditable='true']",
    "[contenteditable='plaintext-only']",
    "[role='button']",
    "[role='checkbox']",
    "[role='combobox']",
    "[role='link']",
    "[role='radio']",
    "[role='searchbox']",
    "[role='switch']",
    "[role='textbox']",
    "[tabindex]"
  ].join(",");
  const REGION_SELECTOR = [
    "main",
    "article",
    "section",
    "form",
    "dialog",
    "[role='main']",
    "[role='region']",
    "[role='dialog']",
    "[role='table']",
    "table",
    "ol",
    "ul"
  ].join(",");
  const SENSITIVE_PATTERN = /\b(?:password|passcode|otp|one[- ]?time|credit card|card number|cvv|cvc|security code|secret|token|pin)\b/i;
  const HIGH_RISK_PATTERN = /\b(?:pay now|place order|purchase|buy now|transfer|send money|crypto|delete account|close account|erase|destroy)\b/i;

  let currentSnapshotId = "";
  let currentTargets = new Map();

  function cleanText(value, max = 500) {
    return String(value || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max);
  }

  function queryAll(root, selector) {
    try {
      return Array.from(root.querySelectorAll(selector));
    } catch (error) {
      return [];
    }
  }

  function isVisible(element) {
    if (!(element instanceof Element) || !element.isConnected) return false;
    if (element.closest("[hidden], [aria-hidden='true'], [inert]")) return false;
    const style = getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      Number(style.opacity) === 0
    ) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function associatedLabel(element) {
    if (element.labels?.length) {
      return cleanText(Array.from(element.labels).map(label => label.innerText).join(" "), 300);
    }
    const parentLabel = element.closest("label");
    return cleanText(parentLabel?.innerText, 300);
  }

  function labelledByText(element) {
    const ids = cleanText(element.getAttribute("aria-labelledby"), 300).split(/\s+/).filter(Boolean);
    const root = element.getRootNode();
    return cleanText(ids.map(id => {
      try {
        return root.getElementById?.(id)?.innerText || document.getElementById(id)?.innerText || "";
      } catch (error) {
        return "";
      }
    }).join(" "), 300);
  }

  function accessibleName(element) {
    return associatedLabel(element) ||
      cleanText(element.getAttribute("aria-label"), 300) ||
      labelledByText(element) ||
      cleanText(element.innerText || element.textContent, 300) ||
      cleanText(element.getAttribute("alt"), 300) ||
      cleanText(element.getAttribute("title"), 300) ||
      cleanText(element.getAttribute("placeholder"), 300) ||
      cleanText(element.getAttribute("name"), 180);
  }

  function elementRole(element) {
    const explicit = cleanText(element.getAttribute("role"), 80);
    if (explicit) return explicit;
    const tag = element.tagName.toLowerCase();
    const type = cleanText(element.getAttribute("type"), 80).toLowerCase();
    if (tag === "a" && element.hasAttribute("href")) return "link";
    if (tag === "button") return "button";
    if (tag === "textarea") return "textbox";
    if (tag === "select") return "combobox";
    if (tag === "input" && ["checkbox", "radio", "button", "submit"].includes(type)) {
      return type === "submit" ? "button" : type;
    }
    if (tag === "input") return type === "search" ? "searchbox" : "textbox";
    if (element.isContentEditable) return "textbox";
    return tag;
  }

  function isSubmitControl(element) {
    if (element instanceof HTMLButtonElement) {
      return cleanText(element.getAttribute("type") || "submit", 40).toLowerCase() === "submit";
    }
    return element instanceof HTMLInputElement &&
      ["submit", "image"].includes(element.type);
  }

  function sensitiveDescription(element) {
    const type = cleanText(element.getAttribute("type"), 80).toLowerCase();
    const autocomplete = cleanText(element.getAttribute("autocomplete"), 120).toLowerCase();
    if (type === "password" || type === "hidden") return true;
    if (/one-time-code|cc-|current-password|new-password/.test(autocomplete)) return true;
    return SENSITIVE_PATTERN.test([
      accessibleName(element),
      element.getAttribute("name"),
      element.getAttribute("id"),
      element.getAttribute("placeholder"),
      autocomplete
    ].join(" "));
  }

  function safeElementValue(element) {
    if (sensitiveDescription(element)) return "";
    if (element instanceof HTMLSelectElement) {
      return cleanText(element.selectedOptions?.[0]?.text || element.value, 500);
    }
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      if (["checkbox", "radio"].includes(element.type)) return "";
      return cleanText(element.value, 1000);
    }
    if (element.isContentEditable) return cleanText(element.innerText, 1000);
    return "";
  }

  function walkRoots(callback, root = document, depth = 0) {
    callback(root);
    if (depth >= MAX_SHADOW_DEPTH) return;
    for (const host of queryAll(root, "*")) {
      if (host.shadowRoot) walkRoots(callback, host.shadowRoot, depth + 1);
    }
  }

  function nextSnapshotId() {
    const random = globalThis.crypto?.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return `snapshot-${random}`;
  }

  function targetDescriptor(element, targetId) {
    const type = cleanText(element.getAttribute("type"), 80).toLowerCase();
    const descriptor = {
      targetId,
      role: elementRole(element),
      name: accessibleName(element),
      tag: element.tagName.toLowerCase(),
      type,
      text: cleanText(element.innerText || element.textContent, 300),
      placeholder: cleanText(element.getAttribute("placeholder"), 300),
      editable: Boolean(
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLInputElement ||
        element.isContentEditable
      ),
      disabled: Boolean(element.disabled || element.getAttribute("aria-disabled") === "true"),
      checked: element instanceof HTMLInputElement && ["checkbox", "radio"].includes(type)
        ? Boolean(element.checked)
        : undefined,
      expanded: element.hasAttribute("aria-expanded")
        ? element.getAttribute("aria-expanded") === "true"
        : undefined,
      submitControl: isSubmitControl(element),
      sensitive: sensitiveDescription(element)
    };
    const value = safeElementValue(element);
    if (value) descriptor.value = value;
    if (element instanceof HTMLSelectElement) {
      descriptor.options = Array.from(element.options)
        .filter(option => !option.disabled)
        .slice(0, 80)
        .map(option => ({
          label: cleanText(option.text, 180),
          value: cleanText(option.value, 180),
          selected: option.selected
        }));
    }
    return descriptor;
  }

  function collectTargets() {
    const descriptors = [];
    const seen = new Set();
    walkRoots(root => {
      for (const element of queryAll(root, INTERACTIVE_SELECTOR)) {
        if (descriptors.length >= MAX_TARGETS) return;
        if (seen.has(element) || !isVisible(element)) continue;
        seen.add(element);
        const localId = `t${descriptors.length + 1}`;
        currentTargets.set(localId, { element, kind: "element" });
        descriptors.push(targetDescriptor(element, localId));
      }
    });
    return descriptors;
  }

  function collectRegions() {
    const regions = [];
    const seen = new Set();
    walkRoots(root => {
      for (const element of queryAll(root, REGION_SELECTOR)) {
        if (regions.length >= MAX_REGIONS) return;
        if (seen.has(element) || !isVisible(element)) continue;
        const preview = cleanText(element.innerText || element.textContent, 800);
        if (!preview) continue;
        seen.add(element);
        const localId = `r${regions.length + 1}`;
        currentTargets.set(localId, { element, kind: "region" });
        regions.push({
          targetId: localId,
          role: elementRole(element),
          name: accessibleName(element),
          preview
        });
      }
    });
    return regions;
  }

  function collectVisibleText() {
    const chunks = [];
    const seen = new Set();
    let totalChars = 0;
    walkRoots(root => {
      if (chunks.length >= MAX_TEXT_CHUNKS || totalChars >= MAX_TEXT_CHARS) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (
        walker.nextNode() &&
        chunks.length < MAX_TEXT_CHUNKS &&
        totalChars < MAX_TEXT_CHARS
      ) {
        const parent = walker.currentNode.parentElement;
        if (!parent || !isVisible(parent)) continue;
        if (parent.closest("script, style, noscript, template, svg")) continue;
        if (parent.closest("input, textarea") && sensitiveDescription(parent.closest("input, textarea"))) {
          continue;
        }
        const text = cleanText(walker.currentNode.textContent, 900);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        const remaining = MAX_TEXT_CHARS - totalChars;
        chunks.push(text.slice(0, remaining));
        totalChars += Math.min(text.length, remaining);
      }
    });
    return chunks;
  }

  function scrollState() {
    const root = document.scrollingElement || document.documentElement;
    const top = Number(root.scrollTop) || 0;
    const viewportHeight = window.innerHeight || root.clientHeight || 0;
    const documentHeight = Math.max(root.scrollHeight, document.documentElement.scrollHeight);
    return {
      top,
      viewportHeight,
      documentHeight,
      atTop: top <= 8,
      atBottom: top + viewportHeight >= documentHeight - 8
    };
  }

  function fallbackSignals(elements, chunks) {
    const canvasCount = queryAll(document, "canvas").filter(isVisible).length;
    const svgCount = queryAll(document, "svg").filter(isVisible).length;
    const imageCount = queryAll(document, "img, video").filter(isVisible).length;
    const embedCount = queryAll(document, "embed[type='application/pdf'], object[type='application/pdf']").length;
    const inaccessibleCustomElements = queryAll(document, "*").filter(element =>
      element.localName?.includes("-") && !element.shadowRoot && isVisible(element)
    ).length;
    const textChars = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const sparse = textChars < 120 && elements.length < 2;
    const reasons = [];
    if (embedCount || /\.pdf(?:$|[?#])/i.test(location.href)) reasons.push("pdf");
    if (sparse && canvasCount) reasons.push("canvas-dominant");
    if (sparse && svgCount) reasons.push("svg-application");
    if (sparse && imageCount) reasons.push("visual-content");
    if (sparse && inaccessibleCustomElements) reasons.push("closed-shadow-dom");
    return {
      sufficient: reasons.length === 0,
      reasons,
      canvasCount,
      imageCount,
      svgCount
    };
  }

  function createSnapshot() {
    currentSnapshotId = nextSnapshotId();
    currentTargets = new Map();
    const elements = collectTargets();
    const regions = collectRegions();
    const chunks = collectVisibleText();
    const fallback = fallbackSignals(elements, chunks);
    return {
      snapshotId: currentSnapshotId,
      url: location.href,
      title: document.title,
      timestamp: new Date().toISOString(),
      chunks,
      elements,
      regions,
      scroll: scrollState(),
      fallback,
      warnings: queryAll(document, "*").some(element =>
        element.localName?.includes("-") && !element.shadowRoot
      )
        ? ["Some custom elements may use closed or inaccessible Shadow DOM."]
        : []
    };
  }

  function actionError(code, message, fallbackEligible = false) {
    return { error: message, code, fallbackEligible };
  }

  function resolveTarget(action, allowRegion = false) {
    if (action.snapshotId !== currentSnapshotId) {
      return { error: actionError("TARGET_STALE", "The DOM snapshot is stale.", true) };
    }
    const entry = currentTargets.get(String(action.localTargetId || ""));
    if (!entry || (!allowRegion && entry.kind !== "element")) {
      return { error: actionError("TARGET_STALE", "The DOM target is no longer available.", true) };
    }
    if (!entry.element.isConnected || !isVisible(entry.element)) {
      return { error: actionError("TARGET_STALE", "The DOM target is no longer visible.", true) };
    }
    return entry;
  }

  function targetRiskText(element, action) {
    return [
      accessibleName(element),
      element.innerText,
      element.textContent,
      element.getAttribute("name"),
      element.getAttribute("aria-label"),
      action?.text,
      action?.option
    ].join(" ");
  }

  function validateWritableTarget(element, action) {
    if (sensitiveDescription(element)) {
      return actionError("SENSITIVE_TARGET", "Blocked a sensitive field.", false);
    }
    if (HIGH_RISK_PATTERN.test(targetRiskText(element, action))) {
      return actionError("SAFETY_BLOCKED", "Blocked a high-risk page action.", false);
    }
    if (element.disabled || element.readOnly || element.getAttribute("aria-disabled") === "true") {
      return actionError("ACTION_UNAVAILABLE", "The target is disabled or read-only.", true);
    }
    return null;
  }

  function setNativeValue(element, value) {
    const prototype = element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : null;
    const setter = prototype && Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) setter.call(element, value);
    else if (element.isContentEditable) element.textContent = value;
    else element.value = value;
    element.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: value
    }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function submitFromElement(element) {
    const form = element.closest("form") || element.form;
    if (form && typeof form.requestSubmit === "function") {
      const submitter = (
        element instanceof HTMLButtonElement ||
        (element instanceof HTMLInputElement && ["submit", "image"].includes(element.type))
      ) ? element : undefined;
      form.requestSubmit(submitter);
      return true;
    }
    if (
      element instanceof HTMLButtonElement ||
      element instanceof HTMLAnchorElement ||
      element.getAttribute("role") === "button"
    ) {
      element.click();
      return true;
    }
    return false;
  }

  function readTarget(entry) {
    const element = entry.element;
    if (sensitiveDescription(element)) {
      return actionError("SENSITIVE_TARGET", "Blocked reading a sensitive field.", false);
    }
    const nested = queryAll(element, INTERACTIVE_SELECTOR)
      .filter(isVisible)
      .slice(0, 80)
      .map(item => ({
        role: elementRole(item),
        name: accessibleName(item),
        value: safeElementValue(item),
        disabled: Boolean(item.disabled || item.getAttribute("aria-disabled") === "true")
      }));
    const links = queryAll(element, "a[href]")
      .filter(isVisible)
      .slice(0, 80)
      .map(link => ({
        text: accessibleName(link),
        href: cleanText(link.href || link.getAttribute("href"), 1000)
      }));
    const rows = queryAll(element, "tr")
      .filter(isVisible)
      .slice(0, 100)
      .map(row => queryAll(row, "th, td")
        .map(cell => cleanText(cell.innerText || cell.textContent, 500))
        .filter(Boolean))
      .filter(row => row.length);
    return {
      ok: true,
      result: "read DOM region",
      readResult: {
        targetId: String(element.dataset?.chromeAiTargetId || ""),
        role: elementRole(element),
        name: accessibleName(element),
        text: cleanText(element.innerText || element.textContent, MAX_READ_CHARS),
        controls: nested,
        links,
        rows
      }
    };
  }

  async function runDomAction(action) {
    const type = String(action?.type || "");
    if (type === "scroll") {
      const before = scrollState();
      const pixels = Math.min(Math.max(Number(action.pixels) || 700, 100), 2000);
      window.scrollBy({
        top: action.direction === "up" ? -pixels : pixels,
        left: 0,
        behavior: "auto"
      });
      const after = scrollState();
      return {
        ok: true,
        result: "scrolled DOM page",
        verified: before.top !== after.top || before.atBottom || before.atTop,
        changed: before.top !== after.top,
        scroll: after
      };
    }

    const resolved = resolveTarget(action, type === "read");
    if (resolved.error) return resolved.error;
    const element = resolved.element;
    if (type === "read") return readTarget(resolved);
    if (action.expectedRole && elementRole(element) !== action.expectedRole) {
      return actionError("TARGET_STALE", "The DOM target role changed.", true);
    }

    const risk = validateWritableTarget(element, action);
    if (risk) return risk;
    if (type === "click" && isSubmitControl(element) && !action.allowSubmit) {
      return actionError("SUBMIT_NOT_ALLOWED", "Submission is disabled by the task.", false);
    }
    element.scrollIntoView({ block: "center", inline: "center", behavior: "auto" });

    if (type === "click") {
      element.focus?.();
      element.click();
      return { ok: true, result: "clicked DOM target", verified: true, changed: true };
    }

    if (type === "replaceText") {
      if (!(
        element instanceof HTMLInputElement ||
        element instanceof HTMLTextAreaElement ||
        element.isContentEditable
      )) {
        return actionError("UNSUPPORTED_TARGET", "Target is not an editable text field.", true);
      }
      const text = String(action.text ?? "");
      element.focus();
      setNativeValue(element, text);
      const actual = element.isContentEditable ? element.innerText : String(element.value ?? "");
      if (actual !== text) {
        setNativeValue(element, text);
      }
      const verified = (element.isContentEditable ? element.innerText : String(element.value ?? "")) === text;
      if (!verified) {
        return actionError("ACTION_UNVERIFIED", "Could not verify replacement text.", true);
      }
      if (action.submit) {
        if (!action.allowSubmit) {
          return actionError("SUBMIT_NOT_ALLOWED", "Submission is disabled by the task.", false);
        }
        if (!submitFromElement(element)) {
          return actionError("UNSUPPORTED_TARGET", "Could not submit from this field.", true);
        }
      }
      return {
        ok: true,
        result: "replaced DOM text",
        verified: true,
        changed: true,
        submitted: Boolean(action.submit)
      };
    }

    if (type === "selectOption") {
      if (!(element instanceof HTMLSelectElement)) {
        return actionError("UNSUPPORTED_TARGET", "Target is not a select control.", true);
      }
      const requested = cleanText(action.option, 180).toLowerCase();
      const option = Array.from(element.options).find(item =>
        !item.disabled && cleanText(item.text, 180).toLowerCase() === requested
      ) || Array.from(element.options).find(item =>
        !item.disabled && cleanText(item.value, 180).toLowerCase() === requested
      );
      if (!option) return actionError("ACTION_UNAVAILABLE", "Select option was not found.", true);
      element.value = option.value;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      if (element.value !== option.value) {
        return actionError("ACTION_UNVERIFIED", "Could not verify the selected option.", true);
      }
      return { ok: true, result: "selected DOM option", verified: true, changed: true };
    }

    if (type === "setChecked") {
      if (!(
        element instanceof HTMLInputElement &&
        ["checkbox", "radio"].includes(element.type)
      )) {
        return actionError("UNSUPPORTED_TARGET", "Target is not a checkbox or radio control.", true);
      }
      const expected = Boolean(action.checked);
      if (element.checked !== expected) element.click();
      if (element.checked !== expected) {
        return actionError("ACTION_UNVERIFIED", "Could not verify the checked state.", true);
      }
      return { ok: true, result: "updated DOM checked state", verified: true, changed: true };
    }

    if (type === "submit") {
      if (!action.allowSubmit) {
        return actionError("SUBMIT_NOT_ALLOWED", "Submission is disabled by the task.", false);
      }
      if (!submitFromElement(element)) {
        return actionError("UNSUPPORTED_TARGET", "Target cannot submit a form.", true);
      }
      return { ok: true, result: "submitted DOM form", verified: true, changed: true, submitted: true };
    }

    return actionError("UNSUPPORTED_ACTION", `Unsupported DOM action: ${type}`, false);
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "GET_DOM_SNAPSHOT") {
      sendResponse(createSnapshot());
      return false;
    }
    if (message?.type === "RUN_DOM_ACTION") {
      runDomAction(message.action || {})
        .then(sendResponse)
        .catch(error => sendResponse(actionError(
          "DOM_ACTION_FAILED",
          error.message || "DOM action failed.",
          true
        )));
      return true;
    }
    return false;
  });
})();
