const BLOCKED_TERMS = [
  "password", "passcode", "otp", "one-time", "credit", "card", "cvv", "cvc",
  "payment", "purchase", "transfer", "delete", "remove", "save", "update",
  "submit", "approve", "confirm", "secret", "token", "pin"
];

function safeText(value, max = 500) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

export function validateVisualWorkflowAction(action, visualContext, options = {}) {
  const visualType = action?.type === "visualType";
  const normalized = {
    type: visualType ? "visualType" : "visualClick",
    selector: "",
    text: visualType ? String(action?.text || "") : "",
    direction: "",
    pixels: 0,
    ms: 0,
    name: "",
    url: "",
    description: safeText(action?.description),
    frameId: 0,
    shadowPath: [],
    x: Number(action?.x),
    y: Number(action?.y),
    coordinateSpace: String(action?.coordinateSpace || ""),
    captureId: String(action?.captureId || "")
  };
  const reasons = [];
  if (!visualContext) reasons.push("Visual actions require a validated full-page capture.");
  if (!normalized.description) reasons.push("Visual actions require a target description.");
  if (action?.selector || action?.frameId || (action?.shadowPath || []).length ||
      (!visualType && action?.text)) {
    reasons.push("Visual actions cannot include selector, frame, or shadow targets.");
  }
  if (normalized.coordinateSpace !== "document-css-px" ||
      !Number.isFinite(normalized.x) || !Number.isFinite(normalized.y)) {
    reasons.push("Visual actions require finite document CSS coordinates.");
  }
  if (visualContext && normalized.captureId !== visualContext.captureId) {
    reasons.push("Visual action capture ID does not match the supplied visual context.");
  }
  if (visualContext && (
    normalized.x < 0 || normalized.y < 0 ||
    normalized.x >= visualContext.contentWidth ||
    normalized.y >= visualContext.contentHeight
  )) {
    reasons.push("Visual action coordinates are outside the captured page.");
  }
  const riskText = `${normalized.type} ${normalized.description}`.toLowerCase();
  if (BLOCKED_TERMS.some(term => riskText.includes(term))) {
    reasons.push("Visual target description is sensitive, high-risk, destructive, or write-like.");
  }
  if (visualType) {
    if (normalized.text !== "{{URN}}") reasons.push("Visual typing text must be exactly {{URN}}.");
    if (options.profile?.adapterId !== "trakcare-chartbook" ||
        options.phase !== "patient_search" ||
        options.provider !== "openai_signin_codex") {
      reasons.push("Visual typing is allowed only for TrakCare Patient Search with the signed-in OpenAI provider.");
    }
    if (!/\burn\b/i.test(normalized.description)) {
      reasons.push("Visual typing must explicitly target the Patient Search URN field.");
    }
  } else if ([
    "chartbook.open_top_episode_menu",
    "chartbook.open_epr",
    "comorbidities.anaesthesia_comments"
  ].includes(options.goalId)) {
    reasons.push("Visual coordinate fallback is disabled for deterministic navigation.");
  }
  return { normalized, reasons, visualType };
}
