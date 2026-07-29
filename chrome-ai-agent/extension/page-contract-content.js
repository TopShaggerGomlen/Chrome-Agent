(() => {
  const core = globalThis.ChromeAgentPageContractCore;
  if (!core) return;

  const INTERACTIVE_SELECTOR = [
    "a[href]",
    "button",
    "input:not([type='hidden'])",
    "select",
    "textarea",
    "summary",
    "[role='button']",
    "[role='link']",
    "[role='tab']",
    "[role='menuitem']",
    "[role='checkbox']",
    "[role='radio']",
    "[role='switch']",
    "[contenteditable='true']",
    "[tabindex]:not([tabindex='-1'])"
  ].join(",");
  const PATIENT_BANNER_SELECTOR = [
    "#patient-banner",
    "[id*='patient'][id*='banner']",
    "[class*='patient'][class*='banner']",
    "[aria-label*='patient banner' i]"
  ].join(",");

  function cssEscape(value) {
    if (globalThis.CSS?.escape) return CSS.escape(String(value));
    return String(value).replace(/[^A-Za-z0-9_-]/g, character => `\\${character}`);
  }

  function rootQueryAll(root, selector) {
    try {
      return Array.from(root.querySelectorAll(selector));
    } catch (_) {
      return [];
    }
  }

  function selectorWithinRoot(element, root) {
    const id = core.normalizeText(element.getAttribute?.("id"), 160);
    if (id) return `#${cssEscape(id)}`;
    const name = core.normalizeText(element.getAttribute?.("name"), 160);
    if (name) {
      const candidate = `${element.localName}[name="${cssEscape(name)}"]`;
      if (rootQueryAll(root, candidate).length === 1) return candidate;
    }
    const parts = [];
    let current = element;
    while (current && current !== root && current.nodeType === Node.ELEMENT_NODE && parts.length < 8) {
      const currentId = core.normalizeText(current.getAttribute?.("id"), 160);
      if (currentId) {
        parts.unshift(`#${cssEscape(currentId)}`);
        break;
      }
      let part = current.localName || "element";
      const parent = current.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter(candidate => candidate.localName === current.localName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(current) + 1})`;
      }
      parts.unshift(part);
      current = parent;
    }
    return parts.join(" > ").slice(0, 500);
  }

  function collectRoots() {
    const roots = [{ root: document, shadowPath: [] }];
    for (let index = 0; index < roots.length; index += 1) {
      const current = roots[index];
      for (const host of rootQueryAll(current.root, "*")) {
        if (!host.shadowRoot) continue;
        roots.push({
          root: host.shadowRoot,
          shadowPath: [...current.shadowPath, selectorWithinRoot(host, current.root)]
        });
      }
    }
    return roots;
  }

  function isPatientBanner(element) {
    try {
      return Boolean(element.closest?.(PATIENT_BANNER_SELECTOR));
    } catch (_) {
      return false;
    }
  }

  function isSensitiveField(element) {
    if (element.localName !== "input" && element.localName !== "textarea") return false;
    const type = String(element.getAttribute?.("type") || "").toLowerCase();
    const autocomplete = String(element.getAttribute?.("autocomplete") || "").toLowerCase();
    const identity = [
      element.getAttribute?.("id"),
      element.getAttribute?.("name"),
      element.getAttribute?.("aria-label")
    ].join(" ");
    return ["password", "hidden"].includes(type) ||
      ["current-password", "new-password", "one-time-code", "cc-number", "cc-csc"].includes(autocomplete) ||
      /\b(?:password|passwd|otp|one[-_ ]?time|cvv|cvc|card[-_ ]?number|secret)\b/i.test(identity);
  }

  function labelText(element) {
    const labels = Array.from(element.labels || []);
    if (labels.length) return core.normalizeText(labels.map(label => label.textContent).join(" "));
    const ariaLabelledBy = core.normalizeText(element.getAttribute?.("aria-labelledby"), 300);
    if (ariaLabelledBy) {
      const text = ariaLabelledBy
        .split(/\s+/)
        .map(id => document.getElementById(id)?.textContent || "")
        .join(" ");
      if (text) return core.normalizeText(text);
    }
    return "";
  }

  function elementAccessibleName(element) {
    const ariaLabel = core.normalizeText(element.getAttribute?.("aria-label"));
    if (ariaLabel) return ariaLabel;
    const label = labelText(element);
    if (label) return label;
    const tag = element.localName;
    const type = String(element.getAttribute?.("type") || "").toLowerCase();
    if (tag === "input" && ["button", "submit", "reset"].includes(type)) {
      return core.normalizeText(element.getAttribute("value"));
    }
    if (["button", "a", "summary"].includes(tag) || element.getAttribute?.("role")) {
      return core.normalizeText(element.textContent);
    }
    return core.normalizeText(element.getAttribute?.("title"));
  }

  function roundedRect(element) {
    try {
      const rect = element.getBoundingClientRect();
      return {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height)
      };
    } catch (_) {
      return { x: 0, y: 0, width: 0, height: 0 };
    }
  }

  function isVisible(element, rect) {
    try {
      const style = getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden" &&
        Number(style.opacity || 1) !== 0 && rect.width > 0 && rect.height > 0;
    } catch (_) {
      return rect.width > 0 && rect.height > 0;
    }
  }

  function explicitRole(element) {
    return core.normalizeText(element.getAttribute?.("role"), 80);
  }

  function implicitRole(element) {
    const tag = element.localName;
    const type = String(element.getAttribute?.("type") || "").toLowerCase();
    if (tag === "a" && element.hasAttribute("href")) return "link";
    if (tag === "button" || (tag === "input" && ["button", "submit", "reset"].includes(type))) return "button";
    if (tag === "input" && type === "checkbox") return "checkbox";
    if (tag === "input" && type === "radio") return "radio";
    if (tag === "select") return "combobox";
    if (tag === "textarea" || (tag === "input" && !["button", "submit", "reset"].includes(type))) return "textbox";
    return "";
  }

  function elementContract(element, rootEntry) {
    const rect = roundedRect(element);
    const inputType = element.localName === "input"
      ? core.normalizeText(element.getAttribute("type") || "text", 40).toLowerCase()
      : "";
    const contract = {
      tag: element.localName || "",
      inputType,
      role: explicitRole(element) || implicitRole(element),
      id: core.normalizeText(element.getAttribute?.("id"), 160),
      name: core.normalizeText(element.getAttribute?.("name"), 160),
      accessibleName: elementAccessibleName(element),
      label: labelText(element),
      placeholder: core.normalizeText(element.getAttribute?.("placeholder")),
      selector: selectorWithinRoot(element, rootEntry.root),
      shadowPath: rootEntry.shadowPath,
      attributes: core.safeAttributeEntries(element),
      visible: isVisible(element, rect),
      enabled: !Boolean(element.disabled) && element.getAttribute?.("aria-disabled") !== "true",
      readonly: Boolean(element.readOnly) || element.getAttribute?.("aria-readonly") === "true",
      required: Boolean(element.required) || element.getAttribute?.("aria-required") === "true",
      rect
    };
    if ("checked" in element || ["checkbox", "radio", "switch"].includes(contract.role)) {
      contract.checked = Boolean(element.checked) || element.getAttribute?.("aria-checked") === "true";
    }
    if ("selected" in element || contract.role === "tab") {
      contract.selected = Boolean(element.selected) || element.getAttribute?.("aria-selected") === "true";
    }
    if (element.hasAttribute?.("aria-expanded")) {
      contract.expanded = element.getAttribute("aria-expanded") === "true";
    }
    return contract;
  }

  function structuralTextEntries(roots, selector, kind) {
    const entries = [];
    for (const rootEntry of roots) {
      for (const element of rootQueryAll(rootEntry.root, selector)) {
        if (isPatientBanner(element)) continue;
        const text = core.normalizeText(element.textContent);
        if (!text) continue;
        entries.push({
          kind,
          level: /^h[1-6]$/.test(element.localName) ? Number(element.localName.slice(1)) : undefined,
          text,
          selector: selectorWithinRoot(element, rootEntry.root),
          shadowPath: rootEntry.shadowPath
        });
      }
    }
    return entries;
  }

  function collectLandmarks(roots) {
    const entries = [];
    for (const rootEntry of roots) {
      for (const element of rootQueryAll(rootEntry.root, "main,nav,aside,header,footer,[role='main'],[role='navigation'],[role='complementary'],[role='banner'],[role='contentinfo']")) {
        if (isPatientBanner(element)) continue;
        entries.push({
          tag: element.localName,
          role: explicitRole(element) || element.localName,
          accessibleName: core.normalizeText(element.getAttribute?.("aria-label")),
          selector: selectorWithinRoot(element, rootEntry.root),
          shadowPath: rootEntry.shadowPath
        });
      }
    }
    return entries;
  }

  function collectForms(roots) {
    const entries = [];
    for (const rootEntry of roots) {
      for (const form of rootQueryAll(rootEntry.root, "form")) {
        entries.push({
          name: core.normalizeText(form.getAttribute("name"), 160),
          accessibleName: elementAccessibleName(form),
          method: core.normalizeText(form.getAttribute("method") || "get", 20).toLowerCase(),
          action: core.redactUrl(form.action || location.href),
          selector: selectorWithinRoot(form, rootEntry.root),
          shadowPath: rootEntry.shadowPath
        });
      }
    }
    return entries;
  }

  function collectDialogs(roots) {
    const entries = [];
    for (const rootEntry of roots) {
      for (const dialog of rootQueryAll(rootEntry.root, "dialog,[role='dialog'],[role='alertdialog']")) {
        entries.push({
          role: explicitRole(dialog) || "dialog",
          accessibleName: elementAccessibleName(dialog),
          open: dialog.localName === "dialog" ? Boolean(dialog.open) : dialog.getAttribute("aria-hidden") !== "true",
          selector: selectorWithinRoot(dialog, rootEntry.root),
          shadowPath: rootEntry.shadowPath
        });
      }
    }
    return entries;
  }

  function collectScrollableRegions(roots) {
    const entries = [];
    for (const rootEntry of roots) {
      for (const element of rootQueryAll(rootEntry.root, "body *")) {
        let style;
        try {
          style = getComputedStyle(element);
        } catch (_) {
          continue;
        }
        const vertical = element.scrollHeight > element.clientHeight &&
          ["auto", "scroll"].includes(style.overflowY);
        const horizontal = element.scrollWidth > element.clientWidth &&
          ["auto", "scroll"].includes(style.overflowX);
        if (!vertical && !horizontal) continue;
        entries.push({
          selector: selectorWithinRoot(element, rootEntry.root),
          shadowPath: rootEntry.shadowPath,
          vertical,
          horizontal,
          clientWidth: element.clientWidth,
          clientHeight: element.clientHeight,
          scrollWidth: element.scrollWidth,
          scrollHeight: element.scrollHeight
        });
      }
    }
    return entries;
  }

  function collectFrameContract(options = {}) {
    const requestedLimit = Number(options.maxElements);
    const maxElements = Math.max(0, Math.min(
      core.LIMITS.maxElements,
      Number.isFinite(requestedLimit) ? Math.floor(requestedLimit) : core.LIMITS.maxElements
    ));
    const roots = collectRoots();
    const discovered = [];
    for (const rootEntry of roots) {
      for (const element of rootQueryAll(rootEntry.root, INTERACTIVE_SELECTOR)) {
        if (isPatientBanner(element) || isSensitiveField(element)) continue;
        discovered.push({ element, rootEntry });
      }
    }
    const retained = discovered.slice(0, maxElements).map(({ element, rootEntry }) =>
      elementContract(element, rootEntry)
    );
    const headings = structuralTextEntries(roots, "h1,h2,h3,h4,h5,h6", "heading");
    const tableHeaders = structuralTextEntries(roots, "th", "table_header");
    const stringsForWarnings = [
      document.title,
      ...headings.map(item => item.text),
      ...tableHeaders.map(item => item.text),
      ...retained.flatMap(item => [item.accessibleName, item.label, item.placeholder])
    ];
    return {
      captureId: core.normalizeText(options.captureId, 160),
      url: core.redactUrl(location.href),
      title: core.normalizeText(document.title),
      viewport: {
        width: Math.max(0, Math.round(innerWidth)),
        height: Math.max(0, Math.round(innerHeight))
      },
      documentSize: {
        width: Math.max(document.documentElement?.scrollWidth || 0, document.body?.scrollWidth || 0),
        height: Math.max(document.documentElement?.scrollHeight || 0, document.body?.scrollHeight || 0)
      },
      scroll: { x: Math.round(scrollX), y: Math.round(scrollY) },
      headings,
      landmarks: collectLandmarks(roots),
      forms: collectForms(roots),
      tableHeaders,
      dialogs: collectDialogs(roots),
      scrollableRegions: collectScrollableRegions(roots),
      elements: retained,
      warnings: core.privacyWarnings(stringsForWarnings),
      truncation: {
        elementLimitReached: discovered.length > retained.length,
        discovered: discovered.length,
        retained: retained.length,
        omitted: discovered.length - retained.length
      }
    };
  }

  globalThis.ChromeAgentPageContractContent = Object.freeze({
    collectFrameContract
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_PAGE_CONTRACT_LABEL") {
      const headings = structuralTextEntries(collectRoots(), "h1,h2,h3,h4,h5,h6", "heading");
      sendResponse({
        suggestedLabel: headings[0]?.text || core.normalizeText(document.title),
        url: core.redactUrl(location.href)
      });
      return false;
    }
    if (message?.type === "GET_PAGE_CONTRACT_FRAME") {
      sendResponse(collectFrameContract(message.options || {}));
      return false;
    }
    return undefined;
  });
})();
