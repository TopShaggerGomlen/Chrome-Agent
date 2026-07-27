import assert from "node:assert/strict";
import test from "node:test";
import {
  buildCodexExecArgs,
  buildCodexPrompt,
  codexExecExitMessage
} from "./codex-exec-utils.js";

test("preserves long browser prompts instead of cutting them at 30000 characters", () => {
  const marker = "PLAYBOOK-END-MARKER";
  const prompt = buildCodexPrompt("instructions", `${"x".repeat(50000)}${marker}`);

  assert.ok(prompt.length > 50000);
  assert.match(prompt, new RegExp(marker));
  assert.match(prompt, /Return only the JSON object/);
});

test("builds an isolated stdin-based Codex exec invocation", () => {
  const args = buildCodexExecArgs({
    baseArgs: ["codex.js"],
    model: "gpt-5.6-sol",
    outputPath: "C:\\temp\\output.txt",
    imagePaths: ["C:\\temp\\image.png"],
    isolatedWorkdir: "C:\\temp"
  });

  assert.equal(args.at(-1), "-");
  assert.ok(args.includes("--ephemeral"));
  assert.ok(args.includes("--ignore-user-config"));
  assert.ok(args.includes("--ignore-rules"));
  assert.ok(args.includes("plugins"));
  assert.deepEqual(args.slice(0, 2), ["codex.js", "exec"]);
});

test("does not expose captured CLI output in exit errors", () => {
  const message = codexExecExitMessage(1);

  assert.match(message, /exit code 1/);
  assert.doesNotMatch(message, /prompt content|patient|playbook/i);
});
