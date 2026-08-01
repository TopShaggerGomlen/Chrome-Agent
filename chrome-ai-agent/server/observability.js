import { createHash, randomUUID } from "node:crypto";

const ALLOWED_EVENT_TYPES = new Set([
  "provider_request",
  "provider_response",
  "provider_error",
  "context_resolved",
  "workflow_planning",
  "workflow_action",
  "workflow_retry",
  "workflow_stopped",
  "workflow_review_ready"
]);

const ALLOWED_RESULTS = new Set(["started", "succeeded", "failed", "blocked", "stopped", "cache_hit", "cache_miss"]);
const ALLOWED_PHASES = new Set(["queued", "patient_search", "chartbook", "comorbidities", "laboratory", "radiology", "operations", "medications", "validation", "review", "complete"]);
const ALLOWED_PROVIDERS = new Set(["openai_api_key", "claude_api_key", "openai_signin_codex", "deepseek_r1_ollama", "gpt_oss_20b_ollama"]);
const ALLOWED_ACTION_TYPES = new Set(["", "scroll", "click", "visualClick", "visualType", "type", "wait", "extract", "readFormValues", "dismissAlert", "navigateCurrentUrl"]);
const ALLOWED_PLANNING_MODES = new Set(["", "provider", "deterministic", "exploration"]);
const ALLOWED_CONTEXT_MODES = new Set(["", "full", "delta"]);
const ALLOWED_REASON_CODES = new Set([
  "",
  "trakcare_search_controls_not_observed",
  "trakcare_urn_state_unobserved",
  "trakcare_urn_mismatch",
  "trakcare_urn_empty",
  "trakcare_find_control_not_observed",
  "trakcare_urn_matches",
  "trakcare_urn_value_not_applied",
  "trakcare_patient_list_not_opened",
  "trakcare_top_episode_row_not_observed",
  "trakcare_top_episode_menu_not_observed",
  "trakcare_top_episode_menu_unscoped",
  "trakcare_top_episode_menu_not_opened",
  "trakcare_top_episode_epr_not_observed",
  "trakcare_top_episode_epr_disabled",
  "trakcare_top_episode_epr_unscoped",
  "trakcare_active_problems_not_opened",
  "trakcare_active_problems_not_observed",
  "trakcare_active_problems_paginator_unscoped",
  "trakcare_active_problems_page_unchanged",
  "trakcare_active_problems_pagination_cycle",
  "trakcare_operations_menu_observed",
  "trakcare_operations_menu_not_observed",
  "trakcare_operative_forms_observed",
  "trakcare_operative_forms_not_observed",
  "trakcare_operative_forms_submenu_load_timeout",
  "trakcare_operative_forms_loading",
  "trakcare_anaesthesia_clearance_row_observed",
  "trakcare_anaesthesia_clearance_not_observed",
  "trakcare_anaesthesia_clearance_row_not_resolved",
  "trakcare_asa_classification_observed",
  "trakcare_asa_not_found_after_clearance_review",
  "workflow_action_stale_context",
  "workflow_action_stale_target",
  "workflow_action_frame_inaccessible",
  "workflow_action_blocked",
  "workflow_goal_page_mismatch",
  "workflow_context_stale",
  "workflow_restart_required",
  "trakcare_unknown_postcondition",
  "workflow_scroll_position_unchanged",
  "workflow_field_value_unchanged",
  "workflow_destination_not_opened",
  "workflow_observation_unchanged",
  "workflow_cdp_fallback_failed",
  "workflow_execution_error",
  "workflow_no_safe_progress",
  "workflow_exploring_unfinished_region",
  "workflow_stopped"
]);
const ALLOWED_POSTCONDITION_RESULTS = new Set(["", "verified", "failed", "stopped"]);

function finiteNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function safeToken(value, max = 120) {
  return String(value || "").replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, max);
}

function safeTokenList(value, maxItems = 8, maxToken = 120) {
  return Array.isArray(value)
    ? value.slice(0, maxItems).map(item => safeToken(item, maxToken)).filter(Boolean)
    : [];
}

function allowedValue(value, allowed) {
  const normalized = String(value || "");
  return allowed.has(normalized) ? normalized : "";
}

function safeTimestamp() {
  return new Date().toISOString();
}

function safeCorrelationId(value) {
  const normalized = String(value || "");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(normalized)
    ? normalized.toLowerCase()
    : randomUUID();
}

function fingerprint(value) {
  if (!value) return "";
  return `sha256:${createHash("sha256").update(String(value)).digest("hex").slice(0, 16)}`;
}

export function correlationId() {
  return randomUUID();
}

