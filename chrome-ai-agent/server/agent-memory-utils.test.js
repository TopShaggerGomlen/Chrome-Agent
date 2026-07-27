import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  MAX_AGENT_MEMORY_CHARS,
  canonicalAttachmentName,
  cleanMemory,
  mergeAgentMemory,
  selectConversationAttachments
} = require("../extension/agent-memory-utils.js");

test("keeps durable memory when a planning response omits an update", () => {
  assert.equal(
    mergeAgentMemory("Patient #25: Laboratory complete.", ""),
    "Patient #25: Laboratory complete."
  );
});

test("replaces memory with the model's complete consolidated update", () => {
  assert.equal(
    mergeAgentMemory("Laboratory pending.", "Laboratory complete. Next: Radiology."),
    "Laboratory complete. Next: Radiology."
  );
});

test("cleans and bounds persistent memory", () => {
  const memory = cleanMemory(`\u0000${"x".repeat(MAX_AGENT_MEMORY_CHARS + 100)}`);
  assert.equal(memory.length, MAX_AGENT_MEMORY_CHARS);
  assert.doesNotMatch(memory, /\u0000/);
});

test("keeps the newest workbook and persistent playbook attachments", () => {
  const selected = selectConversationAttachments([
    {
      attachments: [
        { blobId: "playbook", kind: "text", name: "steps.md" },
        { blobId: "old-workbook", kind: "workbook", name: "study.xlsx" }
      ]
    },
    {
      attachments: [
        { blobId: "new-workbook", kind: "workbook", name: "study-updated.xlsx" }
      ]
    }
  ]);

  assert.deepEqual(selected.map(item => item.blobId), ["playbook", "new-workbook"]);
});

test("deduplicates browser-numbered copies of the same playbook", () => {
  assert.equal(
    canonicalAttachmentName("Extraction Steps v3 FINAL [3].md"),
    "extraction steps v3 final.md"
  );
  const selected = selectConversationAttachments([
    {
      attachments: [
        { blobId: "old", kind: "text", name: "Extraction Steps v3 FINAL.md" }
      ]
    },
    {
      attachments: [
        { blobId: "new", kind: "text", name: "Extraction Steps v3 FINAL [3].md" }
      ]
    }
  ]);
  assert.deepEqual(selected.map(item => item.blobId), ["new"]);
});
