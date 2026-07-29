import test from "node:test";
import assert from "node:assert/strict";

await import("../../extension/page-contract-core.js");
const core = globalThis.ChromeAgentPageContractCore;

test("redactUrl removes query, fragment, credentials, and identifier-shaped path segments", () => {
  assert.deepEqual(
    core.redactUrl("https://user:secret@example.test/a/12345/report?urn=SYN-9#patient"),
    { origin: "https://example.test", path: "/a/:id/report" }
  );
});

test("normalizeText collapses whitespace and applies a hard length bound", () => {
  assert.equal(core.normalizeText("  Patient \n Episode \t Search  ", 20), "Patient Episode Sear");
  assert.equal(core.normalizeText(null), "");
});

test("safeAttributeEntries retains structural attributes and excludes values and executable data", () => {
  const elementLike = {
    attributes: [
      { name: "id", value: "urn-field" },
      { name: "name", value: "URNLookup" },
      { name: "data-testid", value: "patient-search" },
      { name: "aria-controls", value: "results" },
      { name: "class", value: "field active js-generated" },
      { name: "value", value: "SYN-999999" },
      { name: "onclick", value: "steal()" },
      { name: "srcdoc", value: "<script>steal()</script>" },
      { name: "href", value: "https://example.test/?token=secret" }
    ]
  };

  assert.deepEqual(core.safeAttributeEntries(elementLike), {
    "aria-controls": "results",
    class: ["field", "active"],
    "data-testid": "patient-search",
    id: "urn-field",
    name: "URNLookup"
  });
});

test("privacy warnings identify fields without echoing matched source text", () => {
  assert.deepEqual(
    core.privacyWarnings(["Patient SYN-123456", "Find"]),
    [{ code: "possible_identifier", field: "strings[0]" }]
  );
  assert.doesNotMatch(JSON.stringify(core.privacyWarnings(["Patient SYN-123456"])), /SYN-123456/);
});

test("capacityState warns at eighty percent and truncates only at the hard limit", () => {
  assert.deepEqual(core.capacityState(79, 100), { ratio: 0.79, warning: false, limitReached: false });
  assert.deepEqual(core.capacityState(80, 100), { ratio: 0.8, warning: true, limitReached: false });
  assert.deepEqual(core.capacityState(100, 100), { ratio: 1, warning: true, limitReached: true });
});

test("configured limits match the approved high-capacity contract", () => {
  assert.deepEqual(
    {
      maxFrames: core.LIMITS.maxFrames,
      maxElements: core.LIMITS.maxElements,
      maxCaptures: core.LIMITS.maxCaptures,
      softSessionBytes: core.LIMITS.softSessionBytes
    },
    {
      maxFrames: 1024,
      maxElements: 100000,
      maxCaptures: 2000,
      softSessionBytes: 2147483648
    }
  );
});

test("bundleFragments produce deterministic valid JSON without joining internally", () => {
  const captures = [
    { id: "capture-2", sequence: 2, label: "labs \"review\"" },
    { id: "capture-1", sequence: 1, label: "patient-search" }
  ];
  const fragments = [...core.bundleFragments({
    sessionId: "session-1",
    createdAt: "2026-07-29T00:00:00.000Z",
    exportedAt: "2026-07-29T01:00:00.000Z"
  }, captures)];
  assert.ok(fragments.length > captures.length);
  const bundle = JSON.parse(fragments.join(""));
  assert.equal(bundle.schema, "chrome-ai-agent/page-contract-bundle");
  assert.equal(bundle.schemaVersion, 1);
  assert.deepEqual(bundle.captures.map(item => item.id), ["capture-1", "capture-2"]);
  assert.equal(bundle.captures[1].label, "labs \"review\"");
});
