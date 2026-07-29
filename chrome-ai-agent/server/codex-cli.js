export function buildCodexExecArgs({ baseArgs = [], model, outputPath, imagePaths = [] }) {
  return [
    ...baseArgs,
    "exec",
    // The local backend may be distributed as a downloaded folder rather than
    // a Git checkout. Execution remains constrained by the read-only sandbox.
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--model",
    model,
    "--color",
    "never",
    "--output-last-message",
    outputPath,
    ...imagePaths.flatMap(imagePath => ["--image", imagePath]),
    "-"
  ];
}
