import assert from "node:assert/strict";
import test from "node:test";

import { DiagnosticsRegistry, sanitizeProviderTrace } from "./observability.js";

test("provider traces retain the exact prompt and response while fingerprinting metadata", () => {
  const trace = sanitizeProviderTrace({
    correlationId: "8d2b6d6a-6b9e-4b9e-8f90-cf8d2c1bf213",
    phase: "laboratory",
    activeGoalId: "laboratory.a1c",
    pageStateId: "anaesthesia_clearance",
    provider: "openai_signin_codex",
    model: "gpt-5.1",
    providerRequestId: "provider-request-123",
    latencyMs: 321,
    inputTokens: 12,
    outputTokens: 8,
    request: {
      instructions: "Instruction with patient context 123456.",
      input: "Input with a selector #back-to-epr.",
      combinedPrompt: "Combined prompt with a provider-only suffix."
    },
    response: {
      raw: '{"phase":"radiology","action":null}',
      output: { phase: "radiology", action: null },
      parsed: { phase: "radiology", action: null }
    }
  });

  assert.equal(trace.correlationId, "8d2b6d6a-6b9e-4b9e-8f90-cf8d2c1bf213");
  assert.equal(trace.phase, "laboratory");
  assert.equal(trace.activeGoalId, "laboratory.a1c");
  assert.equal(trace.request.instructions, "Instruction with patient context 123456.");
  assert.equal(trace.request.input, "Input with a selector #back-to-epr.");
  assert.equal(trace.request.combinedPrompt, "Combined prompt with a provider-only suffix.");
  assert.equal(trace.response.raw, '{"phase":"radiology","action":null}');
  assert.deepEqual(trace.response.parsed, { phase: "radiology", action: null });
  assert.match(trace.model, /^sha256:/);
  assert.match(trace.providerRequestId, /^sha256:/);
});

test("provider trace registry isolates runs, returns copies, bounds history, and records errors", () => {
  const registry = new DiagnosticsRegistry({ maxProviderTracesPerRun: 1 });
  const request = {
    instructions: "Do not lose this prompt.",
    input: "Current page context.",
    combinedPrompt: "Combined provider prompt."
  };

  registry.recordProviderTrace("run-one", {
    correlationId: "8d2b6d6a-6b9e-4b9e-8f90-cf8d2c1bf213",
    provider: "gpt_oss_20b_ollama",
    request,
    response: { raw: "first response", parsed: { phase: "laboratory" } }
  });
  registry.recordProviderTrace("run-one", {
    correlationId: "8d2b6d6a-6b9e-4b9e-8f90-cf8d2c1bf213",
    provider: "gpt_oss_20b_ollama",
    request,
    response: { raw: "latest response", parsed: { phase: "review" } },
    error: { name: "ProviderError", message: "latest response was not actionable" }
  });
  registry.recordProviderTrace("run-two", {
    correlationId: "8d2b6d6a-6b9e-4b9e-8f90-cf8d2c1bf213",
    provider: "gpt_oss_20b_ollama",
    request,
    response: { raw: "other run response" }
  });

  const runOne = registry.providerTraces("run-one");
  assert.equal(runOne.length, 1);
  assert.equal(runOne[0].response.raw, "latest response");
  assert.equal(runOne[0].error.name, "ProviderError");
  runOne[0].request.input = "mutated outside registry";
  assert.equal(registry.providerTraces("run-one")[0].request.input, "Current page context.");
  assert.equal(registry.providerTraces("run-two").length, 1);

  registry.record("run-one", {
    eventType: "provider_response",
    result: "succeeded",
    prompt: "raw event prompt"
  });
  assert.equal("prompt" in registry.events("run-one")[0], false);

  registry.delete("run-one");
  assert.deepEqual(registry.providerTraces("run-one"), []);
  assert.deepEqual(registry.events("run-one"), []);
});