export function sanitizeDiagnosticEvent(input = {}) {
  const eventType = ALLOWED_EVENT_TYPES.has(input.eventType) ? input.eventType : "provider_error";
  const result = ALLOWED_RESULTS.has(input.result) ? input.result : "failed";
  return {
    timestamp: safeTimestamp(),
    correlationId: safeCorrelationId(input.correlationId),
    eventType,
    result,
    phase: allowedValue(input.phase, ALLOWED_PHASES),
    provider: allowedValue(input.provider, ALLOWED_PROVIDERS),
    model: fingerprint(input.model),
    providerRequestId: fingerprint(input.providerRequestId),
    actionType: allowedValue(input.actionType, ALLOWED_ACTION_TYPES),
    planningMode: allowedValue(input.planningMode, ALLOWED_PLANNING_MODES),
    reasonCode: allowedValue(input.reasonCode, ALLOWED_REASON_CODES),
    goalId: safeToken(input.goalId),
    expectedPageStates: safeTokenList(input.expectedPageStates),
    observedPageState: safeToken(input.observedPageState),
    contextMode: allowedValue(input.contextMode, ALLOWED_CONTEXT_MODES),
    postconditionResult: allowedValue(input.postconditionResult, ALLOWED_POSTCONDITION_RESULTS),
    recordOrdinal: Math.max(0, Math.floor(finiteNumber(input.recordOrdinal))),
    latencyMs: finiteNumber(input.latencyMs),
    inputTokens: finiteNumber(input.inputTokens),
    outputTokens: finiteNumber(input.outputTokens),
    contextBytes: finiteNumber(input.contextBytes),
    retryCount: finiteNumber(input.retryCount),
    foundFieldCount: finiteNumber(input.foundFieldCount),
    unresolvedFieldCount: finiteNumber(input.unresolvedFieldCount),
    evidenceCoveragePercent: Math.min(100, finiteNumber(input.evidenceCoveragePercent)),
    cacheHit: Boolean(input.cacheHit),
    visualFallback: Boolean(input.visualFallback),
    cdpFallback: Boolean(input.cdpFallback),
    discoveredFrameCount: Math.floor(finiteNumber(input.discoveredFrameCount)),
    accessibleFrameCount: Math.floor(finiteNumber(input.accessibleFrameCount)),
    observedElementCount: Math.floor(finiteNumber(input.observedElementCount)),
    observedFormValueCount: Math.floor(finiteNumber(input.observedFormValueCount)),
    tileCount: Math.floor(finiteNumber(input.tileCount))
  };
}

export class DiagnosticsRegistry {
  constructor({ maxEventsPerRun = 500, maxRuns = 100 } = {}) {
    this.maxEventsPerRun = maxEventsPerRun;
    this.maxRuns = maxRuns;
    this.runs = new Map();
  }

  record(runId, event) {
    const key = safeToken(runId);
    if (!key) return null;
    const events = this.runs.get(key) || [];
    const sanitized = sanitizeDiagnosticEvent(event);
    events.push(sanitized);
    this.runs.set(key, events.slice(-this.maxEventsPerRun));
    while (this.runs.size > this.maxRuns) this.runs.delete(this.runs.keys().next().value);
    return sanitized;
  }

  summary(runId) {
    const events = this.runs.get(safeToken(runId)) || [];
    const sum = (field) => events.reduce((total, event) => total + finiteNumber(event[field]), 0);
    const latest = events.at(-1) || null;
    return {
      runId: fingerprint(runId),
      eventCount: events.length,
      totalLatencyMs: sum("latencyMs"),
      inputTokens: sum("inputTokens"),
      outputTokens: sum("outputTokens"),
      contextBytes: events
        .filter(event => event.eventType === "provider_request")
        .reduce((total, event) => total + finiteNumber(event.contextBytes), 0),
      retries: sum("retryCount"),
      cacheHits: events.filter((event) => event.eventType === "context_resolved" && event.cacheHit).length,
      failures: events.filter((event) => event.result === "failed").length,
      latest: latest ? {
        timestamp: latest.timestamp,
        correlationId: latest.correlationId,
        phase: latest.phase,
        providerRequestId: latest.providerRequestId,
        evidenceCoveragePercent: latest.evidenceCoveragePercent,
        foundFieldCount: latest.foundFieldCount,
        unresolvedFieldCount: latest.unresolvedFieldCount,
        actionType: latest.actionType,
        planningMode: latest.planningMode,
        reasonCode: latest.reasonCode,
        goalId: latest.goalId,
        expectedPageStates: latest.expectedPageStates,
        observedPageState: latest.observedPageState,
        contextMode: latest.contextMode,
        cacheHit: latest.cacheHit,
        postconditionResult: latest.postconditionResult,
        retryCount: latest.retryCount,
        discoveredFrameCount: latest.discoveredFrameCount,
        accessibleFrameCount: latest.accessibleFrameCount,
        observedElementCount: latest.observedElementCount,
        observedFormValueCount: latest.observedFormValueCount,
        cdpFallback: latest.cdpFallback
      } : null
    };
  }

  events(runId) {
    return (this.runs.get(safeToken(runId)) || []).map(event => ({ ...event }));
  }

  delete(runId) {
    this.runs.delete(safeToken(runId));
  }
}
