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

test("Codex exec passes each supported GPT-5.6 selection to the CLI", () => {
  for (const model of ["gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"]) {
    const args = buildCodexExecArgs({ model, outputPath: "last-message.txt" });
    const modelFlag = args.indexOf("--model");

    assert.notEqual(modelFlag, -1);
    assert.equal(args[modelFlag + 1], model);
  }
});

test("Codex exec attaches ordered image files before the stdin prompt", () => {
  const args = buildCodexExecArgs({
    model: "gpt-5.6-sol",
    outputPath: "last-message.txt",
    imagePaths: ["tile-000.png", "tile-001.png"]
  });

  assert.deepEqual(args.slice(-5), [
    "--image",
    "tile-000.png",
    "--image",
    "tile-001.png",
    "-"
  ]);
});
