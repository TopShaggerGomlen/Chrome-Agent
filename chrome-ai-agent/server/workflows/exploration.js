import { currentContractGoal } from "./goal-engine.js";

function regionKey(region) {
  return [
    Number(region?.frameId || 0),
    JSON.stringify(Array.isArray(region?.shadowPath) ? region.shadowPath : []),
    String(region?.selector || "__document__")
  ].join(":");
}

function verticalCandidates(page) {
  const candidates = (page?.scrollableRegions || [])
    .filter(region => region?.vertical && !region?.atBottom && region?.selector)
    .map(region => ({
      ...region,
      frameId: Number(region.frameId || 0),
      scrollTop: Math.max(0, Number(region.scrollTop) || 0),
      clientHeight: Math.max(1, Number(region.clientHeight) || 1),
      scrollHeight: Math.max(0, Number(region.scrollHeight) || 0)
    }));
  const documentScrolls = Array.isArray(page?.documentScrolls) && page.documentScrolls.length
    ? page.documentScrolls
    : [{ frameId: 0, ...(page?.scroll || {}) }];
  for (const documentScroll of documentScrolls) {
    if (!documentScroll.atBottom &&
        Number(documentScroll.documentHeight || 0) > Number(documentScroll.viewportHeight || 0)) {
      candidates.push({
        selector: "",
        frameId: Number(documentScroll.frameId || 0),
        shadowPath: [],
        vertical: true,
        scrollTop: Math.max(0, Number(documentScroll.scrollTop) || 0),
        clientHeight: Math.max(1, Number(documentScroll.viewportHeight) || 1),
        scrollHeight: Math.max(0, Number(documentScroll.documentHeight) || 0)
      });
    }
  }
  return candidates;
}

export function planContractExploration(record, page, { pageStateId = "" } = {}) {
  const goal = currentContractGoal(record);
  if (!goal) return null;
  const exploration = goal.exploration && typeof goal.exploration === "object"
    ? goal.exploration
    : {};
  exploration.observations = Number(exploration.observations || 0) + 1;
  exploration.regions = exploration.regions && typeof exploration.regions === "object"
    ? exploration.regions
    : {};
  exploration.lastPageStateId = String(pageStateId || "");
  goal.exploration = exploration;

  const candidates = verticalCandidates(page).map(region => {
    const key = regionKey(region);
    const previous = exploration.regions[key] || {};
    const unchanged = Number.isFinite(previous.lastScrollTop) &&
      Number(previous.lastScrollTop) === region.scrollTop;
    const stagnantObservations = unchanged
      ? Number(previous.stagnantObservations || 0) + 1
      : 0;
    exploration.regions[key] = {
      lastScrollTop: region.scrollTop,
      stagnantObservations,
      observations: Number(previous.observations || 0) + 1
    };
    return {
      region,
      key,
      stagnantObservations,
      remaining: Math.max(0, region.scrollHeight - region.clientHeight - region.scrollTop)
    };
  }).filter(candidate => candidate.stagnantObservations < 2 && candidate.remaining > 8);

  candidates.sort((left, right) =>
    right.remaining - left.remaining ||
    left.stagnantObservations - right.stagnantObservations ||
    left.key.localeCompare(right.key));
  const selected = candidates[0];
  if (!selected) {
    exploration.exhaustedObservations = Number(exploration.exhaustedObservations || 0) + 1;
    return null;
  }
  exploration.exhaustedObservations = 0;
  const region = selected.region;
  const pixels = Math.min(900, Math.max(100, Math.round(region.clientHeight * 0.75)));
  exploration.lastRegionKey = selected.key;

  return {
    kind: "action",
    planningMode: "exploration",
    goal: goal.id,
    completesGoal: false,
    action: {
      type: "scroll",
      direction: "down",
      pixels,
      frameId: region.frameId,
      ...(region.selector ? {
        selector: region.selector,
        shadowPath: Array.isArray(region.shadowPath) ? [...region.shadowPath] : []
      } : {})
    },
    postcondition: {
      kind: "scroll_position_changed",
      selector: String(region.selector || ""),
      frameId: region.frameId,
      shadowPath: Array.isArray(region.shadowPath) ? [...region.shadowPath] : [],
      previousScrollTop: region.scrollTop
    },
    reasonCode: "workflow_exploring_unfinished_region",
    allowVisualFallback: false
  };
}
