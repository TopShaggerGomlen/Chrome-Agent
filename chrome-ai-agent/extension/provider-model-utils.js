(function exposeProviderModelUtils(root) {
  const CODEX_SIGNIN_PROVIDER = "openai_signin_codex";
  const CODEX_SIGNIN_DEFAULT_MODEL = "gpt-5.6-sol";
  const CODEX_SIGNIN_MODELS = Object.freeze([
    Object.freeze({
      value: "gpt-5.6-sol",
      label: "5.6 Sol - strongest for complex work"
    }),
    Object.freeze({
      value: "gpt-5.6-terra",
      label: "5.6 Terra - balanced for everyday work"
    }),
    Object.freeze({
      value: "gpt-5.6-luna",
      label: "5.6 Luna - fastest for repeatable work"
    })
  ]);

  function defaultModelForProvider(provider) {
    if (provider === CODEX_SIGNIN_PROVIDER) return CODEX_SIGNIN_DEFAULT_MODEL;
    if (provider === "claude_api_key") return "claude-sonnet-4-5";
    if (provider === "qwen3_vl_ollama") return "qwen3-vl:8b";
    return "gpt-5.5";
  }

  root.ChromeAgentProviderModelUtils = {
    CODEX_SIGNIN_DEFAULT_MODEL,
    CODEX_SIGNIN_MODELS,
    CODEX_SIGNIN_PROVIDER,
    defaultModelForProvider
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = root.ChromeAgentProviderModelUtils;
  }
})(globalThis);
