(function exposeActionUtils(root) {
  function typePointFingerprint(action) {
    const type = String(action?.type || "");
    const supported = [
      "typePoint",
      "replaceText",
      "selectOption",
      "setChecked",
      "submit"
    ];
    if (!supported.includes(type)) return "";
    const normalizedText = String(action.text || action.option || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
    return JSON.stringify({
      type,
      targetId: String(action.targetId || ""),
      text: normalizedText,
      x: Math.round(Number(action.x) || 0),
      y: Math.round(Number(action.y) || 0),
      screenshotWidth: Math.round(Number(action.screenshotWidth) || 0),
      screenshotHeight: Math.round(Number(action.screenshotHeight) || 0),
      submit: Boolean(action.submit),
      checked: typeof action.checked === "boolean" ? action.checked : null
    });
  }

  function isRepeatedTypePoint(action, previousFingerprints, currentFingerprints) {
    const fingerprint = typePointFingerprint(action);
    return Boolean(
      fingerprint &&
      (previousFingerprints.has(fingerprint) || currentFingerprints.has(fingerprint))
    );
  }

  root.ChromeAgentActionUtils = {
    isRepeatedTypePoint,
    typePointFingerprint
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.ChromeAgentActionUtils;
  }
})(globalThis);
