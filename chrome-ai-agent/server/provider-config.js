export const QWEN3_VL_PROVIDER = "qwen3_vl_ollama";

const PROVIDERS = new Set([
  "openai_api_key",
  "claude_api_key",
  "openai_signin_codex",
  QWEN3_VL_PROVIDER
]);

const PROVIDER_ALIASES = new Map([
  ["local_model", QWEN3_VL_PROVIDER],
  ["deepseek_r1_ollama", QWEN3_VL_PROVIDER],
  ["gpt_oss_20b_ollama", QWEN3_VL_PROVIDER]
]);

export function normalizeProvider(provider) {
  if (provider && PROVIDER_ALIASES.has(provider)) return PROVIDER_ALIASES.get(provider);
  if (provider && PROVIDERS.has(provider)) return provider;
  return "openai_api_key";
}

export function isRecognizedProvider(provider) {
  return Boolean(provider && (PROVIDERS.has(provider) || PROVIDER_ALIASES.has(provider)));
}

export function isOllamaProvider(provider) {
  return normalizeProvider(provider) === QWEN3_VL_PROVIDER && isRecognizedProvider(provider);
}
