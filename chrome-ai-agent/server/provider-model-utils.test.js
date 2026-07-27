import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  CODEX_SIGNIN_DEFAULT_MODEL,
  CODEX_SIGNIN_MODELS,
  CODEX_SIGNIN_PROVIDER,
  defaultModelForProvider
} = require("../extension/provider-model-utils.js");

test("offers the GPT-5.6 family for OpenAI sign-in", () => {
  assert.deepEqual(
    CODEX_SIGNIN_MODELS.map(model => model.value),
    ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]
  );
  assert.equal(CODEX_SIGNIN_DEFAULT_MODEL, "gpt-5.6-sol");
  assert.equal(defaultModelForProvider(CODEX_SIGNIN_PROVIDER), "gpt-5.6-sol");
});

test("keeps provider-specific defaults separate from OpenAI sign-in", () => {
  assert.equal(defaultModelForProvider("openai_api_key"), "gpt-5.5");
  assert.equal(defaultModelForProvider("claude_api_key"), "claude-sonnet-4-5");
  assert.equal(defaultModelForProvider("qwen3_vl_ollama"), "qwen3-vl:8b");
});
