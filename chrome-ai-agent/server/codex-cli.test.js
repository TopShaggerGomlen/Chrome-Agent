import assert from "node:assert/strict";
import test from "node:test";

import { buildCodexExecArgs } from "./codex-cli.js";

test("Codex exec supports downloaded non-Git installations while remaining read-only", () => {
  const args = buildCodexExecArgs({
    baseArgs: ["local-codex.js"],
    model: "test-model",
    outputPath: "last-message.txt"
  });

  assert.deepEqual(args, [
    "local-codex.js",
    "exec",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--model",
    "test-model",
    "--color",
    "never",
    "--output-last-message",
    "last-message.txt",
    "-"
  ]);
});
