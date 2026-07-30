import { currentContractGoal } from "./goal-engine.js";

const NEXT_LABEL = "active problems next page";
const PREVIOUS_LABEL = "active problems previous page";
const MAX_VISITED_SIGNATURES = 100;
const GENERATED_SIGNATURE = /^[a-f0-9]{8}$/;

function normalized(value) {
  return String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
}

function semanticValues(element) {
  return [...new Set([
    element?.ariaLabel,
    element?.label,
    element?.text,
    element?.valueText,
    element?.name,
  ].map(normalized).filter(Boolean))];
}

function fnv1a(value) {
  const text = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function pageTitleText(page) {
  return [page?.title, page?.text]
    .map(normalized)
    .join(" ");
}

function activeProblemsHeadingObserved(page) {
  return /\bactive\s+problems\b/.test(pageTitleText(page));
}

function generatedSignature(value) {
  const signature = String(value || "");
  return GENERATED_SIGNATURE.test(signature) ? signature : "";
}

function exactPaginators(page) {
  return (page?.elements || [])
    .map(element => ({ element, values: semanticValues(element) }))
    .filter(candidate => candidate.values.includes(NEXT_LABEL) || candidate.values.includes(PREVIOUS_LABEL));
}

function activeProblemsChunks(page, frameId) {
  const frameChunks = (page?.chunks || [])
    .filter(chunk => Number(chunk?.frameId || 0) === frameId);
  const scopedChunks = frameChunks.filter(chunk =>
    /\bactive\s+problems\b/.test(normalized(chunk?.heading)));
  return (scopedChunks.length ? scopedChunks : frameChunks)
    .map(chunk => [
      Number(chunk?.frameId || 0),
      String(chunk?.chunkId || ""),
      normalized(chunk?.text)
    ]);
}

function activeProblemsHeadingFrames(page) {
  return [...new Set((page?.chunks || [])
    .filter(chunk => /\bactive\s+problems\b/.test(normalized(chunk?.heading)))
    .map(chunk => Number(chunk?.frameId || 0)))];
}

function inspectionSignature(page, frameId, paginators) {
  const chunks = activeProblemsChunks(page, frameId);
  const controls = paginators.map(({ element, values }) => [
    Number(element?.frameId || 0),
    values.filter(value => value === NEXT_LABEL || value === PREVIOUS_LABEL),
    Boolean(element?.disabled)
  ]);
  return fnv1a({ title: normalized(page?.title), chunks, rowControls: [], controls });
}

function unrecognized(reasonCode) {
  return {
    recognized: false,
    signature: "",
    frameId: null,
    next: null,
    terminal: false,
    reasonCode
  };
}

export function inspectActiveProblemsPage(page) {
  if (!activeProblemsHeadingObserved(page)) {
    return unrecognized("active_problems_not_observed");
  }

  const paginators = exactPaginators(page);
  const nextPaginators = paginators.filter(candidate => candidate.values.includes(NEXT_LABEL));
  const previousPaginators = paginators.filter(candidate => candidate.values.includes(PREVIOUS_LABEL));
  const frames = [...new Set(paginators.map(candidate => Number(candidate.element?.frameId || 0)))];
  const headingFrames = activeProblemsHeadingFrames(page);
  if (nextPaginators.length > 1 || previousPaginators.length > 1 || frames.length > 1) {
    return unrecognized("active_problems_paginator_unscoped");
  }
  if (frames.length === 1 && headingFrames.length && !headingFrames.includes(frames[0])) {
    return unrecognized("active_problems_paginator_unscoped");
  }
  if (!frames.length && headingFrames.length > 1) {
    return unrecognized("active_problems_paginator_unscoped");
  }

  const frameId = frames[0] ?? headingFrames[0] ?? 0;
  const nextElement = nextPaginators[0]?.element || null;
  const next = nextElement && !nextElement.disabled ? {
    selector: String(nextElement.selector || ""),
    frameId: Number(nextElement.frameId || 0),
    shadowPath: Array.isArray(nextElement.shadowPath) ? [...nextElement.shadowPath] : []
  } : null;
  return {
    recognized: true,
    signature: inspectionSignature(page, frameId, paginators),
    frameId,
    next,
    terminal: !next,
    reasonCode: ""
  };
}

function traversalState(record) {
  const goal = currentContractGoal(record);
  if (goal?.id !== "comorbidities.active_problems") return null;
  goal.exploration = goal.exploration && typeof goal.exploration === "object" ? goal.exploration : {};
  const current = goal.exploration.activeProblems;
  const visitedSignatures = Array.isArray(current?.visitedSignatures)
    ? [...new Set(current.visitedSignatures.map(generatedSignature).filter(Boolean))]
      .slice(-MAX_VISITED_SIGNATURES)
    : [];
  const currentSignature = generatedSignature(current?.currentSignature);
  goal.exploration.activeProblems = {
    visitedSignatures,
    currentSignature,
    exhausted: Boolean(current?.exhausted),
    pageCount: visitedSignatures.length
  };
  return goal.exploration.activeProblems;
}

export function recordActiveProblemsPageObserved(record, signature) {
  const state = traversalState(record);
  const observedSignature = generatedSignature(signature);
  if (!state || !observedSignature || state.visitedSignatures.includes(observedSignature)) return;
  if (state.visitedSignatures.length >= MAX_VISITED_SIGNATURES) {
    return;
  }
  state.visitedSignatures.push(observedSignature);
  state.currentSignature = observedSignature;
  state.pageCount = state.visitedSignatures.length;
}

export function activeProblemsTraversalComplete(record) {
  return Boolean(traversalState(record)?.exhausted);
}

function decision(kind, inspection, extra = {}) {
  return {
    kind,
    signature: inspection.signature,
    action: null,
    postcondition: null,
    reasonCode: "",
    allowUnresolved: false,
    suppressProviderActions: true,
    allowVisualFallback: false,
    ...extra
  };
}

export function planActiveProblemsTraversal(record, page) {
  const state = traversalState(record);
  if (!state) return null;
  const inspection = inspectActiveProblemsPage(page);
  if (!inspection.recognized) return decision("blocked", inspection, {
    reasonCode: inspection.reasonCode === "active_problems_not_observed"
      ? "trakcare_active_problems_not_observed"
      : "trakcare_active_problems_paginator_unscoped"
  });
  if (state.exhausted) return decision("finalize", inspection, {
    reasonCode: "active_problems_traversal_complete"
  });
  if (state.visitedSignatures.includes(inspection.signature) &&
      inspection.signature !== state.currentSignature) {
    return decision("blocked", inspection, { reasonCode: "active_problems_page_cycle" });
  }
  if (state.pageCount >= MAX_VISITED_SIGNATURES &&
      inspection.signature !== state.currentSignature) {
    return decision("blocked", inspection, {
      reasonCode: "active_problems_page_limit_reached"
    });
  }
  if (inspection.signature !== state.currentSignature) return decision("observe", inspection);
  if (inspection.terminal) {
    state.exhausted = true;
    return decision("finalize", inspection, { reasonCode: "active_problems_terminal_page" });
  }
  if (state.pageCount >= MAX_VISITED_SIGNATURES) {
    return decision("blocked", inspection, {
      reasonCode: "active_problems_page_limit_reached"
    });
  }
  return decision("action", inspection, {
    action: {
      type: "click",
      selector: inspection.next.selector,
      frameId: inspection.next.frameId,
      shadowPath: inspection.next.shadowPath,
      allowVisualFallback: false
    },
    postcondition: {
      kind: "active_problems_page_advanced",
      previousSignature: inspection.signature,
      frameId: inspection.frameId
    },
    reasonCode: "active_problems_next_page_observed"
  });
}
