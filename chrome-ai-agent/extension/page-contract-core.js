(() => {
  const LIMITS = Object.freeze({
    maxFrames: 1024,
    maxElements: 100000,
    maxCaptures: 2000,
    softSessionBytes: 2 * 1024 * 1024 * 1024,
    warningRatio: 0.8,
    maxStringLength: 500,
    maxAttributesPerElement: 40,
    blobFallbackBytes: 128 * 1024 * 1024
  });

  const SAFE_ATTRIBUTE_NAMES = new Set([
    "id",
    "name",
    "title",
    "type",
    "autocomplete",
    "inputmode",
    "pattern",
    "min",
    "max",
    "step",
    "multiple",
    "accept",
    "for",
    "scope",
    "headers",
    "colspan",
    "rowspan"
  ]);

  const UNSAFE_CLASS_TOKEN = /^(?:js|patient|mrn|urn|national|record|session|token|secret|value)[-_]/i;
  const IDENTIFIER_PATH_SEGMENT = /^(?:\d{4,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|(?=[a-z0-9_-]{8,}$)(?=.*\d)[a-z0-9_-]+)$/i;
  const POSSIBLE_IDENTIFIER = /\b(?:SYN|URN|MRN|NATIONAL(?:ID)?)[-:\s]*[A-Z0-9]{4,}\b|\b\d{8,}\b/i;

  function normalizeText(value, maxLength = LIMITS.maxStringLength) {
    const limit = Math.max(0, Math.min(LIMITS.maxStringLength, Number(maxLength) || 0));
    if (!limit) return "";
    return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  }

  function redactUrl(value) {
    try {
      const parsed = new URL(String(value || ""));
      parsed.username = "";
      parsed.password = "";
      const path = parsed.pathname
        .split("/")
        .map(segment => IDENTIFIER_PATH_SEGMENT.test(decodeURIComponent(segment)) ? ":id" : segment)
        .join("/");
      return {
        origin: parsed.origin === "null" ? "" : parsed.origin,
        path: normalizeText(path || "/", LIMITS.maxStringLength)
      };
    } catch (_) {
      return { origin: "", path: "" };
    }
  }

  function safeClassTokens(value) {
    return String(value || "")
      .split(/\s+/)
      .map(token => normalizeText(token, 80))
      .filter(token => token && !UNSAFE_CLASS_TOKEN.test(token))
      .slice(0, 20);
  }

  function safeAttributeEntries(elementLike) {
    const entries = [];
    for (const attribute of Array.from(elementLike?.attributes || []).slice(0, LIMITS.maxAttributesPerElement)) {
      const name = String(attribute?.name || "").toLowerCase();
      if (!name || name === "value" || name === "srcdoc" || name.startsWith("on")) continue;
      if (name === "class") {
        const tokens = safeClassTokens(attribute.value);
        if (tokens.length) entries.push([name, tokens]);
        continue;
      }
      if (!SAFE_ATTRIBUTE_NAMES.has(name) && !name.startsWith("aria-") && !name.startsWith("data-")) continue;
      const normalized = normalizeText(attribute.value);
      if (normalized) entries.push([name, normalized]);
    }
    entries.sort(([left], [right]) => left.localeCompare(right));
    return Object.fromEntries(entries);
  }

  function privacyWarnings(strings) {
    const warnings = [];
    for (const [index, value] of Array.from(strings || []).entries()) {
      if (POSSIBLE_IDENTIFIER.test(String(value || ""))) {
        warnings.push({ code: "possible_identifier", field: `strings[${index}]` });
      }
    }
    return warnings;
  }

  function capacityState(count, limit) {
    const safeLimit = Math.max(1, Number(limit) || 1);
    const safeCount = Math.max(0, Number(count) || 0);
    const ratio = Math.min(1, safeCount / safeLimit);
    return {
      ratio,
      warning: ratio >= LIMITS.warningRatio,
      limitReached: safeCount >= safeLimit
    };
  }

  function captureSummary(capture = {}) {
    const frames = Array.isArray(capture.frames) ? capture.frames : [];
    return {
      frameCount: frames.length,
      accessibleFrameCount: frames.filter(frame => frame?.status === "accessible").length,
      elementCount: frames.reduce((total, frame) => total + (Array.isArray(frame?.elements) ? frame.elements.length : 0), 0),
      warningCount: (Array.isArray(capture.warnings) ? capture.warnings.length : 0) +
        frames.reduce((total, frame) => total + (Array.isArray(frame?.warnings) ? frame.warnings.length : 0), 0)
    };
  }

  function* bundleFragments(meta = {}, captures = []) {
    const ordered = Array.from(captures || []).sort((left, right) =>
      Number(left?.sequence || 0) - Number(right?.sequence || 0) ||
      String(left?.id || "").localeCompare(String(right?.id || ""))
    );
    const header = {
      schema: "chrome-ai-agent/page-contract-bundle",
      schemaVersion: 1,
      sessionId: normalizeText(meta.sessionId, 160),
      captureCount: Math.max(0, Math.floor(Number(meta.captureCount) || 0)),
      createdAt: normalizeText(meta.createdAt, 80),
      exportedAt: normalizeText(meta.exportedAt, 80),
      extensionVersion: normalizeText(meta.extensionVersion, 40),
      configuredLimits: LIMITS,
      effectiveLimits: meta.effectiveLimits || null,
      storage: meta.storage || null,
      warnings: Array.isArray(meta.warnings) ? meta.warnings : []
    };
    const serializedHeader = JSON.stringify(header);
    yield serializedHeader.slice(0, -1);
    yield ',"captures":[';
    for (let index = 0; index < ordered.length; index += 1) {
      if (index) yield ",";
      yield JSON.stringify(ordered[index]);
    }
    yield "]}";
  }

  globalThis.ChromeAgentPageContractCore = Object.freeze({
    LIMITS,
    normalizeText,
    redactUrl,
    safeAttributeEntries,
    privacyWarnings,
    capacityState,
    captureSummary,
    bundleFragments
  });
})();
