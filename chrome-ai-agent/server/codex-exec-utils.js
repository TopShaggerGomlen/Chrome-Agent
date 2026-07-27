const DISABLED_CODEX_FEATURES = [
  "plugins",
  "apps",
  "browser_use",
  "computer_use",
  "image_generation",
  "goals",
  "multi_agent",
  "multi_agent_v2",
  "shell_snapshot",
  "skill_mcp_dependency_install",
  "tool_suggest"
];

export function buildCodexPrompt(instructions, input) {
  return `${instructions}\n\n${input}\n\nReturn only the JSON object. No markdown.`;
}

export function buildCodexExecArgs({
  baseArgs = [],
  model,
  outputPath,
  imagePaths = [],
  isolatedWorkdir
}) {
  return [
    ...baseArgs,
    "exec",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--model",
    model,
    "--color",
    "never",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    ...DISABLED_CODEX_FEATURES.flatMap(feature => ["--disable", feature]),
    "-C",
    isolatedWorkdir,
    "--output-last-message",
    outputPath,
    ...imagePaths.flatMap(imagePath => ["--image", imagePath]),
    "-"
  ];
}

export function codexExecExitMessage(code) {
  return `Codex CLI request failed with exit code ${code ?? "unknown"}. The prompt was not included in this error.`;
}
