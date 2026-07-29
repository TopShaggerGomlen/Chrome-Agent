import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import {
  materializeVisualImages,
  validateProviderImages,
  validateVisualContext
} from "./visual-images.js";

const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function visualContext(overrides = {}) {
  return {
    captureId: "visual-12345678",
    coordinateSpace: "document-css-px",
    contentWidth: 100,
    contentHeight: 180,
    tiles: [
      {
        index: 0,
        row: 0,
        column: 0,
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        mediaType: "image/png",
        dataUrl: PNG_DATA_URL
      },
      {
        index: 1,
        row: 1,
        column: 0,
        x: 0,
        y: 80,
        width: 100,
        height: 100,
        mediaType: "image/png",
        dataUrl: PNG_DATA_URL
      }
    ],
    ...overrides
  };
}

test("visual context accepts ordered overlapping tiles with complete page coverage", () => {
  const validated = validateVisualContext(visualContext());

  assert.equal(validated.tiles.length, 2);
  assert.equal(validated.contentHeight, 180);
  assert.ok(validated.totalBytes > 0);
});

test("visual context rejects coverage gaps and mismatched image declarations", () => {
  const gap = visualContext();
  gap.tiles[1] = { ...gap.tiles[1], y: 120, height: 60 };
  assert.throws(() => validateVisualContext(gap), /coverage gap/i);

  const mismatch = visualContext();
  mismatch.tiles[0] = { ...mismatch.tiles[0], mediaType: "image/jpeg" };
  assert.throws(() => validateVisualContext(mismatch), /media type does not match/i);
});

test("validated visual tiles are materialized privately and removed by cleanup", () => {
  const validated = validateVisualContext(visualContext());
  const materialized = materializeVisualImages(validated);

  assert.equal(materialized.imagePaths.length, 2);
  assert.ok(materialized.imagePaths.every(filePath => fs.existsSync(filePath)));
  materialized.cleanup();
  assert.equal(fs.existsSync(materialized.directory), false);
});

test("generic provider images validate real PNG bytes", () => {
  const images = validateProviderImages([{ dataUrl: PNG_DATA_URL, mediaType: "image/png" }]);
  assert.equal(images[0].extension, ".png");
  assert.equal(images[0].width, 1);
  assert.equal(images[0].height, 1);
});

test("provider images reject oversized declared pixel dimensions", () => {
  const oversized = Buffer.from(PNG_DATA_URL.split(",")[1], "base64");
  oversized.writeUInt32BE(9000, 16);
  const dataUrl = `data:image/png;base64,${oversized.toString("base64")}`;

  assert.throws(
    () => validateProviderImages([{ dataUrl, mediaType: "image/png" }]),
    error => error?.code === "VISUAL_CAPTURE_TOO_LARGE" && /pixel dimensions/i.test(error.message)
  );
});
