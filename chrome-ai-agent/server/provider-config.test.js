import assert from "node:assert/strict";
import test from "node:test";
import {
  isOllamaProvider,
  isRecognizedProvider,
  normalizeProvider,
  QWEN3_VL_PROVIDER
} from "./provider-config.js";

test("migrates retired local providers to Qwen3-VL", () => {
  assert.equal(normalizeProvider("deepseek_r1_ollama"), QWEN3_VL_PROVIDER);
  assert.equal(normalizeProvider("gpt_oss_20b_ollama"), QWEN3_VL_PROVIDER);
  assert.equal(normalizeProvider("local_model"), QWEN3_VL_PROVIDER);
});

test("recognizes Qwen3-VL and legacy aliases without accepting unknown providers", () => {
  assert.equal(isOllamaProvider(QWEN3_VL_PROVIDER), true);
  assert.equal(isOllamaProvider("deepseek_r1_ollama"), true);
  assert.equal(isRecognizedProvider("unknown"), false);
  assert.equal(normalizeProvider("unknown"), "openai_api_key");
});
