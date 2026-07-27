(function exposeAgentLoopUtils(root) {
  const SAFETY_FAILURE_CODES = new Set([
    "SAFETY_BLOCKED",
    "SENSITIVE_TARGET",
    "SUBMIT_NOT_ALLOWED"
  ]);

  function pageNeedsScreenshot(result, requestedMode = "dom") {
    return requestedMode === "dom" &&
      !result?.error &&
      result?.page?.domSufficient === false;
  }

  function isScreenshotRequest(data) {
    return data?.contextRequest === "screenshot";
  }

  function classifyActionResult(result) {
    if (!result?.error) return "ok";
    if (SAFETY_FAILURE_CODES.has(String(result.code || ""))) return "stop";
    return result.fallbackEligible ? "fallback" : "stop";
  }

  function nextContextMode(fallbackFailure) {
    return fallbackFailure ? "screenshot" : "dom";
  }

  function shouldRetryIncompletePlan(data, actionCount, consecutiveStalls, maxStalls = 3) {
    return !data?.done &&
      !data?.needsInput &&
      !isScreenshotRequest(data) &&
      Number(actionCount) === 0 &&
      consecutiveStalls < maxStalls;
  }

  root.ChromeAgentLoopUtils = {
    classifyActionResult,
    isScreenshotRequest,
    nextContextMode,
    pageNeedsScreenshot,
    shouldRetryIncompletePlan
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.ChromeAgentLoopUtils;
  }
})(globalThis);
